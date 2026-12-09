import type { RuleSettings } from "@/machine/contract"
import { ruleSetting } from "@/machine/contract"
import type { GCodeSegment } from "@/domain/nc/gcode"
import type { Area } from "../diagnostics"
import { kitForSetup } from "../fixtures/catalog"
import { holdDownFindings } from "./hold-down-check"
import { namedFixtures } from "../fixtures/definitions"
import { placedSolids } from "../fixtures/solids"
import { screwHeadBox, screwHeads } from "../plate/stock-holders"
import type { Plate } from "../plate/plate"
import {
  CONTACT,
  clampGap,
  clampsStock,
  contactFace,
  plateClamps,
  plateRotaryAxis,
  stockBox,
} from "../plate/workholding"
import type { BedBox, BedClamp, BedFace } from "../plate/workholding"
import type { Point3 } from "../primitives"
import { toMicrometre } from "../primitives"
import { ruleParameters } from "../rules/settings"
import type { StageRule } from "../rules/stages"
import {
  cutAboveJaws,
  gripDepth,
  jawsTouchStock,
  movesClearFixtures,
  rotaryAxisPresent,
  stockCentred,
  stockSupported,
  stockSwingsClear,
} from "./setup-rules"

/** A way the plate's stock is held that breaks one of the workholding rules. */
export type WorkholdingFinding = {
  readonly rule: StageRule<"move">
  readonly message: string
  readonly suggestion: string
  readonly place: Area
  /** The program's lines that break it, for the rules about moves; none for the others. */
  readonly lines: readonly number[]
}

/** The program's moves on the bed, with each tool's radius. */
export type PlacedMoves = {
  readonly segments: readonly GCodeSegment[]
  /** Where the program's work origin is on the bed: its moves' coordinates are from it. */
  readonly origin: Point3
  readonly radius: (tool: number) => number
  /**
   * Where a tool's shank is wider than its cutting end: how far above its tip the shank starts,
   * and its radius; null where it is not, or the tool does not say.
   */
  readonly shank?: (
    tool: number
  ) => { readonly from: number; readonly radius: number } | null
}

const mm = (value: number) => toMicrometre(value).toLocaleString("en-US")

const area = (min: Point3, max: Point3): Area => ({ kind: "area", min, max })

/** Footprints that share more than a touch. */
const footprintsMeet = (a: BedBox, b: BedBox) =>
  [0, 1].every(
    (axis) =>
      a.min[axis] < b.max[axis] - CONTACT && b.min[axis] < a.max[axis] - CONTACT
  )

/** A face's extent across its clamp's axis, low to high. */
function faceSpan(face: BedFace, across: number): [number, number] {
  const ends = [face.foot[across], face.head[across]]
  return [Math.min(...ends), Math.max(...ends)]
}

/** A face's bottom and top. */
const faceHeight = (face: BedFace): [number, number] => [
  Math.min(face.foot[2], face.head[2]),
  Math.max(face.foot[2], face.head[2]),
]

/** The top of a clamp's faces: its jaw's top. */
const clampTop = (clamp: BedClamp) =>
  Math.max(...clamp.faces.map((face) => faceHeight(face)[1]))

/**
 * The part of a straight move inside a box, as fractions of the way along it (Liang–Barsky);
 * null if it stays out.
 */
function clip(
  start: Point3,
  end: Point3,
  min: readonly number[],
  max: readonly number[]
): [number, number] | null {
  let from = 0
  let to = 1
  for (let axis = 0; axis < 3; axis++) {
    const delta = end[axis] - start[axis]
    if (Math.abs(delta) < 1e-12) {
      if (start[axis] < min[axis] || start[axis] > max[axis]) return null
      continue
    }
    const a = (min[axis] - start[axis]) / delta
    const b = (max[axis] - start[axis]) / delta
    from = Math.max(from, Math.min(a, b))
    to = Math.min(to, Math.max(a, b))
    if (from > to) return null
  }
  return [from, to]
}

/** The point a fraction of the way along a move. */
const along = (start: Point3, end: Point3, t: number): Point3 =>
  start.map((value, axis) => value + (end[axis] - value) * t) as Point3

