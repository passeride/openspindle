import { Fragment, useId } from "react"
import type { ReactNode } from "react"
import {
  CircleCheck,
  CircleDashed,
  CircleMinus,
  CirclePause,
  CircleX,
  Square,
} from "lucide-react"
import type { LucideIcon } from "lucide-react"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldLabel } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { setOperationRun, useSkippedOperations } from "@/app/job/run-selection"
import { isSuppressed } from "@/domain/plate/active"
import { operationLabel } from "@/domain/operations/operation-label"
import { installsPins } from "@/domain/compile/dowel-keep-out"
import { TURN_BOARD_OVER, turnsBoardOver } from "@/domain/pcb/board-steps"
import { useWorkspace } from "@/app/workspace/workspace-context"
import type { Plate } from "@/domain/plate/plate"
import { AxisLabel, AxisValue } from "@/components/workspace/axis-label"
import { numberText } from "@/features/device/device-format"
import { formatMillimetres } from "@/domain/geometry/millimetres"
import type { Operation } from "@/domain/operations/operation"
import {
  PROBE_3D_CORNER_LABELS,
  findsCorner,
} from "@/domain/probing/tasks/origin/params"
import type { OriginParams } from "@/domain/probing/tasks/origin/params"
import {
  foundPosition,
  originResult,
} from "@/domain/probing/tasks/origin/result"
import { placementHeight } from "@/domain/probing/placement"
import { outlineTarget } from "@/domain/probing/tasks/outline/params"
import { itemEdges, sameEdge } from "@/domain/plate/item-edges"
import { kitForPlate } from "@/domain/fixtures/catalog"
import { laserChange, laserEntry } from "@/domain/laser/laser-operation"
import { bossDiameterReading } from "@/domain/probing/probe-calibration"
import { anchorCalibrationIssue } from "@/domain/anchors/calibration"
import { methodFor } from "@/domain/probing/strategies"
import {
  PROBE_3D_TOOL,
  PROBE_TOOL,
  boundTools,
} from "@/domain/tools/tool-table"
import { programParts } from "@/machine/contract"
import type {
  ContactsMeasurement,
  GridMeasurement,
  HeightMap,
  JobState,
} from "@/machine/contract"
import type { Tool } from "@/domain/tools/tool"
import type { InspectionReport } from "@/formats/inspection"
import { cn } from "@/lib/utils"
import {
  HeightMapFacts,
  HeightMapGrid,
} from "@/components/workspace/height-map-grid"
import { operationKindLabel } from "@/features/prepare/use-operation-kind-label"
import type { OperationSettings } from "@/domain/compile/operation-settings"
import { HeightMapReviewStep } from "./height-map-review-step"
import { JobFaults, JobProgressDetails } from "./job-details"
import {
  OperationSettingsRow,
  useOperationSettings,
} from "./operation-settings"
import type { JobActions } from "./job-hooks"
import { EndedStage, FinishingStage, TransferStage } from "./job-stages"
import type { JobSubject, JobView } from "./job-view"
import { PausePrompt } from "./pause-prompt"
import { RunChecklistCard } from "./run-checklist-card"
import { SaveAsAnchor } from "./save-as-anchor"
import { inspectionReport } from "./inspection-report"
import type { RunChecklist } from "./run-checklist"
import { useReadAnchorsFix } from "@/features/prepare/quick-fix"
import { changesTo, runStages, skippedStage } from "./run-stages"
import type { OperationStage, StageStatus } from "./run-stages"
import { StageCard } from "./stage-card"
import { ToolChangePrompt } from "./tool-change-prompt"

const STATUS: Record<StageStatus, { label: string; icon: LucideIcon | null }> =
  {
    pending: { label: "Up next", icon: CircleDashed },
    active: { label: "Running", icon: null },
    waiting: { label: "Waiting", icon: CirclePause },
    done: { label: "Done", icon: CircleCheck },
    failed: { label: "Failed", icon: CircleX },
    stopped: { label: "Stopped", icon: Square },
    skipped: { label: "Not run", icon: CircleMinus },
  }

