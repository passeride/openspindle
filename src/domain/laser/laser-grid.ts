import { z } from "zod"
import { COORDINATE_LIMIT } from "../primitives"
import { laserBody, number } from "./laser-body.mjs"
import type { LaserPoint, LaserRegion } from "./laser-body.mjs"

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

/** What each cell of a grid burns: a square, or a row of round pads like a header's. */
export const LaserPatternSchema = z.enum(["squares", "pads"])
export type LaserPattern = z.infer<typeof LaserPatternSchema>

/** How a grid's cells are filled: as the PCB laser layers' Fill (`LaserFill`). */
export const LaserFillSchema = z.enum(["shapes", "raster"])

/**
 * A grid of cells burnt at every pairing of a range of powers and a range of speeds, to find
 * what marks or clears the surface: rows from the front at power rising backward, columns from
 * the left at speed rising rightward. A cell is a square, or a row of round pads, filled each
 * shape in turn or rastered across the cell.
 */
export const LaserGridParamsSchema = z.object({
  /** The front-left corner of the first cell, work X and Y, mm. */
  origin: z.tuple([
    finite(-COORDINATE_LIMIT, COORDINATE_LIMIT),
    finite(-COORDINATE_LIMIT, COORDINATE_LIMIT),
  ]),
  pattern: LaserPatternSchema.default("squares"),
  fill: LaserFillSchema.default("shapes"),
  /** Each square's side, mm. */
  size: finite(0.5, 50),
  /** Each pad's diameter, mm: the area the spot's centre fills. */
  padDiameter: finite(0.2, 20).default(1.8),
  /** Between pad centres along a cell's row, mm. */
  padPitch: finite(0.2, 50).default(2.54),
  /** Pads in a cell's row. */
  padCount: z.int().min(1).max(20).default(4),
  /** Between cells, mm. */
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

/**
 * A grid of 5 mm squares, rastered, at 10–100% power and 300–3,000 mm/min, from the work origin;
 * as pads, rows of four 1.8 mm pads at a 2.54 mm pitch.
 */
export function defaultLaserGrid(): LaserGridParams {
  return {
    origin: [5, 5],
    pattern: "squares",
    fill: "raster",
    size: 5,
    padDiameter: 1.8,
    padPitch: 2.54,
    padCount: 4,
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

/** How far a pad's outline may stray inside its circle, mm. */
const ROUND_TOLERANCE = 0.002

/** A circle as a closed path, its sides as few as `ROUND_TOLERANCE` allows (at least 16). */
function circle(cx: number, cy: number, radius: number): LaserPoint[] {
  const step = 2 * Math.acos(Math.max(0, 1 - ROUND_TOLERANCE / radius))
  const sides = Math.max(16, Math.ceil((2 * Math.PI) / step))
  return Array.from({ length: sides }, (_, index) => {
    const angle = (2 * Math.PI * index) / sides
    return {
      x: cx + radius * Math.cos(angle),
      y: cy + radius * Math.sin(angle),
    }
  })
}

/** A cell's width and depth, mm: a square's side, or its row of pads end to end. */
export function cellSize(params: LaserGridParams): [number, number] {
  if (params.pattern === "squares") return [params.size, params.size]
  return [
    params.padDiameter + (params.padCount - 1) * params.padPitch,
    params.padDiameter,
  ]
}

/** A cell's shapes from its front-left corner: one square, or a row of pads left to right. */
function cellShapes(
  params: LaserGridParams,
  x: number,
  y: number
): LaserPoint[][] {
  if (params.pattern === "squares") {
    const { size } = params
    return [
      [
        { x, y },
        { x: x + size, y },
        { x: x + size, y: y + size },
        { x, y: y + size },
      ],
    ]
  }
  const radius = params.padDiameter / 2
  return Array.from({ length: params.padCount }, (_, index) =>
    circle(x + radius + index * params.padPitch, y + radius, radius)
  )
}

/**
 * The cells, row by row from the front, each left to right: a region per shape, so a cell's pads
 * are each traced and filled in turn, or, sharing the cell's power and speed, rastered together.
 */
function gridRegions(params: LaserGridParams): LaserRegion[] {
  const { origin, gap } = params
  const [width, depth] = cellSize(params)
  const speeds = rangeValues(params.speed)
  return rangeValues(params.power).flatMap((power, row) =>
    speeds.flatMap((speed, column) =>
      cellShapes(
        params,
        origin[0] + column * (width + gap),
        origin[1] + row * (depth + gap)
      ).map((path) => ({ paths: [path], power: power / 100, speed }))
    )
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
    fill: params.fill,
  })
  const cell =
    params.pattern === "squares"
      ? `${number(params.size)} mm squares`
      : `rows of ${params.padCount} pads, ${number(params.padDiameter)} mm at ${number(params.padPitch)} mm pitch`
  return [
    "; Spinnvill laser test grid",
    `; Cells: ${cell}, ${params.fill === "raster" ? "rastered" : "each shape filled"}`,
    `; Rows from the front: power ${percent.join(", ")}`,
    `; Columns from the left: speed ${speeds.join(", ")} mm/min`,
    ...(body ?? []),
  ].join("\n")
}
