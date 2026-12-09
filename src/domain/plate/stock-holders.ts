import { bedOffsetOf } from "@/domain/anchors/stored-anchors"
import {
  fixtureModelFitsInHoles,
  fixtureModelHoldDown,
  fixtureModelMountPoints,
  fixtureModelStop,
  kitForSetup,
} from "../fixtures/catalog"
import {
  fixturePointOnBed,
  fixtureSupportHeight,
  isBedKind,
  isLocked,
} from "../fixtures/definitions"
import type { FixtureInstance } from "../fixtures/definitions"
import { bedAt } from "../fixtures/machine-bed"
import { OVERLAP_TOLERANCE, placedSolids } from "../fixtures/solids"
import type { Point3 } from "../primitives"
import type { Plate, PlateSetup } from "./plate"
import { CONTACT, stockBox } from "./workholding"
import { moveSetupItem } from "./setup-items"
import type { BedBox } from "./workholding"

/**
 * How far a screw or pin may be from a hole's centre, or from a slot's middle line, and still go
 * in, mm.
 */
export const HOLE_PLAY = 0.5

/** Bed coordinates are kept to the nanometre, as setup moves keep them. */
const toNanometre = (value: number) => Number(value.toFixed(6)) + 0

/** How near two bed coordinates are taken to be the same, mm. */
const SAME = 1e-6

/** A hole on the bed, or in a fixture where it stands, and what goes through it. */
export type BedHole = {
  readonly position: Point3
  readonly fastener: string
  /** A screw holds its fixture down through it, its head's underside at this height on the bed. */
  readonly seat?: number
  /** Its screw's head presses on the stock's top. */
  readonly pressesStock?: true
}

/** A slot a screw goes through: the centres of its round ends. */
export type BedSlot = {
  readonly ends: readonly [Point3, Point3]
  readonly fastener: string
}

/**
 * A step a fixture holds the stock down by, where it stands: its wall at `wall` along `axis`
 * (0 X, 1 Y), across `span`; its ledge's outer edge at `ledge`, the way `facing` says, where
 * the stock goes; its ledge's underside at `ceiling` and the fixture's at `bottom`; and its heel,
 * the far edge of its underside, at `heel` along the axis.
 */
export type BedStep = {
  readonly name: string
  readonly axis: 0 | 1
  readonly facing: 1 | -1
  readonly wall: number
  readonly ledge: number
  readonly span: readonly [number, number]
  readonly ceiling: number
  readonly bottom: number
  readonly heel: number
}

/** The side of the stock a step or an arm is against: the axis, and the way into the stock. */
export type StockSide = { readonly axis: 0 | 1; readonly facing: 1 | -1 }

const sideKey = ({ axis, facing }: StockSide) => `${axis}:${facing}`

/** The stock's side along an axis that something looking `facing` into it meets. */
export const sideOf = (stock: BedBox, { axis, facing }: StockSide) =>
  facing > 0 ? stock.min[axis] : stock.max[axis]

/** A side's name as seen from the front of the machine. */
export function sideName({ axis, facing }: StockSide) {
  if (axis === 0) return facing > 0 ? "left" : "right"
  return facing > 0 ? "front" : "back"
}

/** The steps a fixture holds the stock down by, where it stands; null for one that does not. */
export function placedHoldDown(
  instance: Pick<FixtureInstance, "definition" | "position" | "rotation">
): BedStep[] | null {
  const { model } = instance.definition
  const steps = model ? fixtureModelHoldDown(model) : null
  if (!steps) return null
  const onBed = (point: Point3) => fixturePointOnBed(instance, point)
  return steps.flatMap((step): BedStep[] => {
    const start = onBed(step.wall[0])
    const end = onBed(step.wall[1])
    const ledge = onBed(step.ledge)
    const heel = onBed(step.heel)
    const out = ledge.map((value, axis) => value - start[axis])
    const axis = ([0, 1] as const).find(
      (index) =>
        Math.abs(out[index]) > SAME && Math.abs(out[1 - index]) < SAME * 1e3
    )
    // A step turned off the bed's axes, or tipped, is not one the stock sits under.
    if (axis === undefined || Math.abs(out[2]) > SAME * 1e3) return []
    const across = 1 - axis
    return [
      {
        name: step.name,
        axis,
        facing: out[axis] > 0 ? 1 : -1,
        wall: start[axis],
        ledge: ledge[axis],
        span: [
          Math.min(start[across], end[across]),
          Math.max(start[across], end[across]),
        ],
        ceiling: start[2],
        bottom: heel[2],
        heel: heel[axis],
      },
    ]
  })
}

