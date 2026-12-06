/** Types for laser-body.mjs, which the TypeScript views import. */

export type LaserPoint = { readonly x: number; readonly y: number }

/** Closed paths to burn, at a share of full power (0 to 1) and a speed in mm/min. */
export type LaserRegion = {
  readonly paths: readonly (readonly LaserPoint[])[]
  readonly power: number
  readonly speed: number
}

export declare const number: (value: number) => string

export declare function hatch(
  paths: readonly (readonly LaserPoint[])[],
  spacing: number,
  vertical?: boolean
): [LaserPoint, LaserPoint][]

/** The burn's lines; null with nothing to burn. */
export declare function laserBody(options: {
  readonly regions: readonly LaserRegion[]
  readonly spacing: number
  readonly passes: number
  readonly z: number
  readonly zsafe: number
}): string[] | null
