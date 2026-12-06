import { useId, useMemo } from "react"
import { toast } from "sonner"
import { Plus, Sparkles, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"
import { Hint } from "@/components/workspace/hint"
import { MeasurementInput } from "@/components/workspace/measurement-input"
import { ReasonButton } from "@/components/workspace/reason-button"
import { useWorkspaceStore } from "@/app/workspace/workspace-context"
import { kitForPlate } from "@/domain/fixtures/catalog"
import { WORKSPACE_PROFILE } from "@/domain/fixtures/profiles"
import { useFixtureLibrary } from "@/app/fixtures/fixture-context"
import { formatMillimetres } from "@/domain/geometry/millimetres"
import type { OperationOf } from "@/domain/operations/kinds"
import {
  DOWEL_HOLE_LIMIT,
  DowelHolesParamsSchema,
  placedDowelPositions,
  stockWorkZ,
} from "@/domain/operations/dowel-holes"
import type {
  DowelHolesParams,
  DowelPoint,
} from "@/domain/operations/dowel-holes"
import { pcbFlipAxis, suggestDowelPoints } from "@/domain/pcb/dowel-points"
import type { Plate } from "@/domain/plate/plate"
import {
  MeasurementField,
  SwitchField,
  probingField,
} from "@/features/probing/probing-fields"
import {
  useProbingDraft,
  useProbingForm,
  visibleErrors,
} from "@/features/probing/probing-form"
import type { ProbingForm } from "@/features/probing/probing-form"

/** How far a suggested hole stays from the board's copper, holes and mask openings, mm. */
const FEATURE_CLEARANCE = 6
/** How far a suggested hole stays inside the board outline's toolpath, mm. */
const OUTLINE_MARGIN = 3

type Form = ProbingForm<DowelHolesParams>

/** One numeric setting of the form on its row. */
function NumberRow({
  form,
  name,
  label,
  description,
  unit,
  step,
}: {
  form: Form
  name: Exclude<keyof DowelHolesParams, "points" | "mirrorAxis">
  label: string
  description: string
  unit?: string
  step: number
}) {
  const id = useId()
  return probingField(
    form,
    name
  )(({ value, errors, onChange, onBlur }) => (
    <MeasurementField
      id={id}
      label={label}
      description={description}
      unit={unit}
      step={step}
      value={value}
      errors={errors}
      disabled={false}
      onBlur={onBlur}
      onValueChange={(next) => onChange(next ?? Number.NaN)}
    />
  ))
}

/** A hole's X and Y on one row, with removing it. */
function HoleRow({
  form,
  index,
  onRemove,
}: {
  form: Form
  index: number
  onRemove: () => void
}) {
  const id = useId()
  const axis = (key: "x" | "y") =>
    probingField(
      form,
      `points[${index}].${key}`
    )(({ value, errors, onChange, onBlur }) => (
      <MeasurementInput
        id={`${id}-${key}`}
        type="number"
        axis={key === "x" ? "X" : "Y"}
        unit="mm"
        step={0.1}
        aria-label={`Hole ${index + 1} ${key.toUpperCase()}`}
        aria-invalid={!!errors?.length}
        value={Number.isNaN(value) ? "" : value}
        onBlur={onBlur}
        onChange={(event) =>
          onChange(
            event.target.value.trim() ? Number(event.target.value) : Number.NaN
          )
        }
      />
    ))
  return (
    <Field
      orientation="horizontal"
      className="grid grid-cols-[3.5rem_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2"
    >
      <span className="text-sm">Hole {index + 1}</span>
      {axis("x")}
      {axis("y")}
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Remove hole ${index + 1}`}
        onClick={onRemove}
      >
        <Trash2 />
      </Button>
    </Field>
  )
}

/** The middle of the stock in work X and Y, where a new hole starts; the work origin without. */
function stockMiddle(plate: Plate): DowelPoint {
  const { stock, stockAnchor, workOrigin } = plate.setup
  if (!stock) return { x: 0, y: 0 }
  return {
    x: Number((stockAnchor[0] - workOrigin[0] + stock.width / 2).toFixed(3)),
    y: Number((stockAnchor[1] - workOrigin[1] + stock.depth / 2).toFixed(3)),
  }
}

/** A saved position's place, in work X and Y, as its button explains it. */
const where = ({ x, y }: DowelPoint) =>
  `X ${formatMillimetres(x)}, Y ${formatMillimetres(y)} from the work origin`

/**
 * A Dowel holes operation's settings: where its holes are (entered, suggested inside the plate's
 * PCB, or the pin positions saved for the plate's device that the stock covers), whether they are symmetric for
 * flipping the board, and how they are cut. Edits apply as soon as they are valid.
 */
export function DowelHolesEditor({
  plate,
  operation,
}: {
  plate: Plate
  operation: OperationOf<"dowel-holes">
}) {
  const workspace = useWorkspaceStore()
  const { source } = operation
  const update = (params: DowelHolesParams) => {
    const result = workspace.dispatch({
      type: "operation.source",
      plateId: plate.id,
      operationId: operation.id,
      source: { ...source, params },
      expectedRevision: operation.revision,
    })
    if (!result.ok) toast.error(result.error)
  }
  const draft = useProbingDraft(source.params, update)
  return (
    <DowelHolesForm
      key={draft.key}
      plate={plate}
      value={source.params}
      onChange={draft.onChange}
    />
  )
}

function DowelHolesForm({
  plate,
  value,
  onChange,
}: {
  plate: Plate
  value: DowelHolesParams
  onChange: (value: DowelHolesParams) => void
}) {
  const id = useId()
  const kit = kitForPlate(plate)
  const pins = kit.dowelPins
  const form = useProbingForm(value, DowelHolesParamsSchema, onChange)
  const flipAxis = useMemo(() => pcbFlipAxis(plate), [plate])
  const profileId = plate.setup.deviceId ?? WORKSPACE_PROFILE
  const saved = useFixtureLibrary((library) =>
    Object.hasOwn(library.profiles, profileId)
      ? library.profiles[profileId].dowelPositions
      : undefined
  )
  const placed = placedDowelPositions(
    plate,
    kit,
    saved ?? [],
    value.holeDiameter
  )
  const z = stockWorkZ(plate.setup)
  const setPoints = (points: DowelPoint[]) =>
    form.setFieldValue("points", points)
  const add = (point: DowelPoint) =>
    setPoints([...form.getFieldValue("points"), point])
  const full = value.points.length >= DOWEL_HOLE_LIMIT
  const suggest = () => {
    const suggested = suggestDowelPoints(plate, {
      holeDiameter: value.holeDiameter,
      features: FEATURE_CLEARANCE,
      outline: OUTLINE_MARGIN,
      mirrorAxis: value.mirrorAxis,
    })
    if (!suggested.ok) {
      toast.error(suggested.error)
      return
    }
    setPoints(suggested.value)
  }
  const hasPcb = plate.operations.some(({ source }) => source.kind === "pcb")
  return (
    <FieldGroup>
      <FieldSet>
        <FieldLegend>
          <Hint text="Each hole's centre from the work origin. Check in the 3D view that every hole lands on the stock where you mean it to.">
            Holes
          </Hint>
        </FieldLegend>
        <form.Field name="points" mode="array">
          {(field) => (
            <FieldGroup className="gap-2">
              {field.state.value.map((_, index) => (
                <HoleRow
                  key={index}
                  form={form}
                  index={index}
                  onRemove={() => field.removeValue(index)}
                />
              ))}
              <FieldError errors={visibleErrors(field.state.meta)} />
            </FieldGroup>
          )}
        </form.Field>
        <div className="flex flex-wrap gap-2">
          <ReasonButton
            label="Add hole"
            reason={full ? `At most ${DOWEL_HOLE_LIMIT} holes.` : null}
            variant="outline"
            size="sm"
            onClick={() => add(stockMiddle(plate))}
          >
            <Plus data-icon="inline-start" />
            Add hole
          </ReasonButton>
          <ReasonButton
            label="Suggest in board"
            reason={hasPcb ? null : "The plate has no PCB operations."}
            variant="outline"
            size="sm"
            aria-description={`Two holes far apart inside the board, ${FEATURE_CLEARANCE} mm from its copper and holes and ${OUTLINE_MARGIN} mm inside its outline, symmetric about the flip axis when there is one. They replace the holes.`}
            onClick={suggest}
          >
            <Sparkles data-icon="inline-start" />
            Suggest in board
          </ReasonButton>
          {placed.map((position) => (
            <ReasonButton
              key={position.id}
              label={`Add ${position.name}`}
              reason={
                position.covered
                  ? null
                  : `${position.name} is at ${where(position.point)}, off the stock.`
              }
              variant="outline"
              size="sm"
              disabled={full}
              aria-description={`A pin position saved for the device, at ${where(position.point)}.`}
              onClick={() => add(position.point)}
            >
              <Plus data-icon="inline-start" />
              {position.name}
            </ReasonButton>
          ))}
        </div>
      </FieldSet>
      <FieldSet>
        <FieldLegend>Flipping</FieldLegend>
        <form.Field name="mirrorAxis">
          {(field) => (
            <FieldGroup className="gap-3">
              <SwitchField
                id={`${id}-flip`}
                label="Symmetric for flipping"
                description="Each hole is on the flip axis or has a partner across it, so the pins take the board either side up."
                checked={field.state.value !== null}
                disabled={false}
                onCheckedChange={(checked) =>
                  field.handleChange(checked ? (flipAxis ?? 0) : null)
                }
              />
              {field.state.value !== null && (
                <MeasurementField
                  id={`${id}-axis`}
                  label="Flip axis X"
                  description="The X the board is flipped about: its PCB operations' back-side flip axis."
                  axis="X"
                  unit="mm"
                  step={0.01}
                  value={field.state.value}
                  errors={visibleErrors(field.state.meta)}
                  disabled={false}
                  onBlur={field.handleBlur}
                  onValueChange={(next) =>
                    field.handleChange(next ?? Number.NaN)
                  }
                />
              )}
            </FieldGroup>
          )}
        </form.Field>
      </FieldSet>
      <FieldSet>
        <FieldLegend>Cutting</FieldLegend>
        <FieldGroup className="gap-3">
          <NumberRow
            form={form}
            name="holeDiameter"
            label="Hole diameter"
            description={
              pins
                ? `The ${kit.name}'s pins are ${formatMillimetres(pins.pinDiameter)} mm; a ${formatMillimetres(pins.holeDiameter)} mm hole slides onto them snugly.`
                : "The hole's diameter."
            }
            unit="mm"
            step={0.01}
          />
          <NumberRow
            form={form}
            name="spoilboardDepth"
            label="Into spoilboard"
            description={`How far the holes go below the stock into the spoilboard under it${pins ? `, leaving at least ${formatMillimetres(pins.spoilboardFloor)} mm of it` : ""}.`}
            unit="mm"
            step={0.1}
          />
          <NumberRow
            form={form}
            name="peck"
            label="Peck depth"
            description="Depth of each peck plunging the hole's centre, retracting between them to clear chips."
            unit="mm"
            step={0.1}
          />
          <NumberRow
            form={form}
            name="turnDepth"
            label="Depth per turn"
            description="How much deeper each turn goes opening the hole out to its diameter."
            unit="mm"
            step={0.1}
          />
          <NumberRow
            form={form}
            name="plunge"
            label="Plunge feed"
            description="Feed plunging each peck."
            unit="mm/min"
            step={10}
          />
          <NumberRow
            form={form}
            name="feed"
            label="Feed"
            description="Feed going round the hole, and back down to the last peck's depth."
            unit="mm/min"
            step={10}
          />
          <NumberRow
            form={form}
            name="rpm"
            label="Spindle speed"
            description="Spindle speed."
            unit="RPM"
            step={100}
          />
          <NumberRow
            form={form}
            name="clearance"
            label="Clearance"
            description="Safe height above the stock top between holes."
            unit="mm"
            step={0.5}
          />
        </FieldGroup>
        {z && (
          <FieldDescription>
            Through {formatMillimetres(Number((z.top - z.bottom).toFixed(3)))}{" "}
            mm of stock to Z{" "}
            {formatMillimetres(
              Number((z.bottom - value.spoilboardDepth).toFixed(3))
            )}
          </FieldDescription>
        )}
      </FieldSet>
    </FieldGroup>
  )
}
