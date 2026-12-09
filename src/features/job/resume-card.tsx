import { useId } from "react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from "@/components/ui/field"
import { cancelResume, resumeProgram, updateResume } from "@/app/job/resume"
import type { ResumeRequest } from "@/app/job/resume"
import {
  probesHeightMap,
  resumePointAt,
  resumeTargets,
} from "@/domain/compile/resume"
import type { ResumePoint } from "@/domain/compile/resume"
import { formatMillimetres } from "@/domain/geometry/millimetres"
import type { Plate } from "@/domain/plate/plate"
import type { JobTimeline } from "./use-job-timeline"
import { StageCard } from "./stage-card"

const OUTCOMES: Record<string, string> = {
  stopped: "stopped",
  failed: "failed",
  lost: "lost its connection",
  unverified: "ended unverified",
}

/** "Resume from line 120 (Pocket, X10 Y20 Z-1.5)", or from an operation's start. */
export function resumePointText(
  point: ResumePoint,
  plate: Pick<Plate, "operations">
): string {
  const name =
    plate.operations.find((operation) => operation.id === point.operationId)
      ?.name ?? "operation"
  if (point.fromStart || !point.position)
    return `Resume from the start of ${name} (line ${point.line})`
  const [x, y, z] = point.position.map(formatMillimetres)
  return `Resume from line ${point.line} (${name}, X${x} Y${y} Z${z})`
}

/** Before Run: where on the job's timeline to resume from. */
function ChooseResume({
  request,
  timeline,
  lost,
}: {
  request: ResumeRequest
  timeline: Pick<JobTimeline, "line" | "seekLine">
  lost: boolean
}) {
  const point = resumePointAt(request.original, Math.max(1, timeline.line))
  const targets = point ? resumeTargets(request.original, point) : null
  return (
    <>
      <FieldDescription className="font-numeric">
        {point
          ? resumePointText(point, request.plate)
          : "Nothing of the program is left to run from here."}
      </FieldDescription>
      <div className="flex flex-wrap gap-2">
        {request.reported !== null && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => timeline.seekLine(request.reported!)}
          >
            Last reported line
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          disabled={!targets || targets.pass === point?.line}
          onClick={() => targets && timeline.seekLine(targets.pass)}
        >
          Back to start of this pass
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={!targets || targets.operation === point?.line}
          onClick={() => targets && timeline.seekLine(targets.operation)}
        >
          Start of this operation
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={!point}
          onClick={() =>
            point &&
            updateResume({
              line: point.line,
              stage: "review",
              heightMap: lost || request.heightMap !== false,
            })
          }
        >
          Review resume program
        </Button>
        <Button variant="ghost" onClick={cancelResume}>
          Cancel
        </Button>
      </div>
    </>
  )
}

/** Before Run: the resume program, its height map and what to check on the machine. */
function ReviewResume({
  request,
  lost,
  current,
}: {
  request: ResumeRequest
  lost: boolean
  current: Plate | undefined
}) {
  const id = useId()
  const resume = resumeProgram(request)
  // Height map operations of the plate this run did not include: the resume cannot run them.
  const outside = (current?.operations ?? []).filter(
    (operation) =>
      probesHeightMap(operation) &&
      !request.plate.operations.some((ran) => ran.id === operation.id)
  )
  if (!resume.ok)
    return (
      <>
        <Alert variant="destructive">
          <AlertDescription>{resume.error}</AlertDescription>
        </Alert>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() => updateResume({ stage: "choose" })}
          >
            Change resume point
          </Button>
          <Button variant="ghost" onClick={cancelResume}>
            Cancel
          </Button>
        </div>
      </>
    )
  const { point, heightMaps } = resume.value
  const probing = request.heightMap !== false
  return (
    <>
      <FieldDescription className="font-numeric">
        {resumePointText(point, request.plate)}
      </FieldDescription>
      {heightMaps.length > 0 && (
        <Field orientation="horizontal">
          <Checkbox
            id={id}
            checked={probing}
            onCheckedChange={(checked) =>
              updateResume({ heightMap: checked === true })
            }
          />
          <FieldContent>
            <FieldLabel htmlFor={id}>
              Probe the height map again first
            </FieldLabel>
            <FieldDescription>
              {lost
                ? "The machine keeps its height map only until it is reset: after an alarm, or with compensation off, Run needs it probed again."
                : `Runs ${heightMaps.map(({ name }) => name).join(", ")} before resuming.`}
            </FieldDescription>
          </FieldContent>
        </Field>
      )}
      {heightMaps.length > 0 && !probing && (
        <Alert variant={lost ? "destructive" : "default"}>
          <AlertDescription>
            {lost
              ? "The machine has lost its height map. Probe it again first to resume."
              : "The resume relies on the height map the machine still holds. If it was reset or probed something else since, the cut follows the wrong surface."}
          </AlertDescription>
        </Alert>
      )}
      {outside.length > 0 && (
        <Alert>
          <AlertDescription>
            {`${outside.map(({ name }) => name).join(", ")} was not part of this run, so the resume cannot probe it again. If the machine was reset, run it on its own before resuming.`}
          </AlertDescription>
        </Alert>
      )}
      <Alert>
        <AlertDescription>
          The resume cuts where the job's work origin put the stock. If the
          stock or board moved in the crash, it cuts in the wrong place: check
          it, and probe part Z before cutting if its surface may have changed. A
          new bit is changed and measured at the resume's tool change.
        </AlertDescription>
      </Alert>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          onClick={() => updateResume({ stage: "choose" })}
        >
          Change resume point
        </Button>
        <Button variant="ghost" onClick={cancelResume}>
          Cancel resume
        </Button>
      </div>
    </>
  )
}

/**
 * The Job tab's resume of a job that ended early: choosing where on the job's timeline to
 * resume, then the resume program Run sends.
 */
export function ResumeCard({
  request,
  timeline,
  lost,
  current,
}: {
  request: ResumeRequest
  timeline: Pick<JobTimeline, "line" | "seekLine">
  /** The machine is taken to have lost its height map (`heightMapLost`). */
  lost: boolean
  /** The plate in the workspace, when it still has it. */
  current: Plate | undefined
}) {
  const outcome = OUTCOMES[request.outcome] ?? "ended early"
  return (
    <StageCard
      title={`Resume ${request.label}`}
      description={
        request.stage === "choose"
          ? `The job ${outcome}. Move the timeline, or pick a line in the G-code, to where it should play on.`
          : "Run sends this resume program, shown in the 3D view and the G-code; what the job already cut is faint."
      }
    >
      {request.stage === "choose" ? (
        <ChooseResume request={request} timeline={timeline} lost={lost} />
      ) : (
        <ReviewResume request={request} lost={lost} current={current} />
      )}
    </StageCard>
  )
}
