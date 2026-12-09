import { useEffect, useMemo, useState } from "react"
import { useDefaultLayout } from "react-resizable-panels"
import { FileCode } from "lucide-react"
import {
  useCompiledPlate,
  useSelectedPlate,
  useWorkspace,
} from "@/app/workspace/workspace-context"
import {
  isSuppressed,
  runPlate,
  skippedOperations,
} from "@/domain/plate/active"
import type { Operation } from "@/domain/operations/operation"
import type { Plate } from "@/domain/plate/plate"
import { useSkippedOperations } from "@/app/job/run-selection"
import {
  heightMapLost,
  resumeIssue,
  resumePlate,
  resumeProgram,
  useResumeRequest,
} from "@/app/job/resume"
import type { ResumeRequest } from "@/app/job/resume"
import { machineProgram } from "@/app/workspace/machine-program"
import type { ViewerGhost } from "@/components/workspace/viewer/viewer-input"
import { firstToolChange, isHeightCompensationOff } from "@/machine/contract"
import { useFreshTelemetry, useMachineSnapshot } from "@/platform/machine"
import {
  Empty,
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
import { ScrollArea } from "@/components/ui/scroll-area"
import { DeviceCard } from "@/features/prepare/sidebar-header"
import { MachineDiagnosis } from "@/features/device/machine-diagnosis"
import {
  useCalibrationRunRecord,
  calibrationRunDialog,
  calibrationRunLabel,
} from "@/features/device/use-calibration-run"
import { Button } from "@/components/ui/button"
import { openDialog, useOpenDialog } from "@/features/shell/dialogs"
import { MachineConsole } from "./machine-console"
import { CutFacts } from "./cut-facts"
import { GCodeListing } from "./gcode-listing"
import { JobCamera } from "./job-camera"
import { InspectionReportCard } from "./inspection-report-card"
import { useJobActions, useRunChecklist, useRunJob } from "./job-hooks"
import type { MachineAction } from "./job-hooks"
import { JobSummary } from "./job-stages"
import { JobTimelineBar } from "./job-timeline"
import { JobToolbar } from "./job-toolbar"
import { JobLiveControls } from "./job-live-controls"
import { followTarget, jobSubject } from "./job-view"
import type { JobSubject, JobView } from "./job-view"
import { JobViewer } from "./job-viewer"
import { preparedProgram, useCompiledProgramCheck } from "./program-check"
import { RunStageList } from "./run-stage-list"
import type { ProgramCheck } from "./program-check"
import { useCutPrediction } from "./use-cut-prediction"
import { useJobTimeline } from "./use-job-timeline"
import type { JobTimeline } from "./use-job-timeline"
import { useJobView } from "./use-job-view"
import { JobZProbeOption } from "./job-z-probe-option"
import { ResumeCard } from "./resume-card"
import { zJobIssue } from "./z-probe-job"
import { kitForPlate } from "@/domain/fixtures/catalog"

/**
 * The job panel: the connected device and the job's controls on top, then its stages from the
 * checks to its end.
 */
function JobPanel({
  view,
  subject,
  check,
  source,
  skipped,
  resume,
  timeline,
}: {
  view: JobView
  subject: JobSubject | null
  check: ProgramCheck
  /** The selected plate itself, whose operations Run may include or leave out. */
  source: Plate | null
  /** The operations the plate machines that Run leaves out. */
  skipped: readonly Operation[]
  /** The resume of a job being prepared, which Run sends instead of the plate. */
  resume: ResumeRequest | null
  timeline: JobTimeline
}) {
  const actions = useJobActions()
  const calibrationRun = useCalibrationRunRecord()
  const dialog = useOpenDialog()
  const calibrationOpen =
    !!calibrationRun &&
    subject?.plate.id === calibrationRun.session.plate.id &&
    dialog?.kind === calibrationRunDialog(calibrationRun).kind
  const runJob = useRunJob()
  const library = useWorkspace((state) => state.tools)
  // The machine holds the program's first tool. Run keeps it only where it refuses no Keep tool:
  // a machine that changes tools by hand forgets its tool first, so the first change installs
  // and measures it, and the job's plan includes that change. Never for a resume, which
  // measures its bit again, nor ahead of a Z probe, which changes tools.
  const { features } = useMachineSnapshot()
  const held = useFreshTelemetry()?.tool ?? null
  const program = subject?.compiled.program.source ?? null
  const firstTool = useMemo(
    () => (program === null ? null : firstToolChange(program)),
    [program]
  )
  const [keep, setKeep] = useState(false)
  const holdsFirst =
    view.kind === "idle" && firstTool !== null && held === firstTool
  const keepable =
    holdsFirst &&
    features?.atc === true &&
    !resume &&
    !subject?.plate.setup.probeBeforeRun
  const keptTool = keepable && keep ? firstTool : null
  const idle = view.kind === "idle"
  const telemetry = useFreshTelemetry()
  const lost = resume
    ? heightMapLost(
        resume.outcome,
        !telemetry || isHeightCompensationOff(telemetry)
      )
    : false
  const resumePlateNow = useWorkspace((state) =>
    resume
      ? state.plates.find((plate) => plate.id === resume.plate.id)
      : undefined
  )
  const checklist = useRunChecklist(
    subject?.plate ?? null,
    subject?.compiled ?? null,
    check,
    idle && !resume ? skipped : [],
    idle && !resume && source ? source.operations.filter(isSuppressed) : []
  )
  const run: MachineAction = {
    reason:
      (resume && resumeIssue(resume, lost)) ??
      checklist.blocker ??
      (subject?.plate.setup.probeBeforeRun
        ? zJobIssue(
            subject.compiled,
            kitForPlate(subject.plate).zProbing?.tools ?? []
          )
        : null),
    pending: runJob.pending,
    run: () => {
      if (subject && checklist.ready)
        runJob.start(subject.plate, subject.compiled, library, keptTool)
    },
  }
  return (
    <aside
      className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden"
      aria-label="Job"
    >
      <div className="shrink-0 p-3 pb-0">
        <DeviceCard />
      </div>
      <JobToolbar
        view={view}
        actions={actions}
        run={run}
        firstTool={
          holdsFirst
            ? {
                tool: firstTool,
                keep: keepable ? { kept: keep, onKeptChange: setKeep } : null,
              }
            : null
        }
      />
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-3 p-3">
          <JobSummary view={view} subject={subject} />
          <JobLiveControls />
          {resume && (
            <ResumeCard
              request={resume}
              timeline={timeline}
              lost={lost}
              current={resumePlateNow}
            />
          )}
          {view.kind === "idle" && subject && (
            <JobZProbeOption plate={subject.plate} />
          )}
          {calibrationRun && (
            <Button
              variant="outline"
              onClick={() => openDialog(calibrationRunDialog(calibrationRun))}
            >
              {calibrationRunLabel(calibrationRun)}
            </Button>
          )}
          <MachineDiagnosis />
          <InspectionReportCard view={view} subject={subject} />
          {!calibrationOpen && (
            <RunStageList
              view={view}
              subject={subject}
              tools={
                view.kind !== "idle" && view.session
                  ? view.session.tools
                  : library
              }
              actions={actions}
              checklist={checklist}
              choosable={idle && !resume ? source : null}
              parts={Math.max(1, preparedProgram(check)?.parts.length ?? 1)}
            />
          )}
        </div>
      </ScrollArea>
    </aside>
  )
}

/** The G-code the job runs, above the machine console. */
function ProgramPanel({
  subject,
  check,
  timeline,
  requestedLine,
}: {
  subject: JobSubject | null
  check: ProgramCheck
  timeline: JobTimeline
  requestedLine: number | null
}) {
  const layout = useDefaultLayout({
    id: "spinnvill-job-program",
    panelIds: ["job-code", "job-console"],
    onlySaveAfterUserInteractions: true,
  })
  return (
    <ResizablePanelGroup
      orientation="vertical"
      defaultLayout={layout.defaultLayout}
      onLayoutChanged={layout.onLayoutChanged}
    >
      <ResizablePanel id="job-code" minSize={120}>
        {subject ? (
          <GCodeListing
            compiled={subject.compiled}
            operations={subject.plate.operations}
            check={check}
            line={timeline.line}
            requestedLine={requestedLine}
            onSeekLine={timeline.seekLine}
          />
        ) : (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileCode />
              </EmptyMedia>
              <EmptyTitle>No program</EmptyTitle>
              <EmptyDescription>
                Add a plate with operations in Prepare.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </ResizablePanel>
      <ResizableHandle withHandle aria-label="Resize console" />
      <ResizablePanel id="job-console" defaultSize="30" minSize={96}>
        <MachineConsole />
      </ResizablePanel>
    </ResizablePanelGroup>
  )
}

/**
 * The Job tab: preview and run a plate, then follow the job on the machine, handle its tool
 * changes, pauses and height-map reviews, and dismiss it when it ends. The job panel is on the
 * left, the 3D view and its timeline in the middle, and the G-code and console on the right.
 */
export function JobPage({
  requestedLine,
  onRequestedLineShown,
}: {
  /** A program line to show once, for example from a deep link. */
  requestedLine: number | null
  onRequestedLineShown: () => void
}) {
  const view = useJobView()
  const selectedPlate = useSelectedPlate()
  const skippedIds = useSkippedOperations()
  // The plate as Run machines it, without the operations it skips: what Run checks, previews,
  // sends and follows.
  const runnable = useMemo(
    () => (selectedPlate ? runPlate(selectedPlate, skippedIds) : null),
    [selectedPlate, skippedIds]
  )
  const skipped = useMemo(
    () => (selectedPlate ? skippedOperations(selectedPlate, skippedIds) : []),
    [selectedPlate, skippedIds]
  )
  const selectedCompiled = useCompiledPlate(runnable)
  const selected = useMemo(
    () =>
      runnable && selectedCompiled
        ? { plate: runnable, compiled: selectedCompiled }
        : null,
    [runnable, selectedCompiled]
  )
  // A resume being prepared replaces the selected plate while no job is on show: the job's
  // program to choose where to resume on, then the resume program Run sends.
  const request = useResumeRequest()
  const resume = view.kind === "idle" ? request : null
  const workspacePlates = useWorkspace((state) => state.plates)
  const resuming = useMemo(() => {
    if (!resume) return null
    const plate = resumePlate(
      resume,
      workspacePlates.find((item) => item.id === resume.plate.id)
    )
    const original: JobSubject = {
      plate,
      compiled: resume.original,
      tools: resume.tools,
    }
    if (resume.stage === "choose")
      return { subject: original, line: resume.line, ghost: null }
    const program = resumeProgram(resume)
    if (!program.ok)
      return { subject: original, line: resume.line, ghost: null }
    const { compiled, resumeLine, skipped: left } = program.value
    // What the job already did, drawn faint where it was.
    const ghost: ViewerGhost | null = left && {
      operationId: "resume-skipped",
      program: machineProgram(plate, resume.original.program),
      lines: [left],
    }
    return { subject: { ...original, compiled }, line: resumeLine, ghost }
  }, [resume, workspacePlates])
  const subject = jobSubject(view, resuming?.subject ?? selected)
  const check = useCompiledProgramCheck(subject?.compiled ?? null)
  const timeline = useJobTimeline(subject, followTarget(view))
  const prediction = useCutPrediction(subject)
  const layout = useDefaultLayout({
    id: "spinnvill-job",
    panelIds: ["job-panel", "job-viewer", "job-program"],
    onlySaveAfterUserInteractions: true,
  })

  const { seekLine } = timeline
  // Only a new request seeks; the callbacks of the render that carried it are current.
  useEffect(() => {
    if (requestedLine === null) return
    seekLine(requestedLine)
    onRequestedLineShown()
  }, [requestedLine])
  // A resume shows where it starts: on the job's program to choose it, then on its own.
  const resumeKey =
    resume && resuming ? `${resume.stage}:${resuming.line}` : null
  useEffect(() => {
    if (resuming) seekLine(resuming.line)
  }, [resumeKey])

  return (
    <ResizablePanelGroup
      orientation="horizontal"
      className="min-h-0 flex-1"
      defaultLayout={layout.defaultLayout}
      onLayoutChanged={layout.onLayoutChanged}
    >
      <ResizablePanel
        id="job-panel"
        defaultSize={400}
        minSize={320}
        maxSize={640}
        groupResizeBehavior="preserve-pixel-size"
      >
        <JobPanel
          view={view}
          subject={subject}
          check={check}
          source={selectedPlate}
          skipped={skipped}
          resume={resume}
          timeline={timeline}
        />
      </ResizablePanel>
      <ResizableHandle withHandle aria-label="Resize job panel" />
      <ResizablePanel id="job-viewer" minSize={320}>
        <main
          className="relative flex h-full min-h-0 min-w-0 flex-col"
          aria-label="Job preview"
        >
          <JobViewer
            shown={subject}
            frames={timeline.frames}
            ghost={resuming?.ghost ?? null}
          />
          <JobTimelineBar
            timeline={timeline}
            details={
              <CutFacts
                subject={subject}
                prediction={prediction}
                line={timeline.line}
                tool={timeline.tool}
              />
            }
          />
          <JobCamera
            shown={subject}
            frames={timeline.live ? timeline.frames : undefined}
          />
        </main>
      </ResizablePanel>
      <ResizableHandle withHandle aria-label="Resize G-code panel" />
      <ResizablePanel
        id="job-program"
        defaultSize={360}
        minSize={280}
        maxSize={640}
        groupResizeBehavior="preserve-pixel-size"
      >
        <ProgramPanel
          subject={subject}
          check={check}
          timeline={timeline}
          requestedLine={requestedLine}
        />
      </ResizablePanel>
    </ResizablePanelGroup>
  )
}
