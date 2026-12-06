import { z } from "zod"
import { COORDINATE_LIMIT } from "../primitives"
import { laserBody, number } from "./laser-body.mjs"
import type { LaserRegion } from "./laser-body.mjs"

const finite = (min: number, max: number) => z.number().min(min).max(max)

/** A range of values stepped evenly from `min` to `max` in `count` steps (one: `min` alone). */
const LaserRangeSchema = (min: number, max: number) =>
  z
    .object({
      min: finite(min, max),
      max: finite(min, max),
      count: z.int().min(1).max(10),
    })
    .refine((range) => range.min <= range.max, "The range must not go down.")

/**
 * A grid of squares burnt at every pairing of a range of powers and a range of speeds, to find
 * what marks or clears the surface: rows from the front at power rising backward, columns from
 * the left at speed rising rightward.
 */
export const LaserGridParamsSchema = z.object({
  /** The front-left corner of the first square, work X and Y, mm. */
  origin: z.tuple([
    finite(-COORDINATE_LIMIT, COORDINATE_LIMIT),
    finite(-COORDINATE_LIMIT, COORDINATE_LIMIT),
  ]),
  /** Each square's side, mm. */
  size: finite(0.5, 50),
  /** Between squares, mm. */
  gap: finite(0, 50),
  /** Percent of full power. */
  power: LaserRangeSchema(0.1, 100),
  /** mm/min. */
  speed: LaserRangeSchema(1, 20000),
  /** Between fill lines, mm. */
  spacing: finite(0.01, 1),
  passes: z.int().min(1).max(20),
  /** The work Z the laser burns at, mm: where the machine's laser offset puts the focus at 0. */
  z: finite(-5, 20),
  /** The work Z it travels to and from the grid at, mm. */
  zsafe: finite(0.1, 100),
})
export type LaserGridParams = z.infer<typeof LaserGridParamsSchema>
export type LaserRange = LaserGridParams["power"]

/** A grid of 5 mm squares at 10–100% power and 300–3,000 mm/min, from the work origin. */
export function defaultLaserGrid(): LaserGridParams {
  return {
    origin: [5, 5],
    size: 5,
    gap: 2,
    power: { min: 10, max: 100, count: 5 },
    speed: { min: 300, max: 3000, count: 5 },
    spacing: 0.05,
    passes: 1,
    z: 0,
    zsafe: 5,
  }
}

/** A range's values, from its lowest. */
export function rangeValues({ min, max, count }: LaserRange): number[] {
  if (count === 1) return [min]
  return Array.from(
    { length: count },
    (_, index) => min + ((max - min) * index) / (count - 1)
  )
}

/** The squares, row by row from the front, each left to right. */
function gridRegions(params: LaserGridParams): LaserRegion[] {
  const { origin, size, gap } = params
  const speeds = rangeValues(params.speed)
  return rangeValues(params.power).flatMap((power, row) =>
    speeds.map((speed, column) => {
      const x = origin[0] + column * (size + gap)
      const y = origin[1] + row * (size + gap)
      return {
        paths: [
          [
            { x, y },
            { x: x + size, y },
            { x: x + size, y: y + size },
            { x, y: y + size },
          ],
        ],
        power: power / 100,
        speed,
      }
    })
  )
}

/** The grid's machine-neutral laser moves (`laserBody`), with comments that say what is where. */
export function laserGridBody(params: LaserGridParams): string {
  const percent = rangeValues(params.power).map((value) => `${number(value)}%`)
  const speeds = rangeValues(params.speed).map(number)
  const body = laserBody({
    regions: gridRegions(params),
    spacing: params.spacing,
    passes: params.passes,
    z: params.z,
    zsafe: params.zsafe,
  })
  return [
    "; Spinnvill laser test grid",
    `; Rows from the front: power ${percent.join(", ")}`,
    `; Columns from the left: speed ${speeds.join(", ")} mm/min`,
    ...(body ?? []),
  ].join("\n")
}
