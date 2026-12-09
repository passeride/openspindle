import { NC_BLOCK_PROBLEMS, utf8ByteLength } from "@/machine/contract"
import type { NcWord } from "@/machine/contract"
import { MAX_PROGRAM_LINES, parseGCode } from "@/domain/nc/gcode"
import type { GCodeProgram } from "@/domain/nc/gcode"
import { PLATE_SUBJECT, error, operationSubject } from "../diagnostics"
import type { Diagnostic } from "../diagnostics"
import { kitForPlate } from "../fixtures/catalog"
import type { FixtureKit } from "../fixtures/fixture-kit"
import { kindOf } from "../operations/kinds"
import type { ResolveContext, ResolvedNc } from "../operations/kinds"
import { OPERATION_LIMITS } from "../operations/operation"
import type { Operation } from "../operations/operation"
import { activePlate } from "../plate/active"
import { holdDownEnd, holdDownStart, plateHoldDown } from "../plate/hold-down"
import type { Plate } from "../plate/plate"
import { workOriginNc } from "../plate/work-origin"
import type { ProbingNc, ToolChange } from "../probing/strategy"
import { plural } from "../primitives"
import type { Tool } from "../tools/tool"
import { isEndWord, readNcUnit } from "./nc-unit"
import type { NcLine } from "./nc-unit"
import {
  installsPins,
  keepOutOf,
  pinZones,
  tableRadius,
} from "./dowel-keep-out"
import type { KeepOutCrossing } from "./dowel-keep-out"
import { buildProgramSections } from "./sections"
import type { ProgramSection } from "./sections"

/** An exported program imports again as one NC operation, so it shares that limit. */
const MAX_BYTES = OPERATION_LIMITS.ncBytes
const TOO_LARGE = `The combined program exceeds ${MAX_BYTES / 1024 ** 2} MiB or ${MAX_PROGRAM_LINES.toLocaleString("en")} lines.`

export type OperationSpan = {
  readonly operationId: string
  /** Inclusive 1-based lines of the compiled program, including the operation header. */
  readonly startLine: number
  readonly endLine: number
  /** Line of the operation's own first NC line (after the header). */
  readonly bodyStartLine: number
}

export type CompiledSection = ProgramSection & {
  /** `${operationId}/${key}`: stable across edits of other operations. */
  readonly id: string
  readonly operationId: string
}

export type PausePoint = {
  readonly line: number
  readonly operationId: string
  /**
   * stop-before: the operation's Stop before; review: a height map review; program: M0/M1 in the
   * NC; install-pins: the stop after a Dowel holes operation, to put its pins in before the
   * operation after it.
   */
  readonly reason: "stop-before" | "review" | "program" | "install-pins"
}

export type CompiledPlate = {
  /** verbatim: one operation emitted byte-for-byte; compose: operations combined with headers. */
  readonly mode: "empty" | "verbatim" | "compose"
  readonly program: GCodeProgram
  readonly spans: readonly OperationSpan[]
  readonly sections: readonly CompiledSection[]
  readonly pausePoints: readonly PausePoint[]
  readonly diagnostics: readonly Diagnostic[]
  /** Moves into the zones of pins standing for operations (`keepOutOf`); none where absent. */
  readonly keepOut?: readonly KeepOutCrossing[]
}

type Resolved = { readonly operation: Operation; readonly nc: ResolvedNc }

const identity = (operation: Operation) =>
  operation.tools.every((binding) => binding.local === binding.plate)

/** An operation's numbered bindings: its own T number, and the table number it runs as. */
const numberedBindings = (operation: Operation): [number, number][] =>
  operation.tools.flatMap((binding): [number, number][] =>
    binding.local !== null && binding.plate !== null
      ? [[binding.local, binding.plate]]
      : []
  )

/**
 * T words rewritten through the operation's bindings, and Z to `lift` where a travel height is
 * raised over a standing pin (`keepOutOf`); end words and `%` removed.
 */
