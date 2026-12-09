import { readNcBlock } from "@/machine/contract"
import type { PlateAssists } from "@/machine/contract"
import { stockCuts } from "../compile/stock-depth"
import type { CompiledPlate, OperationSpan } from "../compile/compile"
import { PLATE_SUBJECT, operationSubject } from "../diagnostics"
import { fixtureModelHoldDownKind, kitForSetup } from "../fixtures/catalog"
import type { KitSubject } from "../fixtures/catalog"
import { namedFixtures } from "../fixtures/definitions"
import type { FixtureInstance } from "../fixtures/definitions"
import type { FixtureKit, VacuumHoldDownNc } from "../fixtures/fixture-kit"
import { editOperation } from "../rules/diagnostics"
import type { OperationRuleSubject, StageRule } from "../rules/stages"
import { isProbeSlot } from "../tools/tool-table"
import type { PlateHoldDown, PlateSetup } from "./plate"

/** A vacuum bed's plate holds by the machine's port, and only the user releases it. */
export const DEFAULT_HOLD_DOWN: PlateHoldDown = {
  source: "port",
  release: "confirm",
}

export const HOLD_DOWN_SOURCE_LABELS: Record<PlateHoldDown["source"], string> =
  {
    port: "Machine port (Spinnvill switches it)",
    hand: "Switched by hand at the vacuum",
  }

export const HOLD_DOWN_RELEASE_LABELS: Record<
  PlateHoldDown["release"],
  string
> = {
  confirm: "When I confirm",
  end: "At end of job",
}

/** A plate held down by a vacuum bed: its settings, the fixture, and how its program holds it. */
export type VacuumHoldDown = PlateHoldDown & {
  /** The vacuum bed, as the Fixtures panel names it. */
  readonly fixture: string
  /**
   * How the program switches the vacuum on and off; null where the user switches it at the
   * vacuum, or the machine's program cannot switch it.
   */
  readonly nc: VacuumHoldDownNc | null
}

type HoldDownSetup = KitSubject & {
  readonly fixtures: readonly FixtureInstance[]
  readonly holdDown?: PlateSetup["holdDown"]
}

/**
 * How a plate's stock is held down by an enabled vacuum bed (a fixture whose `holdDown` is
 * "vacuum"), with the plate's settings or the defaults; null for a plate on no vacuum bed.
 */
export function plateHoldDown(setup: HoldDownSetup): VacuumHoldDown | null {
  const bed = namedFixtures(setup.fixtures).find(
    ({ instance }) =>
      instance.enabled &&
      !!instance.definition.model &&
      fixtureModelHoldDownKind(instance.definition.model) === "vacuum"
  )
  if (!bed) return null
  const settings = setup.holdDown ?? DEFAULT_HOLD_DOWN
  const nc =
    settings.source === "port" ? kitForSetup(setup).vacuumHoldDown : null
  return { ...settings, fixture: bed.name, nc }
}

/**
 * The blocks a plate's program starts with to hold its vacuum bed's suction on, before its
 * first operation and any move; none where the program does not switch it.
 */
export function holdDownStart(holdDown: VacuumHoldDown | null): string[] {
  if (!holdDown?.nc) return []
  return [
    `; Hold-down: ${holdDown.fixture} holds the stock from here to the end of the program`,
    ...holdDown.nc.on(holdDown.nc.power.default),
  ]
}

/**
 * The blocks a plate's program ends with, after the tool has risen and the spindle stopped:
 * the vacuum off where the plate releases it at the end of the job; otherwise it stays on.
 */
export function holdDownEnd(holdDown: VacuumHoldDown | null): string[] {
  if (!holdDown?.nc) return []
  if (holdDown.release === "end")
    return ["; Hold-down: released at the end of the job", ...holdDown.nc.off]
  return ["; Hold-down: stays on until it is released on the Job tab"]
}

/**
 * The assists a plate runs with: on a vacuum bed the program switches, the vacuum does not
 * follow the spindle (Off leaves the machine's spindle-following mode first) and no bed
 * cleaning runs, as its sweep switches the vacuum off. Explicit On stays, for the plate's
 * diagnostics to refuse.
 */
export function holdDownAssists(
  setup: Pick<PlateSetup, "assists"> & HoldDownSetup
): PlateAssists {
  const { assists } = setup
  if (!plateHoldDown(setup)?.nc) return assists
  const off = (mode: PlateAssists["vacuum"]) => (mode === "on" ? "on" : "off")
  return {
    ...assists,
    vacuum: off(assists.vacuum),
    bedClean: off(assists.bedClean),
  }
}

/** Each compiled program's lines on which the vacuum is held, one-based; index 0 unused. */
const heldLines = new WeakMap<CompiledPlate, Uint8Array>()

