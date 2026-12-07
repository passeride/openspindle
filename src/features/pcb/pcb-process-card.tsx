import { useId, useState } from "react"
import { toast } from "sonner"
import { ChevronDown, ChevronRight, ListOrdered, Plus } from "lucide-react"
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item"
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
import { operationLabel } from "@/domain/operations/operation-label"
import { isLaserOperation } from "@/domain/laser/laser-operation"
import { isSuppressed } from "@/domain/plate/active"
import type { Plate } from "@/domain/plate/plate"
import {
  PCB_PROCESS_RULE_IDS,
  inRecommendedOrder,
  laserWithoutTestGrid,
  pcbProcess,
  recommendedOrder,
} from "@/domain/pcb/process"
import type { PcbStepState, PcbStepStatus } from "@/domain/pcb/process"
import type { WorkspaceCommand } from "@/domain/workspace/workspace"
import {
  newDowelHoles,
  useDowelHolesReason,
} from "@/features/dowels/new-dowel-holes"
import { useAddLaserGrid } from "@/features/laser/new-laser-grid"
import { useAddOperation } from "@/features/prepare/add-operation/use-add-operation"
import { DiagnosticsList } from "@/features/prepare/inspector/diagnostics-list"
import { openDialog } from "@/features/shell/dialogs"

const STATUS: Record<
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
function AddDowelHoles({ plate }: { plate: Plate }) {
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
function AddStep({ plate, state }: { plate: Plate; state: PcbStepState }) {
  switch (state.step.id) {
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
function missingNote(states: readonly PcbStepState[], state: PcbStepState) {
  const has = (id: PcbStepState["step"]["id"]) =>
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

function StepItem({
  plate,
  states,
  state,
  index,
}: {
  plate: Plate
  states: readonly PcbStepState[]
  state: PcbStepState
  index: number
}) {
  const { step, status, operations } = state
  const { label, variant } = STATUS[status]
  const note = status === "missing" ? missingNote(states, state) : null
  return (
    <Item size="xs" variant="outline" role="listitem">
      <ItemContent>
        <ItemTitle>
          <span className="font-numeric">{index + 1}.</span>
          {step.label}
          <Badge variant={variant}>{label}</Badge>
        </ItemTitle>
        <ItemDescription>{note ?? step.description}</ItemDescription>
        {operations.length > 0 && (
          <ul className="flex flex-col text-sm">
            {operations.map((operation) => (
              <li
                key={operation.id}
                className="truncate"
                title={operation.name}
              >
                {operationLabel(operation)}
                {isSuppressed(operation) && " (Off)"}
              </li>
            ))}
          </ul>
        )}
      </ItemContent>
      {status === "missing" && (
        <ItemActions>
          <AddStep plate={plate} state={state} />
        </ItemActions>
      )}
    </Item>
  )
}

/**
 * Making a plate's PCB, step by step in the recommended order (`PCB_PROCESS`): the operations
 * that make each step, whether they run in order, what is missing with how to add it, the steps
 * done by hand between, and what the PCB checks find of the order. Reorder to recommended puts
 * the operations in that order in one change; it removes nothing.
 */
export function PcbProcessCard({ plate }: { plate: Plate }) {
  const workspace = useWorkspaceStore()
  const addLaserGrid = useAddLaserGrid()
  const states = pcbProcess(plate)
  const ordered = inRecommendedOrder(plate)
  const findings = useKeyedDiagnostics(plate).filter(({ diagnostic }) =>
    PCB_PROCESS_RULE_IDS.has(diagnostic.code)
  )
  const testGrid = laserWithoutTestGrid(plate)
  const settled =
    ordered &&
    !findings.length &&
    states.every(({ status }) => status === "planned" || status === "manual")
  const [open, setOpen] = useState(!settled)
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
  const attention = states.filter(
    ({ status }) => status === "out-of-order" || status === "missing"
  ).length
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div className="flex items-center gap-2">
        <CollapsibleTrigger
          render={
            <Button
              variant="ghost"
              className="min-w-0 flex-1 justify-start px-0"
            />
          }
        >
          {open ? <ChevronDown /> : <ChevronRight />}
          PCB process
          {attention > 0 && (
            <Badge variant="secondary" className="font-numeric">
              {attention}
            </Badge>
          )}
        </CollapsibleTrigger>
        <ReasonButton
          label="Reorder to recommended"
          reason={
            ordered ? "The operations are in the recommended order." : null
          }
          variant="outline"
          size="xs"
          onClick={reorder}
        >
          <ListOrdered data-icon="inline-start" />
          Reorder to recommended
        </ReasonButton>
      </div>
      <CollapsibleContent className="flex flex-col gap-2 pt-2">
        <DiagnosticsList plate={plate} diagnostics={findings} />
        {testGrid && (
          <Alert>
            <AlertDescription>
              No laser test grid on this plate: burn one on spare board first to
              find the power and speed that clear the mask or mark the
              silkscreen.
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
        )}
        <ItemGroup role="list" aria-label="PCB process" className="gap-2">
          {states.map((state, index) => (
            <StepItem
              key={state.step.id}
              plate={plate}
              states={states}
              state={state}
              index={index}
            />
          ))}
        </ItemGroup>
      </CollapsibleContent>
    </Collapsible>
  )
}
