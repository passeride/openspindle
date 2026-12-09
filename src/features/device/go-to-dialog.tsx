import { useId, useMemo, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Alert, AlertDescription } from "@/components/ui/alert"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { OptionSelect } from "@/components/option-select"
import { plateSetupPoints } from "@/components/workspace/bed-viewer-layout"
import { MeasurementInput } from "@/components/workspace/measurement-input"
import { ReasonButton } from "@/components/workspace/reason-button"
import { useWorkspace } from "@/app/workspace/workspace-context"
import { formatMillimetres } from "@/domain/geometry/millimetres"
import { plateLabel } from "@/domain/plate/plate"
import type { Plate } from "@/domain/plate/plate"
import { setupItemKey, setupItems } from "@/domain/plate/setup-items"
import type { SetupPoint } from "@/domain/plate/setup-items"
import { availabilityReason } from "@/features/job/job-hooks"
import { StopButton } from "@/features/job/stage-card"
import {
  pointFrameIssue,
  pointMachineXY,
} from "@/features/prepare/point-positioning"
import type { PointIntent } from "@/features/prepare/point-intent"
import { AppDialog } from "@/features/shell/app-dialog"
import { useWorkspaceViewerPlates } from "@/features/viewer/workspace-viewer-plates"
import {
  MachineCommandSchema,
  isFresh,
  moveTargetOnMachine,
} from "@/machine/contract"
import type {
  MachineCommand,
  MachineSnapshot,
  MoveFrame,
  MoveTarget,
  Telemetry,
} from "@/machine/contract"
import {
  useMachineCommand,
  useMachineSnapshot,
  useStopMachine,
} from "@/platform/machine"

const FRAMES: readonly { value: MoveFrame; label: string }[] = [
  { value: "work", label: "Work" },
  { value: "machine", label: "Machine" },
]

type Entry = {
  readonly frame: MoveFrame
  readonly x: string
  readonly y: string
  readonly z: string
  /** The plate point the entry was filled from; null once edited. */
  readonly point: string | null
}

/** A plate's points, grouped by the item they are on, each with why it cannot be gone to. */
type PointGroup = {
  readonly label: string
  readonly points: readonly {
    readonly point: SetupPoint
    readonly issue: string | null
  }[]
}

const AXES = ["x", "y", "z"] as const
const AXIS_NAMES = { x: "X", y: "Y", z: "Z" } as const

const millimetres = (value: number) => value.toFixed(3)

/** The current position in `frame`, as entries: X and Y, with Z left empty (stay up). */
function currentEntry(frame: MoveFrame, telemetry: Telemetry | null): Entry {
  const position = frame === "work" ? telemetry?.work : telemetry?.machine
  return {
    frame,
    x: position ? formatMillimetres(position.x) : "",
    y: position ? formatMillimetres(position.y) : "",
    z: "",
    point: null,
  }
}

/** The entries in the other frame, for the same place: work and machine differ by the machine's offsets. */
function convertedEntry(
  entry: Entry,
  frame: MoveFrame,
  telemetry: Telemetry | null
): Entry {
  if (frame === entry.frame) return entry
  const { machine, work } = telemetry ?? {}
  if (!machine || !work) return { ...entry, frame, x: "", y: "", z: "" }
  const sign = frame === "machine" ? 1 : -1
  const shift = (text: string, axis: (typeof AXES)[number]) => {
    const value = Number(text)
    if (!text.trim() || !Number.isFinite(value)) return text
    return formatMillimetres(value + sign * (machine[axis] - work[axis]))
  }
  return {
    frame,
    x: shift(entry.x, "x"),
    y: shift(entry.y, "y"),
    z: shift(entry.z, "z"),
    point: entry.point,
  }
}

/** The plate point as a positioning target, in the plate's own setup. */
const pointIntent = (plate: Plate, point: SetupPoint): PointIntent => ({
  id: point.key,
  plateId: plate.id,
  position: point.position,
  setup: plate.setup,
  action: "xy",
})

/**
 * Each dowel-hole operation's holes, where its pins stand: at the hole's work X and Y from the
 * plate's work origin, on the bed like the plate's other points.
 */
function dowelGroups(plate: Plate): { label: string; points: SetupPoint[] }[] {
  const origin = plate.setup.workOrigin
  return plate.operations.flatMap((operation) => {
    const { source } = operation
    if (source.kind !== "dowel-holes") return []
    const points = source.params.points.map((hole, index): SetupPoint => {
      const name = `Pin ${index + 1}`
      return {
        key: `dowel/${operation.id}/${index}`,
        item: null,
        label: `${operation.name} · ${name}`,
        name,
        position: [origin[0] + hole.x, origin[1] + hole.y, origin[2]],
      }
    })
    return [{ label: operation.name, points }]
  })
}