/** Whether the vacuum is held on at each line of the program, the line's own block included. */
function held(compiled: CompiledPlate, nc: VacuumHoldDownNc): Uint8Array {
  const saved = heldLines.get(compiled)
  if (saved) return saved
  const { lines } = compiled.program
  const result = new Uint8Array(lines.length + 1)
  let on = false
  lines.forEach((line, index) => {
    const effect = nc.read(readNcBlock(line).words)
    if (effect) on = effect.holds
    result[index + 1] = on ? 1 : 0
  })
  heldLines.set(compiled, result)
  return result
}

const spanOf = (compiled: CompiledPlate, operationId: string) =>
  compiled.spans.find((span) => span.operationId === operationId) ?? null

/** A block of an operation's own lines, by its line in the compiled program and in its own NC. */
type OwnBlock = {
  readonly line: number
  readonly own: number
  readonly why: string
}

/** The blocks of an operation's own lines that `read` says something of. */
function ownBlocks(
  compiled: CompiledPlate,
  span: OperationSpan,
  read: (line: string) => string | null
): OwnBlock[] {
  const { lines } = compiled.program
  const found: OwnBlock[] = []
  const last = Math.min(span.endLine, lines.length)
  for (let line = span.bodyStartLine; line <= last; line++) {
    const why = read(lines[line - 1])
    if (why !== null)
      found.push({ line, own: line - span.bodyStartLine + 1, why })
  }
  return found
}

/** The plate's hold-down, where its program switches the vacuum. */
const portHoldDown = ({ plate }: OperationRuleSubject) => {
  const holdDown = plateHoldDown(plate.setup)
  return holdDown?.nc ? { ...holdDown, nc: holdDown.nc } : null
}

/** Blocks of the operation's own NC that switch the vacuum off, or set it to switch off later. */
function releases(subject: OperationRuleSubject): OwnBlock[] {
  const holdDown = portHoldDown(subject)
  const span = spanOf(subject.compiled, subject.operation.id)
  if (!holdDown || !span) return []
  return ownBlocks(subject.compiled, span, (line) => {
    const effect = holdDown.nc.read(readNcBlock(line).words)
    return effect && !effect.holds ? effect.why : null
  })
}

/** Blocks of the operation's own NC that switch the machine's vacuum port at all. */
function portSwitches(kit: FixtureKit, line: string): string | null {
  const { words } = readNcBlock(line)
  const effect = kit.vacuumHoldDown?.read(words)
  if (effect) return effect.why
  const switched = kit.switchesVacuum(words)
  if (switched === null) return null
  return switched
    ? "it switches the vacuum port on"
    : "it switches the vacuum port off"
}

/** Where the user switches the vacuum: the operation's blocks that switch the machine's port. */
function handSwitches(subject: OperationRuleSubject): OwnBlock[] {
  const holdDown = plateHoldDown(subject.plate.setup)
  const span = spanOf(subject.compiled, subject.operation.id)
  if (!holdDown || holdDown.nc || !span) return []
  return ownBlocks(subject.compiled, span, (line) =>
    portSwitches(subject.kit, line)
  )
}

/** The first line of the operation's own NC that cuts while the vacuum is not held on. */
function unheldCut(subject: OperationRuleSubject): OwnBlock | null {
  const holdDown = portHoldDown(subject)
  const span = spanOf(subject.compiled, subject.operation.id)
  if (!holdDown || !span) return null
  const on = held(subject.compiled, holdDown.nc)
  const cut = subject.compiled.program.segments.find(
    (segment) =>
      segment.line >= span.bodyStartLine &&
      segment.line <= span.endLine &&
      !segment.rapid &&
      !segment.probing &&
      !segment.routine &&
      segment.spindle > 0 &&
      !isProbeSlot(segment.tool) &&
      !on[segment.line]
  )
  if (!cut) return null
  return {
    line: cut.line,
    own: cut.line - span.bodyStartLine + 1,
    why: "the vacuum is not on",
  }
}

const lineText = (blocks: readonly OwnBlock[]) => {
  const [first] = blocks
  const more = blocks.length > 1 ? ` (and ${blocks.length - 1} more)` : ""
  return `line ${first.own}${more}`
}

const releasesVacuum: StageRule<"operation"> = {
  id: "hold-down/releases",
  stage: "operation",
  label: "Vacuum held to the end",
  description:
    "On a vacuum bed the program switches, the vacuum stays on from the program's start to its end: an operation that switches it off, or makes it follow the spindle, releases the stock mid-plate.",
  severity: "error",
  configurable: false,
  test: (subject) => !releases(subject).length,
  explain: ({ first }) => {
    const found = releases(first)
    const why = found[0]?.why ?? "it switches the vacuum off"
    return {
      problem: `${first.operation.name}, ${lineText(found)}: ${why}, releasing the stock on the vacuum bed mid-plate.`,
      advice:
        "Remove the vacuum codes from the operation (in the CAM, cut without suction or coolant): the plate holds the vacuum on from its start to its end.",
      about: operationSubject(first.operation.id),
    }
  },
  fixes: editOperation,
}

