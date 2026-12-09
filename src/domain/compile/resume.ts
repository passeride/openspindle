import { readNcBlock } from "@/machine/contract"
import type { NcBlock } from "@/machine/contract"
import { kitForPlate } from "../fixtures/catalog"
import { formatMillimetres } from "../geometry/millimetres"
import type { GCodeProgram, GCodeSegment, Point3 } from "../nc/gcode"
import { initialModalState, nextModalState } from "../nc/modal-state"
import type { ModalState } from "../nc/modal-state"
import type { Operation } from "../operations/operation"
import type { Plate } from "../plate/plate"
import { fail, ok } from "../primitives"
import type { Result } from "../primitives"
import { assembleCompiled, boundary } from "./compile"
import type { CompiledPlate, OperationSpan } from "./compile"

/** Where a resume starts in the program a job ran, and what it starts with. */
export type ResumePoint = {
  /** The line of the job's program the resume plays on from. */
  readonly line: number
  readonly operationId: string
  /**
   * Where the tool's tip is as that line starts, in work coordinates (mm); null when the
   * operation runs again from its start, which approaches its first cut itself.
   */
  readonly position: Point3 | null
  /** The operation runs again whole: the line is at or before its first cut. */
  readonly fromStart: boolean
}

/** The lines a resume point may be moved back to, in the job's program. */
export type ResumeTargets = {
  /** Where the cut the line belongs to plunged: after the last rapid before it. */
  readonly pass: number
  /** The start of the operation the line belongs to. */
  readonly operation: number
}

/** What a resume runs, besides the operations from its point on. */
export type ResumeOptions = {
  /** The line of the job's program to play on from. */
  readonly line: number
  /** Run the plate's height map probing again before the resumed operation. */
  readonly heightMap: boolean
}

export type ResumeProgram = {
  readonly compiled: CompiledPlate
  readonly point: ResumePoint
  /** The height map operations before the resumed one, which the resume can run again. */
  readonly heightMaps: readonly Operation[]
  /** The line of the resume program that plays the job's resume line. */
  readonly resumeLine: number
  /** The lines of the job's program the resume leaves out, inclusive. */
  readonly skipped: { readonly start: number; readonly end: number } | null
}

/** Whether an operation probes a height map, which the machine applies to what follows. */
export const probesHeightMap = (operation: Operation) =>
  operation.source.kind === "probing" && operation.source.task === "grid"

const EPSILON = 1e-6

/** A feed move that cuts: not a rapid, nor probing. */
const cuts = (segment: GCodeSegment) => !segment.rapid && !segment.probing

/** The span whose operation a line belongs to: its header and boundary included. */
const spanAt = (spans: readonly OperationSpan[], line: number) =>
  spans.find((span) => line >= span.startLine && line <= span.endLine) ?? null

/** The span that runs at a line: the one it is in, else the next one after it. */
function spanFrom(spans: readonly OperationSpan[], line: number) {
  return spanAt(spans, line) ?? spans.find((span) => span.startLine > line)
}

/** The indexes of a program's moves on the lines of one span's operation's own NC. */
function spanMoves(program: GCodeProgram, span: OperationSpan): number[] {
  const indexes: number[] = []
  program.segments.forEach((segment, index) => {
    if (segment.line >= span.bodyStartLine && segment.line <= span.endLine)
      indexes.push(index)
  })
  return indexes
}

/** Where a segment starts in the machine's work coordinates, less the work offset in effect. */
function workPoint(
  program: GCodeProgram,
  index: number,
  point: Point3
): Point3 {
  let offset: Point3 = [0, 0, 0]
  for (const entry of program.offsets) {
    if (entry.segment > index) break
    offset = entry.offset
  }
  return [point[0] - offset[0], point[1] - offset[1], point[2] - offset[2]]
}

/** The first line of an operation's own NC that cuts; null when it cuts nothing. */
function firstCut(program: GCodeProgram, moves: readonly number[]) {
  const index = moves.find((move) => cuts(program.segments[move]))
  return index === undefined ? null : program.segments[index].line
}

/** Whether an operation of the job's program probes: it runs again only whole. */
const probes = (program: GCodeProgram, moves: readonly number[]) =>
  moves.some((move) => program.segments[move].probing)

/**
 * Where a resume from a line starts: the first move on that line or after it, in the line's
 * operation. The operation runs again from its start when the line comes at or before its
 * first cut, or the operation probes. Null when nothing is left from the line on.
 */
