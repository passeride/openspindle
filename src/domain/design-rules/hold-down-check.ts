import type { RuleSettings } from "@/machine/contract"
import { ruleSetting } from "@/machine/contract"
import type { Area } from "../diagnostics"
import { isBedKind, namedFixtures } from "../fixtures/definitions"
import type { FixtureInstance } from "../fixtures/definitions"
import { placedSolids } from "../fixtures/solids"
import type { Plate } from "../plate/plate"
import {
  engagedStep,
  fixtureFastenings,
  holeUnder,
  holeUnderSlot,
  placedHoldDown,
  placedStop,
  sideName,
  sideOf,
  surfaceHoles,
  surfaceTop,
} from "../plate/stock-holders"
import type { BedStep } from "../plate/stock-holders"
import { CONTACT, stockBox } from "../plate/workholding"
import type { BedBox } from "../plate/workholding"
import type { Point3 } from "../primitives"
import { toMicrometre } from "../primitives"
import type { StageRule } from "../rules/stages"
import {
  clampHeel,
  clampLever,
  clampOnStock,
  clampsBolted,
  stockClampedSides,
  stockInBracket,
} from "./setup-rules"
import type { WorkholdingFinding } from "./workholding-check"

const mm = (value: number) => toMicrometre(value).toLocaleString("en-US")

const area = (min: Point3, max: Point3): Area => ({ kind: "area", min, max })

/** The box that holds the points. */
const around = (points: readonly Point3[]): Area =>
  area(
    [0, 1, 2].map((axis) =>
      Math.min(...points.map((point) => point[axis]))
    ) as unknown as Point3,
    [0, 1, 2].map((axis) =>
      Math.max(...points.map((point) => point[axis]))
    ) as unknown as Point3
  )

/** A fixture's extent where it stands. */
function extent(instance: FixtureInstance): Area {
  const solids = placedSolids(instance, "")
  return around(solids.flatMap((solid) => [solid.min, solid.max]))
}

const finding = (
  rule: StageRule<"move">,
  message: string,
  suggestion: string,
  place: Area
): WorkholdingFinding => ({ rule, message, suggestion, place, lines: [] })

const PLACE_IT =
  "turn on its Close on stock, or move it in the 3D view, where it snaps to the bed's holes and the stock's edges"

/** Fixtures that hold the stock down or stop it whose slot or holes are not over the bed's. */
function boltedFindings(plate: Plate): WorkholdingFinding[] {
  const holes = surfaceHoles(plate.setup)
  return namedFixtures(plate.setup.fixtures).flatMap(({ instance, name }) => {
    if (!instance.enabled || isBedKind(instance.definition.kind)) return []
    if (!placedHoldDown(instance) && !placedStop(instance)) return []
    const own = fixtureFastenings(instance)
    const slot = own.slots.at(0)
    if (slot) {
      if (holeUnderSlot(slot, holes)) return []
      return [
        finding(
          clampsBolted,
          `${name}'s slot is over none of the bed's holes for its screw.`,
          `Move ${name} so its slot is over a hole: ${PLACE_IT}.`,
          around(slot.ends)
        ),
      ]
    }
    const need = Math.min(2, own.holes.length)
    const fits = own.holes.filter((hole) => holeUnder(hole, holes)).length
    if (fits >= need) return []
    return [
      finding(
        clampsBolted,
        `${fits} of ${name}'s ${own.holes.length} holes are over the bed's holes; at least ${need} must be, to screw and pin it down.`,
        `Move ${name} so its holes are over the bed's: ${PLACE_IT}.`,
        extent(instance)
      ),
    ]
  })
}

/** Where a step's ledge is on the bed. */
function ledgeArea(step: BedStep, top: number): Area {
  const min: Point3 = [0, 0, step.ceiling]
  const max: Point3 = [0, 0, top]
  min[step.axis] = Math.min(step.wall, step.ledge)
  max[step.axis] = Math.max(step.wall, step.ledge)
  min[1 - step.axis] = step.span[0]
  max[1 - step.axis] = step.span[1]
  return area(min, max)
}

type Engaged = {
  readonly instance: FixtureInstance
  readonly name: string
  readonly step: BedStep
  readonly gap: number
}