/** Whether Run includes an operation, and the change of it. */
type Included = {
  readonly checked: boolean
  readonly onCheckedChange: (checked: boolean) => void
}

/** A stage's status, with whether Run includes it before Run. */
function StageStatusAction({
  title,
  label,
  included,
}: {
  title: string
  label: string
  included: Included | undefined
}) {
  const id = useId()
  if (!included) return label
  return (
    <Field orientation="horizontal">
      <Checkbox
        id={id}
        aria-label={`Run ${title}`}
        checked={included.checked}
        onCheckedChange={(checked) => included.onCheckedChange(checked)}
      />
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
    </Field>
  )
}

/** A stage that is not the current one: its status, what it does or did, and its results. */
function StageItem({
  title,
  status,
  description,
  included,
  children,
}: {
  title: string
  status: StageStatus
  description?: ReactNode
  /** Before Run, for an operation: whether Run includes it. */
  included?: Included
  children?: ReactNode
}) {
  const { label, icon: Icon } = STATUS[status]
  return (
    <Card
      size="sm"
      role="region"
      aria-label={title}
      data-status={status}
      className={cn(
        (status === "pending" || status === "skipped") && "opacity-70"
      )}
    >
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2">
          {Icon ? (
            <Icon className="size-4 shrink-0" aria-hidden />
          ) : (
            <Spinner className="size-4 shrink-0" aria-hidden />
          )}
          <span className="truncate" title={title}>
            {title}
          </span>
        </CardTitle>
        <CardAction className="text-muted-foreground">
          <StageStatusAction title={title} label={label} included={included} />
        </CardAction>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      {/* Details that render nothing leave no empty section behind. */}
      <CardContent className="flex flex-col gap-3 empty:hidden">
        {children}
      </CardContent>
    </Card>
  )
}

const mm = (value: number) => formatMillimetres(Number(value.toFixed(3)))

/** A coordinate as the Device page's coordinates show it: to three decimals, a micrometre. */
const coordinate = (value: number) => numberText(value, 3)

/** A stored anchor and the X and Y from it, each axis as `AxisValue` sets it. */
function AnchorOffset({
  name,
  offset,
}: {
  name: string
  offset: readonly number[]
}) {
  return (
    <>
      {name} + <AxisValue axis="X" value={coordinate(offset[0])} />{" "}
      <AxisValue axis="Y" value={coordinate(offset[1])} />
    </>
  )
}

/** What an operation does, before it has run. */
function operationSummary(
  operation: Operation,
  subject: JobSubject,
  tools: readonly Tool[]
): ReactNode {
  const { source } = operation
  const probing = source.kind === "probing" ? source : null
  switch (probing?.task) {
    case "touch-off": {
      const { placement } = probing.params
      return (
        <>
          Touches the stock top{" "}
          {placement.kind === "anchor" ? (
            <>
              at{" "}
              <AnchorOffset
                name={anchorName(subject, placement.anchorId)}
                offset={placement.offset}
              />
            </>
          ) : (
            "below the probe"
          )}{" "}
          and sets work <AxisLabel axis="Z" /> there.
        </>
      )
    }
    case "grid": {
      const [columns, rows] = probing.params.points
      const [width, depth] = probing.params.size
      return `Probes ${columns} × ${rows} points over ${mm(width)} × ${mm(depth)} mm.`
    }
    case "outline": {
      const target = outlineTarget(probing.params)
      if (target.kind === "toolpath")
        return "Traces the plate's toolpath bounds with the probe's pointer."
      const edges = itemEdges(subject.plate.setup)
      const names = target.edges.map(
        (ref) =>
          edges.find((edge) => sameEdge(edge.ref, ref))?.label ??
          `a missing ${ref.side} edge`
      )
      return `Traces ${names.join(", ")} with the probe's pointer.`
    }
    case "origin": {
      if (probing.diameterCalibration)
        return "Measures the known-width boss with six bounded contacts, using the checked manually positioned start. Sets work Z0 on its top and keeps work X0 at the manual center."
      const { placement } = probing.params
      const height = placementHeight(placement)
      const z = height !== undefined && (
        <AxisValue axis="Z" value={coordinate(height)} />
      )
      return (
        <>
          Finds {probe3dTarget(probing.params)}{" "}
          {placement.kind === "anchor" ? (
            <>
              from{" "}
              <AnchorOffset
                name={anchorName(subject, placement.anchorId)}
                offset={placement.offset}
              />
              {z && <> {z}</>}
            </>
          ) : (
            <>from the probe position{z && <> at {z}</>}</>
          )}{" "}
          and sets the work origin there.
        </>
      )
    }
    default: {
      const names = toolNames(operation, subject, tools)
      return names.length
        ? names.join(", ")
        : `${operationKindLabel(operation)} with no tool change.`
    }
  }
}

