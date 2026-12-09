import { operationSubject } from "../diagnostics"
import { formatMillimetres } from "../geometry/millimetres"
import { operationLabel } from "../operations/operation-label"
import type { Operation } from "../operations/operation"
import { isSuppressed } from "../plate/active"
import type { Plate } from "../plate/plate"
import { editOperation } from "../rules/diagnostics"
import type { OperationRuleSubject, StageRule } from "../rules/stages"
import { holeDiameters } from "./excellon"
import type { Tool } from "../tools/tool"
import { STURDY_CUTTER, holeTooWideForCutter } from "./import-defaults"
import { readData } from "./operation-data"
import { drillMethod, operationGroup } from "./operation-settings"

/** A step of making a PCB, in the order it is best made. */
export type PcbStepId =
  | "pins"
  | "pins-installed"
  | "height-map"
  | "copper"
  | "mask-applied"
  | "mask"
  | "silkscreen"
  | "holes"
  | "outline"

export type PcbStep = {
  readonly id: PcbStepId
  readonly label: string
  /** A shorter label, where the step is named in a list or a line; absent, `label`. */
  readonly short?: string
  /** What the step does and why it is where it is. */
  readonly description: string
  /** Done by hand between operations: no operation makes it. */
  readonly manual?: true
}

/**
 * Making a PCB, in order: locating pins first, so the board goes back where it was after the
 * mask; the height map on bare copper before anything cuts it; the copper; the mask applied and
 * cured by hand; then the mask cleared and the silkscreen burnt before any hole is drilled, as
 * mask fills a hole; and the outline last, freeing the board.
 */
export const PCB_PROCESS: readonly PcbStep[] = [
  {
    id: "pins",
    label: "Alignment pins",
    description:
      "Dowel holes through the board into the spoilboard, so pins put it back where it was after the mask, or flipped.",
  },
  {
    id: "pins-installed",
    label: "Install the pins",
    description:
      "By hand: the program stops after the dowel holes for the pins to be put in, through the board into the spoilboard. Every operation after it keeps clear of them.",
    manual: true,
  },
  {
    id: "height-map",
    label: "Height map",
    description:
      "Probed on the bare copper, before anything is cut: copper isolation and a rigid mask tool follow it.",
  },
  {
    id: "copper",
    label: "Copper isolation",
    description: "The traces, isolated from the copper around them.",
  },
  {
    id: "mask-applied",
    label: "Sand, then apply and cure solder mask",
    short: "Apply solder mask",
    description:
      "By hand, with the board on its pins: what clears the mask and the holes come after it.",
    manual: true,
  },
  {
    id: "mask",
    label: "Clear mask",
    description:
      "Off the pads, by the laser or milled, before the holes: mask applied after drilling fills them.",
  },
  {
    id: "silkscreen",
    label: "Silkscreen",
    description: "Burnt into the mask by the laser.",
  },
  {
    id: "holes",
    label: "Holes",
    description: "Drilled, or milled with an end mill, once the mask is cured.",
  },
  {
    id: "outline",
    label: "Outline",
    description: "Last: it frees the board from the stock.",
  },
]

/** How a step is named in a list or a line: its short label, else its label. */
export const stepShortLabel = (step: Pick<PcbStep, "label" | "short">) =>
  step.short ?? step.label

const RANK = new Map(PCB_PROCESS.map(({ id }, index) => [id, index]))

/** The step an operation makes; null for one that makes none, such as a Z surface probe. */
export function pcbStepOf(operation: Operation): PcbStepId | null {
  const { source } = operation
  if (source.kind === "dowel-holes") return "pins"
  if (source.kind === "probing")
    return source.task === "grid" ? "height-map" : null
  if (source.kind !== "pcb") return null
  const group = operationGroup(readData(source.data)?.file.role ?? null)
  switch (group) {
    case "isolation":
      return "copper"
    case "mask":
    case "laser-mask":
      return "mask"
    case "laser-silk":
      return "silkscreen"
    case "drilling":
      return "holes"
    case "outline":
      return "outline"
    case null:
      return null
  }
}

/** Whether a plate makes a PCB: it has PCB operations. */
export const makesPcb = (plate: Plate) =>
  plate.operations.some(({ source }) => source.kind === "pcb")

/**
 * The rank an operation is put in by the recommended order: its step's, a laser test grid just
 * before clearing the mask it is for, and any other operation with the step after it, so a Z
 * surface probe stays before the copper it sets.
 */
function ranks(operations: readonly Operation[]): number[] {
  const own = operations.map((operation): number | null => {
    const step = pcbStepOf(operation)
    if (step) return RANK.get(step) ?? null
    if (operation.source.kind === "laser-grid")
      return (RANK.get("mask") ?? 0) - 0.5
    return null
  })
  let next = PCB_PROCESS.length
  const result: number[] = []
  for (let index = own.length - 1; index >= 0; index--) {
    const rank = own[index]
    if (rank !== null) next = rank
    result[index] = rank ?? next - 0.25
  }
  return result
}

