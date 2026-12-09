import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { openDialog } from "@/features/shell/dialogs"
import { useId } from "react"
import { Play, X } from "lucide-react"
import { Field, FieldLabel } from "@/components/ui/field"
import { Switch } from "@/components/ui/switch"
import { Hint } from "@/components/workspace/hint"
import { useMachineSnapshot } from "@/platform/machine"
import type { JobActions, MachineAction } from "./job-hooks"
import { JobStatusBadge } from "./job-status-badge"
import type { JobView } from "./job-view"
import {
  MachineActionButton,
  PauseButton,
  ResumeButton,
  StopButton,
} from "./stage-card"

/** The controls the job allows now: Run before it, then Pause, Resume and Stop, then Dismiss. */
function JobControls({
  view,
  actions,
  run,
}: {
  view: JobView
  actions: JobActions
  run: MachineAction
}) {
  const { features } = useMachineSnapshot()
  switch (view.kind) {
    case "idle":
      return (
        <MachineActionButton
          action={run}
          label="Run"
          pendingLabel="Sending…"
          variant="default"
          icon={<Play data-icon="inline-start" />}
        />
      )
    case "transferring":
    case "finishing":
      return <StopButton action={actions.stop} />
    case "running":
      return (
        <>
          <PauseButton action={actions.pause} />
          <StopButton action={actions.stop} />
        </>
      )
    case "waiting-tool":
      return (
        <>
          {/* On tool-changer machines, confirming would loosen the tool instead. */}
          {features?.atc !== true && (
            <MachineActionButton
              action={actions.confirmToolChange}
              label="Confirm installed"
              pendingLabel="Confirming…"
              variant="default"
              icon={<Play data-icon="inline-start" />}
            />
          )}
          <StopButton action={actions.stop} />
        </>
      )
    case "waiting-review":
    case "paused-before-operation":
    case "paused-program":
    case "held":
      return (
        <>
          <ResumeButton action={actions.resume} />
          <StopButton action={actions.stop} />
        </>
      )
    case "ended":
      return (
        <>
          {view.job.continueWith !== null && (
            <MachineActionButton
              action={actions.continueJob}
              label={`Continue with part ${view.job.continueWith + 1}`}
              pendingLabel="Continuing…"
              variant="default"
              icon={<Play data-icon="inline-start" />}
            />
          )}
          <MachineActionButton
            action={actions.dismiss}
            label="Dismiss"
            icon={<X data-icon="inline-start" />}
          />
        </>
      )
  }
}

/** The program's first tool, which the machine holds at Run. */
export type HeldFirstTool = {
  readonly tool: number
  /**
   * Whether Run keeps it rather than change to it; null where Run refuses keeping it, as on a
   * machine that changes tools by hand, so the job's first change installs and measures it.
   */
  readonly keep: {
    readonly kept: boolean
    readonly onKeptChange: (kept: boolean) => void
  } | null
}

const keepToolHint = (tool: number) =>
  `The machine holds T${tool}, the program's first tool. Kept, the job starts without stopping to change and measure it: for a bit you set work Z with.`

const installToolHint = (tool: number) =>
  `The machine holds T${tool}, the program's first tool. The job still stops at its first tool change: install T${tool}, confirm, and the machine measures it on the tool setter.`

function FirstToolControl({ first }: { first: HeldFirstTool }) {
  const id = useId()
  const { tool, keep } = first
  if (!keep)
    return (
      <Badge variant="outline">
        <Hint text={installToolHint(tool)}>
          Install T{tool} · measured on the setter
        </Hint>
      </Badge>
    )
  const hint = keepToolHint(tool)
  return (
    <Field orientation="horizontal" className="w-auto">
      <Switch
        id={id}
        checked={keep.kept}
        aria-description={hint}
        onCheckedChange={keep.onKeptChange}
      />
      <FieldLabel htmlFor={id}>
        <Hint text={hint}>Keep T{tool}</Hint>
      </FieldLabel>
    </Field>
  )
}

/**
 * The top of the job panel, in view however far its stages scroll: the job's controls, and
 * its status once there is a job.
 */
export function JobToolbar({
  view,
  actions,
  run,
  firstTool,
}: {
  view: JobView
  actions: JobActions
  /** Disabled with the Run checklist's first blocker. */
  run: MachineAction
  /** Shown beside Run while the machine holds the program's first tool. */
  firstTool: HeldFirstTool | null
}) {
  return (
    <div
      role="toolbar"
      aria-label="Job controls"
      className="flex shrink-0 flex-wrap items-center gap-2 border-b p-3"
    >
      <JobControls view={view} actions={actions} run={run} />
      <Button variant="outline" onClick={() => openDialog({ kind: "history" })}>
        History
      </Button>
      {view.kind === "idle" && firstTool && (
        <FirstToolControl first={firstTool} />
      )}
      {view.kind !== "idle" && (
        <div className="ml-auto min-w-0">
          <JobStatusBadge view={view} />
        </div>
      )}
    </div>
  )
}
