import { useEffect, useMemo } from "react"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { CircuitBoard, FlipHorizontal2, Plus } from "lucide-react"
import { useDefaultLayout } from "react-resizable-panels"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ReasonButton } from "@/components/workspace/reason-button"
import { useKeyedDiagnostics } from "@/app/workspace/use-plate-diagnostics"
import {
  selectedPlate,
  useWorkspace,
  useWorkspaceStore,
} from "@/app/workspace/workspace-context"
import { diagnosticOperation } from "@/domain/diagnostics"
import { pcbTabSteps } from "@/domain/pcb/board-steps"
import type { PcbTabStepState } from "@/domain/pcb/board-steps"
import { makesPcb, pcbStepOf, stepShortLabel } from "@/domain/pcb/process"
import type { PcbTabStepId } from "@/domain/pcb/progress"
import { plateLabel } from "@/domain/plate/plate"
import type { Plate } from "@/domain/plate/plate"
import { PrepareViewer } from "@/features/prepare/prepare-viewer"
import { useAddPlate } from "@/features/prepare/plate-tree/use-add-plate"
import { ImporterView } from "../importer"
import {
  ProcessFindings,
  ReorderButton,
  TestGridNote,
} from "../pcb-step-actions"
import { useBoardProblems } from "./board-panel"
import { StepList } from "./step-list"
import { StepPanel } from "./step-panel"
import { useFlipBoard } from "./use-step-actions"
import { useStepFrame } from "./use-step-frame"