/** A move of the program's own that the tool cuts or travels by, not a probe's or the firmware's. */
const ownMove = (segment: GCodeSegment) =>
  !segment.probing && !segment.routine && !segment.machine

/** A move that cuts: a feed move with the spindle on. */
const cuts = (segment: GCodeSegment) =>
  ownMove(segment) && !segment.rapid && segment.spindle !== 0

/** Each move on the bed, with the tool's radius. */
function bedMoves({ segments, origin, radius, shank }: PlacedMoves) {
  const toBed = (point: Point3) =>
    point.map((value, axis) => value + origin[axis]) as Point3
  return segments.map((segment) => ({
    segment,
    start: toBed(segment.start),
    end: toBed(segment.end),
    radius: radius(segment.tool),
    shank: shank?.(segment.tool) ?? null,
  }))
}

/** Whether the stock rests on a fixture's top or the machine's table, or a rotary module holds it. */
function supportFinding(plate: Plate, stock: BedBox): WorkholdingFinding[] {
  const { fixtures } = plate.setup
  const bottom = stock.min[2]
  if (Math.abs(bottom - kitForSetup(plate.setup).tableTop) <= CONTACT) return []
  const supported = namedFixtures(fixtures).some(({ instance, name }) =>
    placedSolids(instance, name).some((solid) =>
      instance.definition.kind === "rotary"
        ? footprintsMeet(solid, stock)
        : Math.abs(solid.max[2] - bottom) <= CONTACT &&
          footprintsMeet(solid, stock)
    )
  )
  if (supported) return []
  return [
    {
      rule: stockSupported,
      message: `The stock's underside, at Z ${mm(bottom)}, rests on nothing.`,
      suggestion:
        "Place it on a fixture point (Stock, Place on fixture point), on the bed or on parallels.",
      place: area(stock.min, [stock.max[0], stock.max[1], bottom]),
      lines: [],
    },
  ]
}

/** Where a clamp's face and the stock's side it faces are apart, across the stock. */
function gapArea(clamp: BedClamp, stock: BedBox, gap: number): Area {
  const { axis } = clamp
  const face = contactFace(clamp, stock).foot[axis]
  const min = [...stock.min] as Point3
  const max = [...stock.max] as Point3
  min[axis] = clamp.facing > 0 ? face : face - gap
  max[axis] = clamp.facing > 0 ? face + gap : face
  return area(min, max)
}

type Engaged = { readonly name: string; readonly clamp: BedClamp }

/** How to bring a clamp the stock does not touch onto it. */
function touchAdvice(name: string, clamp: BedClamp) {
  if (clamp.closes)
    return `Close ${name} on the stock: turn on its Close on stock.`
  if (clamp.holds === "end")
    return `Seat the stock's end in ${name}: place it on a jaw seat (Stock, Place on fixture point).`
  return `Move the stock against ${name}.`
}

/** How far a clamp's jaws hold the stock along the axis from the seat it meets; 0 for a centre. */
function endGrip(clamp: BedClamp, stock: BedBox) {
  const face = contactFace(clamp, stock)
  const { axis, facing } = clamp
  const seat = face.foot[axis]
  const reach = seat + facing * (face.depth ?? 0)
  const [low, high] = [Math.min(seat, reach), Math.max(seat, reach)]
  return {
    from: low,
    grip: Math.max(
      0,
      Math.min(high, stock.max[axis]) - Math.max(low, stock.min[axis])
    ),
  }
}