function rewrite(
  line: NcLine,
  toolMap: ReadonlyMap<number, number>,
  lift?: number
): string {
  const edits: Array<{ start: number; end: number; replacement: string }> = []
  if (line.delimiter !== null)
    edits.push({
      start: line.delimiter,
      end: line.delimiter + 1,
      replacement: "",
    })
  // "N100 M30" must not leave a bare "N100" block behind.
  const endOnly =
    line.words.some(isEndWord) &&
    line.words.every((word) => isEndWord(word) || word.letter === "N")
  for (const word of line.words) {
    if (isEndWord(word) || (endOnly && word.letter === "N"))
      edits.push({ start: word.start, end: word.end, replacement: "" })
    else if (word.letter === "Z" && lift !== undefined)
      edits.push({
        start: word.start,
        end: word.end,
        replacement: `Z${lift.toFixed(4)}`,
      })
    else if (word.letter === "T") {
      const target = toolMap.get(word.value)
      if (target !== undefined && target !== word.value)
        edits.push({
          start: word.start,
          end: word.end,
          replacement: `T${target}`,
        })
    }
  }
  let rewritten = line.original
  for (const edit of edits.sort((a, b) => b.start - a.start))
    rewritten =
      rewritten.slice(0, edit.start) +
      edit.replacement +
      rewritten.slice(edit.end)
  return rewritten
}

/**
 * What comes before every operation and before the program's end: the modes the NC assumes,
 * the tool retracted to the machine's clearance, then the spindle and coolant stopped, as the
 * end words removed from the operation before would stop them. A tool left in the cut rises
 * out of it still turning. The modes come first, as the retract is in millimetres.
 */
export const boundary = (kit: FixtureKit) => [
  "G21 G90 G17 G94",
  kit.clearanceRetract,
  "M5 M9",
]

const hasCode = (words: readonly NcWord[], letter: string, code: number) =>
  words.some((word) => word.letter === letter && word.value === code)

/**
 * The tool changes of a program as combining writes it, its T numbers those of the plate's
 * table, so that a block the machine's probing NC writes after a change is left out where the
 * change does what it does (`ProbingNc.measuredByChange`).
 */
class ToolChanges {
  private selected: number | null = null
  private previous: number | null = null
  private spindleStarted = false
  /** The change the block just written made; null after any other block. */
  private change: ToolChange | null = null

  constructor(
    private readonly measured: ProbingNc["measuredByChange"],
    private readonly job: boolean
  ) {}

  /** An operation starts after the blocks combining puts before it. */
  startOperation() {
    this.change = null
  }

  /** Whether an operation's block is left out; otherwise what it changes is read. */
  leavesOut(
    words: readonly NcWord[],
    toolMap: ReadonlyMap<number, number>
  ): boolean {
    // A comment or blank line is not a block: the change stays the one just made.
    if (!words.length) return false
    if (this.change && this.measured?.(words, this.change)) return true
    this.change = null
    // As the firmware reads a block: the spindle starts before a change in it.
    if (hasCode(words, "M", 3) || hasCode(words, "M", 4))
      this.spindleStarted = true
    const tool = words.find((word) => word.letter === "T")
    if (tool) this.selected = toolMap.get(tool.value) ?? tool.value
    if (!hasCode(words, "M", 6) || this.selected === null) return false
    this.change = {
      tool: this.selected,
      previous: this.previous,
      spindleStarted: this.spindleStarted,
      job: this.job,
    }
    this.previous = this.selected
    return false
  }
}