const switchesPortByHand: StageRule<"operation"> = {
  id: "hold-down/port-switched",
  stage: "operation",
  label: "Vacuum port left alone",
  description:
    "On a vacuum bed switched by hand at the vacuum, an operation that switches the machine's vacuum port may switch the bed's suction too, as the hoses are reversed.",
  severity: "warning",
  configurable: false,
  test: (subject) => !handSwitches(subject).length,
  explain: ({ first }) => {
    const found = handSwitches(first)
    const why = found[0]?.why ?? "it switches the vacuum port"
    return {
      problem: `${first.operation.name}, ${lineText(found)}: ${why}. With the hoses reversed for the vacuum bed, the port may switch the bed's suction.`,
      advice:
        "Remove the vacuum codes from the operation, or leave the vacuum's own switch on so the port cannot switch it off.",
      about: operationSubject(first.operation.id),
    }
  },
  fixes: editOperation,
}

const cutsHeld: StageRule<"operation"> = {
  id: "hold-down/cuts-unheld",
  stage: "operation",
  label: "Cuts held by the vacuum",
  description:
    "On a vacuum bed the program switches, every cut runs with the vacuum on: a cut before it is on, or after it went off, moves an unheld stock.",
  severity: "error",
  configurable: false,
  test: (subject) => unheldCut(subject) === null,
  explain: ({ first }) => {
    const cut = unheldCut(first)
    return {
      problem: `${first.operation.name} cuts at line ${cut?.own ?? 1} while the vacuum is not on, so the vacuum bed does not hold the stock.`,
      advice:
        "Switch the vacuum on before the first cut: the plate's program does so itself unless an operation switches it off.",
      about: operationSubject(first.operation.id),
    }
  },
  fixes: editOperation,
}

/** The plate's assists that would release a vacuum bed's stock: vacuum On, bed cleaning On. */
function releasingAssists(subject: OperationRuleSubject): string[] {
  const { plate, compiled, operation } = subject
  if (!portHoldDown(subject) || compiled.spans[0]?.operationId !== operation.id)
    return []
  const { assists } = plate.setup
  return [
    assists.vacuum === "on"
      ? "Vacuum On makes the vacuum follow the spindle, so every spindle stop releases the stock; set it to Off or Device setting"
      : null,
    assists.bedClean === "on"
      ? "Bed cleaning On sweeps the bed after the program and switches the vacuum off; set it to Off or Device setting"
      : null,
  ].filter((text) => text !== null)
}

const assistsHold: StageRule<"operation"> = {
  id: "hold-down/assists",
  stage: "operation",
  label: "Assists keep the vacuum on",
  description:
    "On a vacuum bed the program switches, the plate's vacuum and bed cleaning assists must not switch the vacuum: Run sets both Off unless the plate sets them On.",
  severity: "error",
  configurable: false,
  test: (subject) => !releasingAssists(subject).length,
  explain: ({ first }) => ({
    problem: `The plate is on the vacuum bed: ${releasingAssists(first).join("; ")}.`,
    about: PLATE_SUBJECT,
  }),
}

/** Whether the operation is the plate's last and cuts down to the stock's bottom. */
function freesPartsAtEnd(subject: OperationRuleSubject): boolean {
  const holdDown = portHoldDown(subject)
  if (holdDown?.release !== "end") return false
  if (subject.compiled.spans.at(-1)?.operationId !== subject.operation.id)
    return false
  const cuts = stockCuts(subject)
  return !!cuts && cuts.area.min[2] <= cuts.bottom + 0.001
}

const keepsFreedPartsHeld: StageRule<"operation"> = {
  id: "hold-down/released-at-end",
  stage: "operation",
  label: "Cut parts stay held",
  description:
    "A plate whose last operation cuts through the stock and that releases the vacuum at the end of the job leaves the cut parts loose on the bed before you lift them.",
  severity: "warning",
  configurable: false,
  test: (subject) => !freesPartsAtEnd(subject),
  explain: ({ first }) => ({
    problem: `${first.operation.name} cuts through the stock, and the plate releases the vacuum at the end of the job, so the cut parts lie loose once it ends.`,
    advice:
      "Set Release vacuum to When I confirm to keep them held until you release it on the Job tab.",
    about: PLATE_SUBJECT,
  }),
}

/** What a plate on a vacuum bed keeps for its vacuum to hold the stock from start to end. */
export const HOLD_DOWN_RULES: readonly StageRule<"operation">[] = [
  assistsHold,
  releasesVacuum,
  cutsHeld,
  switchesPortByHand,
  keepsFreedPartsHeld,
]
