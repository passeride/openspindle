import { useState } from "react"
import { AlertTriangle, Check, Play, Undo2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { FieldDescription } from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useWorkspace } from "@/app/workspace/workspace-context"
import { formatMillimetres } from "@/domain/geometry/millimetres"
import type { PcbTabStepState } from "@/domain/pcb/board-steps"
import { holeDiameters } from "@/domain/pcb/excellon"
import { readData } from "@/domain/pcb/operation-data"
import {
  holeTooWideForCutter,
  millDrillCutter,
  stepShortLabel,
} from "@/domain/pcb/process"
import type { PcbTabStepId } from "@/domain/pcb/progress"
import { operationLabel } from "@/domain/operations/operation-label"
import type { Operation } from "@/domain/operations/operation"
import type { Plate } from "@/domain/plate/plate"
import type { PrepareSearch } from "@/routes/_workspace/prepare"
import { OperationInspector } from "@/features/prepare/inspector/operation-inspector"
import { AddDowelHoles, AddStep, missingNote } from "../pcb-step-actions"
import { BoardPanel } from "./board-panel"
import { StepStatusBadge } from "./step-list"
import {
  useMarkDone,
  useOpenInJob,
  useOpenInPrepare,
  useRunStep,
} from "./use-step-actions"

/** What to do by hand at the steps no operation makes, in order. */
const MANUAL_STEPS: Partial<Record<PcbTabStepId, readonly string[]>> = {
  "pins-installed": [
    "The program stops after the dowel holes (an M0) for the pins: put them in, through the board into the spoilboard, standing as high above it as the operation's Pin height above stock.",
    "Continue in the Job tab. Every operation after the holes keeps clear of the pins.",
    "On a plate run without its dowel holes (Run only this, Run from here), the pins are taken as in already: it does not stop for them.",
  ],
  "mask-applied": [
    "With the copper isolated and the height map probed, leave the board on its pins.",
    "Sand the copper lightly and clean it.",
    "Apply the solder mask and cure it.",
    "Put the board back on its pins, so clearing the mask, the silkscreen, the holes and the outline line up with the copper.",
  ],
}

/** A step done by hand: what to do. */
function ManualStep({ step }: { step: PcbTabStepId }) {
  const lines = MANUAL_STEPS[step] ?? []
  return (
    <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ol>
  )
}