function compose(
  resolved: readonly Resolved[],
  diagnostics: Diagnostic[],
  preamble: readonly string[],
  ending: readonly string[],
  kit: FixtureKit,
  job: boolean,
  plate: Plate,
  tools: readonly Tool[]
) {
  const output: string[] = [...preamble]
  const zones = pinZones(plate, kit)
  const radiusOf = tableRadius(plate, tools)
  const keepOut: KeepOutCrossing[] = []
  const spans: OperationSpan[] = []
  const stopLines = new Map<number, string>()
  const installLines = new Map<number, string>()
  const reviewLines = new Map<number, string>()
  const combined = resolved.length > 1
  const changes = new ToolChanges(kit.probing?.nc.measuredByChange, job)
  // A Dowel holes operation just cut its holes: the next operation waits for the pins.
  let pinsToInstall = false
  for (const { operation, nc } of resolved) {
    const startLine = output.length + 1
    output.push(`; Operation: ${operation.name}`)
    const unit = readNcUnit(nc.nc, nc.policy, combined, (words, state) =>
      kit.readNcBlock(words, state)
    )
    if (!unit.ok) {
      diagnostics.push(
        error(
          "operation-unsafe",
          `${operation.name}, line ${unit.error.line}: ${unit.error.message}`,
          {
            subject: operationSubject(operation.id),
            line: unit.error.line,
          }
        )
      )
      output.push("; Skipped: this operation cannot be combined safely.")
      spans.push({
        operationId: operation.id,
        startLine,
        endLine: output.length,
        bodyStartLine: output.length + 1,
      })
      continue
    }
    output.push(...boundary(kit))
    if (pinsToInstall) {
      output.push("; Install the dowel pins, then Continue.", "M0")
      installLines.set(output.length, operation.id)
    } else if (operation.stopBefore) {
      output.push("M0")
      stopLines.set(output.length, operation.id)
    }
    pinsToInstall = installsPins(operation)
    const bodyStartLine = output.length + 1
    const toolMap = new Map(numberedBindings(operation))
    // Travel over the pins standing for it goes over them; what cannot is reported.
    const kept = keepOutOf(
      operation,
      unit.value.lines,
      zones.get(operation.id) ?? [],
      {
        laser: nc.policy.laser === true,
        radiusOf: (tool) =>
          radiusOf(tool === null ? null : (toolMap.get(tool) ?? tool)),
      }
    )
    keepOut.push(...kept.crossings)
    changes.startOperation()
    // Where each of the operation's lines is in the program; one left out, the line after it.
    const programLines = unit.value.lines.map((line, index) => {
      const at = output.length + 1
      if (!changes.leavesOut(line.words, toolMap))
        output.push(rewrite(line, toolMap, kept.raises.get(index)))
      return at
    })
    for (const review of nc.reviewLines)
      reviewLines.set(programLines[review - 1] ?? output.length, operation.id)
    spans.push({
      operationId: operation.id,
      startLine,
      endLine: output.length,
      bodyStartLine,
    })
  }
  // The program ends as every operation starts, so no job ends with the tool in the cut; a
  // vacuum bed is released only after that, where the plate releases it at the end.
  if (resolved.length) output.push(...boundary(kit), ...ending, "M2")
  return {
    text: output.join("\n"),
    spans,
    stopLines,
    installLines,
    reviewLines,
    keepOut,
  }
}

type Parsed = {
  readonly spans: readonly OperationSpan[]
  readonly program: GCodeProgram
  readonly sections: readonly CompiledSection[]
  /** The machine whose probing and markers the sections read. */
  readonly kit: FixtureKit
}

/**
 * Keyed by the plate's operations, which commands share across edits of anything else: moving
 * the stock or the work origin keeps the program object, and every cache keyed by it.
 */
const parsedPrograms = new WeakMap<readonly Operation[], Parsed>()

const sameSpans = (a: readonly OperationSpan[], b: readonly OperationSpan[]) =>
  a.length === b.length &&
  a.every(
    (span, index) =>
      span.operationId === b[index].operationId &&
      span.startLine === b[index].startLine &&
      span.endLine === b[index].endLine &&
      span.bodyStartLine === b[index].bodyStartLine
  )

/**
 * The program and its sections, parsed again only when they would come out different: the
 * sections follow from the program, the spans, the operations' tool bindings and the machine.
 */
function parsed(
  plate: Plate,
  text: string,
  spans: readonly OperationSpan[],
  kit: FixtureKit
): Parsed {
  const previous = parsedPrograms.get(plate.operations)
  if (
    previous &&
    previous.program.source === text &&
    previous.program.name === plate.name &&
    previous.kit === kit &&
    sameSpans(previous.spans, spans)
  )
    return previous
  const program = parseGCode(text, plate.name)
  const sections = sectionsOf(plate, program, spans, kit)
  const result = { spans, program, sections, kit }
  parsedPrograms.set(plate.operations, result)
  return result
}

