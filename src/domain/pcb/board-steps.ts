import { parseGCode } from "../nc/gcode"
import type { Operation } from "../operations/operation"
import { isSuppressed } from "../plate/active"
import type { Plate } from "../plate/plate"
import { readData } from "./operation-data"
import { isBackRole, operationRole } from "./operation-settings"
import { makesPcb, pcbProcess, pcbStepOf } from "./process"
import type { PcbStep, PcbStepStatus } from "./process"
import type { PcbTabStepId } from "./progress"

/** A step the PCB tab shows: one of `PCB_PROCESS`, or the board itself before them. */
export type PcbTabStep = Omit<PcbStep, "id"> & { readonly id: PcbTabStepId }

/** The first step: the blank, where it lies, and the PCB files made of it. */
export const BOARD_STEP: PcbTabStep = {
  id: "board",
  label: "Board",
  description:
    "The blank on the bed and the PCB files made of it: its size and place, and the layers each operation takes.",
}

export type PcbTabStepState = {
  readonly step: PcbTabStep
  /** How the plate plans it (`pcbProcess`); the board is missing without stock or PCB files. */
  readonly status: PcbStepStatus
  /** Marked done in the plate's PCB progress. */
  readonly done: boolean
  /** The first step not done that the plate plans or the user does by hand. */
  readonly next: boolean
  /** Its operations, suppressed ones too, in the plate's order; the board's are its PCB files. */
  readonly operations: readonly Operation[]
}

/** Whether a step is still to do: planned, by hand or out of order, and not done. */
const toDo = (status: PcbStepStatus, done: boolean) =>
  !done && status !== "missing" && status !== "off"

/**
 * The PCB tab's steps for a plate: the board, then each step of `pcbProcess`, with which are
 * done (`Plate.pcbProgress`) and which is next.
 */
export function pcbTabSteps(plate: Plate): PcbTabStepState[] {
  const done = new Set(plate.pcbProgress?.done ?? [])
  const files = plate.operations.filter(({ source }) => source.kind === "pcb")
  const board = {
    step: BOARD_STEP,
    status: plate.setup.stock && files.length ? "planned" : "missing",
    operations: files,
  } as const
  const states = [board, ...pcbProcess(plate)]
  const next = states.findIndex(({ step, status }) =>
    toDo(status, done.has(step.id))
  )
  return states.map((state, index) => ({
    ...state,
    done: done.has(state.step.id),
    next: index === next,
  }))
}

/** Whether a Dowel holes operation stands as pins already installed, cutting nothing. */
const pinsInstalled = (operation: Operation | undefined) =>
  operation?.source.kind === "dowel-holes" &&
  operation.source.params.installed === true

/**
 * The steps a completed Run of `ran` (the plate as that Run machined it, `runPlate`) did on
 * the plate as it is now, `plate`: each step whose operations the plate machines all ran, the
 * pins installed when the Run cut their holes (it stopped for them and went on), and the board
 * once anything of it ran. Dowel holes a Run left out stand as pins installed: they ran only if
 * the plate's own do too.
 */
export function stepsRun(ran: Plate, plate: Plate): PcbTabStepId[] {
  if (!makesPcb(plate)) return []
  const own = new Map(plate.operations.map((item) => [item.id, item]))
  const ranIds = new Set(
    ran.operations
      .filter(
        (operation) =>
          !isSuppressed(operation) &&
          own.has(operation.id) &&
          pinsInstalled(operation) === pinsInstalled(own.get(operation.id))
      )
      .map(({ id }) => id)
  )
  const steps: PcbTabStepId[] = []
  for (const { step, operations } of pcbProcess(plate)) {
    const machined = operations.filter((operation) => !isSuppressed(operation))
    if (!machined.length || !machined.every(({ id }) => ranIds.has(id)))
      continue
    steps.push(step.id)
    if (step.id === "pins" && !machined.every(pinsInstalled))
      steps.push("pins-installed")
  }
  return steps.length ? ["board", ...steps] : []
}

/** The blank's size and the board's, mm, with the narrowest blank left round the board. */
export type BoardFit = {
  readonly board: readonly [width: number, depth: number]
  /** The least of the four sides' margins between the outline's toolpath and the blank's edges. */
  readonly margin: number
}

/**
 * How the board sits on the blank: the outline's toolpath (its generated program, in work
 * coordinates) against the stock's box. Null without stock or a generated outline.
 */