/** How a step on the stock's edge rests on it: against its side, on its top. */
function restFindings(
  { name, step, gap }: Engaged,
  stock: BedBox
): WorkholdingFinding[] {
  const findings: WorkholdingFinding[] = []
  const top = stock.max[2]
  const width = Math.abs(step.ledge - step.wall)
  const stepName = step.name.charAt(0).toLowerCase() + step.name.slice(1)
  if (gap > CONTACT)
    findings.push(
      finding(
        clampOnStock,
        `${name}'s ${stepName} holds ${mm(Math.max(0, width - gap))} mm of the stock's edge: its wall is ${mm(gap)} mm short of the stock.`,
        `Move ${name} ${mm(gap)} mm towards the stock, its step's wall against the stock's side.`,
        ledgeArea(step, top)
      )
    )
  if (gap < -CONTACT)
    findings.push(
      finding(
        clampOnStock,
        `The stock reaches ${mm(-gap)} mm under ${name}'s pad, past its ${stepName}.`,
        `Move ${name} ${mm(-gap)} mm away from the stock, its step's wall against the stock's side.`,
        ledgeArea(step, top)
      )
    )
  const above = step.ceiling - top
  if (above > CONTACT)
    findings.push(
      finding(
        clampOnStock,
        `${name}'s ${stepName} is ${mm(above)} mm above the stock's top, so it does not press on it.`,
        `Use a step no higher than the stock (${mm(top - step.bottom)} mm above what the clamp stands on), or hold stock this thin another way.`,
        ledgeArea(step, step.ceiling)
      )
    )
  if (above < -CONTACT)
    findings.push(
      finding(
        clampOnStock,
        `${name}'s ${stepName} is ${mm(-above)} mm below the stock's top, inside the stock.`,
        `Stand ${name} on the stock: ${PLACE_IT}.`,
        ledgeArea(step, top)
      )
    )
  return findings
}

/** How high a clamp stands above what is under its heel: the surface, or a shim such as a parallel. */
function heelFindings(
  plate: Plate,
  engaged: Engaged,
  limit: number
): WorkholdingFinding[] {
  const { instance, name, step } = engaged
  const { axis } = step
  const across = 1 - axis
  // The last few millimetres of its underside, at its heel.
  const reach = Math.min(5, Math.abs(step.wall - step.heel))
  const from = Math.min(step.heel, step.heel + step.facing * reach)
  const to = Math.max(step.heel, step.heel + step.facing * reach)
  const support = plate.setup.fixtures.reduce((height, other) => {
    if (other.id === instance.id) return height
    return placedSolids(other, "").reduce((best, solid) => {
      const under =
        solid.min[axis] < to &&
        solid.max[axis] > from &&
        solid.min[across] < step.span[1] &&
        solid.max[across] > step.span[0] &&
        solid.max[2] <= step.bottom + CONTACT
      return under ? Math.max(best, solid.max[2]) : best
    }, height)
  }, surfaceTop(plate.setup))
  const rise = step.bottom - support
  if (rise <= limit + CONTACT) return []
  const min: Point3 = [0, 0, support]
  const max: Point3 = [0, 0, step.bottom]
  min[axis] = from
  max[axis] = to
  min[across] = step.span[0]
  max[across] = step.span[1]
  return [
    finding(
      clampHeel,
      `${name} stands ${mm(rise)} mm above what is under its heel, so it tips on the stock's edge.`,
      `Put a ${mm(rise)} mm shim, such as parallels, under ${name}'s heel, or hold stock this tall in the vise.`,
      area(min, max)
    ),
  ]
}

/** Whether a clamp's screw is nearer its heel than the stock. */
function leverFindings(
  plate: Plate,
  { instance, name, step }: Engaged,
  stock: BedBox
): WorkholdingFinding[] {
  const slot = fixtureFastenings(instance).slots.at(0)
  const hole = slot ? holeUnderSlot(slot, surfaceHoles(plate.setup)) : null
  if (!hole) return []
  const at = hole.position[step.axis]
  const toStock = Math.abs(at - sideOf(stock, step))
  const toHeel = Math.abs(at - step.heel)
  if (toStock <= toHeel + CONTACT) return []
  return [
    finding(
      clampLever,
      `${name}'s screw is ${mm(toStock)} mm from the stock and ${mm(toHeel)} mm from its heel, so most of its force presses on the bed.`,
      `Move ${name} so its screw is in a hole nearer the stock, or turn it to use its other end.`,
      around([
        hole.position,
        [hole.position[0], hole.position[1], step.ceiling],
      ])
    ),
  ]
}

