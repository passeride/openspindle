import { useId, useState } from "react"
import { toast } from "sonner"
import {
  useWorkspace,
  useWorkspaceStore,
} from "@/app/workspace/workspace-context"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"
import { OptionSelect } from "@/components/option-select"
import { number } from "@/domain/laser/laser-body.mjs"
import { rangeValues } from "@/domain/laser/laser-grid"
import type { LaserGridParams } from "@/domain/laser/laser-grid"
import { laserEntry } from "@/domain/laser/laser-operation"
import { createLaserMaterial, today } from "@/domain/laser/laser-material"
import type {
  LaserMaterial,
  LaserPurpose,
  LaserSettings,
} from "@/domain/laser/laser-material"
import type { OperationOf } from "@/domain/operations/kinds"
import { laserLayerOf, layerValues } from "@/domain/pcb/laser-layer"
import { readData } from "@/domain/pcb/operation-data"
import type { Plate } from "@/domain/plate/plate"
import type { WorkspaceCommand } from "@/domain/workspace/workspace"
import { LaserMaterialDialog } from "@/features/laser-materials/laser-material-dialog"
import { usePcbLocked } from "@/features/pcb/use-pcb-locked"

/** What a grid's cells were, as a material's notes say. */
function patternNote(params: LaserGridParams): string {
  const fill = params.fill === "raster" ? "rastered" : "each shape filled"
  if (params.pattern === "squares")
    return `Test grid of ${number(params.size)} mm squares, ${fill}.`
  return `Test grid of rows of ${params.padCount} pads, ${number(params.padDiameter)} mm at ${number(params.padPitch)} mm pitch, ${fill}.`
}

/** The plate's PCB laser layers of a purpose: their mask, or their silkscreen. */
function laserLayers(plate: Plate, purpose: LaserPurpose) {
  return plate.operations.flatMap((operation) => {
    if (operation.source.kind !== "pcb") return []
    const data = readData(operation.source.data)
    const layer = laserLayerOf(data?.file.role ?? null)
    if (!data || layer?.purpose !== purpose) return []
    return [{ operation, data, layer }]
  })
}

/**
 * The cell of a laser test grid that came out best, by its row (power) and column (speed): saved
 * as a laser material, or used for the plate's PCB mask or silkscreen layers, which take its
 * power, speed, passes, spacing and fill and wait to generate their toolpath again.
 */
export function LaserGridResult({
  plate,
  operation,
}: {
  plate: Plate
  operation: OperationOf<"laser-grid">
}) {
  const id = useId()
  const workspace = useWorkspaceStore()
  const library = useWorkspace((state) => state.laserMaterials)
  const tools = useWorkspace((state) => state.tools)
  const { params } = operation.source
  const powers = rangeValues(params.power)
  const speeds = rangeValues(params.speed)
  const [row, setRow] = useState(0)
  const [column, setColumn] = useState(0)
  const [saving, setSaving] = useState<LaserMaterial | null>(null)
  // A grid edited to fewer rows or columns keeps a cell inside it.
  const power = powers[Math.min(row, powers.length - 1)]
  const speed = speeds[Math.min(column, speeds.length - 1)]
  const cell = `row ${Math.min(row, powers.length - 1) + 1} (${number(power)}%), column ${Math.min(column, speeds.length - 1) + 1} (${number(speed)} mm/min)`
  const settings: LaserSettings = {
    power: Number(number(power)),
    speed: Number(number(speed)),
    passes: params.passes,
    spacing: params.spacing,
    fill: params.fill,
  }
  const laserId = laserEntry(operation, plate)?.toolId ?? null
  const locked = usePcbLocked()
  const masks = laserLayers(plate, "clear-mask")
  const silks = laserLayers(plate, "silkscreen")

  function saveAsMaterial() {
    setSaving(
      createLaserMaterial({
        name: "",
        purpose: "clear-mask",
        laserId,
        ...settings,
        notes: patternNote(params),
        source: {
          kind: "test-grid",
          date: today(),
          operation: operation.name,
          cell,
          pattern: params.pattern,
        },
        verified: true,
      })
    )
  }

  /** The plate's layers of a purpose take the cell's settings, as one undoable change. */
  function applyToLayers(purpose: LaserPurpose) {
    const layers = purpose === "clear-mask" ? masks : silks
    const commands: WorkspaceCommand[] = layers.map(
      ({ operation: target, data, layer }) => {
        const { laserMaterial: _laserMaterial, ...rest } = data
        return {
          type: "operation.source",
          plateId: plate.id,
          operationId: target.id,
          source: {
            kind: "pcb",
            data: {
              ...rest,
              values: { ...data.values, ...layerValues(settings, layer) },
            },
            // Its toolpath is generated again when it is next edited.
            nc: null,
          },
        }
      }
    )
    const result = workspace.dispatch({ type: "batch", commands })
    if (!result.ok) {
      toast.error(result.error)
      return
    }
    toast.success(
      `${layers.map((layer) => layer.operation.name).join(", ")} took ${number(power)}% at ${number(speed)} mm/min. Open each to generate its toolpath again.`
    )
  }

  return (
    <FieldSet>
      <FieldLegend variant="label">Result</FieldLegend>
      <FieldGroup className="gap-3">
        <Field orientation="horizontal" className="min-w-0">
          <FieldLabel htmlFor={`${id}-row`}>Row</FieldLabel>
          <OptionSelect
            id={`${id}-row`}
            className="w-[160px] min-w-0 shrink-0"
            numeric
            options={powers.map((value, index) => ({
              value: index,
              label: `${index + 1} · ${number(value)}%`,
            }))}
            value={Math.min(row, powers.length - 1)}
            onValueChange={setRow}
          />
        </Field>
        <Field orientation="horizontal" className="min-w-0">
          <FieldLabel htmlFor={`${id}-column`}>Column</FieldLabel>
          <OptionSelect
            id={`${id}-column`}
            className="w-[160px] min-w-0 shrink-0"
            numeric
            options={speeds.map((value, index) => ({
              value: index,
              label: `${index + 1} · ${number(value)} mm/min`,
            }))}
            value={Math.min(column, speeds.length - 1)}
            onValueChange={setColumn}
          />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={saveAsMaterial}>
            Save as material…
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={locked || !masks.length}
            onClick={() => applyToLayers("clear-mask")}
          >
            Use for mask
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={locked || !silks.length}
            onClick={() => applyToLayers("silkscreen")}
          >
            Use for silkscreen
          </Button>
        </div>
      </FieldGroup>
      {saving && (
        <LaserMaterialDialog
          title="Save as laser material"
          material={saving}
          tools={tools}
          onCancel={() => setSaving(null)}
          onSave={(material) => {
            const result = workspace.dispatch({
              type: "library.laserMaterials",
              materials: [...library, material],
            })
            if (!result.ok) {
              toast.error(result.error)
              return
            }
            setSaving(null)
            toast.success(`${material.name} saved.`)
          }}
        />
      )}
    </FieldSet>
  )
}
