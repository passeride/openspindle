import { readNcBlock, ruleSetting, runRules } from "@/machine/contract"
import type { RuleSettings } from "@/machine/contract"
import { parseGCode } from "@/domain/nc/gcode"
import { inStockFrame, turnsRotary } from "@/domain/nc/rotary"
import type { RotaryAxis } from "@/domain/nc/rotary"
import { workRotaryAxis } from "@/domain/plate/workholding"
import { firmwareSetup } from "../firmware/firmware-setup"
import type { GCodeSegment, Point3 } from "@/domain/nc/gcode"
import { linesText, programLines } from "@/domain/nc/program-lines"
import type { Tool } from "@/domain/tools/tool"
import type { CompiledPlate, OperationSpan } from "../compile/compile"
import { machineRetract } from "../compile/sections"
import {
  PLATE_SUBJECT,
  diagnosticOperation,
  error,
  operationSubject,
  warning,
} from "../diagnostics"
import type { Diagnostic, Place, ProgramLines, QuickFix } from "../diagnostics"
import { kitForPlate } from "../fixtures/catalog"
import type { FixtureKit } from "../fixtures/fixture-kit"
import { entersSetterClearance } from "../fixtures/makera-z1/setter-clearance"
import { toolSetterClearance } from "../fixtures/makera-z1/design-rules"
import { toolSetterPlacement } from "../fixtures/makera-z1/tool-setter-placement"
import { setupOverlaps } from "../fixtures/solids"
import { stockPlacementViolations } from "./stock-placement-rules"
import { keptNcContext, kindOf } from "../operations/kinds"
import type { Operation } from "../operations/operation"
import { ownLine } from "../operations/toolpath-parts"
import type { Plate } from "../plate/plate"
import { capitalize } from "../primitives"
import { PCB_SIDE_RULES } from "../pcb/rules"
import { failureDiagnostic } from "../rules/diagnostics"
import { rulesOf } from "../rules/rules"
import { programSubject } from "../rules/stages"
import type { MoveSubject, StageFailure } from "../rules/stages"
import { isProbeSlot } from "../tools/tool-table"
import { EPSILON, cutsInWorkArea, maxDepthUnderStock } from "./move-rules"
import { setupOverlap } from "./setup-rules"
import { workholdingFindings } from "./workholding-check"
import {
  FRESH_START,
  IGNORE,
  programEnd,
  programIssue,
  suggestedChoice,
  suggestionOf,
} from "./program-rules"
import type { ProgramStart } from "./program-rules"

/**
 * A rule that one operation breaks, with where it does: its moves break one of the move rules,
 * or its lines one of the machine's program rules. The message says what is wrong.
 */
export type DesignRuleViolation = Diagnostic & {
  /** Its rule's id: "max-cutting-feed", "spindle-reverse". */
  readonly rule: string
  /** The rule as the design rules name it: "Max cutting feed", "Spindle reverse (M4)". */
  readonly label: string
  /** What resolves it: "Cut at 2,000 mm/min or slower.", "Replace with M3". */
  readonly suggestion: string
  /** How many program lines break the rule. */
  readonly lineCount: number
  /** Those lines in the compiled program, merged into a few ranges to show them by. */
  readonly lines: readonly ProgramLines[]
}

export type DesignRuleCheck = {
  /** Errors first, then by operation and rule. */
  readonly violations: readonly DesignRuleViolation[]
  /** What was not checked, and why. */
  readonly notes: readonly string[]
}

/** How far above the stock top a tool at the machine's clearance is taken to be. */
const CLEARANCE = 1e6
/** Violations are shown by at most this many ranges of lines each. */
const SHOWN_RANGES = 200

/**
 * Where the plate is cut, in the program's coordinates (from the work origin): the stock's box,
 * or without stock, below Z0 over the extent of the cutting moves.
 */
type Region = {
  readonly min: readonly [number, number]
  readonly max: readonly [number, number]
  readonly top: number
  /** The stock's bottom; null without stock. */
  readonly bottom: number | null
}

/** Feed moves cut, except the probes' (T0, and the 3D probe's slot). */
const cutting = (segment: GCodeSegment) =>
  !segment.rapid && !isProbeSlot(segment.tool)