/** How each hole size of a step's holes is made: drilled, or circled by an end mill too thin. */
function HoleSizes({ operations }: { operations: readonly Operation[] }) {
  const tools = useWorkspace((state) => state.tools)
  const rows = operations.flatMap((operation) => {
    const { source } = operation
    if (source.kind !== "pcb") return []
    const data = readData(source.data)
    if (!data) return []
    const cutter = millDrillCutter(operation, tools)
    return holeDiameters(data.file.content).map((hole) => ({
      key: `${operation.id}:${hole}`,
      operation: operationLabel(operation),
      hole,
      cutter,
      wide: cutter !== null && holeTooWideForCutter(hole, cutter),
    }))
  })
  if (!rows.length) return null
  return (
    <Table aria-label="Hole sizes">
      <TableHeader>
        <TableRow>
          <TableHead>Hole</TableHead>
          <TableHead>Made by</TableHead>
          <TableHead>Operation</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.key}>
            <TableCell className="font-numeric">
              {formatMillimetres(Number(row.hole.toFixed(3)))} mm
            </TableCell>
            <TableCell>
              {row.cutter === null ? (
                "Drill"
              ) : (
                <span className="flex items-center gap-1">
                  <span className="font-numeric">
                    {formatMillimetres(row.cutter)}
                  </span>{" "}
                  mm end mill
                  {row.wide && (
                    <Badge
                      variant="destructive"
                      title="Too thin to circle a hole this wide: it deflects and snaps. Mill it with a flat end mill of at least 2 mm."
                    >
                      <AlertTriangle data-icon="inline-start" />
                      Too thin
                    </Badge>
                  )}
                </span>
              )}
            </TableCell>
            <TableCell className="max-w-40 truncate" title={row.operation}>
              {row.operation}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

/**
 * A step's operations: one chosen among them when it has several, with its settings as Prepare's
 * inspector shows them (its editor, tools and problems; the step's own actions run it).
 */
function StepOperations({
  plate,
  operations,
  operationId,
  onOperation,
}: {
  plate: Plate
  operations: readonly Operation[]
  operationId: string | undefined
  onOperation: (operationId: string) => void
}) {
  const [panel, setPanel] = useState<PrepareSearch["panel"]>()
  const operation =
    operations.find(({ id }) => id === operationId) ?? operations.at(0)
  if (!operation) return null
  return (
    <>
      {operations.length > 1 && (
        <div className="shrink-0 px-4 pb-3">
          <Select
            items={operations.map((item) => ({
              value: item.id,
              label: operationLabel(item),
            }))}
            value={operation.id}
            onValueChange={(value) => {
              if (value) onOperation(value)
            }}
          >
            <SelectTrigger aria-label="Operation" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {operations.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {operationLabel(item)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      <OperationInspector
        key={operation.id}
        plate={plate}
        operation={operation}
        panel={panel}
        onPanel={setPanel}
        run={false}
      />
    </>
  )
}

/** What a step offers: Run this step, Mark done, Prepare and Job, or Add when it is missing. */
function StepActions({
  plate,
  state,
  operationId,
  onDone,
}: {
  plate: Plate
  state: PcbTabStepState
  operationId: string | undefined
  /** After the step is marked done. */
  onDone: () => void
}) {
  const run = useRunStep(plate, state)
  const markDone = useMarkDone(plate)
  const openInPrepare = useOpenInPrepare(plate)
  const openInJob = useOpenInJob(plate)
  const { step, status, done, operations } = state
  const machine = step.id !== "board" && !step.manual
  const missing = status === "missing" && step.id !== "board"
  return (
    <div className="flex flex-wrap gap-2">
      {missing && step.id === "pins" && <AddDowelHoles plate={plate} />}
      {missing && step.id !== "pins" && (
        <AddStep plate={plate} step={step.id} />
      )}
      {machine && operations.length > 0 && (
        <Button size="sm" onClick={run.run}>
          <Play data-icon="inline-start" />
          {run.label}
        </Button>
      )}
      {done ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => markDone(step.id, false)}
        >
          <Undo2 data-icon="inline-start" />
          Mark not done
        </Button>
      ) : (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            if (markDone(step.id, true)) onDone()
          }}
        >
          <Check data-icon="inline-start" />
          Mark done
        </Button>
      )}
      <Button
        size="sm"
        variant="ghost"
        onClick={() =>
          openInPrepare(
            operations.find(({ id }) => id === operationId)?.id ??
              operations.at(0)?.id
          )
        }
      >
        Open in Prepare
      </Button>
      {machine && (
        <Button size="sm" variant="ghost" onClick={openInJob}>
          Open in Job
        </Button>
      )}
    </div>
  )
}

/**
 * The step shown: where it stands, what it offers, and its own panel (the board and blank, what
 * to do by hand, or its operations' settings), with Back and Next.
 */
export function StepPanel({
  plate,
  states,
  index,
  operationId,
  onStep,
  onOperation,
}: {
  plate: Plate
  states: readonly PcbTabStepState[]
  index: number
  operationId: string | undefined
  onStep: (step: PcbTabStepId) => void
  onOperation: (operationId: string) => void
}) {
  const state = states[index]
  const { step, status } = state
  const note = status === "missing" ? missingNote(states, state) : null
  const previous = states.at(index - 1)
  const following = states.at(index + 1)
  const machine = step.id !== "board" && !step.manual
  /** After marking a step done: the next one still to do, else the one after it. */
  const advance = () => {
    const ahead = states
      .slice(index + 1)
      .find(({ done, status: next }) => !done && next !== "missing")
    const target = ahead ?? following
    if (target) onStep(target.step.id)
  }
  return (
    <section
      aria-label={step.label}
      className="flex h-full min-h-0 flex-col overflow-hidden"
    >
      <div className="flex shrink-0 flex-col gap-3 border-b p-4">
        <div aria-live="polite" className="flex flex-col gap-1">
          <h2 className="flex items-center gap-2 font-medium">
            <span className="min-w-0 flex-1">
              <span className="font-numeric">{index + 1}</span> of{" "}
              <span className="font-numeric">{states.length}</span> ·{" "}
              {step.label}
            </span>
            <StepStatusBadge state={state} />
          </h2>
          <FieldDescription>{note ?? step.description}</FieldDescription>
        </div>
        <StepActions
          plate={plate}
          state={state}
          operationId={operationId}
          onDone={advance}
        />
      </div>
      {machine ? (
        <div className="flex min-h-0 flex-1 flex-col pt-3">
          {step.id === "holes" && (
            <div className="max-h-48 shrink-0 overflow-y-auto px-4 pb-3">
              <HoleSizes operations={state.operations} />
            </div>
          )}
          <StepOperations
            plate={plate}
            operations={state.operations}
            operationId={operationId}
            onOperation={onOperation}
          />
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {step.id === "board" ? (
            <BoardPanel plate={plate} onOperation={onOperation} />
          ) : (
            <ManualStep step={step.id} />
          )}
        </div>
      )}
      <div className="flex shrink-0 justify-between gap-2 border-t p-3">
        <Button
          variant="outline"
          disabled={index === 0}
          onClick={() => previous && index > 0 && onStep(previous.step.id)}
        >
          Back
        </Button>
        {following && (
          <Button onClick={() => onStep(following.step.id)}>
            Next: {stepShortLabel(following.step)}
          </Button>
        )}
      </div>
    </section>
  )
}