/**
 * A corner a fixture stops the stock in, where it stands: the corner on its underside, the way
 * into the stock along X and Y, and its arms' top; null for one without, or turned off the axes.
 */
export function placedStop(
  instance: Pick<FixtureInstance, "definition" | "position" | "rotation">
): {
  readonly corner: Point3
  readonly inside: readonly [1 | -1, 1 | -1]
  readonly top: number
} | null {
  const { model } = instance.definition
  const stop = model ? fixtureModelStop(model) : null
  if (!stop) return null
  const corner = fixturePointOnBed(instance, stop.corner)
  const inside = fixturePointOnBed(instance, stop.inside)
  const top = fixturePointOnBed(instance, stop.top)
  const way = [0, 1].map((axis) => inside[axis] - corner[axis])
  if (way.some((value) => Math.abs(value) < 0.5)) return null
  return {
    corner,
    inside: [way[0] > 0 ? 1 : -1, way[1] > 0 ? 1 : -1],
    top: top[2],
  }
}

/**
 * The holes and slots a fixture is screwed or pinned down through, where it stands: its mount
 * points with a fastener, a slot being two points of a slot with the same fastener.
 */
export function fixtureFastenings(
  instance: Pick<FixtureInstance, "definition" | "position" | "rotation">
): { readonly holes: BedHole[]; readonly slots: BedSlot[] } {
  const { model } = instance.definition
  if (!model) return { holes: [], slots: [] }
  const points = fixtureModelMountPoints(model).flatMap((point) =>
    point.fastener
      ? [
          {
            position: fixturePointOnBed(instance, point.position),
            fastener: point.fastener,
            slot: point.feature === "slot",
            seat:
              point.screwSeat === undefined
                ? undefined
                : fixturePointOnBed(instance, [
                    point.position[0],
                    point.position[1],
                    point.screwSeat,
                  ])[2],
            pressesStock: point.pressesStock === true,
          },
        ]
      : []
  )
  const holes = points
    .filter((point) => !point.slot)
    .map(({ position, fastener, seat, pressesStock }): BedHole => ({
      position,
      fastener,
      ...(seat === undefined ? {} : { seat }),
      ...(pressesStock ? { pressesStock: true } : {}),
    }))
  const slotted = points.filter((point) => point.slot)
  const fasteners = [...new Set(slotted.map((point) => point.fastener))]
  const slots = fasteners.flatMap((fastener): BedSlot[] => {
    const ends = slotted.filter((point) => point.fastener === fastener)
    let best: BedSlot | null = null
    let longest = -1
    for (const a of ends)
      for (const b of ends) {
        const length = Math.hypot(
          a.position[0] - b.position[0],
          a.position[1] - b.position[1]
        )
        if (length <= longest) continue
        longest = length
        best = { ends: [a.position, b.position], fastener }
      }
    return best ? [best] : []
  })
  return { holes, slots }
}

/** The top of the surface fixtures stand on: the plate's bed, else the machine's own. */
export const surfaceTop = (setup: PlateSetup) =>
  fixtureSupportHeight(setup.fixtures, kitForSetup(setup).tableTop)

/**
 * The holes open in the surface fixtures stand on: the plate's bed's, else the machine bed's,
 * those in its top with a fastener, but for those a wasteboard covers.
 */