/** Stock held down by top clamps: two at least, on two sides. */
function sidesFindings(
  engaged: readonly Engaged[],
  clamps: number,
  stock: BedBox
): WorkholdingFinding[] {
  if (!clamps) return []
  const sides = new Map(
    engaged.map(({ step }) => [`${step.axis}:${step.facing}`, step] as const)
  )
  if (engaged.length >= 2 && sides.size >= 2) return []
  const top: Point3 = [stock.max[0], stock.max[1], stock.max[2]]
  const place = area([stock.min[0], stock.min[1], stock.max[2]], top)
  if (!engaged.length)
    return [
      finding(
        stockClampedSides,
        "No top clamp holds the stock down.",
        "Put at least two top clamps on the stock's edges, on different sides.",
        place
      ),
    ]
  const [only] = [...sides.values()]
  const message =
    engaged.length === 1
      ? `One top clamp holds the stock down, on its ${sideName(only)} side.`
      : `${engaged.length} top clamps hold the stock down, all on its ${sideName(only)} side.`
  return [
    finding(
      stockClampedSides,
      message,
      "Add a top clamp on another side of the stock, best the opposite one.",
      place
    ),
  ]
}

/** Stock pushed into each L-bracket's corner, against both arms. */
function bracketFindings(plate: Plate, stock: BedBox): WorkholdingFinding[] {
  return namedFixtures(plate.setup.fixtures).flatMap(({ instance, name }) => {
    if (!instance.enabled) return []
    const stop = placedStop(instance)
    if (!stop) return []
    const { corner, inside, top } = stop
    const gaps = ([0, 1] as const).map(
      (axis) =>
        inside[axis] *
        (sideOf(stock, { axis, facing: inside[axis] }) - corner[axis])
    )
    const level =
      stock.min[2] < top - CONTACT && stock.max[2] > corner[2] + CONTACT
    if (level && gaps.every((gap) => Math.abs(gap) <= CONTACT)) return []
    const target: Point3 = [
      sideOf(stock, { axis: 0, facing: inside[0] }),
      sideOf(stock, { axis: 1, facing: inside[1] }),
      stock.min[2],
    ]
    const message = level
      ? `The stock's corner is ${mm(gaps[0])} mm in X and ${mm(gaps[1])} mm in Y from ${name}'s inner corner.`
      : `The stock stands clear of ${name}'s arms, which reach from Z ${mm(corner[2])} to ${mm(top)}.`
    return [
      finding(
        stockInBracket,
        message,
        `Push the stock into ${name}'s corner: place it on ${name}'s Inner corner point (Stock, Place on fixture point).`,
        around([corner, [corner[0], corner[1], top], target])
      ),
    ]
  })
}

/**
 * How the plate's stock is held down by top clamps and lined up by L-brackets, against the rules
 * that are not ignored: their slots and holes are over the bed's holes; each clamp's step rests
 * on the stock's edge, its heel is supported, and its screw is nearer the stock than its heel;
 * the clamps hold two sides; and the stock is in each bracket's corner.
 */
export function holdDownFindings(
  plate: Plate,
  settings: RuleSettings
): WorkholdingFinding[] {
  const checks = (rule: StageRule<"move">) =>
    ruleSetting(rule, settings).severity !== "ignore"
  const findings = checks(clampsBolted) ? boltedFindings(plate) : []
  const stock = stockBox(plate.setup)
  if (!stock) return findings
  if (checks(stockInBracket)) findings.push(...bracketFindings(plate, stock))
  const clamps = namedFixtures(plate.setup.fixtures).flatMap(
    ({ instance, name }) => {
      if (!instance.enabled) return []
      const steps = placedHoldDown(instance)
      return steps ? [{ instance, name, steps }] : []
    }
  )
  const engaged: Engaged[] = []
  for (const { instance, name, steps } of clamps) {
    const on = engagedStep(steps, stock)
    if (!on) {
      if (checks(clampOnStock))
        findings.push(
          finding(
            clampOnStock,
            `${name} does not reach the stock.`,
            `Put ${name}'s step on the stock's edge: ${PLACE_IT}.`,
            extent(instance)
          )
        )
      continue
    }
    const held = { instance, name, step: on.step, gap: on.gap }
    engaged.push(held)
    if (checks(clampOnStock)) findings.push(...restFindings(held, stock))
    if (checks(clampHeel))
      findings.push(
        ...heelFindings(plate, held, ruleSetting(clampHeel, settings).limit)
      )
    if (checks(clampLever)) findings.push(...leverFindings(plate, held, stock))
  }
  if (checks(stockClampedSides))
    findings.push(...sidesFindings(engaged, clamps.length, stock))
  return findings
}
