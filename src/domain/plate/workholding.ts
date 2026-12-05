import { fixtureModelChuck, fixtureModelClamping } from "../fixtures/catalog"
import { fixturePointOnBed, namedFixtures } from "../fixtures/definitions"
import type { FixtureInstance } from "../fixtures/definitions"
import { placedSolids } from "../fixtures/solids"
import type { Point3 } from "../primitives"
import type { PlateSetup } from "./plate"

/** How far apart two bed coordinates may be and still meet, mm. */
export const CONTACT = 0.05

/** A box on the bed. */
export type BedBox = { readonly min: Point3; readonly max: Point3 }

/** The stock's box on the bed; null without stock. */
export function stockBox(
  setup: Pick<PlateSetup, "stock" | "stockAnchor">
): BedBox | null {
  const { stock, stockAnchor } = setup
  if (!stock) return null
  const size = [stock.width, stock.depth, stock.height]
  return {
    min: stockAnchor,
    max: stockAnchor.map((value, axis) => value + size[axis]) as Point3,
  }
}

/**
 * A clamping face on the bed: its foot and head, opposite corners of the face (bottom and top);
 * for a clamp that holds the stock's end, both are where its seat meets the rotation axis, and
 * `depth` is how far its jaws hold the stock along the axis.
 */
export type BedFace = {
  readonly foot: Point3
  readonly head: Point3
  readonly depth?: number
}

/**
 * How a fixture clamps on the bed: its clamping faces (lowest first), the bed axis they look
 * along (0 X, 1 Y) and which way, whether it closes on the stock, and the extent of its solids.
 * Null for a fixture that does not clamp, or is turned so its faces do not look along X or Y.
 */
export type BedClamp = {
  readonly holds: "sides" | "end"
  readonly faces: readonly BedFace[]
  readonly axis: 0 | 1
  readonly facing: 1 | -1
  readonly closes: boolean
  readonly extent: BedBox
}

export function bedClamp(instance: FixtureInstance): BedClamp | null {
  const { model } = instance.definition
  const clamping = model ? fixtureModelClamping(model) : null
  if (!clamping) return null
  const faces = clamping.faces.map(({ foot, head, depth }) => ({
    foot: fixturePointOnBed(instance, foot),
    head: fixturePointOnBed(instance, head),
    ...(depth === undefined ? {} : { depth }),
  }))
  const ahead = fixturePointOnBed(
    instance,
    clamping.faces[0].foot.map(
      (value, axis) => value + clamping.look[axis]
    ) as Point3
  )
  const look = ahead.map((value, axis) => value - faces[0].foot[axis])
  const axis = ([0, 1] as const).find(
    (index) => Math.abs(Math.abs(look[index]) - 1) < 1e-6
  )
  const solids = placedSolids(instance, "")
  if (axis === undefined || !solids.length) return null
  return {
    holds: clamping.holds,
    faces,
    axis,
    facing: look[axis] > 0 ? 1 : -1,
    closes: clamping.closes,
    extent: {
      min: [0, 1, 2].map((index) =>
        Math.min(...solids.map((box) => box.min[index]))
      ) as unknown as Point3,
      max: [0, 1, 2].map((index) =>
        Math.max(...solids.map((box) => box.max[index]))
      ) as unknown as Point3,
    },
  }
}

/**
 * Whether the stock is in front of a clamp's faces: across their axis it overlaps the clamp,
 * and it overlaps its height.
 */
export function inFront(clamp: BedClamp, stock: BedBox) {
  const across = 1 - clamp.axis
  const { extent } = clamp
  return (
    stock.min[across] < extent.max[across] &&
    stock.max[across] > extent.min[across] &&
    stock.min[2] < extent.max[2] &&
    stock.max[2] > extent.min[2]
  )
}

/**
 * The face the stock meets: for a clamp holding its sides, the highest face whose foot is at or
 * under its bottom; for one holding its end, the seat nearest its end.
 */
export function contactFace(clamp: BedClamp, stock: BedBox): BedFace {
  if (clamp.holds === "end") {
    const end = facedSide(clamp, stock)
    const distance = (face: BedFace) => Math.abs(face.foot[clamp.axis] - end)
    return clamp.faces.reduce((best, face) =>
      distance(face) < distance(best) ? face : best
    )
  }
  return clamp.faces.reduce(
    (best, face) =>
      face.foot[2] <= stock.min[2] + CONTACT && face.foot[2] >= best.foot[2]
        ? face
        : best,
    clamp.faces[0]
  )
}

/** The stock's side a clamp faces, along its axis. */
export const facedSide = (clamp: BedClamp, stock: BedBox) =>
  clamp.facing < 0 ? stock.max[clamp.axis] : stock.min[clamp.axis]