export function surfaceHoles(setup: PlateSetup): BedHole[] {
  const { fixtures } = setup
  const top = surfaceTop(setup)
  const bed = fixtures.find(
    (instance) =>
      instance.enabled &&
      instance.definition.model !== null &&
      isBedKind(instance.definition.kind)
  )
  const points = bed?.definition.model
    ? fixtureModelMountPoints(bed.definition.model).map((point) => ({
        ...point,
        position: fixturePointOnBed(bed, point.position),
      }))
    : bedAt(kitForSetup(setup).bed, bedOffsetOf(setup.anchors)).mountPoints
  const covers = fixtures
    .filter((instance) => instance.definition.kind === "wasteboard")
    .flatMap((instance) => placedSolids(instance, ""))
  return points.flatMap(({ position, fastener, feature }) => {
    if (!fastener || feature !== "hole") return []
    if (Math.abs(position[2] - top) > CONTACT) return []
    const covered = covers.some(
      (box) =>
        box.max[2] > position[2] + CONTACT &&
        [0, 1].every(
          (axis) =>
            position[axis] > box.min[axis] && position[axis] < box.max[axis]
        )
    )
    return covered ? [] : [{ position, fastener }]
  })
}

/** The hole a fixture's hole is over: of the same fastener, within the play. */
export const holeUnder = (hole: BedHole, holes: readonly BedHole[]) =>
  holes.find(
    (other) =>
      other.fastener === hole.fastener &&
      Math.hypot(
        other.position[0] - hole.position[0],
        other.position[1] - hole.position[1]
      ) <= HOLE_PLAY
  ) ?? null

/** The hole a slot is over, for its screw: of the same fastener, within the play of its line. */
export function holeUnderSlot(slot: BedSlot, holes: readonly BedHole[]) {
  const [a, b] = slot.ends
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const length = dx * dx + dy * dy
  return (
    holes.find((hole) => {
      if (hole.fastener !== slot.fastener) return false
      const [x, y] = hole.position
      const t =
        length > 0
          ? Math.min(
              1,
              Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / length)
            )
          : 0
      return Math.hypot(x - (a[0] + dx * t), y - (a[1] + dy * t)) <= HOLE_PLAY
    }) ?? null
  )
}

/**
 * The step of a fixture's that the stock is under: the one whose ledge's footprint shares the
 * most with the stock's, with how far the stock's side is past its wall (`gap`; negative where
 * the stock reaches under the pad behind it). Null where none is over the stock.
 */
export function engagedStep(steps: readonly BedStep[], stock: BedBox) {
  let best: { step: BedStep; gap: number; area: number } | null = null
  for (const step of steps) {
    const { axis, facing } = step
    const across = 1 - axis
    const along =
      Math.min(Math.max(step.wall, step.ledge), stock.max[axis]) -
      Math.max(Math.min(step.wall, step.ledge), stock.min[axis])
    const wide =
      Math.min(step.span[1], stock.max[across]) -
      Math.max(step.span[0], stock.min[across])
    if (along <= CONTACT || wide <= CONTACT) continue
    const area = along * wide
    if (best && best.area >= area) continue
    const gap = facing * (sideOf(stock, step) - step.wall)
    best = { step, gap, area }
  }
  return best
}

/** Where a fixture stands and how it is turned. */
type Placement = Pick<FixtureInstance, "position" | "rotation">

/** The turns about Z a fixture is placed at. */
const TURNS = [0, 90, 180, -90] as const

/** Whether two boxes reach into each other by more than the overlap tolerance. */
const overlaps = (a: BedBox, b: BedBox) =>
  [0, 1, 2].every(
    (axis) =>
      Math.min(a.max[axis], b.max[axis]) - Math.max(a.min[axis], b.min[axis]) >
      OVERLAP_TOLERANCE
  )

/** Whether a fixture placed so would take up space something else on the plate does. */
function blocked(
  instance: FixtureInstance,
  placement: Placement,
  obstacles: readonly BedBox[]
) {
  return placedSolids({ ...instance, ...placement }, "").some((solid) =>
    obstacles.some((box) => overlaps(solid, box))
  )
}

const placed = (position: Point3, turn: number): Placement => ({
  position: position.map(toNanometre) as Point3,
  rotation: [0, 0, turn],
})

/** Where a fixture that holds the stock down was on it, to keep it there as the stock moves. */
type HeldAt = { readonly side: string; readonly offset: number }

/** The side of the stock a fixture holds it down at, and where along it; null where it does not. */
function heldAt(instance: FixtureInstance, stock: BedBox): HeldAt | null {
  const steps = placedHoldDown(instance)
  const engaged = steps ? engagedStep(steps, stock) : null
  if (!engaged) return null
  const { step } = engaged
  const across = 1 - step.axis
  const middle = (stock.min[across] + stock.max[across]) / 2
  return {
    side: sideKey(step),
    offset: (step.span[0] + step.span[1]) / 2 - middle,
  }
}