export function resumePointAt(
  compiled: CompiledPlate,
  line: number
): ResumePoint | null {
  const { program, spans } = compiled
  let span = spanFrom(spans, line)
  let at = line
  while (span) {
    const moves = spanMoves(program, span)
    const first = firstCut(program, moves)
    const start = Math.max(at, span.bodyStartLine)
    const fromStart = first === null || start <= first || probes(program, moves)
    if (fromStart)
      return {
        line: span.startLine,
        operationId: span.operationId,
        position: null,
        fromStart: true,
      }
    const move = moves.find((index) => program.segments[index].line >= start)
    if (move !== undefined)
      return {
        line: start,
        operationId: span.operationId,
        position: workPoint(program, move, program.segments[move].start),
        fromStart: false,
      }
    // Nothing moves from the line to the operation's end: the next operation follows.
    at = span.endLine + 1
    span = spans.find((item) => item.startLine > span!.endLine)
  }
  return null
}

/**
 * The lines a resume point may go back to: where the cut it is in plunged, after the last
 * rapid before it (the pass before that when the point is already there), and its operation's
 * start.
 */
export function resumeTargets(
  compiled: CompiledPlate,
  point: ResumePoint
): ResumeTargets {
  const { program, spans } = compiled
  const span = spans.find((item) => item.operationId === point.operationId)
  if (!span || point.fromStart)
    return { pass: point.line, operation: point.line }
  const before = spanMoves(program, span)
    .map((index) => program.segments[index])
    .filter((segment) => segment.line < point.line)
  // The first cut after the last rapid among the moves before `end`.
  const plungeBefore = (end: number) => {
    let line: number | null = null
    for (let index = end - 1; index >= 0; index--) {
      const segment = before[index]
      if (segment.rapid) break
      if (cuts(segment)) line = segment.line
    }
    return line
  }
  let plunge = plungeBefore(before.length)
  // Already where a pass plunges: the pass before it.
  if (plunge === null) {
    let end = before.length
    while (end > 0 && before[end - 1].rapid) end--
    plunge = plungeBefore(end)
  }
  return { pass: plunge ?? span.startLine, operation: span.startLine }
}

/** The state of the job's program as a line starts: what every line before it set. */
function stateBefore(lines: readonly string[], line: number): ModalState {
  let state = initialModalState()
  for (let index = 0; index < line - 1 && index < lines.length; index++)
    state = nextModalState(state, readNcBlock(lines[index]))
  return state
}

const mCodes = (block: NcBlock) =>
  block.words.filter((word) => word.letter === "M").map((word) => word.value)
const gCodes = (block: NcBlock) =>
  block.words.filter((word) => word.letter === "G").map((word) => word.value)
const AXES = new Set(["X", "Y", "Z", "A", "B", "C", "I", "J", "K", "R"])
const MOTION_G = new Set([0, 1, 2, 3, 28, 30, 38, 53])
/** Program ends, pauses and the spindle and coolant: the resume sets those itself. */
const RESUME_SETS_M = new Set([0, 1, 2, 3, 4, 5, 7, 8, 9, 30])

/** The spindle and coolant an operation left on before a line, as its M codes set them. */
function spindleAndCoolant(lines: readonly string[], from: number, to: number) {
  let direction: 3 | 4 | null = null
  let mist = false
  let flood = false
  for (let index = from - 1; index < to - 1; index++) {
    const block = readNcBlock(lines[index])
    if (block.problem) continue
    for (const m of mCodes(block)) {
      if (m === 3 || m === 4) direction = m
      else if (m === 5 || m === 6) direction = null
      else if (m === 7) mist = true
      else if (m === 8) flood = true
      else if (m === 9) {
        mist = false
        flood = false
      }
    }
  }
  return { direction, mist, flood }
}

/**
 * What an operation sets before its first cut, without moving: its tool change, modes and the
 * machine's own codes (such as a laser's), as it wrote them. Moves, ends, pauses, the spindle
 * and coolant are left out: the resume travels to its point first and starts them there.
 */
function leadIn(lines: readonly string[], from: number, to: number): string[] {
  const kept: string[] = []
  for (let index = from - 1; index < to - 1; index++) {
    const block = readNcBlock(lines[index])
    if (block.problem || !block.words.length || block.message !== null) continue
    if (block.words.some((word) => AXES.has(word.letter))) continue
    if (gCodes(block).some((g) => MOTION_G.has(Math.trunc(g)))) continue
    if (mCodes(block).some((m) => RESUME_SETS_M.has(m))) continue
    kept.push(lines[index])
  }
  return kept
}

/** The last line before `to` that changes tools (M6), from `from` on; null for none. */
function lastToolChange(lines: readonly string[], from: number, to: number) {
  for (let line = to - 1; line >= from; line--) {
    const block = readNcBlock(lines[line - 1])
    if (!block.problem && mCodes(block).includes(6)) return line
  }
  return null
}

