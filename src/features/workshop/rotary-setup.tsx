import { useId } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { OptionSelect } from "@/components/option-select"
import { useWorkspaceStore } from "@/app/workspace/workspace-context"
import { fixtureModelClamping } from "@/domain/fixtures/catalog"
import type { FixtureDefinition } from "@/domain/fixtures/definitions"
import type { Plate, PlateSetup } from "@/domain/plate/plate"
import { plateRotaryAxis } from "@/domain/plate/workholding"
import {
  addFixtureToPlate,
  usePlateBedSetup,
} from "@/features/prepare/fixtures/plate-fixtures"
import { StockPlacementFields } from "@/features/prepare/inspector/setup-fields"
import { openDialog } from "@/features/shell/dialogs"
import { SquareFace } from "./square-face"

/** A rotary fixture that holds the stock's end: a chuck if it stays put, a tailstock if it closes. */
function endHold(definition: Pick<FixtureDefinition, "kind" | "model">) {
  if (definition.kind !== "rotary" || !definition.model) return null
  const clamping = fixtureModelClamping(definition.model)
  if (clamping?.holds !== "end") return null
  return clamping.closes ? "tailstock" : "chuck"
}

/** Whether a plate has a 4th axis, which its guided setup sets up in a step of its own. */
export const hasRotary = (plate: Plate) =>
  plate.setup.fixtures.some(
    (instance) => instance.enabled && endHold(instance.definition) === "chuck"
  )

/**
 * The guided setup's 4th axis step: which chuck, its jaws as they are on, holds the stock;
 * seating the stock on it; the tailstock brought up to its other end; work zero on the
 * rotation axis at the stock's end; and squaring the stock (`SquareFace`), which turns A until
 * its top is level and sets A0 there and work Z0 on the axis.
 */
export function RotarySetup({
  plate,
  onChange,
}: {
  plate: Plate
  onChange: (patch: Partial<PlateSetup>) => void
}) {
  const id = useId()
  const workspace = useWorkspaceStore()
  const { definitions } = usePlateBedSetup(plate)
  const { setup } = plate
  const chucks = definitions.filter(
    (definition) => endHold(definition) === "chuck"
  )
  const tailstock = definitions.find(
    (definition) => endHold(definition) === "tailstock"
  )
  const placed = setup.fixtures.filter((instance) => instance.enabled)
  const chuck = placed.find(
    (instance) => endHold(instance.definition) === "chuck"
  )
  const hasTailstock = placed.some(
    (instance) => endHold(instance.definition) === "tailstock"
  )
  const axis = plateRotaryAxis(setup.fixtures)
  const swap = (value: string) => {
    const next = chucks.find((definition) => definition.id === value)
    if (!next || !chuck || next.id === chuck.definition.id) return
    const removed = workspace.dispatch({
      type: "fixture.remove",
      plateId: plate.id,
      fixtureId: chuck.id,
    })
    if (!removed.ok) {
      toast.error(removed.error)
      return
    }
    addFixtureToPlate(workspace, plate.id, next)
  }
  return (
    <>
      <Field>
        <FieldLabel htmlFor={`${id}-jaws`}>Chuck jaws</FieldLabel>
        <OptionSelect
          id={`${id}-jaws`}
          className="w-full"
          options={chucks.map((definition) => ({
            value: definition.id,
            label: definition.name,
          }))}
          value={chuck?.definition.id ?? ""}
          disabled={!chuck || chucks.length < 2}
          onValueChange={swap}
        />
      </Field>
      <StockPlacementFields setup={setup} onChange={onChange} />
      {tailstock && !hasTailstock && (
        <Button
          variant="outline"
          onClick={() => addFixtureToPlate(workspace, plate.id, tailstock)}
        >
          Add {tailstock.name}
        </Button>
      )}
      <Button
        variant="outline"
        disabled={!axis?.along || !setup.stock}
        onClick={() => {
          if (!axis) return
          onChange({
            workOrigin: [setup.stockAnchor[0], axis.y, axis.z],
          })
        }}
      >
        Work zero on the axis at the stock's end
      </Button>
      <SquareFace plate={plate} />
      <Button variant="outline" onClick={() => openDialog({ kind: "probing" })}>
        Choose a probing operation
      </Button>
    </>
  )
}