/** Each clamp the stock stands in front of touches it, and one faces each of its sides. */
function touchFindings(
  engaged: readonly Engaged[],
  stock: BedBox
): WorkholdingFinding[] {
  const findings: WorkholdingFinding[] = engaged.flatMap(({ name, clamp }) => {
    const gap = clampGap(clamp, stock)
    if (gap <= CONTACT) return []
    return [
      {
        rule: jawsTouchStock,
        message: `${name} is ${mm(gap)} mm from the stock${clamp.holds === "end" ? "'s end" : ""}.`,
        suggestion: touchAdvice(name, clamp),
        place: gapArea(clamp, stock, gap),
        lines: [],
      },
    ]
  })
  // A chuck holds the stock by itself; a vise's jaws hold it between them.
  const sides = engaged.filter(({ clamp }) => clamp.holds === "sides")
  const first = sides.at(0)
  const opposed = sides.some(
    ({ clamp }) =>
      clamp.axis === first?.clamp.axis && clamp.facing !== first.clamp.facing
  )
  if (first && !opposed) {
    const { axis, facing } = first.clamp
    const min = [...stock.min] as Point3
    const max = [...stock.max] as Point3
    if (facing > 0) min[axis] = stock.max[axis]
    else max[axis] = stock.min[axis]
    findings.push({
      rule: jawsTouchStock,
      message: `Nothing holds the stock's side opposite ${first.name}.`,
      suggestion:
        "Add the vise's movable jaw, or another clamp, on the stock's other side.",
      place: area(min, max),
      lines: [],
    })
  }
  return findings
}

/** How much of the stock the clamps hold, against the rule's depth and share. */
function gripFindings(
  engaged: readonly Engaged[],
  stock: BedBox,
  settings: RuleSettings
): WorkholdingFinding[] {
  const { depth, share } = ruleParameters(gripDepth, settings[gripDepth.id])
  return [
    ...sideGripFindings(
      engaged.filter(({ clamp }) => clamp.holds === "sides"),
      stock,
      depth,
      share
    ),
    ...endGripFindings(
      engaged.filter(
        ({ clamp }) =>
          clamp.holds === "end" && (contactFace(clamp, stock).depth ?? 0) > 0
      ),
      stock,
      depth
    ),
  ]
}

/** A chuck's jaws hold at least the rule's depth of the stock's end along the axis. */
function endGripFindings(
  engaged: readonly Engaged[],
  stock: BedBox,
  depth: number
): WorkholdingFinding[] {
  return engaged.flatMap(({ name, clamp }) => {
    const { from, grip } = endGrip(clamp, stock)
    if (grip >= depth - CONTACT) return []
    const { axis } = clamp
    const min = [...stock.min] as Point3
    const max = [...stock.max] as Point3
    min[axis] = from
    max[axis] = from + Math.max(grip, CONTACT)
    return [
      {
        rule: gripDepth,
        message: `${name} holds ${mm(grip)} mm of the stock's end in its jaws; it should hold at least ${mm(depth)} mm.`,
        suggestion:
          "Seat the stock's end deeper in the jaws, on a step that holds more of it, or with the jaws as they ship.",
        place: area(min, max),
        lines: [],
      },
    ]
  })
}

/** A vise's jaws hold at least the rule's depth and share of the stock's height. */
function sideGripFindings(
  engaged: readonly Engaged[],
  stock: BedBox,
  depth: number,
  share: number
): WorkholdingFinding[] {
  if (!engaged.length) return []
  const height = stock.max[2] - stock.min[2]
  const need = Math.max(depth, (height * share) / 100)
  const grips = engaged.map(({ name, clamp }) => {
    const [bottom, top] = faceHeight(contactFace(clamp, stock))
    const from = Math.max(stock.min[2], bottom)
    return {
      name,
      from,
      grip: Math.max(0, Math.min(stock.max[2], top) - from),
    }
  })
  const least = grips.reduce((worst, grip) =>
    grip.grip < worst.grip ? grip : worst
  )
  if (least.grip >= need - CONTACT) return []
  return [
    {
      rule: gripDepth,
      message: `${least.name} holds ${mm(least.grip)} mm of the stock's ${mm(height)} mm height; it should hold at least ${mm(need)} mm.`,
      suggestion:
        "Stand the stock lower in the jaws (on lower parallels, or on the jaws' floor rather than their step).",
      place: area(
        [stock.min[0], stock.min[1], least.from],
        [stock.max[0], stock.max[1], least.from + least.grip]
      ),
      lines: [],
    },
  ]
}

/** The stock's middle against the jaws' middle, along their width. */
function centredFindings(
  engaged: readonly Engaged[],
  stock: BedBox,
  settings: RuleSettings
): WorkholdingFinding[] {
  const sides = engaged.filter(({ clamp }) => clamp.holds === "sides")
  const ends = engaged.filter(({ clamp }) => clamp.holds === "end")
  return [
    ...(sides.length ? sideCentredFindings(sides, stock, settings) : []),
    ...axisFindings(ends, stock),
  ]
}