/** The plates among which one is chosen, labelled as the plate tree labels them. */
function PlateSelect({
  plates,
  value,
  label,
  onChange,
}: {
  plates: readonly { readonly plate: Plate; readonly label: string }[]
  value: string | undefined
  label: string
  onChange: (plateId: string) => void
}) {
  return (
    <Select
      items={plates.map(({ plate, label: name }) => ({
        value: plate.id,
        label: name,
      }))}
      value={value ?? null}
      onValueChange={(next) => {
        if (next) onChange(next)
      }}
    >
      <SelectTrigger aria-label={label} className="w-full">
        <SelectValue placeholder="Choose a plate" />
      </SelectTrigger>
      <SelectContent>
        {plates.map(({ plate, label: name }) => (
          <SelectItem key={plate.id} value={plate.id}>
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** The workspace's plates with their labels. */
function useLabelledPlates() {
  const plates = useWorkspace((state) => state.plates)
  return useMemo(
    () =>
      plates.map((plate, index) => ({
        plate,
        label: plateLabel(plate, index),
      })),
    [plates]
  )
}

/** No plate makes a PCB yet: choose a plate, or a new one, and import its files. */
function StartPcb() {
  const workspace = useWorkspaceStore()
  const plates = useLabelledPlates().filter(({ plate }) => !plate.example)
  const selected = useWorkspace(selectedPlate)
  const addPlate = useAddPlate({ stay: true })
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <CircuitBoard />
        </EmptyMedia>
        <EmptyTitle>Start a PCB</EmptyTitle>
        <EmptyDescription>
          Import the board&apos;s Gerber and drill files. Each layer becomes an
          operation, and the steps of making the board follow from them.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="max-w-md">
        <div className="flex w-full gap-2">
          {plates.length > 0 && (
            <PlateSelect
              plates={plates}
              value={selected?.example ? undefined : selected?.id}
              label="Plate"
              onChange={(plateId) =>
                workspace.dispatch({ type: "plate.select", plateId })
              }
            />
          )}
          <Button variant="outline" onClick={addPlate}>
            <Plus data-icon="inline-start" />
            New plate
          </Button>
        </div>
        <ImporterView plateId={selected?.id} onClose={() => {}} />
      </EmptyContent>
    </Empty>
  )
}

/** How many problems each step has: its operations' diagnostics, and the board's placement. */
function useStepProblems(plate: Plate, states: readonly PcbTabStepState[]) {
  const diagnostics = useKeyedDiagnostics(plate)
  const board = useBoardProblems(plate)
  return useMemo(() => {
    const counts = new Map<PcbTabStepId, number>()
    for (const { step, operations } of states) {
      if (step.id === "board") {
        counts.set(step.id, board)
        continue
      }
      const ids = new Set(operations.map(({ id }) => id))
      counts.set(
        step.id,
        diagnostics.filter(({ diagnostic }) => {
          const operation = diagnosticOperation(diagnostic)
          return operation !== null && ids.has(operation)
        }).length
      )
    }
    return counts
  }, [states, diagnostics, board])
}

/** The step a search shows: the step asked for, the step of the operation asked for, or the next. */
function shownStep(
  plate: Plate,
  states: readonly PcbTabStepState[],
  search: { readonly step?: PcbTabStepId; readonly operation?: string }
): PcbTabStepId {
  if (search.step) return search.step
  const operation = plate.operations.find(({ id }) => id === search.operation)
  if (operation) {
    const step = pcbStepOf(operation)
    if (step) return step
    if (operation.source.kind === "pcb") return "board"
  }
  return states.find((state) => state.next)?.step.id ?? "board"
}

/** The plate's PCB: its steps, the 3D view of the step shown, and that step's panel. */
function PcbWorkspace({
  plate,
  plates,
}: {
  plate: Plate
  plates: readonly { readonly plate: Plate; readonly label: string }[]
}) {
  const workspace = useWorkspaceStore()
  const search = useSearch({ from: "/_workspace/pcb" })
  const navigate = useNavigate({ from: "/pcb" })
  const flip = useFlipBoard(plate)
  const states = useMemo(() => pcbTabSteps(plate), [plate])
  const problems = useStepProblems(plate, states)
  const step = shownStep(plate, states, search)
  const index = Math.max(
    0,
    states.findIndex((state) => state.step.id === step)
  )
  const state = states[index]
  const highlight = useMemo(
    () =>
      state.step.id === "board" ? [] : state.operations.map(({ id }) => id),
    [state]
  )
  const frame = useStepFrame(plate, state)
  const next = states.findIndex((item) => item.next)
  const layout = useDefaultLayout({
    id: "spinnvill-pcb",
    panelIds: ["steps", "viewer", "panel"],
    onlySaveAfterUserInteractions: true,
  })
  const show = (shown: { step?: PcbTabStepId; operation?: string }) =>
    void navigate({ search: shown, replace: true })
  const selectPlate = (plateId: string) => {
    workspace.dispatch({ type: "plate.select", plateId })
    show({})
  }
  return (
    <ResizablePanelGroup
      orientation="horizontal"
      className="min-h-0 flex-1"
      defaultLayout={layout.defaultLayout}
      onLayoutChanged={layout.onLayoutChanged}
    >
      <ResizablePanel
        id="steps"
        defaultSize={300}
        minSize={240}
        maxSize={440}
        groupResizeBehavior="preserve-pixel-size"
      >
        <aside className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
          <div className="flex shrink-0 flex-col gap-2 border-b p-3">
            {plates.length > 1 ? (
              <PlateSelect
                plates={plates}
                value={plate.id}
                label="PCB plate"
                onChange={selectPlate}
              />
            ) : (
              <h1 className="truncate font-medium">
                {plates.at(0)?.label ?? "PCB"}
              </h1>
            )}
            <p className="text-xs text-muted-foreground">
              {next < 0 ? (
                "Every step done"
              ) : (
                <>
                  Step <span className="font-numeric">{next + 1}</span> of{" "}
                  <span className="font-numeric">{states.length}</span> ·{" "}
                  {stepShortLabel(states[next].step)}
                </>
              )}
            </p>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
            <ProcessFindings plate={plate} />
            <TestGridNote plate={plate} />
            <StepList
              states={states}
              selected={state.step.id}
              problems={problems}
              onSelect={(id) => show({ step: id })}
            />
          </div>
          <div className="flex shrink-0 flex-col gap-2 border-t p-3">
            <div className="flex flex-wrap gap-2">
              <ReorderButton plate={plate} />
              <ReasonButton
                label="Flip board"
                reason={flip.reason}
                variant="outline"
                size="xs"
                onClick={flip.flip}
              >
                <FlipHorizontal2 data-icon="inline-start" />
                Flip board
              </ReasonButton>
            </div>
            {flip.reason && (
              <p className="text-xs text-muted-foreground">{flip.reason}</p>
            )}
          </div>
        </aside>
      </ResizablePanel>
      <ResizableHandle withHandle aria-label="Resize step list" />
      <ResizablePanel id="viewer" minSize={320}>
        <PrepareViewer
          highlight={highlight}
          frame={frame}
          onSelectPlate={selectPlate}
        />
      </ResizablePanel>
      <ResizableHandle withHandle aria-label="Resize step panel" />
      <ResizablePanel
        id="panel"
        defaultSize={420}
        minSize={320}
        maxSize={640}
        groupResizeBehavior="preserve-pixel-size"
      >
        <StepPanel
          key={`${plate.id}:${state.step.id}`}
          plate={plate}
          states={states}
          index={index}
          operationId={search.operation}
          onStep={(id) => show({ step: id })}
          onOperation={(operation) => show({ operation })}
        />
      </ResizablePanel>
    </ResizablePanelGroup>
  )
}

/**
 * Making a PCB step by step: a guided front end over a plate and its operations, which Prepare
 * and Job show as ever. The plate is the selected plate when it makes a PCB, else the first
 * that does, which it selects; with none, it starts one.
 */
export function PcbPage() {
  const workspace = useWorkspaceStore()
  const selected = useWorkspace(selectedPlate)
  const plates = useLabelledPlates()
  const pcbPlates = useMemo(
    () => plates.filter(({ plate }) => makesPcb(plate)),
    [plates]
  )
  const plate =
    selected && makesPcb(selected) ? selected : pcbPlates.at(0)?.plate
  useEffect(() => {
    if (plate && plate.id !== selected?.id)
      workspace.dispatch({ type: "plate.select", plateId: plate.id })
  }, [plate, selected, workspace])
  if (!plate) return <StartPcb />
  return <PcbWorkspace plate={plate} plates={pcbPlates} />
}
