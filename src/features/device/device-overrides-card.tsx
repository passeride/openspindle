import { Gauge } from "lucide-react"
import { FieldGroup } from "@/components/ui/field"
import type {
  AvailabilityKey,
  ControlLimits,
  MachineCommand,
  Telemetry,
} from "@/machine/contract"
import { MachinePercentField } from "./machine-percent-field"
import { numberText, percentText } from "./device-format"
import { ControlCard } from "./device-control-card"

/**
 * The feed and spindle overrides: their reported percent and sliders to adjust them. With the
 * laser module in, the spindle override (which the laser does not follow) gives way to the
 * laser's power scale, shown as the machine reports it.
 */
export function DeviceOverridesCard({
  telemetry,
  limits,
  pending,
  reason,
  execute,
  showTemperatures = true,
}: {
  telemetry: Telemetry | null
  limits: ControlLimits | null
  pending: boolean
  reason: (key: AvailabilityKey, action?: MachineCommand) => string | null
  execute: (action: MachineCommand) => void
  showTemperatures?: boolean
}) {
  const laser = telemetry?.laserInstalled === true
  const overrides = laser
    ? (["feedOverride"] as const)
    : (["feedOverride", "spindleOverride"] as const)
  return (
    <ControlCard title="Overrides" icon={<Gauge size={16} />}>
      <FieldGroup className="grid gap-4 sm:grid-cols-2">
        {overrides.map((type) => (
          <MachinePercentField
            key={type}
            label={
              type === "feedOverride" ? "Feed override" : "Spindle override"
            }
            min={limits?.overrideMin ?? 10}
            max={limits?.overrideMax ?? 200}
            reported={telemetry?.[type]}
            pending={pending}
            reason={reason(type)}
            onCommit={(percent) => execute({ type, percent })}
          />
        ))}
        {laser && (
          <dl className="flex items-center justify-between gap-2 self-end [&_dd]:font-numeric">
            <dt className="text-muted-foreground">Laser power scale</dt>
            <dd>{percentText(telemetry.laserPowerScale)}</dd>
          </dl>
        )}
      </FieldGroup>
      {showTemperatures && (
        <dl className="grid gap-4 sm:grid-cols-2 [&_dd]:font-numeric">
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted-foreground">Spindle</dt>
            <dd>{numberText(telemetry?.spindleTemperature)} °C</dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted-foreground">Controller</dt>
            <dd>{numberText(telemetry?.controllerTemperature)} °C</dd>
          </div>
        </dl>
      )}
    </ControlCard>
  )
}