export function boardFit(plate: Plate): BoardFit | null {
  const { stock, stockAnchor, workOrigin } = plate.setup
  if (!stock) return null
  const min = [Infinity, Infinity]
  const max = [-Infinity, -Infinity]
  for (const operation of plate.operations) {
    const { source } = operation
    if (source.kind !== "pcb" || source.nc === null || isSuppressed(operation))
      continue
    if (pcbStepOf(operation) !== "outline") continue
    for (const { start, end, rapid } of parseGCode(source.nc).segments) {
      if (rapid) continue
      for (const axis of [0, 1]) {
        min[axis] = Math.min(min[axis], start[axis], end[axis])
        max[axis] = Math.max(max[axis], start[axis], end[axis])
      }
    }
  }
  if (!Number.isFinite(min[0]) || !Number.isFinite(min[1])) return null
  const left = stockAnchor[0] - workOrigin[0]
  const front = stockAnchor[1] - workOrigin[1]
  return {
    board: [max[0] - min[0], max[1] - min[1]],
    margin: Math.min(
      min[0] - left,
      min[1] - front,
      left + stock.width - max[0],
      front + stock.depth - max[1]
    ),
  }
}

/**
 * Whether a PCB operation works the back of the board, mirrored about the flip axis: a back
 * layer, or drilling or the outline from the back.
 */
export function worksBack(operation: Operation): boolean {
  const { source } = operation
  if (source.kind !== "pcb") return false
  const data = readData(source.data)
  if (!data) return false
  const role = operationRole(data.file)
  if (isBackRole(role)) return true
  const values = { ...data.generatedValues, ...data.values }
  if (role === "drill") return values.drillSide === "back"
  return role === "outline" && values.cutSide === "back"
}

/** Which sides of the board a plate's PCB operations work. */
export function boardSides(plate: Plate): "front" | "back" | "both" | null {
  const files = plate.operations.filter(({ source }) => source.kind === "pcb")
  if (!files.length) return null
  const back = files.filter(worksBack).length
  if (!back) return "front"
  return back === files.length ? "back" : "both"
}

/**
 * The side a plate makes its board from: its copper's when the copper it machines is all on the
 * back; without copper, the back when every PCB operation it machines works the back; else the
 * front. The other side's layers are made on a plate of their own, with the board flipped.
 */
export function plateSide(plate: Plate): "front" | "back" {
  const machined = plate.operations.filter(
    (operation) => operation.source.kind === "pcb" && !isSuppressed(operation)
  )
  const copper = machined.filter((operation) => {
    const data =
      operation.source.kind === "pcb" ? readData(operation.source.data) : null
    const role = data ? operationRole(data.file) : ""
    return role === "front" || role === "back"
  })
  const sided = copper.length ? copper : machined
  return sided.length && sided.every(worksBack) ? "back" : "front"
}

/** Whether a plate machines any PCB operation. */
const machinesPcb = (plate: Plate) =>
  plate.operations.some(
    (operation) => operation.source.kind === "pcb" && !isSuppressed(operation)
  )

/** How a board goes onto a plate that makes its other side, as the flip axis mirrors it. */
export const TURN_BOARD_OVER =
  "Turn the board over left to right, about the pins"

/**
 * Whether a plate makes its board's other side with the board turned over: it goes onto pins
 * already standing (Dowel pins, Pins already installed), and a plate before it makes the other
 * side. The first side's plate may stand on pins already installed too (pins kept in the bed),
 * but the board goes onto it as it is, so only the later plate turns it over. The back mirrors
 * about the flip axis, a line along Y, so the board turns over left to right.
 */
export function turnsBoardOver(
  plate: Plate,
  plates: readonly Plate[]
): boolean {
  const pinned = plate.operations.some(
    (operation) =>
      operation.source.kind === "dowel-holes" &&
      operation.source.params.installed === true &&
      !isSuppressed(operation)
  )
  if (!pinned || !machinesPcb(plate)) return false
  const side = plateSide(plate)
  const index = plates.findIndex(({ id }) => id === plate.id)
  return plates
    .slice(0, Math.max(index, 0))
    .some((other) => machinesPcb(other) && plateSide(other) !== side)
}

/** Whether a PCB operation works the other side of the board than its plate makes. */
export function worksOtherSide(plate: Plate, operation: Operation): boolean {
  if (operation.source.kind !== "pcb") return false
  return worksBack(operation) !== (plateSide(plate) === "back")
}