function anchorName(subject: JobSubject, anchorId: string): string {
  return (
    subject.plate.setup.anchors?.anchors.find(
      (anchor) => anchor.id === anchorId
    )?.name ?? "its anchor"
  )
}

/**
 * "T1 · name" for each tool the operation's program changes to, as the plate was run; a laser
 * operation's laser is the entry it runs with, under the number its machine takes it as.
 */
function toolNames(
  operation: Operation,
  subject: JobSubject,
  tools: readonly Tool[]
): string[] {
  const laser = laserChange(operation, kitForPlate(subject.plate).laser)
  const numbers = changesTo(subject, operation).filter(
    (number): number is number => number !== null
  )
  return [...new Set(numbers)].map((number) => {
    const entry =
      number === laser
        ? laserEntry(operation, subject.plate)
        : subject.plate.tools.find((item) => item.number === number)
    const tool = tools.find((item) => item.id === entry?.toolId)
    return tool ? `T${number} · ${tool.name}` : `T${number}`
  })
}

/** A probed grid as the height-map table shows it; unmeasured points stay empty. */
const gridMap = (grid: GridMeasurement): HeightMap => ({
  columns: grid.columns,
  rows: grid.rows,
  heights: grid.heights,
  xCoordinates: grid.xCoordinates,
  yCoordinates: grid.yCoordinates,
  raw: "",
  receivedAt: grid.at,
  deviceId: "job",
})

/** How far the machine got with a grid. */
function gridText(grid: GridMeasurement): string {
  switch (grid.status) {
    case "probing":
      return "The machine is probing the grid."
    case "failed":
      return "The machine could not finish the grid."
    case "completed":
      return "The machine measured the grid and compensates Z for it."
  }
}

/** What a 3D probing operation finds, in words. */
function probe3dTarget({ routine, corner, axes }: OriginParams): string {
  const at = PROBE_3D_CORNER_LABELS[corner].toLowerCase()
  const across = axes === "xy" ? "X and Y" : axes.toUpperCase()
  switch (routine) {
    case "outside-corner":
      return `the ${at} corner`
    case "inside-corner":
      return `the ${at} inside corner`
    case "pocket-center":
      return `the pocket's center in ${across}`
    case "boss-center":
      return `the boss's center in ${across}`
  }
}

/** What a 3D probing routine that has not found what it probes did, by its stage's status. */
function probe3dUnfinished(params: OriginParams, status: StageStatus) {
  const target = probe3dTarget(params)
  switch (status) {
    case "failed":
    case "stopped":
      return `The machine stopped probing ${target} before it found it.`
    case "done":
      return `The machine did not report every contact of the routine, so where it found ${target} is unknown.`
    default:
      return `The machine is probing ${target}.`
  }
}

/** A labelled value of an operation's results. */
type Fact = { label: string; value: ReactNode }

/** A machine Z, its axis in its colour. */
function Height({ z }: { z: number }) {
  return <AxisValue axis="Z" value={coordinate(z)} />
}

/**
 * Where a 3D probing routine set the work origin, from the contacts it reported, and once it is
 * done the machine X and Y it found, to keep as an anchor.
 */
