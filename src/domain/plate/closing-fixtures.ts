import { fixtureModelClosesOnStock } from "../fixtures/catalog"
import { fixturePointOnBed, isLocked } from "../fixtures/definitions"
import type { FixtureInstance } from "../fixtures/definitions"
import { placedSolids } from "../fixtures/solids"
import type { Point3 } from "../primitives"
import type { Plate } from "./plate"

/** Bed coordinates are kept to the nanometre, as setup moves keep them. */
const toNanometre = (value: number) => Number(value.toFixed(6)) + 0

/** How near two bed coordinates are taken to be the same, mm. */
const SAME = 1e-6

/** The stock's box on the bed; null without stock. */
function stockBox(plate: Plate) {
  const { stock, stockAnchor } = plate.setup
  if (!stock) return null
  const size = [stock.width, stock.depth, stock.height]
  return {
    min: stockAnchor,
    max: stockAnchor.map((value, axis) => value + size[axis]) as Point3,
  }
}

/**
 * Where a fixture that closes on the stock has its clamping faces on the bed (each face's foot),
 * and the axis and way they look along it.
 */
function clampingFaces(instance: FixtureInstance) {
  const { model } = instance.definition
  const closes = model ? fixtureModelClosesOnStock(model) : null
  if (!closes) return null
  const faces = closes.faces.map((face) => fixturePointOnBed(instance, face))
  const ahead = fixturePointOnBed(
    instance,
    closes.faces[0].map((value, axis) => value + closes.look[axis]) as Point3
  )
  const look = ahead.map((value, axis) => value - faces[0][axis])
  // It closes along X or Y of the bed; turned otherwise, it is left where it is.
  const axis = [0, 1].find(
    (index) => Math.abs(Math.abs(look[index]) - 1) < 1e-6
  )
  if (axis === undefined) return null
  return { faces, axis, facing: Math.sign(look[axis]) }
}

/** How far stock may stand below a face's foot and still meet that face, mm. */
const STANDS_AT = 0.01

/**
 * Where a fixture that closes on the stock goes: along its axis until the highest of its faces
 * the stock stands at (its bottom at or above the face's foot) meets the side of the stock it
 * faces. Null where the stock is not in front of it: beside it across the axis, or above or
 * below it.
 */
function closedPosition(
  instance: FixtureInstance,
  stock: { readonly min: Point3; readonly max: Point3 }
): Point3 | null {
  const clamping = clampingFaces(instance)
  if (!clamping) return null
  const { faces, axis, facing } = clamping
  const across = 1 - axis
  const solids = placedSolids(instance, "")
  if (!solids.length) return null
  const low = (index: number) =>
    Math.min(...solids.map((box) => box.min[index]))
  const high = (index: number) =>
    Math.max(...solids.map((box) => box.max[index]))
  const inFront =
    stock.min[across] < high(across) &&
    stock.max[across] > low(across) &&
    stock.min[2] < high(2) &&
    stock.max[2] > low(2)
  if (!inFront) return null
  const met = faces
    .filter((face) => face[2] <= stock.min[2] + STANDS_AT)
    .reduce<Point3 | null>(
      (best, face) => (best && best[2] >= face[2] ? best : face),
      null
    )
  const face = met ?? faces[0]
  const side = facing < 0 ? stock.max[axis] : stock.min[axis]
  const position = [...instance.position] as Point3
  position[axis] = toNanometre(position[axis] + side - face[axis])
  return position
}

const sameBox = (
  a: ReturnType<typeof stockBox>,
  b: ReturnType<typeof stockBox>
) =>
  a === b ||
  (a !== null &&
    b !== null &&
    [0, 1, 2].every(
      (axis) =>
        Math.abs(a.min[axis] - b.min[axis]) < SAME &&
        Math.abs(a.max[axis] - b.max[axis]) < SAME
    ))

/** Whether a fixture's clamping face moved between two placements of it. */
function faceMoved(before: FixtureInstance, after: FixtureInstance) {
  const a = clampingFaces(before)
  const b = clampingFaces(after)
  if (!a || !b) return false
  return a.faces[0].some(
    (value, axis) => Math.abs(value - b.faces[0][axis]) > SAME
  )
}

/**
 * A plate whose fixtures that close on the stock, such as a vise's movable jaw, meet it: each
 * enabled, unlocked one that follows the stock (`followsStock`, on unless turned off) moves
 * along its axis until its clamping face is on the stock's side it faces, where the stock is in
 * front of the face. Moving one by hand, where the stock stays, is the manual override: it then
 * stops following, until it is turned back on. `before` is the plate as it was, absent for a
 * plate a command brings in. An unchanged plate keeps its identity.
 */
export function withClosedFixtures(
  before: Plate | undefined,
  plate: Plate
): Plate {
  const stock = stockBox(plate)
  const stockStayed = before !== undefined && sameBox(stockBox(before), stock)
  const fixtures = plate.setup.fixtures.map((instance) => {
    if (!clampingFaces(instance)) return instance
    const previous = before?.setup.fixtures.find(
      (item) => item.id === instance.id
    )
    if (
      stockStayed &&
      previous &&
      instance.followsStock !== false &&
      faceMoved(previous, instance)
    ) {
      return { ...instance, followsStock: false }
    }
    if (
      instance.followsStock === false ||
      !instance.enabled ||
      isLocked(instance) ||
      !stock
    )
      return instance
    const position = closedPosition(instance, stock)
    if (
      !position ||
      position.every(
        (value, axis) => Math.abs(value - instance.position[axis]) < SAME
      )
    )
      return instance
    return { ...instance, position }
  })
  const changed = fixtures.some(
    (instance, index) => instance !== plate.setup.fixtures[index]
  )
  return changed ? { ...plate, setup: { ...plate.setup, fixtures } } : plate
}