/**
 * The highest a rapid of the operation went in Z before its resume move: above its work. Null
 * when it made none, and the resume feeds down from the machine's clearance.
 */
function rapidHeight(
  program: GCodeProgram,
  moves: readonly number[],
  line: number
): number | null {
  let height: number | null = null
  for (const index of moves) {
    const segment = program.segments[index]
    if (segment.line >= line) break
    // Only a rapid's own Z: one in X and Y keeps a Z the program may not have been at, as
    // the machine's own retracts (G53) are not followed here.
    if (
      !segment.rapid ||
      Math.abs(segment.end[2] - segment.start[2]) <= EPSILON
    )
      continue
    const z = workPoint(program, index, segment.end)[2]
    height = height === null ? z : Math.max(height, z)
  }
  return height
}

/** The feed the operation plunged at last before its resume move, mm/min. */
function plungeFeed(
  program: GCodeProgram,
  moves: readonly number[],
  line: number,
  fallback: number | null
): number | null {
  let feed: number | null = null
  let lowest: number | null = null
  for (const index of moves) {
    const segment = program.segments[index]
    if (segment.line >= line) break
    if (!cuts(segment)) continue
    lowest = lowest === null ? segment.feed : Math.min(lowest, segment.feed)
    const down = segment.start[2] - segment.end[2]
    const across = Math.hypot(
      segment.end[0] - segment.start[0],
      segment.end[1] - segment.start[1]
    )
    if (down > EPSILON && across <= down) feed = segment.feed
  }
  return feed ?? lowest ?? fallback
}

const mm = formatMillimetres

/**
 * A line of the job's program as the resume plays it first: with the motion mode in effect
 * written on it when it moves without one, so it moves as it did in the job.
 */
function withMotion(text: string, motion: ModalState["motion"]) {
  const block = readNcBlock(text)
  if (block.problem || motion === null) return text
  const moves = block.words.some((word) => AXES.has(word.letter))
  const names = gCodes(block).some(
    (g) => g >= 0 && g <= 3 && Number.isInteger(g)
  )
  return moves && !names ? `G${motion} ${text.trimStart()}` : text
}

/** The modes the job's program had set at the resume line, which the resume sets again. */
function modes(state: ModalState): string[] {
  const lines: string[] = []
  if (state.units === 20) lines.push("G20")
  const words = [state.distance, state.plane, state.workOffset].flatMap(
    (code) => (code === null ? [] : [`G${code}`])
  )
  if (state.absoluteCentres) words.push("G90.1")
  if (words.length) lines.push(words.join(" "))
  if (state.feed !== null) lines.push(`F${state.feed}`)
  return lines
}

/**
 * The program that resumes a job from a line of the program it ran, with the plate it ran: the
 * plate's preamble (its work offsets), then, when asked, its height map probing again, then the
 * resumed operation from that line, and every operation after it as the job had them, to the
 * program's end. An operation resumed partway first sets what it set before its first cut (its
 * tool change, so the machine changes and measures the cutter again, and its own codes),
 * retracts to the machine's clearance, travels there to above its point, starts the spindle and
 * coolant as they were, comes down by rapid only to the highest its rapids went before the
 * point, feeds down to the point at the operation's plunge feed, and sets the modes and feed in
 * effect there. Never a rapid into the work. An operation resumed at or before its first cut, or
 * one that probes, runs again whole.
 */
