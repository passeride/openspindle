/** Types for laser-body.mjs, which the TypeScript views import. */

export type LaserPoint = { readonly x: number; readonly y: number }

/** Closed paths to burn, at a share of full power (0 to 1) and a speed in mm/min. */
export type LaserRegion = {
  readonly paths: readonly (readonly LaserPoint[])[]
  readonly power: number
  readonly speed: number
}

/**
 * How a burn fills its regions: each shape traced and filled in turn, or the regions at one
 * power and speed rastered together, burning only inside them.
 */
export type LaserFill = "shapes" | "raster"

export declare const number: (value: number) => string

export declare const OVERSCAN: number

export declare function hatch(
  paths: readonly (readonly LaserPoint[])[],
  spacing: number,
  vertical?: boolean
): [LaserPoint, LaserPoint][]

/** A raster's scan line: its spans in the direction it runs, led into and out of by travel. */
export type RasterLine = {
  readonly before: LaserPoint
  readonly spans: [LaserPoint, LaserPoint][]
  readonly after: LaserPoint
}

export declare function raster(
  regions: readonly (readonly (readonly LaserPoint[])[])[],
  spacing: number,
  vertical?: boolean
): { lines: RasterLine[]; rest: [LaserPoint, LaserPoint][] }

/** The burn's lines; null with nothing to burn. */
export declare function laserBody(options: {
  readonly regions: readonly LaserRegion[]
  readonly spacing: number
  readonly passes: number
  readonly z: number
  readonly zsafe: number
  /** Each shape by default. */
  readonly fill?: LaserFill
}): string[] | null