function probe3dFacts(
  params: OriginParams,
  ball: number,
  { contacts }: ContactsMeasurement,
  status: StageStatus
): {
  description: ReactNode
  facts: Fact[]
  found: readonly [number, number] | null
} {
  const result = originResult(params, ball, contacts)
  const found = status === "done" ? foundPosition(result) : null
  const set = (["X", "Y"] as const).flatMap((axis, index) => {
    const value = result.origin[index]
    return value === null ? [] : [{ axis, value }]
  })
  const facts: Fact[] = []
  if (result.top !== null)
    facts.push({ label: "Top", value: <Height z={result.top} /> })
  const size = result.size.filter((value) => value !== null)
  if (size.length)
    facts.push({
      label: params.routine === "pocket-center" ? "Pocket" : "Boss",
      value: `${size.map(mm).join(" × ")} mm`,
    })
  facts.push({ label: "Contacts", value: String(contacts.length) })
  if (!result.complete || !set.length)
    return { description: probe3dUnfinished(params, status), facts, found }
  const feature = findsCorner(params.routine) ? "corner" : "center"
  return {
    found,
    description: (
      <>
        Found the {feature} and set work{" "}
        {set.map(({ axis }) => (
          <Fragment key={axis}>
            <AxisValue axis={axis} value="0" joined />{" "}
          </Fragment>
        ))}
        there, at machine
        {set.map(({ axis, value }) => (
          <Fragment key={axis}>
            {" "}
            <AxisValue axis={axis} value={coordinate(value)} />
          </Fragment>
        ))}
        {result.top !== null && (
          <>
            {" "}
            and <AxisValue axis="Z" value="0" joined /> on the top it touched
          </>
        )}
        .
      </>
    ),
    facts,
  }
}

/** A tool measured at the tool sensor, by what it is. */
function sensorLabel(tool: number | null): string {
  if (tool === PROBE_TOOL) return "Probe at sensor"
  if (tool === PROBE_3D_TOOL) return "3D probe at sensor"
  if (tool === null) return "Tool at sensor"
  return `T${tool} at sensor`
}