function stockRegion(
  plate: Plate,
  segments: readonly GCodeSegment[]
): Region | null {
  const { stock, stockAnchor, workOrigin } = plate.setup
  if (stock) {
    const [x, y, z] = [0, 1, 2].map(
      (axis) => stockAnchor[axis] - workOrigin[axis]
    )
    return {
      min: [x, y],
      max: [x + stock.width, y + stock.depth],
      top: z + stock.height,
      bottom: z,
    }
  }
  const min: [number, number] = [Infinity, Infinity]
  const max: [number, number] = [-Infinity, -Infinity]
  for (const segment of segments) {
    if (!cutting(segment)) continue
    for (const point of [segment.start, segment.end])
      for (const axis of [0, 1]) {
        min[axis] = Math.min(min[axis], point[axis])
        max[axis] = Math.max(max[axis], point[axis])
      }
  }
  return min[0] <= max[0] ? { min, max, top: 0, bottom: null } : null
}

/** Radii of the plate's tools by their table numbers; the program's tool under null. */
function toolRadii(plate: Plate, library: readonly Tool[]) {
  const radii = new Map<number | null, number>()
  for (const entry of plate.tools) {
    const tool = library.find((item) => item.id === entry.toolId)
    if (tool?.diameter) radii.set(entry.number, tool.diameter / 2)
  }

  return (number: number) => radii.get(number) ?? radii.get(null) ?? 0
}

/**
 * Where the plate's tools have shanks wider than their cutting ends, by their table numbers: how
 * far above the tip the shank starts (the shoulder, else the flutes' end) and its radius.
 */
function toolShanks(plate: Plate, library: readonly Tool[]) {
  const shanks = new Map<number | null, { from: number; radius: number }>()
  for (const entry of plate.tools) {
    const tool = library.find((item) => item.id === entry.toolId)
    const geometry = tool?.geometry
    const diameter = geometry?.shankDiameter
    const from = geometry?.shoulderLength ?? geometry?.fluteLength
    if (!tool?.diameter || !diameter || !from) continue
    if (diameter <= tool.diameter) continue
    shanks.set(entry.number, { from, radius: diameter / 2 })
  }
  return (number: number) => shanks.get(number) ?? shanks.get(null) ?? null
}

/** The compiled program as its machine's firmware runs it, its routines' moves among its own. */
function placedProgram(plate: Plate, compiled: CompiledPlate) {
  const kit = kitForPlate(plate)
  const { program } = compiled
  return kit.firmware
    ? parseGCode(
        program.source,
        program.name,
        kit.firmware.preview(firmwareSetup(plate, kit))
      )
    : program
}

function toolSetterViolation(
  plate: Plate,
  compiled: CompiledPlate,
  settings: RuleSettings,
  library: readonly Tool[]
): DesignRuleViolation | null {
  const setting = ruleSetting(toolSetterClearance, settings)
  if (setting.severity === "ignore") return null
  const setter = toolSetterPlacement(plate, settings)
  if (!setter) return null
  const { center, radius, height } = setter
  const x = center[0] - plate.setup.workOrigin[0]
  const y = center[1] - plate.setup.workOrigin[1]
  const bottom = center[2] - plate.setup.workOrigin[2]
  const top = bottom + height
  const radii = toolRadii(plate, library)
  const placed = placedProgram(plate, compiled)
  const hits = placed.segments.filter((segment) =>
    entersSetterClearance(
      segment,
      { x, y, bottom, top, radius },
      radii(segment.tool)
    )
  )
  if (!hits.length) return null
  const lines = [...new Set(hits.map((segment) => segment.line))].sort(
    (a, b) => a - b
  )
  const ranges = coarsen(
    lines.map((line): ProgramLines => ({ start: line, end: line })),
    SHOWN_RANGES
  )
  const report = setting.severity === "error" ? error : warning
  const first = hits[0]
  return {
    ...report(
      ruleCode(toolSetterClearance.id),
      `Line ${first.line} enters the fixed tool setter’s clearance cylinder.`,
      {
        subject: PLATE_SUBJECT,
        line: first.line,
        lines: ranges,
        places: [
          {
            kind: "cylinder",
            center,
            radius,
            height,
          },
        ],
      }
    ),
    rule: toolSetterClearance.id,
    label: toolSetterClearance.label,
    suggestion: "Move the toolpath clear of the fixed tool setter cylinder.",
    lineCount: lines.length,
    lines: ranges,
  }
}