/** The sections of a program combined from a plate's operations, each in its operation's span. */
function sectionsOf(
  plate: Plate,
  program: GCodeProgram,
  spans: readonly OperationSpan[],
  kit: FixtureKit
): CompiledSection[] {
  const operations = new Map(
    plate.operations.map((operation) => [operation.id, operation])
  )
  return spans.flatMap((span) => {
    // Keys use the operation's own T numbers: renumbering the table keeps section ids.
    const operation = operations.get(span.operationId)
    const own = new Map(
      (operation ? numberedBindings(operation) : []).map(
        ([local, number]) => [number, local] as const
      )
    )
    return buildProgramSections(
      program,
      kit,
      { startLine: span.bodyStartLine, endLine: span.endLine },
      (tool) => own.get(tool) ?? tool
    ).map((section) => ({
      ...section,
      id: `${span.operationId}/${section.key}`,
      operationId: span.operationId,
    }))
  })
}

/**
 * The first line of the program that cannot run as written, which the preview leaves out, as a
 * diagnostic of its operation; null when every line can run.
 */
function unreadableLines(
  plate: Plate,
  program: GCodeProgram,
  spans: readonly OperationSpan[]
): Diagnostic | null {
  if (!program.unreadable) return null
  const { line, problem, count } = program.unreadable
  const { where, own, subject } = programLine(plate, spans, line)
  const more =
    count > 1 ? `; ${plural(count - 1, "more line")} cannot either` : ""
  return error(
    "nc-unreadable",
    `${where} ${own} ${NC_BLOCK_PROBLEMS[problem]}, so the machine cannot run it as written${more}.`,
    { subject, line: own }
  )
}

/**
 * The first arc of the program whose centre does not fit its end points, as a diagnostic of its
 * operation; null when there is none. The preview leaves such an arc out, but the machine still
 * moves along one: the Z1 takes the radius from the start and ends with a straight move to the
 * end point, a path no check of the plate has seen.
 */
function invalidArcs(
  plate: Plate,
  program: GCodeProgram,
  spans: readonly OperationSpan[]
): Diagnostic | null {
  if (!program.invalidArcs) return null
  const { line, count } = program.invalidArcs
  const { where, own, subject } = programLine(plate, spans, line)
  const more =
    count > 1 ? `; there are ${plural(count - 1, "more such arc")}` : ""
  return error(
    "nc-invalid-arc",
    `${where} ${own} is an arc whose centre does not fit its end points, so the machine would cut a path the preview cannot show${more}.`,
    { subject, line: own }
  )
}

/** Where a line of the program is: its operation, and its line number within it. */
function programLine(
  plate: Plate,
  spans: readonly OperationSpan[],
  line: number
) {
  const span = spans.find(
    (item) => line >= item.bodyStartLine && line <= item.endLine
  )
  const operation = plate.operations.find(
    (item) => item.id === span?.operationId
  )
  return {
    where: operation ? `${operation.name}, line` : "Line",
    own: span ? line - span.bodyStartLine + 1 : line,
    subject: operation ? operationSubject(operation.id) : PLATE_SUBJECT,
  }
}

