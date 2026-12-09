import { useId, useState } from "react"
import { toast } from "sonner"
import {
  useWorkspace,
  useWorkspaceStore,
} from "@/app/workspace/workspace-context"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { referenceLaserMaterials } from "@/app/workspace/defaults"
import { newId } from "@/domain/primitives"
import {
  createLaserMaterial,
  materialsFor,
  missingSeeds,
  modifiedFrom,
  refOf,
  settingsLabel,
  withSettings,
} from "@/domain/laser/laser-material"
import type {
  LaserMaterial,
  LaserMaterialRef,
  LaserPurpose,
  LaserSettings,
} from "@/domain/laser/laser-material"
import { LaserMaterialDialog } from "./laser-material-dialog"

/**
 * A laser operation's Material: the library's materials for its purpose and laser, then the
 * reference materials the library lacks (`missingSeeds`), which choosing saves to the library.
 * Choosing one applies its settings (`onApply`); the operation then says which it came from, and
 * once its settings are edited, that they are modified, with Update material and Save as new
 * material.
 */
export function LaserMaterialField({
  purpose,
  laserId,
  linked,
  current,
  disabled,
  onApply,
  onLink,
}: {
  purpose: LaserPurpose
  /** The operation's laser tool; null without one. */
  laserId: string | null
  /** The material its settings came from. */
  linked: LaserMaterialRef | undefined
  /** Its settings now. */
  current: LaserSettings
  disabled: boolean
  /** Applies a chosen material's settings and links it. */
  onApply: (material: LaserMaterial) => void
  /** Links a material whose settings are the operation's own already. */
  onLink: (ref: LaserMaterialRef) => void
}) {
  const id = useId()
  const workspace = useWorkspaceStore()
  const library = useWorkspace((state) => state.laserMaterials)
  const tools = useWorkspace((state) => state.tools)
  const [saving, setSaving] = useState<LaserMaterial | null>(null)
  const options = [
    ...materialsFor(library, purpose, laserId),
    ...materialsFor(
      missingSeeds(library, referenceLaserMaterials(), tools),
      purpose,
      laserId
    ),
  ]
  const inLibrary = linked
    ? library.find((material) => material.id === linked.id)
    : undefined
  const modified = !!linked && modifiedFrom(linked.applied, current)
  const items = [
    { value: "", label: "Choose material…" },
    ...options.map((material) => ({
      value: material.id,
      label: material.name,
    })),
  ]

  const dispatch = (materials: readonly LaserMaterial[]) => {
    const result = workspace.dispatch({
      type: "library.laserMaterials",
      materials,
    })
    if (!result.ok) toast.error(result.error)
    return result.ok
  }
  const update = () => {
    if (!inLibrary) return
    const updated = withSettings(inLibrary, current)
    if (
      dispatch(
        library.map((material) =>
          material.id === updated.id ? updated : material
        )
      )
    )
      onLink(refOf(updated))
  }
  const saveAsNew = () => {
    const base =
      inLibrary ??
      createLaserMaterial({
        purpose,
        laserId,
        name: linked?.name ?? "New material",
      })
    setSaving({
      ...withSettings(base, current),
      id: newId(),
      name: linked ? `${linked.name} (modified)`.slice(0, 200) : base.name,
      laserId,
      source: { kind: "manual" },
      verified: false,
    })
  }

  return (
    <Field>
      <FieldLabel htmlFor={`${id}-material`}>Material</FieldLabel>
      <Select
        items={items}
        value={linked && inLibrary ? linked.id : ""}
        disabled={disabled}
        onValueChange={(value) => {
          const material = options.find((item) => item.id === value)
          if (!material) return
          const saved = library.some((item) => item.id === material.id)
          // A reference material the library lacks is saved to it once chosen.
          if (!saved && !dispatch([...library, material])) return
          onApply(material)
        }}
      >
        <SelectTrigger id={`${id}-material`} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value="">Choose material…</SelectItem>
            {options.map((material) => (
              <SelectItem key={material.id} value={material.id}>
                {material.name}
                <span className="font-numeric text-muted-foreground">
                  {settingsLabel(material)}
                </span>
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      {linked && (
        <FieldDescription className="flex flex-wrap items-center gap-2">
          <span>
            From {linked.name} ({linked.source})
          </span>
          {modified && <Badge variant="outline">Modified</Badge>}
        </FieldDescription>
      )}
      {modified && (
        <div className="flex flex-wrap gap-2">
          {inLibrary && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={update}
            >
              Update material
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={saveAsNew}
          >
            Save as new material…
          </Button>
        </div>
      )}
      {!linked && (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={saveAsNew}
          >
            Save as new material…
          </Button>
        </div>
      )}
      {saving && (
        <LaserMaterialDialog
          title="New laser material"
          material={saving}
          tools={tools}
          onCancel={() => setSaving(null)}
          onSave={(material) => {
            if (!dispatch([...library, material])) return
            setSaving(null)
            onLink(refOf(material))
          }}
        />
      )}
    </Field>
  )
}
