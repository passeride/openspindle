import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Copy,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react"
import { toast } from "sonner"
import {
  useWorkspace,
  useWorkspaceStore,
} from "@/app/workspace/workspace-context"
import { referenceLaserMaterials } from "@/app/workspace/defaults"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { FilePicker } from "@/components/file-picker"
import { OptionSelect } from "@/components/option-select"
import { newId, plural } from "@/domain/primitives"
import {
  LASER_PURPOSES,
  createLaserMaterial,
  laserLabel,
  libraryLasers,
  missingSeeds,
  purposeLabel,
  settingsLabel,
  sourceLabel,
} from "@/domain/laser/laser-material"
import type { LaserMaterial, LaserPurpose } from "@/domain/laser/laser-material"
import {
  exportLaserMaterials,
  importLaserMaterials,
  mergeLaserMaterials,
} from "@/formats/laser-materials/file"
import { FILE_KINDS } from "@/platform/contract/files"
import { useHost } from "@/platform/host-context"
import { AppDialog } from "@/features/shell/app-dialog"
import { LaserMaterialDialog } from "./laser-material-dialog"

const ACCEPT = FILE_KINDS.laserMaterials.extensions
  .map((extension) => `.${extension}`)
  .join(",")

/** "all", "any" (materials for any laser), or a library laser's id. */
type LaserFilter = string
type PurposeFilter = LaserPurpose | "all"

const PURPOSE_FILTERS: readonly { value: PurposeFilter; label: string }[] = [
  { value: "all", label: "All purposes" },
  ...LASER_PURPOSES,
]

function matchesLaser(material: LaserMaterial, filter: LaserFilter) {
  if (filter === "all") return true
  if (filter === "any") return material.laserId === null
  return material.laserId === filter || material.laserId === null
}

/** Whether a material is verified, as a badge. */
export function VerifiedBadge({ verified }: { verified: boolean }) {
  return verified ? (
    <Badge variant="secondary">Verified</Badge>
  ) : (
    <Badge variant="outline">Unverified</Badge>
  )
}

/** The material being edited: one of the library's, or a new one. */
type Editing = {
  readonly material: LaserMaterial
  readonly isNew: boolean
}

/**
 * The laser material library: laser settings by material and purpose, each for one laser of the
 * tool library or any laser, with where it came from and whether it is verified. Edits are
 * workspace commands (`library.laserMaterials`), so Undo takes them back.
 */