/**
 * The cutting moves that reach outside the work area of the plate's machine (`FixtureKit.workArea`
 * from `workAreaOrigin`, in bed coordinates), with the work origin placing the program on the bed.
 * The tool's centre is tested: the work area is where the machine takes it. Rapids are left out,
 * as a program may park the tool where it does not cut.
 */
function workAreaViolation(
  plate: Plate,
  compiled: CompiledPlate,
  settings: RuleSettings
): DesignRuleViolation | null {
  const setting = ruleSetting(cutsInWorkArea, settings)
  if (setting.severity === "ignore") return null
  const kit = kitForPlate(plate)
  const [ox, oy] = plate.setup.workOrigin
  const [ax, ay] = kit.workAreaOrigin
  const [width, depth] = kit.workArea
  const outside = ([x, y]: Point3) =>
    x + ox < ax - EPSILON ||
    x + ox > ax + width + EPSILON ||
    y + oy < ay - EPSILON ||
    y + oy > ay + depth + EPSILON
  const hits = placedProgram(plate, compiled).segments.filter(
    (segment) =>
      cutting(segment) && (outside(segment.start) || outside(segment.end))
  )
  if (!hits.length) return null
  const lines = [...new Set(hits.map((segment) => segment.line))].sort(
    (a, b) => a - b
  )
  const ranges = coarsen(
    lines.map((line): ProgramLines => ({ start: line, end: line })),
    SHOWN_RANGES
  )
  const report = setting.severity === "error" ? error : warning
  const first = hits[0]
  const top = plate.setup.workOrigin[2]
  return {
    ...report(
      ruleCode(cutsInWorkArea.id),
      `Line ${first.line} cuts outside the machine's ${width} × ${depth} mm work area.`,
      {
        subject: PLATE_SUBJECT,
        line: first.line,
        lines: ranges,
        places: [
          {
            kind: "area",
            min: [ax, ay, top],
            max: [ax + width, ay + depth, top],
          },
        ],
      }
    ),
    rule: cutsInWorkArea.id,
    label: cutsInWorkArea.label,
    suggestion:
      "Move the work origin or the toolpath so the cuts stay within the work area.",
    lineCount: lines.length,
    lines: ranges,
  }
}

/**
 * Where the plate's fixtures, its bed among them, and its stock take up the same space: one
 * violation for each pair, marked by the box they share. They hold no program lines.
 */
function overlapViolations(
  plate: Plate,
  settings: RuleSettings
): DesignRuleViolation[] {
  const setting = ruleSetting(setupOverlap, settings)
  if (setting.severity === "ignore") return []
  const report = setting.severity === "error" ? error : warning
  const { fixtures, stock, stockAnchor } = plate.setup
  return setupOverlaps(fixtures, { stock, anchor: stockAnchor }).map(
    ({ first, second, min, max }): DesignRuleViolation => ({
      ...report(
        ruleCode(setupOverlap.id),
        `${first} and ${second} take up the same space.`,
        {
          subject: PLATE_SUBJECT,
          places: [{ kind: "area", min, max }],
        }
      ),
      rule: setupOverlap.id,
      label: setupOverlap.label,
      suggestion:
        "Move one of them, or turn off the one that is not on the machine.",
      lineCount: 0,
      lines: [],
    })
  )
}

/**
 * How the plate's stock is held, against the workholding rules (`workholdingFindings`): each
 * finding a violation, with its program lines where it is about moves.
 */
function workholdingViolations(
  plate: Plate,
  compiled: CompiledPlate,
  settings: RuleSettings,
  library: readonly Tool[]
): DesignRuleViolation[] {
  const moves =
    compiled.mode === "empty"
      ? null
      : {
          segments: placedProgram(plate, compiled).segments,
          origin: plate.setup.workOrigin,
          radius: toolRadii(plate, library),
          shank: toolShanks(plate, library),
        }
  return workholdingFindings(plate, settings, moves).map(
    ({ rule, message, suggestion, place, lines }): DesignRuleViolation => {
      const report =
        ruleSetting(rule, settings).severity === "error" ? error : warning
      const ranges = coarsen(
        lines.map((line): ProgramLines => ({ start: line, end: line })),
        SHOWN_RANGES
      )
      return {
        ...report(ruleCode(rule.id), message, {
          subject: PLATE_SUBJECT,
          ...(lines.length ? { line: lines[0], lines: ranges } : {}),
          places: [place],
        }),
        rule: rule.id,
        label: rule.label,
        suggestion,
        lineCount: lines.length,
        lines: ranges,
      }
    }
  )
}

