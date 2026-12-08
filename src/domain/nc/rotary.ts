import type { GCodeProgram, GCodeSegment, Point3 } from "./gcode"

/**
 * Where a 4th axis's rotation axis is, in a program's work coordinates: it runs along X through
 * this Y and Z. Positive A turns the stock about +X by the right-hand rule, as Makera's own
 * post processor sets its rotary table up (`createAxis({ table: true, axis: [1, 0, 0] })`).
 */
export type RotaryAxis = { readonly y: number; readonly z: number }

/** Whether a program turns the rotary axis anywhere. */
export const turnsRotary = (program: Pick<GCodeProgram, "segments">) =>
  program.segments.some((segment) => segment.a !== undefined)

/** A point of the machine's work coordinates, where the stock is at A 0, at angle A. */
export function toStockFrame(
  point: Point3,
  degrees: number,
  axis: RotaryAxis
): Point3 {
  const radians = (-degrees * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const y = point[1] - axis.y
  const z = point[2] - axis.z
  return [point[0], axis.y + y * cos - z * sin, axis.z + y * sin + z * cos]
}

/** A segment in the stock's frame: each end where the tool is on the stock at its angle. */
export function segmentOnStock(
  segment: GCodeSegment,
  axis: RotaryAxis
): GCodeSegment {
  const { a, ...rest } = segment
  if (!a) return segment
  return {
    ...rest,
    start: toStockFrame(segment.start, a[0], axis),
    end: toStockFrame(segment.end, a[1], axis),
  }
}

const stockFrames = new WeakMap<GCodeProgram, Map<string, GCodeProgram>>()

/**
 * A program as the tool moves over the stock where it turns on a 4th axis: each move in the
 * stock's frame as it stands at A 0, segment for segment (the preview splits a move that turns
 * into steps of a few degrees), so the moves are where they meet it. The program itself unless
 * it turns the axis.
 */
export function inStockFrame(
  program: GCodeProgram,
  axis: RotaryAxis
): GCodeProgram {
  if (!turnsRotary(program)) return program
  const key = `${axis.y},${axis.z}`
  const cached = stockFrames.get(program)?.get(key)
  if (cached) return cached
  const segments = program.segments.map((segment) =>
    segmentOnStock(segment, axis)
  )
  const min: Point3 = [Infinity, Infinity, Infinity]
  const max: Point3 = [-Infinity, -Infinity, -Infinity]
  for (const { start, end } of segments)
    for (let index = 0; index < 3; index++) {
      min[index] = Math.min(min[index], start[index], end[index])
      max[index] = Math.max(max[index], start[index], end[index])
    }
  const framed: GCodeProgram = {
    ...program,
    segments,
    bounds: {
      min,
      max,
      size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
    },
  }
  const byAxis = stockFrames.get(program) ?? new Map<string, GCodeProgram>()
  byAxis.set(key, framed)
  stockFrames.set(program, byAxis)
  return framed
}