function compileUncached(
  plate: Plate,
  tools: readonly Tool[],
  job: boolean
): CompiledPlate {
  const kit = kitForPlate(plate)
  const context: ResolveContext = { kit, tools }
  const diagnostics: Diagnostic[] = []
  const resolved: Resolved[] = []
  for (const operation of plate.operations) {
    const result = kindOf(operation).resolve(operation, plate, context)
    if (result.ok) resolved.push({ operation, nc: result.value })
    else diagnostics.push(result.error)
  }
  const lone =
    resolved.length === 1 && plate.operations.length === 1 ? resolved[0] : null
  // A vacuum bed's suction goes on before anything moves, and stays on to the program's end.
  const holdDown = plateHoldDown(plate.setup)
  // A work origin kept relative to an anchor sets the machine's work X/Y before everything.
  const preamble = [
    ...holdDownStart(holdDown),
    ...(lone?.nc.standalone ? [] : workOriginNc(plate.setup, kit)),
  ]
  let mode: CompiledPlate["mode"] = "compose"
  let text: string
  let spans: OperationSpan[]
  let stopLines = new Map<number, string>()
  let installLines = new Map<number, string>()
  let reviewLines = new Map<number, string>()
  let keepOut: readonly KeepOutCrossing[] = []
  if (!resolved.length) {
    mode = "empty"
    text = ""
    spans = []
  } else if (
    lone &&
    !preamble.length &&
    kindOf(lone.operation).verbatim &&
    !lone.operation.stopBefore &&
    identity(lone.operation)
  ) {
    // A single program is machined exactly as imported: its bytes are never rewritten.
    mode = "verbatim"
    text = lone.nc.nc
    const lineCount = text.replace(/\r\n?/g, "\n").split("\n").length
    spans = [
      {
        operationId: lone.operation.id,
        startLine: 1,
        endLine: lineCount,
        bodyStartLine: 1,
      },
    ]
    reviewLines = new Map(
      lone.nc.reviewLines.map((line) => [line, lone.operation.id])
    )
  } else {
    const composed = compose(
      resolved,
      diagnostics,
      preamble,
      holdDownEnd(holdDown),
      kit,
      job,
      plate,
      tools
    )
    text = composed.text
    keepOut = composed.keepOut
    spans = composed.spans
    stopLines = composed.stopLines
    installLines = composed.installLines
    reviewLines = composed.reviewLines
  }
  const lineCount = text ? text.split("\n").length : 0
  if (lineCount > MAX_PROGRAM_LINES || utf8ByteLength(text) > MAX_BYTES) {
    diagnostics.push(
      error("program-too-large", TOO_LARGE, { subject: PLATE_SUBJECT })
    )
    text = ""
    spans = []
    keepOut = []
    mode = "empty"
  }
  const { program, sections } = parsed(plate, text, spans, kit)
  const unreadable = unreadableLines(plate, program, spans)
  if (unreadable) diagnostics.push(unreadable)
  const arcs = invalidArcs(plate, program, spans)
  if (arcs) diagnostics.push(arcs)
  const pausePoints = pausePointsOf(
    sections,
    reviewLines,
    stopLines,
    installLines
  )
  return { mode, program, spans, sections, pausePoints, diagnostics, keepOut }
}

/** Where a combined program pauses: its pause sections, and the stops before operations. */
function pausePointsOf(
  sections: readonly CompiledSection[],
  reviewLines: ReadonlyMap<number, string>,
  stopLines: ReadonlyMap<number, string>,
  installLines: ReadonlyMap<number, string>
): PausePoint[] {
  return [
    ...sections
      .filter((section) => section.kind === "pause")
      .map((section): PausePoint => ({
        line: section.startLine,
        operationId: section.operationId,
        reason: reviewLines.has(section.startLine) ? "review" : "program",
      })),
    ...[...stopLines].map(([line, operationId]): PausePoint => ({
      line,
      operationId,
      reason: "stop-before",
    })),
    ...[...installLines].map(([line, operationId]): PausePoint => ({
      line,
      operationId,
      reason: "install-pins",
    })),
  ].sort((a, b) => a.line - b.line)
}

/**
 * A program combined from a plate's operations some other way than compiling the plate, such
 * as a resume (`compileResume`): parsed, sectioned and paused as a compiled plate is, from its
 * text, its operations' spans and the lines that stop before an operation, review a height
 * map or wait for dowel pins. Never cached, so it leaves the plate's own compiled program as it is.
 */
export function assembleCompiled(
  plate: Plate,
  text: string,
  spans: readonly OperationSpan[],
  stopLines: ReadonlyMap<number, string>,
  reviewLines: ReadonlyMap<number, string>,
  diagnostics: readonly Diagnostic[],
  installLines: ReadonlyMap<number, string> = new Map()
): CompiledPlate {
  const kit = kitForPlate(plate)
  const program = parseGCode(text, plate.name)
  const sections = sectionsOf(plate, program, spans, kit)
  const unreadable = unreadableLines(plate, program, spans)
  return {
    mode: "compose",
    program,
    spans,
    sections,
    pausePoints: pausePointsOf(sections, reviewLines, stopLines, installLines),
    diagnostics: unreadable ? [...diagnostics, unreadable] : diagnostics,
  }
}