/**
 * How far the stock is from a clamp's face it meets, along its axis: positive for a gap,
 * negative where it reaches into the clamp.
 */
export function clampGap(clamp: BedClamp, stock: BedBox) {
  const face = contactFace(clamp, stock).foot[clamp.axis]
  return clamp.facing > 0
    ? facedSide(clamp, stock) - face
    : face - facedSide(clamp, stock)
}

/**
 * Whether the stock is on a clamp's side: in front of its faces, and on the side they look to
 * (or reaching into the clamp a little), so the clamp could hold it.
 */
export function clampsStock(clamp: BedClamp, stock: BedBox) {
  if (!inFront(clamp, stock)) return false
  const near = clamp.facing > 0 ? stock.max : stock.min
  const face = clamp.faces[0].foot[clamp.axis]
  return clamp.facing > 0 ? near[clamp.axis] > face : near[clamp.axis] < face
}

/** The plate's enabled fixtures that clamp, by the names the plate shows, with their clamps. */
export function plateClamps(fixtures: readonly FixtureInstance[]) {
  return namedFixtures(fixtures).flatMap(({ instance, name }) => {
    if (!instance.enabled) return []
    const clamp = bedClamp(instance)
    return clamp ? [{ instance, name, clamp }] : []
  })
}

/**
 * The 4th axis the plate's stock turns on, in bed coordinates: the first enabled fixture that
 * holds the stock's end and does not close on it, a chuck, whose seat is on its rotation axis.
 * `along` is false when it is turned so that axis does not run along X, as the machine's A
 * turns about; null without one.
 */
export function plateRotaryAxis(fixtures: readonly FixtureInstance[]): {
  readonly y: number
  readonly z: number
  readonly along: boolean
  readonly name: string
} | null {
  for (const { instance, name } of namedFixtures(fixtures)) {
    if (!instance.enabled) continue
    const { model } = instance.definition
    const clamping = model ? fixtureModelClamping(model) : null
    if (!clamping || clamping.holds !== "end" || clamping.closes) continue
    const clamp = bedClamp(instance)
    if (!clamp) return { y: 0, z: 0, along: false, name }
    const [, y, z] = clamp.faces[0].foot
    return { y, z, along: clamp.axis === 0, name }
  }
  return null
}

/** The plate's 4th axis in its work coordinates, where it runs along X; null otherwise. */
export function workRotaryAxis(
  setup: Pick<PlateSetup, "fixtures" | "workOrigin">
): { readonly y: number; readonly z: number } | null {
  const axis = plateRotaryAxis(setup.fixtures)
  if (!axis?.along) return null
  return { y: axis.y - setup.workOrigin[1], z: axis.z - setup.workOrigin[2] }
}

const dot = (a: readonly number[], b: readonly number[]) =>
  a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/**
 * How far each jaw of a fixture's chuck slides from where its model draws it to meet the
 * plate's stock, mm along its slide (negative closing towards the axis): each jaw by itself, as
 * a four-jaw chuck's do, to the stock's furthest face from the axis on its side, over the steps
 * of its grip the stock reaches into. A jaw stays where it is drawn while the stock is not in
 * its grip. Empty for a fixture without a chuck.
 */
export function jawTravel(
  instance: FixtureInstance,
  setup: Pick<PlateSetup, "stock" | "stockAnchor">
): number[] {
  const { model } = instance.definition
  const chuck = model ? fixtureModelChuck(model) : null
  if (!chuck) return []
  const box = stockBox(setup)
  if (!box) return chuck.jaws.map(() => 0)
  const [y, z] = chuck.axis
  const origin = fixturePointOnBed(instance, [0, y, z])
  const direction = (vector: Point3) =>
    fixturePointOnBed(instance, [vector[0], y + vector[1], z + vector[2]]).map(
      (value, axis) => value - origin[axis]
    )
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((index) =>
    [0, 1, 2].map(
      (axis) =>
        ((index >> axis) & 1 ? box.max[axis] : box.min[axis]) - origin[axis]
    )
  )
  const along = direction([1, 0, 0])
  const reach = corners.map((corner) => dot(corner, along))
  const [near, far] = [Math.min(...reach), Math.max(...reach)]
  return chuck.jaws.map((jaw) => {
    const slide = direction(jaw.slide)
    const extent = Math.max(...corners.map((corner) => dot(corner, slide)))
    const held = jaw.steps.filter(
      (step) => near < step.to - CONTACT && far > step.from + CONTACT
    )
    if (!held.length || extent <= 0) return 0
    return Math.max(...held.map((step) => extent - step.radius))
  })
}