/** What the machine measured in an operation, or what it will do there, and what it sets. */
function operationResults(
  stage: OperationStage,
  subject: JobSubject,
  tools: readonly Tool[],
  settings: OperationSettings | undefined,
  report: InspectionReport | null
): { description: ReactNode; details: ReactNode } {
  const { operation, surface, grid, contacts, status } = stage
  const facts: Fact[] = []
  let description: ReactNode = null
  let found: readonly [number, number] | null = null
  const { source } = operation
  // The probe's ball, as the plate's table held it when the job ran.
  const probeId =
    source.kind === "probing"
      ? boundTools(subject.plate, operation).get(source.probe)
      : undefined
  const ball = tools.find((tool) => tool.id === probeId)?.diameter ?? null
  if (
    contacts &&
    source.kind === "probing" &&
    source.task === "origin" &&
    ball !== null
  ) {
    const feature = report?.features.find(
      (item) => item.operationId === operation.id
    )
    const missing = report?.missing.find(
      (item) => item.operationId === operation.id
    )
    if (feature?.status === "complete") {
      const probed = probe3dFacts(source.params, ball, contacts, status)
      if (source.diameterCalibration) {
        found = null
        facts.push(...probed.facts.filter((fact) => fact.label !== "Boss"))
        try {
          const reading = bossDiameterReading(
            contacts.contacts,
            source.diameterCalibration.width
          )
          description =
            "Completed bounded known-width calibration contacts. Work X0 remains at the manually positioned center; work Z0 is on the touched top. Collect this reading in the diameter guide."
          facts.push(
            {
              label: "Known reference width",
              value: `${mm(source.diameterCalibration.width)} mm`,
            },
            { label: "Contact span", value: `${mm(reading.span)} mm` },
            {
              label: "Effective X diameter",
              value: `${mm(reading.diameter)} mm`,
            }
          )
        } catch (error) {
          description =
            error instanceof Error
              ? error.message
              : "Calibration contacts could not be verified."
        }
      } else {
        description = probed.description
        facts.push(...probed.facts)
        found = probed.found
      }
      if (
        source.anchorCalibration &&
        anchorCalibrationIssue(
          source,
          subject.plate.setup,
          kitForPlate(subject.plate)
        )
      )
        found = null
    } else {
      description =
        missing?.reason ??
        feature?.problem ??
        "Measurement attribution is unconfirmed."
      facts.push({ label: "Contacts", value: String(contacts.contacts.length) })
    }
  }
  if (surface) {
    const [x, y, z] = surface.machine
    const { work } = surface
    description = (
      <>
        Touched the stock top at machine{" "}
        <AxisValue axis="X" value={coordinate(x)} />{" "}
        <AxisValue axis="Y" value={coordinate(y)} />
        {work && (
          <>
            , work <AxisValue axis="X" value={coordinate(work[0])} />{" "}
            <AxisValue axis="Y" value={coordinate(work[1])} />,
          </>
        )}{" "}
        and set work <AxisValue axis="Z" value="0" joined /> there.
      </>
    )
    facts.push({ label: "Stock top", value: <Height z={z} /> })
  }
  if (grid) {
    const measured = grid.heights
      .flat()
      .filter((value) => value !== null).length
    description = gridText(grid)
    facts.push(
      { label: "Grid", value: `${grid.columns} × ${grid.rows}` },
      { label: "Measured", value: `${measured} / ${grid.columns * grid.rows}` }
    )
    if (grid.range !== null)
      facts.push({ label: "Range", value: `${mm(grid.range)} mm` })
  }
  for (const tool of stage.tools)
    facts.push({
      label: sensorLabel(tool.tool),
      value: <Height z={tool.machine[2]} />,
    })
  if (
    !surface &&
    !grid &&
    status === "done" &&
    source.kind === "probing" &&
    (source.task === "touch-off" || source.task === "grid")
  ) {
    // Spinnvill's own touch-off reports nothing; the machine's cycles report from an anchor.
    const machine = kitForPlate(subject.plate).probing
    const method = machine && methodFor(source, machine, subject.plate)
    description =
      machine && method && !machine.cycles.includes(method)
        ? "The machine does not report this touch's measurement: it touches with G38.2."
        : "The machine reports its measurements only when it probes from a stored anchor with the work origin kept relative to one."
  }
  return {
    description: description ?? operationSummary(operation, subject, tools),
    details: (
      <>
        {settings && <OperationSettingsRow settings={settings} />}
        {facts.length > 0 && <HeightMapFacts facts={facts} />}
        {grid && <HeightMapGrid map={gridMap(grid)} compact />}
        {found && source.kind === "probing" && source.task === "origin" && (
          <SaveAsAnchor
            position={found}
            plate={subject.plate}
            deviceId={subject.device?.id ?? null}
            calibration={source.anchorCalibration}
            measurementRunId={report?.jobId}
          />
        )}
      </>
    ),
  }
}

function OperationItem({
  stage,
  subject,
  tools,
  settings,
  report,
  included,
}: {
  stage: OperationStage
  subject: JobSubject
  tools: readonly Tool[]
  settings: OperationSettings | undefined
  report: InspectionReport | null
  /** Before Run: whether Run includes the operation. */
  included?: Included
}) {
  // An operation Run leaves out is not in the plate it runs, nor in its program.
  if (stage.status === "skipped" && included)
    return (
      <StageItem
        title={operationLabel(stage.operation)}
        status={stage.status}
        description="Left out of this Run."
        included={included}
      />
    )
  const { description, details } = operationResults(
    stage,
    subject,
    tools,
    settings,
    report
  )
  return (
    <StageItem
      title={operationLabel(stage.operation)}
      status={stage.status}
      description={description}
      included={included}
    >
      {details}
    </StageItem>
  )
}

/** The current operation while the machine runs it on its own: progress, results so far. */
function RunningOperation({
  view,
  stage,
  subject,
  tools,
  settings,
  report,
}: {
  view: Extract<JobView, { kind: "running" }>
  stage: OperationStage | null
  subject: JobSubject | null
  tools: readonly Tool[]
  settings: OperationSettings | undefined
  report: InspectionReport | null
}) {
  const results =
    stage && subject
      ? operationResults(stage, subject, tools, settings, report)
      : null
  return (
    <StageCard
      title={stage ? operationLabel(stage.operation) : "Running"}
      description={
        results?.description ??
        "The machine runs the program; the timeline follows its line."
      }
    >
      <JobProgressDetails
        job={view.job}
        subject={view.session}
        withOperation={!stage}
      />
      {results?.details}
      <JobFaults job={view.job} />
    </StageCard>
  )
}