/**
 * Lines that move Z alone in machine coordinates (`G53 G0 Z…`): lifts to the machine's
 * clearance, which the program's work coordinates cannot follow.
 */
function liftLines(lines: readonly string[]): number[] {
  const lifts: number[] = []
  for (const [index, line] of lines.entries())
    if (line.includes("53") && machineRetract(readNcBlock(line)))
      lifts.push(index + 1)
  return lifts
}

/**
 * The lowest the part of a move over the region's footprint, widened by `margin`, reaches;
 * null when the move is not over it.
 */
function lowestOver(
  start: Point3,
  end: Point3,
  region: Region,
  margin: number
): number | null {
  let from = 0
  let to = 1
  for (const axis of [0, 1]) {
    const low = region.min[axis] - margin
    const high = region.max[axis] + margin
    const delta = end[axis] - start[axis]
    if (Math.abs(delta) < 1e-12) {
      if (start[axis] < low || start[axis] > high) return null
      continue
    }
    const enter = (low - start[axis]) / delta
    const leave = (high - start[axis]) / delta
    from = Math.max(from, Math.min(enter, leave))
    to = Math.min(to, Math.max(enter, leave))
    if (from > to) return null
  }
  const z = (t: number) => start[2] + (end[2] - start[2]) * t
  return Math.min(z(from), z(to))
}