/** The sides of the stock held already: by a fixture's step on it, or a stop's arm against it. */
function heldSides(fixtures: readonly FixtureInstance[], stock: BedBox) {
  const sides = new Map<string, number>()
  const add = (key: string) => sides.set(key, (sides.get(key) ?? 0) + 1)
  for (const instance of fixtures) {
    if (!instance.enabled) continue
    const held = heldAt(instance, stock)
    if (held) add(held.side)
    const stop = placedStop(instance)
    if (!stop) continue
    const against = ([0, 1] as const).every(
      (axis) =>
        Math.abs(
          sideOf(stock, { axis, facing: stop.inside[axis] }) - stop.corner[axis]
        ) <= 1
    )
    if (!against) continue
    add(sideKey({ axis: 0, facing: stop.inside[0] }))
    add(sideKey({ axis: 1, facing: stop.inside[1] }))
  }
  return sides
}

const opposite = (key: string) =>
  key.endsWith(":1") ? key.replace(":1", ":-1") : key.replace(":-1", ":1")

/** The value nearest `value` from low to high. */
const clampTo = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value))

/**
 * Where a fixture that holds the stock down goes: a step on the stock's edge, its wall against
 * the stock's side and its ledge on the stock's top (the fixture stands as high as that needs,
 * as on a shim under its heel), its slot over one of the surface's holes. Its step is the
 * highest that is no higher than the stock; its side the one it held before, else one no other
 * clamp or stop holds, opposite one that is held; along the side, where it was, else the
 * middle; its screw as near the stock as its slot allows. Where no hole suits, it goes to the
 * middle of the side. Null where it cannot go anywhere free.
 */
function holdDownPlacement(
  setup: PlateSetup,
  instance: FixtureInstance,
  stock: BedBox,
  obstacles: readonly BedBox[],
  fixtures: readonly FixtureInstance[],
  before: HeldAt | null
): Placement | null {
  const surface = surfaceTop(setup)
  const holes = surfaceHoles(setup)
  const tall = stock.max[2] - surface
  const turns = TURNS.flatMap((turn) => {
    const trial = {
      ...instance,
      position: [0, 0, 0] as Point3,
      rotation: [0, 0, turn] as Point3,
    }
    const steps = placedHoldDown(trial)
    return steps
      ? [{ turn, steps, slot: fixtureFastenings(trial).slots.at(0) ?? null }]
      : []
  })
  const rises = turns.flatMap(({ steps }) =>
    steps.map((step) => step.ceiling - step.bottom)
  )
  if (!rises.length) return null
  const fitting = rises.filter((rise) => rise <= tall + CONTACT)
  const rise = fitting.length ? Math.max(...fitting) : Math.min(...rises)
  const held = heldSides(fixtures, stock)
  const options: { placement: Placement; score: number }[] = []
  for (const { turn, steps, slot } of turns) {
    for (const step of steps) {
      if (Math.abs(step.ceiling - step.bottom - rise) > SAME) continue
      const { axis } = step
      const across = 1 - axis
      const key = sideKey(step)
      const along = sideOf(stock, step) - step.wall
      const z = Math.max(surface, stock.max[2] - rise) - step.bottom
      // The step covers at least half of itself, or of the side where that is shorter: off the
      // middle, it may hang past the stock's corner, where its own corner would meet the stock.
      const cover =
        Math.min(
          step.span[1] - step.span[0],
          stock.max[across] - stock.min[across]
        ) / 2
      const low = stock.min[across] - step.span[1] + cover
      const high = stock.max[across] - step.span[0] - cover
      const middle = (stock.min[across] + stock.max[across]) / 2
      const spanMiddle = (step.span[0] + step.span[1]) / 2
      const offset = before?.side === key ? before.offset : 0
      const wanted = clampTo(middle + offset - spanMiddle, low, high)
      const sideScore = () => {
        if (before) return before.side === key ? 0 : 1000
        const count = held.get(key) ?? 0
        return count * 200 - (held.has(opposite(key)) ? 50 : 0)
      }
      const consider = (shift: number, hole: BedHole | null) => {
        const position: Point3 = [0, 0, z]
        position[axis] = along
        position[across] = shift
        const placement = placed(position, turn)
        if (blocked(instance, placement, obstacles)) return
        let score = sideScore() + Math.abs(shift - wanted)
        if (hole) {
          const toStock = Math.abs(hole.position[axis] - sideOf(stock, step))
          const toHeel = Math.abs(hole.position[axis] - (along + step.heel))
          score += (20 * toStock) / Math.max(toStock + toHeel, SAME)
          // A screw nearer the heel than the stock presses the bed more than the stock.
          if (toStock > toHeel) score += 300
        } else score += 500
        options.push({ placement, score })
      }
      consider(wanted, null)
      if (!slot) continue
      const [a, b] = slot.ends
      for (const hole of holes) {
        if (hole.fastener !== slot.fastener) continue
        if (Math.abs(a[axis] - b[axis]) < SAME) {
          // The slot runs along the stock's side: the hole must be on its line.
          if (Math.abs(along + a[axis] - hole.position[axis]) > HOLE_PLAY)
            continue
          const from = Math.max(
            low,
            hole.position[across] - Math.max(a[across], b[across])
          )
          const to = Math.min(
            high,
            hole.position[across] - Math.min(a[across], b[across])
          )
          if (from > to + SAME) continue
          consider(clampTo(wanted, from, to), hole)
        } else if (Math.abs(a[across] - b[across]) < SAME) {
          // The slot runs towards the stock: the clamp lines up with the hole across.
          const shift = hole.position[across] - a[across]
          if (shift < low - SAME || shift > high + SAME) continue
          const near = along + Math.min(a[axis], b[axis]) - HOLE_PLAY
          const far = along + Math.max(a[axis], b[axis]) + HOLE_PLAY
          if (hole.position[axis] < near || hole.position[axis] > far) continue
          consider(shift, hole)
        }
      }
    }
  }
  const best = options.reduce<(typeof options)[number] | null>(
    (chosen, option) =>
      !chosen || option.score < chosen.score ? option : chosen,
    null
  )
  return best?.placement ?? null
}

