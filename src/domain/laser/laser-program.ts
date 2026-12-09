import { readNcBlock } from "@/machine/contract"
import type { NcPolicy } from "../compile/nc-unit"
import type { GCodeSegment } from "../nc/gcode"
import { error, operationSubject } from "../diagnostics"
import type { Diagnostic } from "../diagnostics"
import type { MachineLaser } from "../fixtures/fixture-kit"
import type { ResolveContext, ResolvedNc } from "../operations/kinds"
import type { Operation } from "../operations/operation"
import type { Plate } from "../plate/plate"
import { fail, ok } from "../primitives"
import type { Result } from "../primitives"
import { isLaser } from "../tools/tool"
import { number } from "./laser-body.mjs"

/** What a laser operation's NC may contain: its machine's laser mode. */
export const LASER_NC: NcPolicy = {
  probing: "none",
  anchoredProbing: false,
  laser: true,
}

/** A line's S words as the share of full power `fullPower` stands for; the line as it is at 1. */
function scaled(line: string, fullPower: number): string {
  if (fullPower === 1) return line
  const block = readNcBlock(line)
  let result = line
  for (const word of [...block.words].reverse())
    if (word.letter === "S")
      result = `${result.slice(0, word.start)}S${number(word.value * fullPower)}${result.slice(word.end)}`
  return result
}

/**
 * Machine-neutral laser moves (`laserBody`) as the machine runs them: in its laser mode, entered
 * before the first move and left after the last, with each S the share of the machine's full
 * power. Comments before the moves stay first.
 */
export function laserProgram(body: string, laser: MachineLaser): string {
  const lines = body.split(/\r?\n/)
  const first = lines.findIndex((line) => readNcBlock(line).code !== "")
  const at = first < 0 ? lines.length : first
  return [
    ...lines.slice(0, at),
    ...laser.begin,
    ...lines.slice(at).map((line) => scaled(line, laser.fullPower)),
    ...laser.end,
  ].join("\n")
}

/**
 * Why a laser operation does not run on its plate: a machine without a laser, or a tool other
 * than a laser in the entry its moves run with (the program's tool, as they select none). A tool
 * the library does not hold is the tool rules' to report.
 */
function laserIssue(
  operation: Operation,
  plate: Plate,
  context: ResolveContext
): Diagnostic | null {
  const subject = operationSubject(operation.id)
  if (!context.kit.laser)
    return error(
      "laser-unsupported",
      `${operation.name}: the ${context.kit.name} has no laser.`,
      { subject }
    )
  const entry =
    operation.tools.find((binding) => binding.local === null)?.plate ?? null
  const id = plate.tools.find((item) => item.number === entry)?.toolId
  const tool = context.tools.find((item) => item.id === id)
  if (tool && !isLaser(tool))
    return error(
      "laser-tool",
      `${operation.name}: ${tool.name} is not a laser. A laser operation runs with a laser module.`,
      { subject, fix: { kind: "assign-tool", toolNumber: entry } }
    )
  return null
}

/** A laser operation's moves in its machine's laser mode, or why they do not run. */
export function resolveLaser(
  operation: Operation,
  plate: Plate,
  context: ResolveContext,
  body: string
): Result<ResolvedNc, Diagnostic> {
  const issue = laserIssue(operation, plate, context)
  if (issue) return fail(issue)
  return ok({
    nc: laserProgram(body, context.kit.laser!),
    policy: LASER_NC,
    reviewLines: [],
  })
}

/**
 * The share of full power each line's laser moves burn at, by line: the moves its machine makes
 * with the laser module (`MachineLaser.toolNumber`) other than rapids, at the line's highest S.
 */
export function laserPowerByLine(
  segments: readonly GCodeSegment[],
  laser: MachineLaser
): ReadonlyMap<number, number> {
  const powers = new Map<number, number>()
  for (const segment of segments) {
    if (segment.rapid || segment.tool !== laser.toolNumber) continue
    const share = segment.spindle / laser.fullPower
    powers.set(segment.line, Math.max(powers.get(segment.line) ?? 0, share))
  }
  return powers
}
