import { useId, useState } from "react"
import { useNavigate } from "@tanstack/react-router"
import { toast } from "sonner"
import { CircuitBoard, ListOrdered, Plus } from "lucide-react"
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { MeasurementInput } from "@/components/workspace/measurement-input"
import { ReasonButton } from "@/components/workspace/reason-button"
import { useKeyedDiagnostics } from "@/app/workspace/use-plate-diagnostics"
import { useWorkspaceStore } from "@/app/workspace/workspace-context"
import { kitForPlate } from "@/domain/fixtures/catalog"
import { formatMillimetres } from "@/domain/geometry/millimetres"
import { dowelHoleDiameter } from "@/domain/operations/dowel-holes"
import { isLaserOperation } from "@/domain/laser/laser-operation"
import { isSuppressed } from "@/domain/plate/active"
import type { Plate } from "@/domain/plate/plate"
import { pcbTabSteps } from "@/domain/pcb/board-steps"
import type { PcbTabStepState } from "@/domain/pcb/board-steps"
import {
  PCB_PROCESS_RULE_IDS,
  inRecommendedOrder,
  laserWithoutTestGrid,
  recommendedOrder,
  stepShortLabel,
} from "@/domain/pcb/process"
import type { PcbStepStatus } from "@/domain/pcb/process"
import type { PcbTabStepId } from "@/domain/pcb/progress"
import type { WorkspaceCommand } from "@/domain/workspace/workspace"
import {
  newDowelHoles,
  useDowelHolesReason,
} from "@/features/dowels/new-dowel-holes"
import { useAddLaserGrid } from "@/features/laser/new-laser-grid"
import { useAddOperation } from "@/features/prepare/add-operation/use-add-operation"
import { DiagnosticsList } from "@/features/prepare/inspector/diagnostics-list"
import { openDialog } from "@/features/shell/dialogs"

/** How each status of a step shows. */
export const STEP_STATUS: Record<
  PcbStepStatus,
  {
    readonly label: string
    readonly variant: "secondary" | "outline" | "destructive"
  }
> = {
  planned: { label: "In plan", variant: "secondary" },
  "out-of-order": { label: "Out of order", variant: "destructive" },
  off: { label: "Off", variant: "outline" },
  missing: { label: "Missing", variant: "outline" },
  manual: { label: "By hand", variant: "outline" },
}

/** Adds Dowel holes first on the plate, for the pins entered: what the Alignment pins step adds. */
export function AddDowelHoles({ plate }: { plate: Plate }) {
  const id = useId()
  const pins = kitForPlate(plate).dowelPins
  const reason = useDowelHolesReason()
  const add = useAddOperation()
  const [open, setOpen] = useState(false)
  const [pin, setPin] = useState<number>(pins?.pinDiameter ?? Number.NaN)
  const [installed, setInstalled] = useState(false)
  if (!pins || reason)
    return (
      <ReasonButton label="Add" reason={reason} variant="outline" size="xs">
        <Plus data-icon="inline-start" />
        Add
      </ReasonButton>
    )
  const valid = pin >= 0.5 && pin <= 50
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button variant="outline" size="xs" aria-label="Add dowel holes" />
        }
      >
        <Plus data-icon="inline-start" />
        Add
      </PopoverTrigger>
      <PopoverContent className="w-72">
        <PopoverHeader>
          <PopoverTitle>Dowel holes</PopoverTitle>
        </PopoverHeader>
        <Field>
          <FieldLabel htmlFor={id}>Pin diameter</FieldLabel>
          <MeasurementInput
            id={id}
            type="number"
            unit="mm"
            step={0.01}
            value={Number.isNaN(pin) ? "" : pin}
            onChange={(event) =>
              setPin(
                event.target.value.trim()
                  ? Number(event.target.value)
                  : Number.NaN
              )
            }
          />
          <FieldDescription className="font-numeric">
            {valid
              ? `Holes ${formatMillimetres(dowelHoleDiameter(pin, pins))} mm: the pin and ${formatMillimetres(pins.holeClearance)} mm clearance. 1/8 in is 3.175 mm.`
              : "Enter the diameter of the pins you have, such as 3.175 mm for 1/8 in."}
          </FieldDescription>
        </Field>
        <Field orientation="horizontal">
          <Checkbox
            id={`${id}-installed`}
            checked={installed}
            onCheckedChange={setInstalled}
          />
          <FieldLabel htmlFor={`${id}-installed`}>
            Pins already installed
          </FieldLabel>
        </Field>
        <FieldDescription>
          {installed
            ? "For a board flipped or put back on pins in holes cut before: nothing is cut, and the pins stand from the first operation."
            : "The holes are cut first; the program then stops for the pins to be put in."}
        </FieldDescription>
        <Button
          size="sm"
          disabled={!valid}
          onClick={() => {
            if (
              add((target) => ({
                ...newDowelHoles(target, pin, installed),
                index: 0,
              }))
            )
              setOpen(false)
          }}
        >
          {installed ? "Add dowel pins" : "Add dowel holes"}
        </Button>
      </PopoverContent>
    </Popover>
  )
}

