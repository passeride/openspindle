import { isLocked } from "../fixtures/definitions"
import type { FixtureInstance } from "../fixtures/definitions"
import type { Point3 } from "../primitives"
import type { Plate } from "./plate"
import {
  bedClamp,
  contactFace,
  facedSide,
  inFront,
  stockBox,
} from "./workholding"
import type { BedBox } from "./workholding"

/** Bed coordinates are kept to the nanometre, as setup moves keep them. */
const toNanometre = (value: number) => Number(value.toFixed(6)) + 0

/** How near two bed coordinates are taken to be the same, mm. */
const SAME = 1e-6

/** A fixture that closes on the stock, as it clamps on the bed; null for the rest. */
function closingClamp(instance: FixtureInstance) {
  const clamp = bedClamp(instance)
  return clamp?.closes ? clamp : null
}

/**
 * Where a fixture that closes on the stock goes: along its axis until the face the stock stands
 * at meets the stock's side it faces. Null where the stock is not in front of it.
 */
function closedPosition(
  instance: FixtureInstance,
  stock: BedBox
): Point3 | null {
  const clamp = closingClamp(instance)
  if (!clamp || !inFront(clamp, stock)) return null
  const { axis } = clamp
  const face = contactFace(clamp, stock).foot
  const position = [...instance.position] as Point3
  position[axis] = toNanometre(
    position[axis] + facedSide(clamp, stock) - face[axis]
  )
  return position
}

const sameBox = (a: BedBox | null, b: BedBox | null) =>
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
  const a = closingClamp(before)
  const b = closingClamp(after)
  if (!a || !b) return false
  return a.faces[0].foot.some(
    (value, axis) => Math.abs(value - b.faces[0].foot[axis]) > SAME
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
  const stock = stockBox(plate.setup)
  const stockStayed =
    before !== undefined && sameBox(stockBox(before.setup), stock)
  const fixtures = plate.setup.fixtures.map((instance) => {
    if (!closingClamp(instance)) return instance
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
