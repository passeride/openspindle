import { useId } from "react"
import { Crosshair } from "lucide-react"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"
import { OptionSelect } from "@/components/option-select"
import { Hint } from "@/components/workspace/hint"
import { ASSIST_KEYS, ASSIST_LABELS } from "@/machine/contract"
import type { AssistMode } from "@/machine/contract"
import {
  DEFAULT_HOLD_DOWN,
  HOLD_DOWN_RELEASE_LABELS,
  HOLD_DOWN_SOURCE_LABELS,
  plateHoldDown,
} from "@/domain/plate/hold-down"
import type { PlateHoldDown, PlateSetup } from "@/domain/plate/plate"
import { COORDINATE_LIMIT } from "@/domain/primitives"
import type { Point3 } from "@/domain/primitives"
import type { MachineAction } from "@/features/job/job-hooks"
import { MachineActionButton } from "@/features/job/stage-card"
import {
  AnchorPlacementFields,
  RelativePointFields,
} from "./anchor-placement-fields"

type SetupFieldsProps = {
  setup: PlateSetup
  disabled?: boolean
  onChange: (patch: Partial<PlateSetup>) => void
}

const ASSIST_MODE_OPTIONS: ReadonlyArray<{ value: AssistMode; label: string }> =
  [
    { value: "device", label: "Device setting" },
    { value: "on", label: "On" },
    { value: "off", label: "Off" },
  ]

const STOCK_ORIGINS = {
  "": "Set from stock…",
  "front-left-top": "Front-left · top",
  "front-right-top": "Front-right · top",
  "back-left-top": "Back-left · top",
  "back-right-top": "Back-right · top",
  "center-top": "Center · top",
  "front-left-bottom": "Front-left · bottom",
  "center-bottom": "Center · bottom",
}
type StockOrigin = Exclude<keyof typeof STOCK_ORIGINS, "">

const isPoint = (value: readonly number[]): value is Point3 =>
  value.length === 3 &&
  value.every(
    (coordinate) =>
      Number.isFinite(coordinate) && Math.abs(coordinate) <= COORDINATE_LIMIT
  )

const STOCK_ANCHOR_HINT =
  "Where the stock sits: its front-left bottom corner, in bed coordinates from Anchor 1 or relative to another stored anchor."

const WORK_ORIGIN_HINT =
  "The plate's NC zero, which every operation machines from. Run sets its X and Y once the plate's anchors are read from its device; until then, set the physical work zero on Device. On Machine Origin, Run leaves X and Y where the machine keeps them. Read device puts its X and Y where the connected device keeps its work zero."

const MACHINE_ORIGIN_LOCK =
  "The machine's own work zero: Run does not set it. Read device to show where it is now."

/** Where the stock sits on the bed, by its anchor, like each fixture. */
export function StockPlacementFields({
  setup,
  disabled,
  onChange,
}: SetupFieldsProps) {
  return (
    <AnchorPlacementFields
      name="Stock"
      hint={STOCK_ANCHOR_HINT}
      value={setup.stockAnchor}
      relativeTo={setup.stockRelativeTo}
      anchorSetup={setup.anchors}
      disabled={disabled}
      onChange={(stockAnchor) => onChange({ stockAnchor })}
      onRelativeToChange={(stockRelativeTo) => onChange({ stockRelativeTo })}
    />
  )
}

function stockOrigins(setup: PlateSetup): Partial<Record<StockOrigin, Point3>> {
  if (!setup.stock) return {}
  const [x, y, z] = setup.stockAnchor
  const { width, depth, height } = setup.stock
  return {
    "front-left-top": [x, y, z + height],
    "front-right-top": [x + width, y, z + height],
    "back-left-top": [x, y + depth, z + height],
    "back-right-top": [x + width, y + depth, z + height],
    "center-top": [x + width / 2, y + depth / 2, z + height],
    "front-left-bottom": [x, y, z],
    "center-bottom": [x + width / 2, y + depth / 2, z],
  }
}

/**
 * The plate's single work origin: every operation machines from this NC zero. Its X and Y are
 * bed coordinates, or offsets from a stored anchor it is kept relative to.
 */
export function WorkOriginFields({
  setup,
  disabled,
  zLock,
  readDevice,
  onChange,
}: SetupFieldsProps & {
  /** Why the work origin's Z is fixed; absent while it can be edited. */
  zLock?: string
  /** Reads where the connected device keeps its work zero into the work origin's X and Y. */
  readDevice?: MachineAction
}) {
  const id = useId()
  const origins = stockOrigins(setup)
  const originOf = (value: string) =>
    Object.hasOwn(origins, value) ? origins[value as StockOrigin] : undefined
  const originOptions = Object.entries(STOCK_ORIGINS).map(([value, label]) => {
    const origin = value ? originOf(value) : undefined
    return {
      value,
      label,
      disabled:
        value !== "" &&
        (!(origin && isPoint(origin)) ||
          (zLock !== undefined && value.endsWith("-bottom"))),
    }
  })
  const onMachine = setup.machineOrigin === true
  // From stock moves X and Y, which on the machine's origin are the machine's.
  const fromStockDisabled = disabled || !setup.stock || onMachine
  return (
    <FieldSet aria-label="Origin">
      <FieldLegend>
        <Hint text={WORK_ORIGIN_HINT}>Origin</Hint>
      </FieldLegend>
      <RelativePointFields
        label="Origin"
        value={setup.workOrigin}
        relativeTo={setup.workOriginAnchor}
        anchorSetup={setup.anchors}
        disabled={disabled}
        zLock={zLock}
        machineOrigin={{
          selected: onMachine,
          lock: MACHINE_ORIGIN_LOCK,
          onSelect: () => {
            onChange({ machineOrigin: true })
            // Where the machine has it now, as the view and checks place the plate by it.
            if (readDevice && readDevice.reason === null) readDevice.run()
          },
        }}
        onChange={(workOrigin) => onChange({ workOrigin })}
        onRelativeToChange={(workOriginAnchor) =>
          onChange({ workOriginAnchor, machineOrigin: false })
        }
      />
      <div className="flex items-end gap-2">
        <Field data-disabled={fromStockDisabled}>
          <FieldLabel className="sr-only" htmlFor={`${id}-origin`}>
            Set origin from stock
          </FieldLabel>
          <OptionSelect
            id={`${id}-origin`}
            className="w-full"
            aria-label="Set origin from stock"
            options={originOptions}
            value=""
            disabled={fromStockDisabled}
            onValueChange={(value) => {
              const workOrigin = value ? originOf(value) : undefined
              if (workOrigin && isPoint(workOrigin)) onChange({ workOrigin })
            }}
          />
        </Field>
        {readDevice && (
          <MachineActionButton
            action={readDevice}
            label="Read device"
            pendingLabel="Reading device…"
            icon={<Crosshair data-icon="inline-start" />}
          />
        )}
      </div>
    </FieldSet>
  )
}