/** The library tools a plate's table entries hold, in order; undefined where `tools` has none. */
type HeldTools = readonly (Tool | undefined)[]

const heldTools = (plate: Plate, tools: readonly Tool[]): HeldTools =>
  plate.tools.map((entry) =>
    entry.toolId === null
      ? undefined
      : tools.find((tool) => tool.id === entry.toolId)
  )

const sameTools = (a: HeldTools, b: HeldTools) =>
  a.length === b.length && a.every((tool, index) => tool === b[index])

/** How a plate's program is to be run. */
export type CompileOptions = {
  /**
   * The program is exported, to run outside Spinnvill's job engine: without its tool reset, so
   * nothing is left out that only the reset makes redundant (`ToolChange.job`). Otherwise it is
   * the program Run sends and the Job tab follows.
   */
  readonly exported?: boolean
}

/** Each plate's compiled program, with the library tools its table held when it compiled. */
const cache = new WeakMap<
  Plate,
  { readonly held: HeldTools; readonly compiled: CompiledPlate }
>()

/**
 * Pure and total: always returns a program plus diagnostics, never throws. It compiles the plate
 * as it machines (`activePlate`), without its suppressed operations. `tools` is the
 * library the plate's table refers to. Results are cached per plate object, so unchanged plates
 * (structural sharing) never recompile, and a plate whose operations did not change keeps its
 * parsed program.
 *
 * Of the library, compiling reads only the tools the table's entries hold, so a result is kept
 * while those are the same tool objects. Every library edit makes a new library array: keyed by
 * that array, editing any tool would compile every plate again, and every cache keyed by a
 * compiled plate would start over. Keyed by the held tools, editing, adding or removing a tool
 * no entry holds keeps the result, and editing, removing or restoring one an entry holds
 * compiles again.
 */
export function compilePlate(
  plate: Plate,
  tools: readonly Tool[],
  { exported = false }: CompileOptions = {}
): CompiledPlate {
  // The plate and its projection share one result, kept for the projection.
  const machined = activePlate(plate)
  // Exporting is rare: its program is compiled each time, and the cache keeps Run's.
  if (exported) return compileUncached(machined, tools, false)
  if (machined !== plate) return compilePlate(machined, tools)
  const held = heldTools(plate, tools)
  const cached = cache.get(plate)
  if (cached && sameTools(cached.held, held)) return cached.compiled
  const compiled = compileUncached(plate, tools, true)
  cache.set(plate, { held, compiled })
  return compiled
}

/**
 * One operation's own NC as a program of its own, as its source is read: what it contributes,
 * with its own tool numbers and without what combining adds, sectioned and paused as a compiled
 * plate is. An operation whose NC does not resolve is an empty program with that diagnostic.
 */
export function compileOperation(
  plate: Plate,
  operation: Operation,
  tools: readonly Tool[]
): CompiledPlate {
  const kit = kitForPlate(plate)
  const resolved = kindOf(operation).resolve(operation, plate, { kit, tools })
  if (!resolved.ok)
    return {
      mode: "empty",
      program: parseGCode("", operation.name),
      spans: [],
      sections: [],
      pausePoints: [],
      diagnostics: [resolved.error],
    }
  const { nc, reviewLines } = resolved.value
  const program = parseGCode(nc, operation.name)
  const sections = buildProgramSections(program, kit).map(
    (section): CompiledSection => ({
      ...section,
      id: `${operation.id}/${section.key}`,
      operationId: operation.id,
    })
  )
  const reviews = new Set(reviewLines)
  return {
    mode: "verbatim",
    program,
    spans: [
      {
        operationId: operation.id,
        startLine: 1,
        endLine: program.lineCount,
        bodyStartLine: 1,
      },
    ],
    sections,
    pausePoints: sections
      .filter((section) => section.kind === "pause")
      .map((section) => ({
        line: section.startLine,
        operationId: operation.id,
        reason: reviews.has(section.startLine) ? "review" : "program",
      })),
    diagnostics: [],
  }
}