/** The stock's section across the rotation axis, turned by `degrees`: its corners in Y and Z. */
function turnedSection(
  region: Region,
  bottom: number,
  degrees: number,
  axis: RotaryAxis
) {
  const radians = (degrees * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  return [
    [region.min[1], bottom],
    [region.max[1], bottom],
    [region.max[1], region.top],
    [region.min[1], region.top],
  ].map(([y, z]) => {
    const dy = y - axis.y
    const dz = z - axis.z
    return [axis.y + dy * cos - dz * sin, axis.z + dy * sin + dz * cos] as const
  })
}

/** The highest and lowest the turned section reaches between two Ys; null when it is not there. */
function sectionSpan(
  section: ReturnType<typeof turnedSection>,
  low: number,
  high: number
): { top: number; bottom: number } | null {
  const heights: number[] = []
  section.forEach(([y, z], index) => {
    if (y >= low && y <= high) heights.push(z)
    const [y2, z2] = section[(index + 1) % section.length]
    for (const at of [low, high]) {
      if ((y - at) * (y2 - at) >= 0 || y === y2) continue
      heights.push(z + ((z2 - z) * (at - y)) / (y2 - y))
    }
  })
  if (!heights.length) return null
  return { top: Math.max(...heights), bottom: Math.min(...heights) }
}

/**
 * How deep a move on a 4th axis reaches into the stock at either end, each at its angle: from
 * the turned stock's top over the tool, widened by its radius, and below its bottom there.
 */
function rotaryDepths(
  start: Point3,
  end: Point3,
  angles: readonly [number, number],
  region: Region,
  axis: RotaryAxis,
  margin: number
): { over: boolean; depth: number; under: number } {
  let over = false
  let depth = -Infinity
  let under = -Infinity
  ;[start, end].forEach((point, index) => {
    if (point[0] < region.min[0] - margin || point[0] > region.max[0] + margin)
      return
    const span = sectionSpan(
      turnedSection(region, region.bottom ?? region.top, angles[index], axis),
      point[1] - margin,
      point[1] + margin
    )
    if (!span || point[2] >= span.top - EPSILON) return
    over = true
    depth = Math.max(depth, span.top - point[2])
    under = Math.max(under, span.bottom - point[2])
  })
  return { over, depth, under }
}

/**
 * The moves of a plate's compiled program that reach below the region's top over its footprint,
 * widened by the tool's radius where its side reaches, as the move rules test them. Moves straight
 * up (retracts) leave through what the tool has cut. After a lift to the machine's clearance and
 * at the start, the tool travels above everything until a move sets Z.
 */
function* moveSubjects(
  compiled: CompiledPlate,
  region: Region,
  radius: (tool: number) => number,
  axis: RotaryAxis | null,
  allowances: ReadonlyMap<string, number>
): Generator<MoveSubject> {
  const { spans } = compiled
  let spanIndex = 0
  const operationAt = (line: number) => {
    while (spanIndex < spans.length && spans[spanIndex].endLine < line)
      spanIndex++
    const span = spans.at(spanIndex)
    return span && span.startLine <= line ? span.operationId : null
  }
  const lifts = liftLines(compiled.program.lines)
  let liftIndex = 0
  // Where the program starts is the preview's assumption, not a position it moves to: like a
  // lift, it leaves the tool above everything until a move sets Z.
  let lifted = true
  for (const segment of compiled.program.segments) {
    while (liftIndex < lifts.length && lifts[liftIndex] < segment.line) {
      lifted = true
      liftIndex++
    }
    const [x0, y0] = segment.start
    const [x1, y1, z1] = segment.end
    let z0 = segment.start[2]
    if (lifted) {
      // Moves that keep Z travel at the clearance; the first that sets it comes down from there.
      if (Math.abs(z1 - z0) < EPSILON) continue
      lifted = false
      z0 = region.top + CLEARANCE
    }
    const travel = Math.hypot(x1 - x0, y1 - y0)
    const turning = !!segment.a && segment.a[0] !== segment.a[1]
    // Straight up leaves through what the tool has cut: a retract cuts nothing.
    if (travel < EPSILON && z1 > z0 && !turning) continue
    const reach = radius(segment.tool)
    // On a 4th axis, the stock turns under the tool: depths are measured down from its turned
    // surface, at both ends of the move (a few degrees apart at most).
    const depths =
      axis && segment.a && region.bottom !== null
        ? rotaryDepths(
            [x0, y0, z0],
            segment.end,
            segment.a,
            region,
            axis,
            reach
          )
        : null
    let lowest: number | null = null
    if (depths) {
      if (!depths.over) continue
      lowest = region.top - depths.depth
    } else lowest = lowestOver([x0, y0, z0], segment.end, region, reach)
    if (lowest === null || lowest >= region.top - EPSILON) continue
    const operationId = operationAt(segment.line)
    yield {
      segment,
      operationId,
      cutting: cutting(segment),
      // The feed times the share of it that goes down: a straight plunge's share is exactly 1.
      plungeRate:
        z1 < z0 ? segment.feed * ((z0 - z1) / Math.hypot(travel, z1 - z0)) : 0,
      depth: depths ? depths.depth : region.top - lowest,
      under: depths
        ? depths.under
        : region.bottom === null
          ? null
          : region.bottom - lowest,
      allowance: (operationId && allowances.get(operationId)) || 0,
    }
  }
}

/**
 * How far below the stock each operation is meant to cut, by its id: a dowel hole operation's
 * depth into the spoilboard, which its own checks bound by the spoilboard's thickness.
 */
function spoilboardAllowances(plate: Plate): Map<string, number> {
  return new Map(
    plate.operations.flatMap(({ id, source }) =>
      source.kind === "dowel-holes"
        ? [[id, source.params.spoilboardDepth] as const]
        : []
    )
  )
}

/** Ranges merged across their smallest gaps until at most `limit` remain. */
function coarsen(
  ranges: readonly ProgramLines[],
  limit: number
): ProgramLines[] {
  if (ranges.length <= limit) return [...ranges]
  const gaps = ranges
    .slice(1)
    .map((range, index) => range.start - ranges[index].end)
  const bridges = ranges.length - limit
  const threshold = [...gaps].sort((a, b) => a - b)[bridges - 1]
  // Gaps as small as the last one bridged are bridged evenly along the program.
  const tied = gaps.filter((gap) => gap === threshold).length
  const quota = bridges - gaps.filter((gap) => gap < threshold).length
  let seen = 0
  let taken = 0
  const bridged = gaps.map((gap) => {
    if (gap !== threshold) return gap < threshold
    seen++
    if (Math.floor((seen * quota) / tied) === taken) return false
    taken++
    return true
  })
  const merged: { start: number; end: number }[] = []
  for (const [index, range] of ranges.entries()) {
    const previous = merged.at(-1)
    if (previous && bridged[index - 1]) previous.end = range.end
    else merged.push({ ...range })
  }
  return merged
}

const count = (value: number) => value.toLocaleString("en-US")

/**
 * Where the moves are: the one line, or how many there are and the worst of them, as its rule
 * names it ("fastest", "deepest", "first").
 */
function where(lineCount: number, worst: string, line: number) {
  if (lineCount === 1) return `At line ${count(line)}.`
  return `${count(lineCount)} lines, the ${worst} at line ${count(line)}.`
}

/** A rule's diagnostic code: "design-rule/max-cutting-feed", "design-rule/spindle-reverse". */
const ruleCode = (rule: string) => `design-rule/${rule}`

/**
 * An operation's own NC: NC it keeps, from a file or PCB conversion, rather than NC generated for the
 * machine, which its rules need not check and which sets no spindle speed. Null for generated NC
 * and for NC that does not resolve, which its own diagnostic reports.
 */
function ownNc(operation: Operation, plate: Plate, kit: FixtureKit) {
  const kind = kindOf(operation)
  if (kind.generated) return null
  const resolved = kind.resolve(operation, plate, keptNcContext(kit))
  return resolved.ok ? resolved.value.nc : null
}

/** What an operation's own NC leaves set, from a fresh start, by the kit it was read with. */
const operationEnds = new WeakMap<
  Operation,
  { readonly kit: FixtureKit; readonly end: ProgramStart }
>()

function operationEnd(
  operation: Operation,
  plate: Plate,
  kit: FixtureKit
): ProgramStart {
  const saved = operationEnds.get(operation)
  if (saved?.kit === kit) return saved.end
  const nc = ownNc(operation, plate, kit)
  const end =
    nc === null ? FRESH_START : programEnd(programLines(nc), FRESH_START)
  operationEnds.set(operation, { kit, end })
  return end
}

/** What each of a plate's operations starts with: what the operations before it leave set. */
function operationStarts(plate: Plate, kit: FixtureKit): ProgramStart[] {
  let start = FRESH_START
  return plate.operations.map((operation) => {
    const own = start
    const { spindleSpeed } = operationEnd(operation, plate, kit)
    start = { spindleSpeed: spindleSpeed ?? start.spindleSpeed }
    return own
  })
}

/** What an operation of a plate starts with: what the operations before it leave set. */
export function operationStart(
  plate: Plate,
  operationId: string,
  kit: FixtureKit = kitForPlate(plate)
): ProgramStart {
  const index = plate.operations.findIndex((item) => item.id === operationId)
  return index < 0 ? FRESH_START : operationStarts(plate, kit)[index]
}

/**
 * What an operation's NC breaks of its machine's program rules, by the kit, start and settings it
 * was checked with.
 */
const operationFindings = new WeakMap<
  Operation,
  {
    readonly kit: FixtureKit
    readonly start: ProgramStart
    readonly settings: RuleSettings
    readonly failures: readonly StageFailure<"program">[]
  }
>()

/**
 * What the machine's program rules find in an operation's own NC (`ownNc`), from its start, as
 * the project reports them.
 */
function operationFailures(
  operation: Operation,
  plate: Plate,
  kit: FixtureKit,
  start: ProgramStart,
  settings: RuleSettings
): readonly StageFailure<"program">[] {
  const saved = operationFindings.get(operation)
  if (
    saved?.kit === kit &&
    saved.start.spindleSpeed === start.spindleSpeed &&
    saved.settings === settings
  )
    return saved.failures
  const nc = ownNc(operation, plate, kit)
  const failures =
    nc === null
      ? []
      : runRules(rulesOf("program"), [programSubject(nc, start)], {
          settings,
          machine: kit.id,
        })
  operationFindings.set(operation, { kit, start, settings, failures })
  return failures
}

/** Where the tool is when the program reaches a line: where the last move before it ends. */
function positionAt(
  segments: readonly GCodeSegment[],
  line: number
): Point3 | null {
  let low = 0
  let high = segments.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (segments[middle].line <= line) low = middle + 1
    else high = middle
  }
  return low ? segments[low - 1].end : null
}