/** The prompt or progress of the stage the job is in, which replaces its compact card. */
function CurrentStage({
  view,
  stage,
  subject,
  tools,
  settings,
  actions,
  report,
}: {
  view: JobView
  stage: OperationStage | null
  subject: JobSubject | null
  tools: readonly Tool[]
  settings: OperationSettings | undefined
  actions: JobActions
  report: InspectionReport | null
}) {
  switch (view.kind) {
    case "running":
      return (
        <RunningOperation
          view={view}
          stage={stage}
          subject={subject}
          tools={tools}
          settings={settings}
          report={report}
        />
      )
    case "waiting-tool":
      return (
        <ToolChangePrompt
          view={view}
          operation={stage?.operation ?? null}
          confirm={actions.confirmToolChange}
        />
      )
    case "waiting-review":
      return <HeightMapReviewStep view={view} />
    case "paused-before-operation":
    case "paused-program":
    case "held":
      return <PausePrompt view={view} />
    default:
      return null
  }
}

/** The end of the run: its progress while it finishes, its outcome once it has ended. */
function FinishItem({ view, status }: { view: JobView; status: StageStatus }) {
  if (view.kind === "finishing") return <FinishingStage view={view} />
  if (view.kind === "ended") return <EndedStage view={view} />
  return (
    <StageItem
      title="Finish"
      status={status}
      description="The job completes when the machine confirms the program ended."
    />
  )
}

/** The transfer counters belong to the current part, even if the run ends early. */
function incompleteTransferText(job: JobState): string {
  const { uploadedBytes, verifiedBytes, totalBytes } = job.transfer
  if (!totalBytes) return "The file transfer did not begin."
  const part =
    programParts(job.program).length > 1 ? `Part ${job.part + 1}: ` : ""
  return `${part}${uploadedBytes.toLocaleString()} of ${totalBytes.toLocaleString()} bytes written. ${verifiedBytes.toLocaleString()} bytes verified.`
}

/** What the upload sent: every file, and how many when the program went as parts. */
function uploadedText(job: JobState): string {
  const parts = programParts(job.program)
  const bytes = parts.reduce((sum, part) => sum + part.bytes, 0)
  const size = `${(bytes / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} kB`
  return parts.length > 1
    ? `${size} in ${parts.length} parts written and read back.`
    : `${size} written and read back.`
}

/**
 * The manual step after Dowel holes that cut their holes, when an operation follows that runs:
 * the program stops there for the pins to be put in. Done once that operation runs.
 */
function InstallPinsItem({
  stage,
  next,
}: {
  stage: OperationStage
  next: OperationStage | undefined
}) {
  if (
    !installsPins(stage.operation) ||
    stage.status === "skipped" ||
    !next ||
    next.status === "skipped"
  )
    return null
  // Before the next operation starts it waits with it; once that runs, the pins are in.
  let status: StageStatus = "done"
  if (next.status === "pending" || next.status === "waiting")
    status = next.status
  return (
    <li>
      <StageItem
        title="Install the dowel pins"
        status={status}
        description="The program stops after the dowel holes: put the pins in them, then Continue."
      />
    </li>
  )
}

/**
 * The manual step before a plate that makes its board's other side: the board goes onto its
 * pins turned over, as the flip axis mirrors it. Done once an operation runs.
 */
function TurnBoardOverItem({
  plate,
  operations,
}: {
  plate: Plate
  operations: readonly OperationStage[]
}) {
  const plates = useWorkspace((state) => state.plates)
  if (!turnsBoardOver(plate, plates)) return null
  const first = operations.find((stage) => stage.status !== "skipped")
  const status: StageStatus =
    !first || first.status === "pending" ? "pending" : "done"
  return (
    <li>
      <StageItem
        title="Turn the board over"
        status={status}
        description={`${TURN_BOARD_OVER}, and put it back on them.`}
      />
    </li>
  )
}

/**
 * Before Run: every operation the plate machines, in its order, as Run includes it (its stage)
 * or leaves it out.
 */