/** How far stock held by its end may be off the rotation axis, mm: placed on a seat, it is on it. */
const AXIS_TOLERANCE = 0.1

/** Stock held by its end is centred on the rotation axis. */
function axisFindings(
  engaged: readonly Engaged[],
  stock: BedBox
): WorkholdingFinding[] {
  const first = engaged.at(0)
  if (!first) return []
  const { axis } = first.clamp
  const point = contactFace(first.clamp, stock).foot
  const middle = stock.min.map(
    (value, index) => (value + stock.max[index]) / 2
  ) as Point3
  const off = Math.hypot(
    ...[0, 1, 2]
      .filter((index) => index !== axis)
      .map((index) => middle[index] - point[index])
  )
  if (off <= AXIS_TOLERANCE) return []
  const min = [...middle] as Point3
  const max = [...middle] as Point3
  for (let index = 0; index < 3; index++) {
    if (index === axis) continue
    min[index] = Math.min(middle[index], point[index])
    max[index] = Math.max(middle[index], point[index])
  }
  min[axis] = stock.min[axis]
  max[axis] = stock.max[axis]
  return [
    {
      rule: stockCentred,
      message: `The stock's middle is ${mm(off)} mm off ${first.name}'s rotation axis.`,
      suggestion:
        "Place the stock on a jaw seat (Stock, Place on fixture point), which centres its end on the axis.",
      place: area(min, max),
      lines: [],
    },
  ]
}

/** The stock's middle against a vise's jaws' middle, along their width. */
function sideCentredFindings(
  engaged: readonly Engaged[],
  stock: BedBox,
  settings: RuleSettings
): WorkholdingFinding[] {
  const { limit } = ruleSetting(stockCentred, settings)
  const across = 1 - engaged[0].clamp.axis
  const middles = engaged.map(({ clamp }) => {
    const [low, high] = faceSpan(contactFace(clamp, stock), across)
    return (low + high) / 2
  })
  const jaws = middles.reduce((sum, value) => sum + value, 0) / middles.length
  const middle = (stock.min[across] + stock.max[across]) / 2
  const off = Math.abs(middle - jaws)
  if (off <= limit + CONTACT) return []
  const min = [...stock.min] as Point3
  const max = [...stock.max] as Point3
  min[across] = Math.min(middle, jaws)
  max[across] = Math.max(middle, jaws)
  min[2] = stock.max[2]
  return [
    {
      rule: stockCentred,
      message: `The stock's middle is ${mm(off)} mm from the jaws' middle.`,
      suggestion: `Move the stock ${mm(off)} mm ${middle > jaws ? "back towards" : "over to"} the jaws' middle.`,
      place: area(min, max),
      lines: [],
    },
  ]
}

/**
 * Cuts where the tool reaches the stock's side against a clamp, lower than its top and the
 * rule's limit: one finding for each clamp.
 */
function jawClearanceFindings(
  engaged: readonly Engaged[],
  stock: BedBox,
  moves: ReturnType<typeof bedMoves>,
  settings: RuleSettings
): WorkholdingFinding[] {
  const { limit } = ruleSetting(cutAboveJaws, settings)
  return engaged.flatMap(({ name, clamp }) => {
    if (clamp.holds === "end") return []
    const { axis, facing } = clamp
    const across = 1 - axis
    const face = contactFace(clamp, stock)
    const plane = face.foot[axis]
    const [low, high] = faceSpan(face, across)
    const top = clampTop(clamp)
    const lines = new Set<number>()
    let lowest = Infinity
    for (const { segment, start, end, radius } of moves) {
      if (!cuts(segment)) continue
      const reach = radius + limit
      const min = [0, 0, -Infinity]
      const max = [0, 0, top + limit - CONTACT]
      min[axis] = facing > 0 ? -Infinity : plane - reach
      max[axis] = facing > 0 ? plane + reach : Infinity
      min[across] = low - radius
      max[across] = high + radius
      const part = clip(start, end, min, max)
      if (!part) continue
      lines.add(segment.line)
      lowest = Math.min(
        lowest,
        along(start, end, part[0])[2],
        along(start, end, part[1])[2]
      )
    }
    if (!lines.size) return []
    const sorted = [...lines].sort((a, b) => a - b)
    const min = [...stock.min] as Point3
    const max = [...stock.max] as Point3
    min[axis] = facing > 0 ? plane : plane - limit
    max[axis] = facing > 0 ? plane + limit : plane
    min[2] = Math.max(stock.min[2], lowest)
    max[2] = top
    return [
      {
        rule: cutAboveJaws,
        message: `Line ${sorted[0]} cuts at Z ${mm(lowest)} beside ${name}, whose top is at Z ${mm(top)}.`,
        suggestion: `Stand the stock at least ${mm(top + limit - lowest)} mm higher (on parallels), or cut less deep at its side against ${name}.`,
        place: area(min, max),
        lines: sorted,
      },
    ]
  })
}