/** Whether a fixture holds the stock down, so plates place it on the stock as it follows it. */
export const holdsStock = (instance: FixtureInstance) =>
  placedHoldDown(instance) !== null

/**
 * A plate's stops, such as the L-bracket, which stands in the bed's lower left corner and does
 * not follow the stock: each enabled, unlocked one stood on the bed's surface when it comes
 * onto the plate, is turned on or the bed under it changes; and the stock pushed into the corner
 * of one that comes onto the plate or is turned on, or of the plate's when stock is given.
 */
function withStopsPlaced(before: Plate, plate: Plate): Plate {
  const surfaceChanged =
    surfaceKey(before.setup.fixtures) !== surfaceKey(plate.setup.fixtures)
  const surface = surfaceTop(plate.setup)
  const arrived = (instance: FixtureInstance) => {
    const previous = before.setup.fixtures.find(
      (item) => item.id === instance.id
    )
    return !previous?.enabled
  }
  const stockGiven = !before.setup.stock && plate.setup.stock !== null
  const fixtures = plate.setup.fixtures.map((instance) => {
    if (!instance.enabled || isLocked(instance)) return instance
    const stop = placedStop(instance)
    if (!stop) return instance
    if (!arrived(instance) && !surfaceChanged) return instance
    const rise = surface - stop.corner[2]
    if (Math.abs(rise) <= CONTACT) return instance
    const [x, y, z] = instance.position
    return { ...instance, position: [x, y, z + rise] as Point3 }
  })
  const pushInto = fixtures.find(
    (instance) =>
      instance.enabled &&
      !isLocked(instance) &&
      placedStop(instance) !== null &&
      (stockGiven || arrived(instance))
  )
  let setup = fixtures.some(
    (instance, index) => instance !== plate.setup.fixtures[index]
  )
    ? { ...plate.setup, fixtures }
    : plate.setup
  const stock = stockBox(setup)
  const stop = pushInto ? placedStop(pushInto) : null
  if (stock && stop) {
    const delta: Point3 = [0, 0, 0]
    for (const axis of [0, 1] as const) {
      const side = stop.inside[axis] === 1 ? stock.min : stock.max
      delta[axis] = stop.corner[axis] - side[axis]
    }
    if (delta.some((value) => Math.abs(value) > CONTACT)) {
      const moved = moveSetupItem(setup, { kind: "stock" }, delta)
      if (moved.ok) setup = moved.value
    }
  }
  return setup === plate.setup ? plate : { ...plate, setup }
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

const samePlacement = (a: Placement, b: Placement) =>
  [0, 1, 2].every(
    (axis) =>
      Math.abs(a.position[axis] - b.position[axis]) < SAME &&
      Math.abs(a.rotation[axis] - b.rotation[axis]) < SAME
  )

/**
 * Whether a fixture stands where it stood: its solids in the same place, whatever point of it
 * is its origin.
 */
function stayed(before: FixtureInstance, after: FixtureInstance) {
  const a = placedSolids(before, "")
  const b = placedSolids(after, "")
  return (
    a.length === b.length && a.every((box, index) => sameBox(box, b[index]))
  )
}

/** What a fixture placed on the stock must stay clear of: the stock, and other fixtures' solids. */
function obstaclesFor(
  fixtures: readonly FixtureInstance[],
  stock: BedBox,
  skip: ReadonlySet<string>
): BedBox[] {
  return [
    stock,
    ...fixtures.flatMap((instance) => {
      const { kind } = instance.definition
      const { model } = instance.definition
      if (skip.has(instance.id) || isBedKind(kind) || kind === "wasteboard")
        return []
      // A dowel pin stands in the holes of what is placed over it.
      if (model && fixtureModelFitsInHoles(model)) return []
      return placedSolids(instance, "")
    }),
  ]
}

/** The beds and wasteboards a plate's fixtures stand on, and where. */
const surfaceKey = (fixtures: readonly FixtureInstance[]) =>
  JSON.stringify(
    fixtures
      .filter(
        ({ enabled, definition }) =>
          enabled &&
          (isBedKind(definition.kind) || definition.kind === "wasteboard")
      )
      .map(({ id, position, rotation }) => [id, position, rotation])
  )

/**
 * A plate whose top clamps are placed on the stock (`holdDownPlacement`), after its L-brackets
 * are stood on the bed and the stock pushed into them (`withStopsPlaced`): each enabled,
 * unlocked clamp that follows the stock (`followsStock`, on unless turned off) when it comes onto
 * the plate, is turned on, starts following again, or the stock moves or changes size, or the
 * bed or wasteboard under it changes, one after another, each clear of those placed before it.
 * Moving one by hand, where the stock stays, turns its following off. A plate a command brings
 * in (`before` absent) keeps its fixtures where they are. An unchanged plate keeps its identity.
 */
export function withStockHolders(
  before: Plate | undefined,
  given: Plate
): Plate {
  if (!before) return given
  const plate = withStopsPlaced(before, given)
  const stock = stockBox(plate.setup)
  const previousStock = stockBox(before.setup)
  // A bed or wasteboard put on, taken off or moved changes what they stand on, as the stock
  // moving does.
  const stockStayed =
    sameBox(previousStock, stock) &&
    surfaceKey(before.setup.fixtures) === surfaceKey(plate.setup.fixtures)
  const previousOf = (instance: FixtureInstance) =>
    before.setup.fixtures.find((item) => item.id === instance.id)
  let fixtures = plate.setup.fixtures.map((instance) => {
    if (!holdsStock(instance)) return instance
    const previous = previousOf(instance)
    if (
      stockStayed &&
      previous &&
      previous.enabled &&
      instance.enabled &&
      previous.followsStock !== false &&
      instance.followsStock !== false &&
      !stayed(previous, instance)
    )
      return { ...instance, followsStock: false }
    return instance
  })
  const pending = stock
    ? fixtures.filter((instance) => {
        if (!holdsStock(instance)) return false
        if (!instance.enabled || isLocked(instance)) return false
        if (instance.followsStock === false) return false
        const previous = previousOf(instance)
        return (
          !previous ||
          !stockStayed ||
          !previous.enabled ||
          previous.followsStock === false
        )
      })
    : []
  if (stock && pending.length) {
    const order = pending
    const waiting = new Set(order.map((instance) => instance.id))
    for (const instance of order) {
      waiting.delete(instance.id)
      const obstacles = obstaclesFor(
        fixtures.filter((item) => item.id !== instance.id),
        stock,
        waiting
      )
      const previous = previousOf(instance)
      const heldBefore =
        previous && previousStock && previous.followsStock !== false
          ? heldAt(previous, previousStock)
          : null
      const others = fixtures.filter(
        (item) => item.id !== instance.id && !waiting.has(item.id)
      )
      const placement = holdDownPlacement(
        { ...plate.setup, fixtures },
        instance,
        stock,
        obstacles,
        others,
        heldBefore
      )
      if (!placement || samePlacement(placement, instance)) continue
      fixtures = fixtures.map((item) =>
        item.id === instance.id ? { ...item, ...placement } : item
      )
    }
  }
  const changed = fixtures.some(
    (instance, index) => instance !== plate.setup.fixtures[index]
  )
  if (changed) return { ...plate, setup: { ...plate.setup, fixtures } }
  return plate.setup === given.setup ? given : plate
}

/**
 * A screw's head, standing on the fixture it holds down: centred over the hole it goes into, its
 * underside at `bottom`, `diameter` across and `height` tall.
 */
export type ScrewHead = {
  readonly fixtureId: string
  readonly centre: readonly [number, number]
  readonly bottom: number
  readonly diameter: number
  readonly height: number
}

/**
 * The heads of the screws that hold the plate's fixtures down, where the machine's kit gives
 * their size: one in a top clamp's slot, over the hole of the bed it is screwed into, on the
 * clamp's top; one in each hole with a screw seat, on the floor of its counterbore (an L-bracket's,
 * flush with its top, and the vise's and vacuum table's); and one in each hole that presses on
 * the stock over a hole of the bed, on the stock's top, as in the thin L-bracket's notches. A slot or hole over none has no screw in it.
 */
export function screwHeads(setup: PlateSetup): ScrewHead[] {
  const sizes = kitForSetup(setup).screwHeads
  const holes = surfaceHoles(setup)
  const stock = stockBox(setup)
  const surface = surfaceTop(setup)
  // A head that presses on the stock rests on its top where the stock reaches under it, else
  // on the bed, holding nothing.
  const pressedTop = (at: readonly number[], radius: number) =>
    stock &&
    [0, 1].every(
      (axis) =>
        at[axis] + radius > stock.min[axis] + CONTACT &&
        at[axis] - radius < stock.max[axis] - CONTACT
    )
      ? stock.max[2]
      : surface
  return setup.fixtures.flatMap((instance) => {
    if (!instance.enabled) return []
    const own = fixtureFastenings(instance)
    if (!own.holes.length && !own.slots.length) return []
    const top = Math.max(
      ...placedSolids(instance, "").map((solid) => solid.max[2])
    )
    const head = (
      at: readonly number[],
      fastener: string,
      bottom: (radius: number) => number
    ): ScrewHead[] => {
      const size = sizes[fastener] as (typeof sizes)[string] | undefined
      if (!size) return []
      return [
        {
          fixtureId: instance.id,
          centre: [at[0], at[1]],
          bottom: bottom(size.diameter / 2),
          ...size,
        },
      ]
    }
    return [
      ...own.slots.flatMap((slot) => {
        const under = holeUnderSlot(slot, holes)
        return under ? head(under.position, slot.fastener, () => top) : []
      }),
      ...own.holes.flatMap((hole) => {
        const { seat } = hole
        if (seat !== undefined)
          return head(hole.position, hole.fastener, () => seat)
        if (hole.pressesStock && holeUnder(hole, holes))
          return head(hole.position, hole.fastener, (radius) =>
            pressedTop(hole.position, radius)
          )
        return []
      }),
    ]
  })
}

/** A screw head's box on the bed. */
export const screwHeadBox = (head: ScrewHead): BedBox => {
  const radius = head.diameter / 2
  return {
    min: [head.centre[0] - radius, head.centre[1] - radius, head.bottom],
    max: [
      head.centre[0] + radius,
      head.centre[1] + radius,
      head.bottom + head.height,
    ],
  }
}