function chosenStages(
  plate: Plate,
  skipped: ReadonlySet<string>,
  stages: readonly OperationStage[]
): OperationStage[] {
  return plate.operations
    .filter((operation) => !isSuppressed(operation))
    .map(
      (operation) =>
        (!skipped.has(operation.id) &&
          stages.find((stage) => stage.operation.id === operation.id)) ||
        skippedStage(operation)
    )
}

/**
 * The run as stages, one card each: the checks before Run, the upload, every operation of the
 * plate with what the machine measured in it, and the end. The stage the job is in shows its
 * prompt or progress; the others stay compact. The job's controls are in its toolbar.
 */
export function RunStageList({
  view,
  subject,
  tools,
  actions,
  checklist,
  parts,
  choosable,
}: {
  view: JobView
  subject: JobSubject | null
  /** The library tools the plate's tool table names: the Run session's during a job. */
  tools: readonly Tool[]
  actions: JobActions
  checklist: RunChecklist
  /** The files the checked program is sent as. */
  parts: number
  /**
   * Before Run, the selected plate itself: every operation it machines is listed, each to
   * include in Run or leave out of it.
   */
  choosable: Plate | null
}) {
  const stages = runStages(view, subject)
  const skipped = useSkippedOperations()
  const report = inspectionReport(view)
  const settings = useOperationSettings(subject)
  const readAnchors = useReadAnchorsFix(subject?.plate.id ?? null)
  let transferDescription =
    "The program is written to the machine's storage and read back before it starts."
  if (view.kind !== "idle")
    transferDescription =
      stages.transfer === "done"
        ? uploadedText(view.job)
        : incompleteTransferText(view.job)
  const operations = choosable
    ? chosenStages(choosable, skipped, stages.operations ?? [])
    : stages.operations
  const current =
    operations?.findIndex(
      (stage) => stage.status === "active" || stage.status === "waiting"
    ) ?? -1
  const inOperation =
    view.kind !== "idle" &&
    view.kind !== "transferring" &&
    view.kind !== "finishing" &&
    view.kind !== "ended"
  const currentStage = current >= 0 ? operations![current] : null
  const prompt = inOperation ? (
    <CurrentStage
      view={view}
      stage={currentStage}
      subject={subject}
      tools={tools}
      settings={
        currentStage ? settings?.get(currentStage.operation.id) : undefined
      }
      actions={actions}
      report={report}
    />
  ) : null
  return (
    <ol className="flex flex-col gap-2" aria-label="Run stages">
      <li>
        {view.kind === "idle" ? (
          <RunChecklistCard
            parts={parts}
            checklist={checklist}
            readAnchors={readAnchors}
          />
        ) : (
          <StageItem
            title="Checks"
            status={stages.preflight}
            description={`Passed before Run at ${new Date(view.job.startedAt).toLocaleTimeString()}.`}
          />
        )}
      </li>
      <li>
        {view.kind === "transferring" ? (
          <TransferStage view={view} />
        ) : (
          <StageItem
            title="Upload"
            status={stages.transfer}
            description={transferDescription}
          />
        )}
      </li>
      {subject && operations && (
        <TurnBoardOverItem plate={subject.plate} operations={operations} />
      )}
      {/* Before the first operation, or for a job whose plate is unknown here. */}
      {prompt && current < 0 && <li>{prompt}</li>}
      {subject &&
        operations?.map((stage, index) => (
          <Fragment key={stage.operation.id}>
            <li>
              {index === current && prompt ? (
                prompt
              ) : (
                <OperationItem
                  stage={stage}
                  subject={subject}
                  tools={tools}
                  settings={settings?.get(stage.operation.id)}
                  report={report}
                  included={
                    choosable
                      ? {
                          checked: !skipped.has(stage.operation.id),
                          onCheckedChange: (checked) =>
                            setOperationRun(stage.operation.id, checked),
                        }
                      : undefined
                  }
                />
              )}
            </li>
            <InstallPinsItem stage={stage} next={operations[index + 1]} />
          </Fragment>
        ))}
      <li>
        <FinishItem view={view} status={stages.finish} />
      </li>
    </ol>
  )
}