/**
 * The plate's operations in the recommended order (`PCB_PROCESS`), by id: by step, keeping the
 * order of those in one step and of operations that make none with the step after them.
 */
export function recommendedOrder(plate: Plate): string[] {
  const rank = ranks(plate.operations)
  return plate.operations
    .map((operation, index) => ({ id: operation.id, rank: rank[index], index }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ id }) => id)
}

/** Whether the plate's operations are already in the recommended order. */
export const inRecommendedOrder = (plate: Plate) =>
  recommendedOrder(plate).every(
    (id, index) => plate.operations[index]?.id === id
  )

/** Where a step stands on a plate. */
export type PcbStepStatus =
  /** Its operations are on the plate, in order. */
  | "planned"
  /** Its operations run after a later step's. */
  | "out-of-order"
  /** It has operations, all suppressed. */
  | "off"
  /** No operation makes it. */
  | "missing"
  /** It is done by hand. */
  | "manual"

export type PcbStepState = {
  readonly step: PcbStep
  readonly status: PcbStepStatus
  /** Its operations on the plate, suppressed ones too, in the plate's order. */
  readonly operations: readonly Operation[]
}

/**
 * Each step of making a PCB as the plate plans it: its operations, and whether they run in order
 * among those the plate machines (not suppressed).
 */
export function pcbProcess(plate: Plate): PcbStepState[] {
  const active = plate.operations.filter(
    (operation) => !isSuppressed(operation)
  )
  const stepRank = (operation: Operation) => {
    const step = pcbStepOf(operation)
    return step ? (RANK.get(step) ?? -1) : -1
  }
  const outOfOrder = new Set<PcbStepId>()
  active.forEach((operation, index) => {
    const rank = stepRank(operation)
    const step = pcbStepOf(operation)
    if (!step) return
    const late = active
      .slice(0, index)
      .some((before) => stepRank(before) > rank)
    if (late) outOfOrder.add(step)
  })
  return PCB_PROCESS.map((step): PcbStepState => {
    const operations = plate.operations.filter(
      (operation) => pcbStepOf(operation) === step.id
    )
    const machined = operations.filter((operation) => !isSuppressed(operation))
    let status: PcbStepStatus = "planned"
    if (step.manual) status = "manual"
    else if (!operations.length) status = "missing"
    else if (!machined.length) status = "off"
    else if (outOfOrder.has(step.id)) status = "out-of-order"
    return { step, status, operations }
  })
}

/** Whether a plate burns mask or silkscreen with the laser but has no test grid to find how. */
export const laserWithoutTestGrid = (plate: Plate) =>
  plate.operations.some((operation) => {
    if (operation.source.kind !== "pcb") return false
    const group = operationGroup(
      readData(operation.source.data)?.file.role ?? null
    )
    return group === "laser-mask" || group === "laser-silk"
  }) && !plate.operations.some(({ source }) => source.kind === "laser-grid")

const mm = (value: number) => formatMillimetres(Number(value.toFixed(2)))

/** The operations of the subject's plate before it. */
function operationsBefore({
  operation,
  plate,
}: OperationRuleSubject): Operation[] {
  const index = plate.operations.findIndex(({ id }) => id === operation.id)
  return plate.operations.slice(0, Math.max(0, index))
}

/** The first drill operation before a mask-clearing one; null for any other. */
function holesBeforeMask(subject: OperationRuleSubject): Operation | null {
  if (pcbStepOf(subject.operation) !== "mask") return null
  return (
    operationsBefore(subject).find(
      (operation) => pcbStepOf(operation) === "holes"
    ) ?? null
  )
}

const maskBeforeHoles: StageRule<"operation"> = {
  id: "pcb/mask-after-holes",
  stage: "operation",
  label: "Mask cleared before the holes",
  description:
    "Solder mask is applied by hand just before the operations that clear it. Drilled before them, the holes fill with mask.",
  severity: "warning",
  configurable: true,
  test: (subject) => !holesBeforeMask(subject),
  explain: ({ first }) => {
    const holes = holesBeforeMask(first)
    return {
      problem: `${operationLabel(first.operation)} clears the mask after ${holes ? operationLabel(holes) : "the holes"}: the mask applied before it fills holes already drilled.`,
      advice:
        "Put the holes after clearing the mask and burning the silkscreen: Reorder to recommended in the PCB tab does.",
      about: operationSubject(first.operation.id),
    }
  },
  fixes: editOperation,
}