/**
 * What the plate's operations break of their machine's program rules, as the project reports
 * them: each issue with the lines it is on, and the fix its rule suggests for an NC file's
 * operation, whose NC is its own to change.
 */
function programViolations(
  plate: Plate,
  compiled: CompiledPlate,
  settings: RuleSettings
): DesignRuleViolation[] {
  const kit = kitForPlate(plate)
  const starts = operationStarts(plate, kit)
  const [ox, oy, oz] = plate.setup.workOrigin
  return plate.operations.flatMap((operation, index) =>
    operationFailures(operation, plate, kit, starts[index], settings).map(
      (failure): DesignRuleViolation => {
        const { rule } = failure
        const issue = programIssue(failure)
        const span = compiled.spans.find(
          (item) => item.operationId === operation.id
        )
        // Lines of an operation the program leaves out are nowhere in it.
        const offset =
          span && span.bodyStartLine <= span.endLine
            ? span.bodyStartLine - 1
            : null
        const at =
          offset === null
            ? null
            : positionAt(compiled.program.segments, offset + issue.lines[0])
        const places: Place[] = at
          ? [{ kind: "point", at: [ox + at[0], oy + at[1], oz + at[2]] }]
          : []
        const choice = suggestedChoice(issue)
        const fix: QuickFix | undefined =
          operation.source.kind === "file" &&
          choice &&
          choice.resolution !== "ignore"
            ? {
                kind: "resolve-rule",
                operationId: operation.id,
                rule: rule.id,
                resolution: choice.resolution,
              }
            : undefined
        const report = failure.severity === "error" ? error : warning
        // The rules read the NC the operation resolves to; the message names its own lines.
        const own = issue.lines.map((line) => ownLine(operation, line))
        return {
          ...report(
            ruleCode(rule.id),
            `${issue.problem} ${capitalize(linesText(own))} of ${operation.name}.`,
            {
              subject: operationSubject(operation.id),
              line: own[0],
              places,
              fix,
            }
          ),
          rule: rule.id,
          label: rule.label,
          suggestion: suggestionOf(issue),
          lineCount: issue.lines.length,
          lines:
            offset === null
              ? []
              : coarsen(
                  failure.lines.map(({ start, end }): ProgramLines => ({
                    start: offset + start,
                    end: offset + end,
                  })),
                  SHOWN_RANGES
                ),
        }
      }
    )
  )
}