/** The plate's points, grouped by its drawn items, its dowel holes, then the stored anchors. */
function pointGroups(
  plate: Plate,
  points: readonly SetupPoint[],
  machine: MachineSnapshot
): PointGroup[] {
  const entry = (point: SetupPoint) => ({
    point,
    issue: pointFrameIssue(pointIntent(plate, point), plate, machine),
  })
  const groups = setupItems(plate.setup).map((item) => ({
    label: item.name,
    points: points
      .filter((point) => point.item && setupItemKey(point.item) === item.key)
      .map(entry),
  }))
  for (const group of dowelGroups(plate))
    groups.push({ label: group.label, points: group.points.map(entry) })
  groups.push({
    label: "Anchors",
    points: points.filter((point) => !point.item).map(entry),
  })
  return groups.filter((group) => group.points.length > 0)
}

/** Where the move goes, leg by leg, in machine coordinates. */
function moveSummary(
  target: MoveTarget,
  from: number,
  clearance: number | null
): string {
  const legs: string[] = []
  if (clearance !== null && from < clearance)
    legs.push(`up to machine Z ${millimetres(clearance)}`)
  legs.push(
    `over to machine X ${millimetres(target.x)} Y ${millimetres(target.y)}`
  )
  if (target.z !== null) {
    const height = Math.max(from, clearance ?? from)
    const direction = target.z < height ? "down" : "up"
    legs.push(`${direction} to machine Z ${millimetres(target.z)}`)
  }
  const text = legs.join(", then ")
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`
}

/**
 * Goes to coordinates entered in work or machine coordinates, or to a point of a plate: up to
 * the clearance, over in X and Y, then to Z when one is entered. Choosing a point fills the
 * entries; only Go moves the machine.
 */
export function GoToDialog({ onClose }: { onClose: () => void }) {
  const id = useId()
  const machine = useMachineSnapshot()
  const command = useMachineCommand()
  const stop = useStopMachine()
  const plates = useWorkspace((state) => state.plates)
  const selectedPlateId = useWorkspace((state) => state.selectedPlateId)
  const telemetry = isFresh(machine.telemetry, Date.now())
    ? machine.telemetry
    : null
  const [entry, setEntry] = useState(() => currentEntry("work", telemetry))
  const [plateId, setPlateId] = useState(
    () => selectedPlateId ?? plates.at(0)?.id ?? ""
  )
  const plate = plates.find((item) => item.id === plateId) ?? null
  const drawn = useWorkspaceViewerPlates()
  const viewerPlate = drawn.find((item) => item.id === plateId)
  const groups = useMemo(
    () =>
      plate && viewerPlate
        ? pointGroups(plate, plateSetupPoints(viewerPlate), machine)
        : [],
    [plate, viewerPlate, machine]
  )
  const choices = groups.flatMap((group) => group.points)
  const issues = new Set(choices.map((choice) => choice.issue))
  // One reason for every point is the plate's, not a point's.
  const plateIssue = issues.size === 1 ? (choices.at(0)?.issue ?? null) : null

  const edit = (axis: (typeof AXES)[number], value: string) =>
    setEntry({ ...entry, [axis]: value, point: null })
  const choose = (key: string) => {
    const choice = choices.find((item) => item.point.key === key)
    if (!plate || !choice || choice.issue) return
    const xy = pointMachineXY(pointIntent(plate, choice.point))
    if (!xy) return
    setEntry({
      frame: "machine",
      x: formatMillimetres(xy[0]),
      y: formatMillimetres(xy[1]),
      z: "",
      point: key,
    })
  }

  const number = (text: string) => (text.trim() ? Number(text) : Number.NaN)
  const x = number(entry.x)
  const y = number(entry.y)
  const z = entry.z.trim() ? Number(entry.z) : null
  const valid =
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    (z === null || Number.isFinite(z))
  const action: MachineCommand = { type: "moveTo", frame: entry.frame, x, y, z }
  const target =
    valid && telemetry ? moveTargetOnMachine(action, telemetry) : null
  const clearance = machine.limits?.clearanceZ ?? null
  // A Z under the clearance is where the tool goes down to, after moving in X and Y.
  const belowZ =
    target && target.z !== null && clearance !== null && target.z < clearance
      ? target.z
      : null

  let reason = availabilityReason(machine.availability.moveTo)
  if (!reason && !valid) reason = "Enter X and Y. Z may stay empty."
  else if (!reason && !MachineCommandSchema.safeParse(action).success)
    reason = "Enter a value within the allowed range."
  const frameLabel = entry.frame === "work" ? "Work" : "Machine"

  return (
    <AppDialog
      title="Go to coordinates"
      description="Choosing a point moves nothing; Go moves the machine."
      onClose={onClose}
      toolbar={
        command.isPending ? (
          <StopButton
            action={{
              reason: availabilityReason(machine.availability.stop),
              pending: stop.isPending,
              run: () =>
                stop.mutate(undefined, {
                  onError: (error) => toast.error(error.message),
                }),
            }}
          />
        ) : undefined
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <ReasonButton
            label="Go"
            reason={reason}
            disabled={command.isPending}
            onClick={() =>
              command.mutate(action, {
                onSuccess: () => toast.success("Arrived at the coordinates."),
                onError: (error) => toast.error(error.message),
              })
            }
          >
            Go
          </ReasonButton>
        </>
      }
    >
      <FieldGroup>
        {plates.length > 0 && (
          <>
            <Field orientation="horizontal">
              <FieldLabel htmlFor={`${id}-plate`}>Plate</FieldLabel>
              <OptionSelect
                id={`${id}-plate`}
                className="ml-auto w-56"
                options={plates.map((item, index) => ({
                  value: item.id,
                  label: plateLabel(item, index),
                }))}
                value={plateId}
                onValueChange={(next) => {
                  setPlateId(next)
                  setEntry({ ...entry, point: null })
                }}
              />
            </Field>
            <Field orientation="horizontal">
              <FieldLabel htmlFor={`${id}-point`}>Point</FieldLabel>
              <Select
                items={choices.map(({ point }) => ({
                  value: point.key,
                  label: point.label,
                }))}
                value={entry.point}
                disabled={plateIssue !== null}
                onValueChange={(next) => {
                  if (next) choose(next)
                }}
              >
                <SelectTrigger id={`${id}-point`} className="ml-auto w-56">
                  <SelectValue placeholder="Choose a point" />
                </SelectTrigger>
                <SelectContent>
                  {groups.map((group) => (
                    <SelectGroup key={group.label}>
                      <SelectLabel>{group.label}</SelectLabel>
                      {group.points.map(({ point, issue }) => (
                        <SelectItem
                          key={point.key}
                          value={point.key}
                          disabled={issue !== null}
                          title={issue ?? undefined}
                          className="data-disabled:pointer-events-auto"
                        >
                          {point.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {plateIssue && (
              <p role="status" className="text-xs text-muted-foreground">
                {plateIssue}
              </p>
            )}
          </>
        )}
        <Field orientation="horizontal">
          <FieldLabel id={`${id}-frame`}>Coordinates</FieldLabel>
          <ToggleGroup
            variant="outline"
            className="ml-auto"
            aria-labelledby={`${id}-frame`}
            value={[entry.frame]}
            onValueChange={(values) => {
              const next = FRAMES.find((frame) => frame.value === values[0])
              if (next) setEntry(convertedEntry(entry, next.value, telemetry))
            }}
          >
            {FRAMES.map((frame) => (
              <ToggleGroupItem key={frame.value} value={frame.value}>
                {frame.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Field>
        <div className="grid grid-cols-3 gap-2">
          {AXES.map((axis) => (
            <Field key={axis}>
              <FieldLabel htmlFor={`${id}-${axis}`}>
                {frameLabel} {AXIS_NAMES[axis]}
              </FieldLabel>
              <MeasurementInput
                id={`${id}-${axis}`}
                axis={AXIS_NAMES[axis]}
                unit="mm"
                type="number"
                step="any"
                placeholder={axis === "z" ? "Stay up" : undefined}
                value={entry[axis]}
                onChange={(event) => edit(axis, event.target.value)}
              />
            </Field>
          ))}
        </div>
        {target && telemetry?.machine && (
          <FieldDescription className="font-numeric">
            {moveSummary(target, telemetry.machine.z, clearance)}
          </FieldDescription>
        )}
        {belowZ !== null && (
          <Alert variant="warning">
            <AlertDescription className="font-numeric">
              Machine Z {millimetres(belowZ)} is below the clearance: after
              moving in X and Y, the tool goes down to it. Check that nothing is
              in its way.
            </AlertDescription>
          </Alert>
        )}
      </FieldGroup>
    </AppDialog>
  )
}