export function compileResume(
  plate: Plate,
  original: CompiledPlate,
  options: ResumeOptions
): Result<ResumeProgram> {
  const { program, spans } = original
  if (original.mode === "empty" || !spans.length)
    return fail("The job's program is empty.")
  const point = resumePointAt(original, options.line)
  if (!point) return fail("Nothing of the job's program is left to run.")
  const kit = kitForPlate(plate)
  const lines = program.lines
  const spanIndex = spans.findIndex(
    (span) => span.operationId === point.operationId
  )
  const span = spans[spanIndex]
  const operations = new Map(plate.operations.map((item) => [item.id, item]))
  const operation = operations.get(span.operationId)
  const name = operation?.name ?? "Operation"
  const heightMapSpans = spans.slice(0, spanIndex).filter((item) => {
    const found = operations.get(item.operationId)
    return !!found && probesHeightMap(found)
  })
  const heightMaps = heightMapSpans.flatMap(
    (item) => operations.get(item.operationId) ?? []
  )

  const output: string[] = lines.slice(0, spans[0].startLine - 1)
  const newSpans: OperationSpan[] = []
  const stopLines = new Map<number, string>()
  const reviewLines = new Map<number, string>()
  const installLines = new Map<number, string>()
  const stops = original.pausePoints.filter(
    (pause) => pause.reason === "stop-before"
  )
  const reviews = original.pausePoints.filter(
    (pause) => pause.reason === "review"
  )
  const installs = original.pausePoints.filter(
    (pause) => pause.reason === "install-pins"
  )
  /** Copies lines of the job's program from `from` on, keeping their pauses' reasons. */
  const copy = (from: number, to: number) => {
    const shift = output.length + 1 - from
    output.push(...lines.slice(from - 1, to))
    for (const pause of stops)
      if (pause.line >= from && pause.line <= to)
        stopLines.set(pause.line + shift, pause.operationId)
    for (const pause of reviews)
      if (pause.line >= from && pause.line <= to)
        reviewLines.set(pause.line + shift, pause.operationId)
    for (const pause of installs)
      if (pause.line >= from && pause.line <= to)
        installLines.set(pause.line + shift, pause.operationId)
    return shift
  }
  const shifted = (item: OperationSpan, shift: number): OperationSpan => ({
    operationId: item.operationId,
    startLine: item.startLine + shift,
    endLine: item.endLine + shift,
    bodyStartLine: item.bodyStartLine + shift,
  })

  if (options.heightMap)
    for (const item of heightMapSpans)
      newSpans.push(shifted(item, copy(item.startLine, item.endLine)))

  let resumeLine: number
  let tail: number
  if (point.fromStart || !point.position) {
    resumeLine = output.length + 1
    tail = copy(span.startLine, lines.length)
    newSpans.push(shifted(span, tail))
  } else {
    const startLine = output.length + 1
    const moves = spanMoves(program, span)
    // What it set up for its tool last, up to its first cut after: a program of many tools
    // changes them within one operation.
    const change = lastToolChange(lines, span.bodyStartLine, point.line)
    const setupFrom = change ?? span.bodyStartLine
    const first =
      firstCut(
        program,
        moves.filter((index) => program.segments[index].line >= setupFrom)
      ) ?? point.line
    const state = stateBefore(lines, point.line)
    const { direction, mist, flood } = spindleAndCoolant(
      lines,
      span.bodyStartLine,
      point.line
    )
    const [x, y, z] = point.position
    const safe = rapidHeight(program, moves, point.line)
    const feed = plungeFeed(program, moves, point.line, state.feed)
    output.push(
      `; Operation: ${name}`,
      `; Resume from line ${point.line} at X${mm(x)} Y${mm(y)} Z${mm(z)}`,
      ...boundary(kit)
    )
    const bodyStartLine = output.length + 1
    output.push(...leadIn(lines, setupFrom, Math.min(first, point.line)))
    const approachModes = ["G21 G90 G17 G94"]
    if (state.workOffset !== null) approachModes.push(`G${state.workOffset}`)
    output.push(
      approachModes.join(" "),
      kit.clearanceRetract,
      `G0 X${mm(x)} Y${mm(y)}`
    )
    if (direction !== null)
      output.push(
        state.spindleSpeed === null
          ? `M${direction}`
          : `S${state.spindleSpeed} M${direction}`
      )
    if (mist) output.push("M7")
    if (flood) output.push("M8")
    if (safe !== null && safe >= z - EPSILON) {
      output.push(`G0 Z${mm(safe)}`)
      if (safe - z > EPSILON)
        output.push(`G1 Z${mm(z)}${feed === null ? "" : ` F${mm(feed)}`}`)
    } else output.push(`G1 Z${mm(z)}${feed === null ? "" : ` F${mm(feed)}`}`)
    output.push(...modes(state))
    resumeLine = output.length + 1
    output.push(withMotion(lines[point.line - 1], state.motion))
    tail = copy(point.line + 1, lines.length)
    // The first line was written apart: the copy's shift counts from the line after it.
    newSpans.push({
      operationId: span.operationId,
      startLine,
      bodyStartLine,
      endLine: span.endLine + tail,
    })
  }
  for (const item of spans.slice(spanIndex + 1))
    newSpans.push(shifted(item, tail))

  const skippedEnd = point.fromStart ? span.startLine - 1 : point.line - 1
  return ok({
    compiled: assembleCompiled(
      plate,
      output.join("\n"),
      newSpans,
      stopLines,
      reviewLines,
      [],
      installLines
    ),
    point,
    heightMaps,
    resumeLine,
    skipped:
      skippedEnd >= spans[0].startLine
        ? { start: spans[0].startLine, end: skippedEnd }
        : null,
  })
}