/** What adds a step's operations: its own flow. */
export function AddStep({ plate, step }: { plate: Plate; step: PcbTabStepId }) {
  switch (step) {
    case "pins":
      return <AddDowelHoles plate={plate} />
    case "height-map":
      return (
        <Button
          variant="outline"
          size="xs"
          onClick={() => openDialog({ kind: "probing" })}
        >
          <Plus data-icon="inline-start" />
          Add
        </Button>
      )
    case "board":
    case "pins-installed":
    case "mask-applied":
      return null
    default:
      return (
        <Button
          variant="outline"
          size="xs"
          onClick={() => openDialog({ kind: "add-operation", preset: "pcb" })}
        >
          <Plus data-icon="inline-start" />
          Add
        </Button>
      )
  }
}

/** Why a step is missing matters where something after it depends on it. */
export function missingNote(
  states: readonly PcbTabStepState[],
  state: PcbTabStepState
) {
  const has = (id: PcbTabStepId) =>
    states.some(
      (item) =>
        item.step.id === id && item.operations.some((op) => !isSuppressed(op))
    )
  if (state.step.id === "height-map" && has("copper"))
    return "Without one, copper isolation follows the bed rather than the board."
  if (state.step.id === "pins" && has("mask"))
    return "Without pins, the board cannot go back exactly where it was after the mask."
  return null
}

/** Puts the plate's operations in the recommended order in one change; it removes nothing. */
export function ReorderButton({ plate }: { plate: Plate }) {
  const workspace = useWorkspaceStore()
  const ordered = inRecommendedOrder(plate)
  const reorder = () => {
    const commands = recommendedOrder(plate).map(
      (operationId, index): WorkspaceCommand => ({
        type: "operation.move",
        plateId: plate.id,
        operationId,
        index,
      })
    )
    const result = workspace.dispatch({ type: "batch", commands })
    if (!result.ok) toast.error(result.error)
  }
  return (
    <ReasonButton
      label="Reorder to recommended"
      reason={ordered ? "The operations are in the recommended order." : null}
      variant="outline"
      size="xs"
      onClick={reorder}
    >
      <ListOrdered data-icon="inline-start" />
      Reorder to recommended
    </ReasonButton>
  )
}

/** What the PCB checks find of the plate's order and tools. */
export function ProcessFindings({ plate }: { plate: Plate }) {
  const findings = useKeyedDiagnostics(plate).filter(({ diagnostic }) =>
    PCB_PROCESS_RULE_IDS.has(diagnostic.code)
  )
  return <DiagnosticsList plate={plate} diagnostics={findings} />
}

/** A plate that burns with the laser but has no test grid to find how: a note, with Add test grid. */
export function TestGridNote({ plate }: { plate: Plate }) {
  const addLaserGrid = useAddLaserGrid()
  if (!laserWithoutTestGrid(plate)) return null
  return (
    <Alert>
      <AlertDescription>
        No laser test grid on this plate: burn one on spare board first to find
        the power and speed that clear the mask or mark the silkscreen.
      </AlertDescription>
      <AlertAction>
        <Button
          variant="outline"
          size="xs"
          onClick={() => {
            // Before the first operation the laser burns.
            const first = plate.operations.findIndex(isLaserOperation)
            addLaserGrid(first < 0 ? undefined : first)
          }}
        >
          Add test grid
        </Button>
      </AlertAction>
    </Alert>
  )
}

/**
 * The plate's PCB in one line, for Prepare: the step it is at, what needs attention, and the PCB
 * tab, where it is made step by step.
 */
export function PcbProcessSummary({ plate }: { plate: Plate }) {
  const workspace = useWorkspaceStore()
  const navigate = useNavigate()
  const states = pcbTabSteps(plate)
  const next = states.findIndex((state) => state.next)
  const attention = states.filter(
    ({ status, done }) =>
      !done && (status === "out-of-order" || status === "missing")
  ).length
  let at = "all steps done"
  if (next >= 0)
    at = `step ${next + 1} of ${states.length} · ${stepShortLabel(states[next].step)}`
  return (
    <div className="flex items-center gap-2 text-sm">
      <CircuitBoard className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate" title={`PCB · ${at}`}>
        PCB · {at}
      </span>
      {attention > 0 && (
        <Badge
          variant="secondary"
          className="font-numeric"
          title={`${attention} steps missing or out of order`}
        >
          {attention}
        </Badge>
      )}
      <Button
        variant="outline"
        size="xs"
        onClick={() => {
          workspace.dispatch({ type: "plate.select", plateId: plate.id })
          void navigate({ to: "/pcb" })
        }}
      >
        Open in PCB tab
      </Button>
    </div>
  )
}