/** Vacuum, air, bed cleaning and anti-static for the whole plate's run. */
export function AssistFields({ setup, disabled, onChange }: SetupFieldsProps) {
  const id = useId()
  return (
    <FieldSet aria-label="Plate assists">
      <FieldLegend className="flex w-full items-baseline justify-between">
        <span>Assists</span>
      </FieldLegend>
      <FieldGroup className="gap-3">
        {ASSIST_KEYS.map((key) => (
          <Field
            orientation="horizontal"
            className="grid grid-cols-2 items-center gap-3"
            key={key}
            data-disabled={disabled}
          >
            <FieldLabel htmlFor={`${id}-${key}`}>
              {ASSIST_LABELS[key]}
            </FieldLabel>
            <OptionSelect
              id={`${id}-${key}`}
              className="w-full min-w-0"
              aria-label={`${ASSIST_LABELS[key]} assist`}
              options={ASSIST_MODE_OPTIONS}
              value={setup.assists[key]}
              disabled={disabled}
              onValueChange={(value) =>
                onChange({ assists: { ...setup.assists, [key]: value } })
              }
            />
          </Field>
        ))}
      </FieldGroup>
      {setup.assists.vacuum === "on" && (
        <FieldDescription>
          Vacuum uses the spindle-linked output.
        </FieldDescription>
      )}
      {setup.assists.bedClean === "on" && (
        <FieldDescription>
          Bed clean moves XY at the program’s final Z.
        </FieldDescription>
      )}
    </FieldSet>
  )
}

const HOLD_DOWN_HINT =
  "The vacuum bed's suction, on the machine's vacuum port with the hoses on the back of the machine reversed. On the machine port, the program switches it on before the first cut and keeps it on through tool changes, probing and pauses to the end of the plate. The machine reports only its port: the vacuum's own switch can keep it running, or stop it, either way."

const SOURCE_OPTIONS = (
  Object.keys(HOLD_DOWN_SOURCE_LABELS) as PlateHoldDown["source"][]
).map((value) => ({ value, label: HOLD_DOWN_SOURCE_LABELS[value] }))

const RELEASE_OPTIONS = (
  Object.keys(HOLD_DOWN_RELEASE_LABELS) as PlateHoldDown["release"][]
).map((value) => ({ value, label: HOLD_DOWN_RELEASE_LABELS[value] }))

/** How a vacuum bed holds the plate's stock: what switches the vacuum, and when it goes off. */
export function HoldDownFields({
  setup,
  disabled,
  onChange,
}: SetupFieldsProps) {
  const id = useId()
  const holdDown = plateHoldDown(setup)
  if (!holdDown) return null
  const settings = setup.holdDown ?? DEFAULT_HOLD_DOWN
  const change = (patch: Partial<PlateHoldDown>) =>
    onChange({ holdDown: { ...settings, ...patch } })
  return (
    <FieldSet aria-label="Vacuum bed">
      <FieldLegend>
        <Hint text={HOLD_DOWN_HINT}>Vacuum bed</Hint>
      </FieldLegend>
      <FieldGroup className="gap-3">
        <Field data-disabled={disabled}>
          <FieldLabel htmlFor={`${id}-source`}>Vacuum source</FieldLabel>
          <OptionSelect
            id={`${id}-source`}
            className="w-full min-w-0"
            options={SOURCE_OPTIONS}
            value={settings.source}
            disabled={disabled}
            onValueChange={(source) => change({ source })}
          />
        </Field>
        {settings.source === "port" && (
          <Field data-disabled={disabled}>
            <FieldLabel htmlFor={`${id}-release`}>Release vacuum</FieldLabel>
            <OptionSelect
              id={`${id}-release`}
              className="w-full min-w-0"
              options={RELEASE_OPTIONS}
              value={settings.release}
              disabled={disabled}
              onValueChange={(release) => change({ release })}
            />
          </Field>
        )}
      </FieldGroup>
      <FieldDescription>
        {settings.source === "port"
          ? "Dust extraction is off while the hoses are reversed."
          : "Switch the vacuum on before Run and off once the parts are lifted. Dust extraction is off while the hoses are reversed."}
      </FieldDescription>
    </FieldSet>
  )
}
