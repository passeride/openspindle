import { useState } from "react"
import { Crosshair, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { MeasurementInput } from "@/components/workspace/measurement-input"
import { ReasonButton } from "@/components/workspace/reason-button"
import type { AnchorXY } from "@/domain/anchors/stored-anchors"
import { DOWEL_POSITION_LIMIT } from "@/domain/fixtures/dowel-positions"
import type { DowelPosition } from "@/domain/fixtures/dowel-positions"
import { newId, normalizeText } from "@/domain/primitives"

/** A position's name, kept while it is edited and saved when it is a name. */
function NameInput({
  name,
  label,
  onRename,
}: {
  name: string
  label: string
  onRename: (name: string) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <Input
      aria-label={label}
      value={draft ?? name}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        const next = normalizeText(draft ?? "")
        if (next && next !== name) onRename(next)
        setDraft(null)
      }}
    />
  )
}

/** A machine X or Y of a position. */
function AxisInput({
  axis,
  value,
  label,
  onChange,
}: {
  axis: "X" | "Y"
  value: number
  label: string
  onChange: (value: number) => void
}) {
  return (
    <MeasurementInput
      type="number"
      axis={axis}
      unit="mm"
      step={0.01}
      aria-label={label}
      value={value}
      onChange={(event) => {
        const next = Number(event.target.value)
        if (event.target.value.trim() && Number.isFinite(next)) onChange(next)
      }}
    />
  )
}

/**
 * Where the user keeps locating dowel pins on this device's bed, in machine X and Y with the
 * machine homed, which Dowel holes operations offer. Added by typing them, or where the connected
 * machine is (from its reported position; nothing moves).
 */
export function DeviceDowelPositions({
  positions,
  current,
  onChange,
}: {
  positions: readonly DowelPosition[]
  /** Where the machine is, in machine X and Y, or why that is not known. */
  current: { readonly position: AnchorXY } | { readonly reason: string }
  /** Null where the profile is not on this computer. */
  onChange: ((positions: readonly DowelPosition[]) => void) | null
}) {
  const full = positions.length >= DOWEL_POSITION_LIMIT
  const add = (machine: AnchorXY) =>
    onChange?.([
      ...positions,
      { id: newId(), name: `Pin ${positions.length + 1}`, machine },
    ])
  const update = (index: number, patch: Partial<DowelPosition>) =>
    onChange?.(
      positions.map((item, at) => (at === index ? { ...item, ...patch } : item))
    )
  let reason: string | null = null
  if (!onChange) reason = "This device profile is not on this computer."
  else if (full) reason = `At most ${DOWEL_POSITION_LIMIT} positions.`
  const currentReason = "reason" in current ? current.reason : reason
  return (
    <Card
      size="sm"
      role="region"
      className="min-w-0"
      aria-label="Dowel pin positions"
    >
      <CardHeader>
        <CardTitle>Dowel pin positions</CardTitle>
        <CardAction className="flex gap-2">
          <ReasonButton
            label="Add current position"
            reason={currentReason}
            variant="outline"
            size="sm"
            onClick={() => {
              if ("position" in current) add(current.position)
            }}
          >
            <Crosshair data-icon="inline-start" />
            Current position
          </ReasonButton>
          <ReasonButton
            label="Add position"
            reason={reason}
            variant="outline"
            size="sm"
            onClick={() => add([0, 0])}
          >
            <Plus data-icon="inline-start" />
            Add
          </ReasonButton>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {!positions.length && (
          <CardDescription>
            Machine X and Y of holes you keep dowel pins in.
          </CardDescription>
        )}
        {positions.map((position, index) => (
          <div
            key={position.id}
            className="grid grid-cols-[minmax(0,1fr)_minmax(0,7rem)_minmax(0,7rem)_auto] items-center gap-2"
          >
            <NameInput
              name={position.name}
              label={`Position ${index + 1} name`}
              onRename={(name) => update(index, { name })}
            />
            <AxisInput
              axis="X"
              value={position.machine[0]}
              label={`${position.name} machine X`}
              onChange={(x) =>
                update(index, { machine: [x, position.machine[1]] })
              }
            />
            <AxisInput
              axis="Y"
              value={position.machine[1]}
              label={`${position.name} machine Y`}
              onChange={(y) =>
                update(index, { machine: [position.machine[0], y] })
              }
            />
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Remove ${position.name}`}
              disabled={!onChange}
              onClick={() =>
                onChange?.(positions.filter((_, at) => at !== index))
              }
            >
              <Trash2 />
            </Button>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