/**
 * Whether a move takes a tool into a solid: its cutting end, a cylinder of its radius from its
 * tip up, or its shank, a wider cylinder from where it starts above the tip.
 */
function movesInto(
  { start, end, radius, shank }: ReturnType<typeof bedMoves>[number],
  solid: BedBox
) {
  const parts = [{ reach: radius, from: 0 }]
  if (shank) parts.push({ reach: shank.radius, from: shank.from })
  return parts.some(({ reach, from }) => {
    const out = reach - CONTACT
    const min = [solid.min[0] - out, solid.min[1] - out, -Infinity]
    const max = [
      solid.max[0] + out,
      solid.max[1] + out,
      solid.max[2] - from - CONTACT,
    ]
    return clip(start, end, min, max) !== null
  })
}

/** Moves that take the tool into a fixture other than the bed or a wasteboard: one finding each. */
function collisionFindings(
  plate: Plate,
  moves: ReturnType<typeof bedMoves>
): WorkholdingFinding[] {
  const heads = screwHeads(plate.setup)
  return namedFixtures(plate.setup.fixtures).flatMap(({ instance, name }) => {
    const { kind } = instance.definition
    if (kind === "bed" || kind === "wasteboard") return []
    // The heads of the screws it is held down with stand above it.
    const solids = [
      ...placedSolids(instance, name),
      ...heads
        .filter((head) => head.fixtureId === instance.id)
        .map((head) => ({ name: `${name}'s screw`, ...screwHeadBox(head) })),
    ]
    const lines = new Set<number>()
    let hit: (typeof solids)[number] | null = null
    for (const move of moves) {
      const { segment } = move
      if (!ownMove(segment)) continue
      for (const solid of solids) {
        if (!movesInto(move, solid)) continue
        lines.add(segment.line)
        hit ??= solid
        break
      }
    }
    if (!hit) return []
    const sorted = [...lines].sort((a, b) => a - b)
    return [
      {
        rule: movesClearFixtures,
        message: `Line ${sorted[0]} moves the tool into ${hit.name}.`,
        suggestion: `Keep the toolpath clear of ${name}, or move ${name}.`,
        place: area(hit.min, hit.max),
        lines: sorted,
      },
    ]
  })
}

/** The distance from a point to a rectangle, in Y and Z. */
function distanceYZ(y: number, z: number, min: Point3, max: Point3) {
  const dy = Math.max(min[1] - y, 0, y - max[1])
  const dz = Math.max(min[2] - z, 0, z - max[2])
  return Math.hypot(dy, dz)
}

/**
 * Whether the stock, held on a 4th axis, clears what stays still as it turns: the circle its
 * furthest edge sweeps along its length, against every solid there but those around the axis,
 * which turn with it (the chuck) or hold it on the axis (the tailstock's centre).
 */