/** The first mask-clearing operation before a height map on a PCB plate; null for any other. */
function maskBeforeHeightMap(subject: OperationRuleSubject): Operation | null {
  if (pcbStepOf(subject.operation) !== "height-map" || !makesPcb(subject.plate))
    return null
  return (
    operationsBefore(subject).find(
      (operation) => pcbStepOf(operation) === "mask"
    ) ?? null
  )
}

const heightMapFirst: StageRule<"operation"> = {
  id: "pcb/height-map-after-mask",
  stage: "operation",
  label: "Height map before the mask",
  description:
    "A PCB's height map is probed on its bare copper, before the copper is isolated. Probed after the mask, the probe touches cured mask, and what ran before it went without it.",
  severity: "warning",
  configurable: true,
  test: (subject) => !maskBeforeHeightMap(subject),
  explain: ({ first }) => {
    const mask = maskBeforeHeightMap(first)
    return {
      problem: `${operationLabel(first.operation)} probes after ${mask ? operationLabel(mask) : "the mask is cleared"}: the probe touches mask rather than copper, and the copper isolated before it followed none.`,
      advice:
        "Probe the height map before the copper isolation, on the bare copper: Reorder to recommended in the PCB tab does.",
      about: operationSubject(first.operation.id),
    }
  },
  fixes: editOperation,
}

/**
 * The end mill a Mill drill operation circles its holes with, mm: the diameter it was generated
 * with or set to, else that of its library tool, which generating it takes. Null for any other
 * operation, or when neither says.
 */
export function millDrillCutter(
  operation: Operation,
  tools: readonly Tool[]
): number | null {
  const { source } = operation
  if (source.kind !== "pcb" || pcbStepOf(operation) !== "holes") return null
  const data = readData(source.data)
  if (!data || drillMethod(data) !== "mill") return null
  const values = data.generatedValues ?? data.values
  const chosen = Number(values.milldrillDiameter)
  if (chosen > 0) return chosen
  const diameter = tools.find((tool) => tool.id === data.toolId)?.diameter
  return diameter != null && diameter > 0 ? diameter : null
}

/** Whether a hole is too wide for the end mill circling it, as an import chooses mills by. */
export { holeTooWideForCutter }

/**
 * A Mill drill operation's widest hole and end mill (`millDrillCutter`), mm, where the hole is
 * too wide for it (`holeTooWideForCutter`). Null for any other.
 */
function wideMilledHole(
  subject: OperationRuleSubject
): { readonly hole: number; readonly cutter: number } | null {
  const cutter = millDrillCutter(subject.operation, subject.tools)
  const { source } = subject.operation
  if (cutter === null || source.kind !== "pcb") return null
  const data = readData(source.data)
  const hole = data ? holeDiameters(data.file.content).at(0) : undefined
  if (hole === undefined) return null
  return holeTooWideForCutter(hole, cutter) ? { hole, cutter } : null
}

const milledHoleCutter: StageRule<"operation"> = {
  id: "pcb/mill-drill-cutter",
  stage: "operation",
  label: "Milled holes fit the end mill",
  description:
    "Mill drill circles each hole with one end mill. A thin mill going round a hole many times its width, through the board, deflects and snaps: wide holes take a wider mill.",
  severity: "warning",
  configurable: true,
  test: (subject) => !wideMilledHole(subject),
  explain: ({ first }) => {
    const wide = wideMilledHole(first)
    return {
      problem: wide
        ? `${operationLabel(first.operation)} mills holes up to ${mm(wide.hole)} mm with a ${mm(wide.cutter)} mm end mill, which snaps going round holes that wide.`
        : `${operationLabel(first.operation)} mills holes too wide for its end mill.`,
      advice: `Mill these holes with a flat end mill of at least ${mm(STURDY_CUTTER)} mm. Holes narrower than it take a drill, or a second Mill drill operation of the same file with a thinner mill.`,
      about: operationSubject(first.operation.id),
    }
  },
  fixes: editOperation,
}

/** How a PCB plate orders its operations, and what its holes are cut with. */
export const PCB_PROCESS_RULES: readonly StageRule<"operation">[] = [
  maskBeforeHoles,
  heightMapFirst,
  milledHoleCutter,
]

/** The rules whose findings the PCB tab shows with its steps. */
export const PCB_PROCESS_RULE_IDS: ReadonlySet<string> = new Set([
  ...PCB_PROCESS_RULES.map(({ id }) => id),
  "pcb/mask-height-map",
])

/**
 * The checks of a plate's board as a whole, which the PCB tab's Board step shows and counts: where
 * its files were plotted from, whether it lands on the stock, and its sides.
 */
export const PCB_BOARD_RULE_IDS: ReadonlySet<string> = new Set([
  "pcb/plot-origin",
  "pcb/outside-stock",
  "pcb/same-side",
  "pcb/other-side-layer",
])
