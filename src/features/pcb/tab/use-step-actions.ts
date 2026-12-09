import { useNavigate } from "@tanstack/react-router"
import { toast } from "sonner"
import { runOnlyOperations } from "@/app/job/run-selection"
import {
  plateIndex,
  useWorkspaceStore,
} from "@/app/workspace/workspace-context"
import {
  plateSide,
  TURN_BOARD_OVER,
  worksOtherSide,
} from "@/domain/pcb/board-steps"
import type { PcbTabStepState } from "@/domain/pcb/board-steps"
import { pcbStepOf } from "@/domain/pcb/process"
import type { Operation } from "@/domain/operations/operation"
import { isSuppressed } from "@/domain/plate/active"
import { createPlate, plateLabel } from "@/domain/plate/plate"
import type { Plate } from "@/domain/plate/plate"
import { newId } from "@/domain/primitives"
import { boundTools } from "@/domain/tools/tool-table"
import type { WorkspaceCommand } from "@/domain/workspace/workspace"

/**
 * Running one step of a plate's PCB: only its operations the plate machines, or, with all of
 * them suppressed, all of them included again first, in one change with selecting the plate.
 * Nothing runs: the Job tab opens with the choice, and Run there starts it.
 */
export function useRunStep(plate: Plate, state: PcbTabStepState) {
  const workspace = useWorkspaceStore()
  const navigate = useNavigate()
  const machined = state.operations.filter(
    (operation) => !isSuppressed(operation)
  )
  const off = !machined.length
  const run = () => {
    const select = { type: "plate.select", plateId: plate.id } as const
    const commands: WorkspaceCommand[] = off
      ? state.operations.map((operation) => ({
          type: "operation.suppress",
          plateId: plate.id,
          operationId: operation.id,
          value: false,
        }))
      : []
    const result = workspace.dispatch(
      commands.length
        ? { type: "batch", commands: [...commands, select] }
        : select
    )
    if (!result.ok) {
      toast.error(result.error)
      return
    }
    const current = workspace.state.plates.find(({ id }) => id === plate.id)
    if (!current) return
    runOnlyOperations(
      current,
      state.operations.map(({ id }) => id)
    )
    void navigate({ to: "/job" })
  }
  return {
    label: off ? "Unsuppress and run this step" : "Run this step",
    run,
  }
}

/** Marks a step done or not done; Undo takes it back. */
export function useMarkDone(plate: Plate) {
  const workspace = useWorkspaceStore()
  return (step: PcbTabStepState["step"]["id"], done: boolean) => {
    const result = workspace.dispatch({
      type: "plate.pcbProgress",
      plateId: plate.id,
      steps: [step],
      done,
    })
    if (!result.ok) toast.error(result.error)
    return result.ok
  }
}

/** Opens Prepare on the plate, showing an operation's settings when given. */
export function useOpenInPrepare(plate: Plate) {
  const workspace = useWorkspaceStore()
  const navigate = useNavigate()
  return (operationId?: string) => {
    workspace.dispatch({ type: "plate.select", plateId: plate.id })
    void navigate({
      to: "/prepare",
      search: operationId ? { operation: operationId } : {},
    })
  }
}

/** Opens the Job tab on the plate. */
export function useOpenInJob(plate: Plate) {
  const workspace = useWorkspaceStore()
  const navigate = useNavigate()
  return () => {
    workspace.dispatch({ type: "plate.select", plateId: plate.id })
    void navigate({ to: "/job" })
  }
}

/**
 * A copy of an operation for another plate: an operation of its own, with its tools. A layer of
 * the other side runs there, suppressed here or not.
 */
function copyFor(
  plate: Plate,
  operation: Operation,
  targetId: string
): WorkspaceCommand {
  const copy: Operation = {
    ...structuredClone(operation),
    id: newId(),
    revision: 0,
    tools: [],
  }
  if (worksOtherSide(plate, operation)) delete copy.suppressed
  const { source } = copy
  // The flipped board goes back onto the pins standing in the holes cut for the first side.
  const operationCopy: Operation =
    source.kind === "dowel-holes"
      ? {
          ...copy,
          name: "Dowel pins",
          source: { ...source, params: { ...source.params, installed: true } },
        }
      : copy
  return {
    type: "operation.add",
    plateId: targetId,
    operation: operationCopy,
    preferredTools: boundTools(plate, operation),
  }
}

/** The side a flipped plate makes: the other of this plate's. */
const otherSide = (plate: Plate) =>
  plateSide(plate) === "back" ? "front" : "back"

/** Why a plate's board cannot be flipped onto a plate of its own; null when it can. */
function flipReason(plate: Plate): string | null {
  const other = otherSide(plate)
  if (!plate.operations.some((operation) => worksOtherSide(plate, operation)))
    return `Flip board needs ${other}-side layers: import the board's ${other} copper, mask or silkscreen.`
  if (!plate.operations.some(({ source }) => source.kind === "dowel-holes"))
    return "Flip board needs alignment pins first: they put the flipped board back where it was."
  return null
}

/**
 * Flipping the board: a plate for its other side (the back, or the front of a board whose copper
 * is on the back), set up as this one, with its pins already installed (Dowel pins in the holes
 * cut for this side), its height map to probe again, and the other side's operations, which this
 * plate keeps suppressed and the new one runs. One change, which Undo takes back.
 */
export function useFlipBoard(plate: Plate) {
  const workspace = useWorkspaceStore()
  const navigate = useNavigate()
  const reason = flipReason(plate)
  const flip = () => {
    const label = plateLabel(plate, plateIndex(workspace.state, plate.id))
    const side = otherSide(plate)
    const flipped = createPlate(structuredClone(plate.setup))
    const name = `${label} ${side}`.slice(0, 200)
    const carried = plate.operations.filter(
      (operation) =>
        operation.source.kind === "dowel-holes" ||
        pcbStepOf(operation) === "height-map" ||
        worksOtherSide(plate, operation)
    )
    const commands: WorkspaceCommand[] = [
      { type: "plates.add", plates: [{ ...flipped, name }], select: true },
      ...carried.map((operation) => copyFor(plate, operation, flipped.id)),
      ...plate.operations
        .filter(
          (operation) =>
            worksOtherSide(plate, operation) && !isSuppressed(operation)
        )
        .map((operation): WorkspaceCommand => ({
          type: "operation.suppress",
          plateId: plate.id,
          operationId: operation.id,
          value: true,
        })),
    ]
    const result = workspace.dispatch({ type: "batch", commands })
    if (!result.ok) {
      toast.error(result.error)
      return
    }
    toast(`Added ${name} for the board's ${side}. ${TURN_BOARD_OVER}.`)
    void navigate({ to: "/pcb", search: {} })
  }
  return { reason, flip }
}