/**
 * What the checks of a plate's PCB as a whole (`PCB_SIDE_RULES`) find, as violations: also shown
 * with the operations they are about, they are design problems of the plate, not of one program.
 */
function boardViolations(
  plate: Plate,
  compiled: CompiledPlate,
  settings: RuleSettings,
  library: readonly Tool[]
): DesignRuleViolation[] {
  const kit = kitForPlate(plate)
  const subjects = plate.operations.map((operation) => ({
    operation,
    plate,
    kit,
    compiled,
    tools: library,
  }))
  return runRules(PCB_SIDE_RULES, subjects, {
    settings,
    machine: kit.id,
  }).map((failure) => {
    const diagnostic = failureDiagnostic(
      failure,
      operationSubject(failure.first.operation.id)
    )
    return {
      ...diagnostic,
      rule: failure.rule.id,
      label: failure.rule.label,
      suggestion: diagnostic.advice ?? IGNORE.label,
      lineCount: 0,
      lines: [],
    }
  })
}

/**
 * Checks a plate's compiled program against the move rules and its machine's program rules, as a
 * project's settings report them: each rule its moves break, per operation, with how often and
 * where, and each program rule the operations' own NC breaks, even an operation the program
 * leaves out. Heights are measured over the stock's footprint (widened by the tool's radius,
 * where its side reaches), so moves beside the stock, such as a tool change's, do not count;
 * without stock, below Z0 over the extent of the cutting moves. The probe's feed moves and moves
 * straight up (retracts) cut nothing. After a lift to the machine's clearance (a `G53` move of Z
 * alone, which compiling adds between operations) and at the start, the tool travels above
 * everything until a move sets Z. Pure; it reports, and the Job tab's checks let errors block Run.
 */