function swingFindings(plate: Plate, stock: BedBox): WorkholdingFinding[] {
  const axis = plateRotaryAxis(plate.setup.fixtures)
  if (!axis?.along) return []
  const held = plateClamps(plate.setup.fixtures).some(
    ({ clamp }) =>
      clamp.holds === "end" && !clamp.closes && clampsStock(clamp, stock)
  )
  if (!held) return []
  const swing = Math.max(
    ...[stock.min[1], stock.max[1]].flatMap((y) =>
      [stock.min[2], stock.max[2]].map((z) =>
        Math.hypot(y - axis.y, z - axis.z)
      )
    )
  )
  return namedFixtures(plate.setup.fixtures).flatMap(({ instance, name }) => {
    if (!instance.enabled) return []
    let closest: { distance: number; min: Point3; max: Point3 } | null = null
    for (const solid of placedSolids(instance, name)) {
      if (solid.max[0] <= stock.min[0] + CONTACT) continue
      if (solid.min[0] >= stock.max[0] - CONTACT) continue
      const distance = distanceYZ(axis.y, axis.z, solid.min, solid.max)
      if (distance === 0 || distance >= swing - CONTACT) continue
      if (!closest || distance < closest.distance)
        closest = { distance, min: solid.min, max: solid.max }
    }
    if (!closest) return []
    return [
      {
        rule: stockSwingsClear,
        message: `The stock's edge is ${mm(swing)} mm from the rotation axis, so it hits ${name}, ${mm(closest.distance)} mm from it, as it turns.`,
        suggestion: `Use stock that reaches less than ${mm(closest.distance)} mm from the axis, or move ${name}.`,
        place: area(
          [stock.min[0], axis.y - swing, axis.z - swing],
          [stock.max[0], axis.y + swing, axis.z + swing]
        ),
        lines: [],
      },
    ]
  })
}

/** A program that turns the rotary axis without a 4th axis along X on the plate. */
function rotaryFindings(
  plate: Plate,
  segments: readonly GCodeSegment[]
): WorkholdingFinding[] {
  const lines = [
    ...new Set(
      segments.filter((segment) => segment.a !== undefined).map((s) => s.line)
    ),
  ]
  if (!lines.length) return []
  const axis = plateRotaryAxis(plate.setup.fixtures)
  if (axis?.along) return []
  const message = axis
    ? `Line ${lines[0]} turns the rotary axis (A), but ${axis.name} is turned so its axis does not run along X.`
    : `Line ${lines[0]} turns the rotary axis (A), but the plate has no 4th axis.`
  return [
    {
      rule: rotaryAxisPresent,
      message,
      suggestion: axis
        ? `Turn ${axis.name} so its axis runs along X.`
        : "Add the 4th axis module, or export the program without A moves.",
      place: area([0, 0, 0], [0, 0, 0]),
      lines,
    },
  ]
}

/**
 * How the plate's stock is held, against the workholding rules that are not ignored: it rests on
 * something; where it stands between clamps, such as a vise's jaws, they touch it from both
 * sides, hold enough of its height, have it centred, and cuts at its sides stay above them; top
 * clamps and L-brackets hold it as `holdDownFindings` checks; and no move takes the tool, its
 * cutting end or its shank, into a fixture. `moves` null: the plate has no program.
 */
export function workholdingFindings(
  plate: Plate,
  settings: RuleSettings,
  moves: PlacedMoves | null
): WorkholdingFinding[] {
  const checks = (rule: StageRule<"move">) =>
    ruleSetting(rule, settings).severity !== "ignore"
  const placed = moves ? bedMoves(moves) : []
  const findings: WorkholdingFinding[] = checks(movesClearFixtures)
    ? collisionFindings(plate, placed)
    : []
  if (moves && checks(rotaryAxisPresent))
    findings.push(...rotaryFindings(plate, moves.segments))
  findings.push(...holdDownFindings(plate, settings))
  const stock = stockBox(plate.setup)
  if (!stock) return findings
  if (checks(stockSupported)) findings.push(...supportFinding(plate, stock))
  if (checks(stockSwingsClear)) findings.push(...swingFindings(plate, stock))
  const engaged = plateClamps(plate.setup.fixtures).filter(({ clamp }) =>
    clampsStock(clamp, stock)
  )
  if (!engaged.length) return findings
  if (checks(jawsTouchStock)) findings.push(...touchFindings(engaged, stock))
  if (checks(gripDepth))
    findings.push(...gripFindings(engaged, stock, settings))
  if (checks(stockCentred))
    findings.push(...centredFindings(engaged, stock, settings))
  if (checks(cutAboveJaws))
    findings.push(...jawClearanceFindings(engaged, stock, placed, settings))
  return findings
}
