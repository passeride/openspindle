import { useId, useState } from "react"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { MeasurementInput } from "@/components/workspace/measurement-input"
import { LaserGridParamsSchema } from "@/domain/laser/laser-grid"
import type { LaserGridParams } from "@/domain/laser/laser-grid"

/** One of the grid's numbers: where it is in the parameters, its label and its unit. */
type Setting = {
  readonly key: string
  readonly label: string
  readonly unit?: string
  readonly read: (params: LaserGridParams) => number
  readonly write: (params: LaserGridParams, value: number) => LaserGridParams
}

const SETTINGS: readonly Setting[] = [
  {
    key: "x",
    label: "X",
    unit: "mm",
    read: (p) => p.origin[0],
    write: (p, value) => ({ ...p, origin: [value, p.origin[1]] }),
  },
  {
    key: "y",
    label: "Y",
    unit: "mm",
    read: (p) => p.origin[1],
    write: (p, value) => ({ ...p, origin: [p.origin[0], value] }),
  },
  {
    key: "size",
    label: "Square size",
    unit: "mm",
    read: (p) => p.size,
    write: (p, size) => ({ ...p, size }),
  },
  {
    key: "gap",
    label: "Gap",
    unit: "mm",
    read: (p) => p.gap,
    write: (p, gap) => ({ ...p, gap }),
  },
  {
    key: "power-min",
    label: "Lowest power",
    unit: "%",
    read: (p) => p.power.min,
    write: (p, min) => ({ ...p, power: { ...p.power, min } }),
  },
  {
    key: "power-max",
    label: "Highest power",
    unit: "%",
    read: (p) => p.power.max,
    write: (p, max) => ({ ...p, power: { ...p.power, max } }),
  },
  {
    key: "power-count",
    label: "Rows",
    read: (p) => p.power.count,
    write: (p, count) => ({ ...p, power: { ...p.power, count } }),
  },
  {
    key: "speed-min",
    label: "Lowest speed",
    unit: "mm/min",
    read: (p) => p.speed.min,
    write: (p, min) => ({ ...p, speed: { ...p.speed, min } }),
  },
  {
    key: "speed-max",
    label: "Highest speed",
    unit: "mm/min",
    read: (p) => p.speed.max,
    write: (p, max) => ({ ...p, speed: { ...p.speed, max } }),
  },
  {
    key: "speed-count",
    label: "Columns",
    read: (p) => p.speed.count,
    write: (p, count) => ({ ...p, speed: { ...p.speed, count } }),
  },
  {
    key: "spacing",
    label: "Line spacing",
    unit: "mm",
    read: (p) => p.spacing,
    write: (p, spacing) => ({ ...p, spacing }),
  },
  {
    key: "passes",
    label: "Passes",
    read: (p) => p.passes,
    write: (p, passes) => ({ ...p, passes }),
  },
  {
    key: "z",
    label: "Focus height",
    unit: "mm",
    read: (p) => p.z,
    write: (p, z) => ({ ...p, z }),
  },
  {
    key: "zsafe",
    label: "Travel clearance",
    unit: "mm",
    read: (p) => p.zsafe,
    write: (p, zsafe) => ({ ...p, zsafe }),
  },
]

/** The texts the fields show for parameters. */
const textsOf = (params: LaserGridParams) =>
  Object.fromEntries(
    SETTINGS.map((setting) => [setting.key, String(setting.read(params))])
  )

/**
 * A laser test grid's settings: where it is, its squares, the powers its rows and the speeds its
 * columns burn at, and how. A change is applied once the settings it makes are valid.
 */
export function LaserGridSettings({
  value,
  onChange,
}: {
  value: LaserGridParams
  onChange: (params: LaserGridParams) => void
}) {
  const id = useId()
  const [texts, setTexts] = useState(() => textsOf(value))
  const [shown, setShown] = useState(value)
  // Settings changed elsewhere (undo, another window) replace the texts that do not say them.
  if (shown !== value) {
    setShown(value)
    const differs = SETTINGS.some(
      (setting) => Number(texts[setting.key]) !== setting.read(value)
    )
    if (differs) setTexts(textsOf(value))
  }
  function edit(setting: Setting, text: string) {
    setTexts((current) => ({ ...current, [setting.key]: text }))
    const number = Number(text)
    if (!text.trim() || !Number.isFinite(number)) return
    const parsed = LaserGridParamsSchema.safeParse(setting.write(value, number))
    if (parsed.success) onChange(parsed.data)
  }
  return (
    <FieldGroup className="gap-3">
      {SETTINGS.map((setting) => (
        <Field
          key={setting.key}
          orientation="horizontal"
          className="min-w-0 [&>[data-slot=input-group]]:w-[118px] [&>[data-slot=input-group]]:shrink-0"
        >
          <FieldLabel htmlFor={`${id}-${setting.key}`}>
            {setting.label}
          </FieldLabel>
          <MeasurementInput
            id={`${id}-${setting.key}`}
            type="number"
            value={texts[setting.key]}
            unit={setting.unit}
            required
            onChange={(event) => edit(setting, event.target.value)}
          />
        </Field>
      ))}
    </FieldGroup>
  )
}