export function checkDesignRules(
  plate: Plate,
  compiled: CompiledPlate,
  settings: RuleSettings,
  library: readonly Tool[]
): DesignRuleCheck {
  const notes: string[] = []
  const { segments } = compiled.program
  const kit = kitForPlate(plate)
  const order = new Map<string | null, number>(
    plate.operations.map((operation, index) => [operation.id, index])
  )
  const ruleOrder: readonly string[] = [
    ...rulesOf("move"),
    ...rulesOf("program"),
  ].map((rule) => rule.id)
  const sorted = (violations: DesignRuleViolation[]) =>
    violations.sort(
      (a, b) =>
        Number(a.severity !== "error") - Number(b.severity !== "error") ||
        (order.get(diagnosticOperation(a)) ?? -1) -
          (order.get(diagnosticOperation(b)) ?? -1) ||
        ruleOrder.indexOf(a.rule) - ruleOrder.indexOf(b.rule)
    )
  const programs = [
    ...overlapViolations(plate, settings),
    ...workholdingViolations(plate, compiled, settings, library),
    ...programViolations(plate, compiled, settings),
    // The board's own problems (holes or outline off its copper's side), whatever the moves.
    ...boardViolations(plate, compiled, settings, library),
  ]
  const setter = toolSetterViolation(plate, compiled, settings, library)
  const workArea = workAreaViolation(plate, compiled, settings)
  const whole = [setter, workArea].filter(
    (violation): violation is DesignRuleViolation => violation !== null
  )
  // The setup's own problems (stock over the tool setter, off the vacuum bed), whatever the moves.
  whole.push(...stockPlacementViolations(plate, settings))
  const checked = new Set(
    compiled.spans
      .filter((span) => span.bodyStartLine <= span.endLine)
      .map((span) => span.operationId)
  )
  for (const operation of plate.operations)
    if (!checked.has(operation.id))
      notes.push(
        `${operation.name}'s moves are not checked: its problems keep it out of the program.`
      )
  if (compiled.mode === "empty") {
    notes.push("No moves are checked: the plate has no program.")
    return {
      violations: sorted([...programs, ...whole]),
      notes,
    }
  }
  const rotary = workRotaryAxis(plate.setup)
  if (turnsRotary(compiled.program) && !rotary)
    notes.push(
      "Moves that turn the 4th axis are checked as if the stock did not turn: the plate has no 4th axis along X."
    )
  const region = stockRegion(
    plate,
    rotary ? inStockFrame(compiled.program, rotary).segments : segments
  )
  if (!region) {
    notes.push("No moves are checked: the plate has no stock and nothing cuts.")
    return {
      violations: sorted([...programs, ...whole]),
      notes,
    }
  }
  if (
    region.bottom === null &&
    ruleSetting(maxDepthUnderStock, settings).severity !== "ignore"
  )
    notes.push(
      `${maxDepthUnderStock.label} is not checked: the plate has no stock.`
    )

  const failures = runRules(
    rulesOf("move"),
    moveSubjects(
      compiled,
      region,
      toolRadii(plate, library),
      rotary,
      spoilboardAllowances(plate)
    ),
    {
      settings,
      group: (move) => move.operationId ?? "",
      machine: kit.id,
    }
  )
  const spans = new Map<string, OperationSpan>(
    compiled.spans.map((span) => [span.operationId, span])
  )
  const [ox, oy, oz] = plate.setup.workOrigin
  const moves = failures.map((failure): DesignRuleViolation => {
    const { rule, worst } = failure
    const { operationId } = failure.first
    const operation = plate.operations.find((item) => item.id === operationId)
    const span = operationId ? spans.get(operationId) : undefined
    // Lines are the operation's own, as its NC numbers them.
    const resolved = span ? worst.segment.line - span.bodyStartLine + 1 : null
    const line =
      resolved === null
        ? worst.segment.line
        : operation
          ? ownLine(operation, resolved)
          : resolved
    const { problem, advice, worst: named = "first" } = rule.explain(failure)
    const subject = operation?.name ?? "The program"
    const message = `${subject} ${problem}. ${where(failure.count, named, line)}`
    const report = failure.severity === "error" ? error : warning
    const [x, y, z] = worst.segment.end
    return {
      ...report(ruleCode(rule.id), message, {
        subject: operation ? operationSubject(operation.id) : PLATE_SUBJECT,
        line,
        places: [{ kind: "point", at: [ox + x, oy + y, oz + z] }],
      }),
      rule: rule.id,
      label: rule.label,
      suggestion: advice ?? IGNORE.label,
      lineCount: failure.count,
      lines: coarsen(failure.lines, SHOWN_RANGES),
    }
  })
  return {
    violations: sorted([...moves, ...programs, ...whole]),
    notes,
  }
}