export function LaserMaterialsDialog({ onClose }: { onClose: () => void }) {
  const workspace = useWorkspaceStore()
  const host = useHost()
  const materials = useWorkspace((state) => state.laserMaterials)
  const tools = useWorkspace((state) => state.tools)
  const [laser, setLaser] = useState<LaserFilter>("all")
  const [purpose, setPurpose] = useState<PurposeFilter>("all")
  const [editing, setEditing] = useState<Editing | null>(null)
  const lasers = libraryLasers(tools)
  const missing = missingSeeds(materials, referenceLaserMaterials(), tools)
  const shown = materials.filter(
    (material) =>
      matchesLaser(material, laser) &&
      (purpose === "all" || material.purpose === purpose)
  )
  const laserFilters = [
    { value: "all", label: "All lasers" },
    { value: "any", label: "Any laser" },
    ...lasers.map((tool) => ({ value: tool.id, label: tool.name })),
  ]

  const change = (next: readonly LaserMaterial[]) => {
    const result = workspace.dispatch({
      type: "library.laserMaterials",
      materials: next,
    })
    if (!result.ok) toast.error(result.error)
    return result.ok
  }
  const save = (material: LaserMaterial) => {
    const exists = materials.some((item) => item.id === material.id)
    const next = exists
      ? materials.map((item) => (item.id === material.id ? material : item))
      : [...materials, material]
    if (change(next)) setEditing(null)
  }
  const exportFile = useMutation({
    mutationFn: () =>
      host.files.save({
        kind: "laserMaterials",
        suggestedName: `spinnvill-laser-materials-${new Date().toISOString().slice(0, 10)}.json`,
        contents: exportLaserMaterials(materials),
      }),
    onSuccess: (result) => {
      if (result.status === "saved") toast.success("Laser materials saved.")
    },
    onError: (error) =>
      toast.error(
        error instanceof Error ? error.message : "Could not export them."
      ),
  })
  const importFile = useMutation({
    mutationFn: async (file: File) => {
      if (file.size > FILE_KINDS.laserMaterials.maxBytes)
        throw new Error("This file is too large for a laser material library.")
      return importLaserMaterials(await file.text())
    },
    onSuccess: (read) => {
      const merged = mergeLaserMaterials(
        workspace.state.laserMaterials,
        read.materials
      )
      if (!change(merged.materials)) return
      const left = read.dropped
        ? ` ${plural(read.dropped, "unreadable entry")} left out.`
        : ""
      toast.success(`${plural(merged.added, "material")} added.${left}`)
    },
    onError: (error) =>
      toast.error(
        error instanceof Error ? error.message : "Could not import this file."
      ),
  })

  const toolbar = (
    <div className="flex flex-col gap-2 pb-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          variant="outline"
          onClick={() =>
            setEditing({
              material: createLaserMaterial({
                laserId: lasers.at(0)?.id ?? null,
              }),
              isNew: true,
            })
          }
        >
          <Plus />
          New material
        </Button>
        <FilePicker
          accept={ACCEPT}
          aria-label="Import laser materials"
          onSelect={([file]) => importFile.mutate(file)}
        >
          {(open) => (
            <Button
              variant="ghost"
              disabled={importFile.isPending}
              onClick={open}
            >
              <ArrowDownToLine />
              Import file
            </Button>
          )}
        </FilePicker>
        <Button
          variant="ghost"
          disabled={!materials.length || exportFile.isPending}
          onClick={() => exportFile.mutate()}
        >
          <ArrowUpFromLine />
          Export
        </Button>
        {missing.length > 0 && (
          <Button
            variant="ghost"
            onClick={() => {
              if (change([...materials, ...missing]))
                toast.success(
                  `${plural(missing.length, "reference material")} added.`
                )
            }}
          >
            Add reference materials
          </Button>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <OptionSelect
          aria-label="Laser"
          className="w-48"
          options={laserFilters}
          value={laser}
          onValueChange={setLaser}
        />
        <OptionSelect
          aria-label="Purpose"
          className="w-48"
          options={PURPOSE_FILTERS}
          value={purpose}
          onValueChange={setPurpose}
        />
      </div>
    </div>
  )

  return (
    <>
      <AppDialog
        title="Laser materials"
        description={`${plural(materials.length, "material")}`}
        width="wide"
        onClose={onClose}
        toolbar={toolbar}
      >
        {shown.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Material</TableHead>
                <TableHead>Settings</TableHead>
                <TableHead>Source</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((material) => (
                <TableRow key={material.id}>
                  <TableCell className="whitespace-normal">
                    <div className="flex flex-col gap-0.5">
                      <span>{material.name}</span>
                      <span className="text-muted-foreground">
                        {purposeLabel(material.purpose)} ·{" "}
                        {laserLabel(material, tools)}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="font-numeric whitespace-normal">
                    {settingsLabel(material)}
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    <div className="flex flex-col items-start gap-1">
                      <span className="text-muted-foreground">
                        {sourceLabel(material.source)}
                      </span>
                      <VerifiedBadge verified={material.verified} />
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Edit ${material.name}`}
                        onClick={() => setEditing({ material, isNew: false })}
                      >
                        <Pencil />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Duplicate ${material.name}`}
                        onClick={() =>
                          setEditing({
                            material: {
                              ...material,
                              id: newId(),
                              name: `${material.name} (copy)`.slice(0, 200),
                              source: { kind: "manual" },
                              verified: false,
                            },
                            isNew: true,
                          })
                        }
                      >
                        <Copy />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Delete ${material.name}`}
                        onClick={() =>
                          change(
                            materials.filter((item) => item.id !== material.id)
                          )
                        }
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>
                {materials.length
                  ? "No material matches these filters"
                  : "No laser materials yet"}
              </EmptyTitle>
            </EmptyHeader>
          </Empty>
        )}
      </AppDialog>
      {editing && (
        <LaserMaterialDialog
          title={editing.isNew ? "New laser material" : "Edit laser material"}
          material={editing.material}
          tools={tools}
          onSave={save}
          onCancel={() => setEditing(null)}
        />
      )}
    </>
  )
}
