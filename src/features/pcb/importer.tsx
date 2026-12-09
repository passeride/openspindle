import { useLayoutEffect, useRef, useState } from "react"
import type { DragEvent } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { FileUp } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { FieldDescription } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  selectedPlate,
  useWorkspace,
  useWorkspaceStore,
} from "@/app/workspace/workspace-context"
import { referenceLaserMaterials, targetPlate } from "@/app/workspace/defaults"
import { missingSeeds } from "@/domain/laser/laser-material"
import { createOperation } from "@/domain/operations/operation"
import type { Operation } from "@/domain/operations/operation"
import type { WorkspaceCommand } from "@/domain/workspace/workspace"
import { plateLabel } from "@/domain/plate/plate"
import {
  WORKSPACE_MUTATION,
  useImportContext,
  workspaceScope,
} from "@/features/shell/use-import"
import { linkOf } from "@/features/files/linked-file-field"
import { closeDialog } from "@/features/shell/dialogs"
import { useHost } from "@/platform/host-context"
import { useShowOperation } from "./tab/use-show-operation"
import { pcbJobActive, pcbLocked, usePcbLocked } from "./use-pcb-locked"
import { LIMITS } from "@/domain/pcb/manifest.mjs"
import { ACCEPT, hasAcceptedExtension, matchInputs } from "@/domain/pcb/inputs"
import {
  OPERATION_DATA_BYTES,
  dataBytes,
  newData,
  operationName,
  readData,
} from "@/domain/pcb/operation-data"
import type { PCBOperationData } from "@/domain/pcb/operation-data"
import { kitForPlate } from "@/domain/fixtures/catalog"
import { importDefaults } from "@/domain/pcb/import-defaults"
import type { Plate } from "@/domain/plate/plate"

/** A file an import leaves out, and why. */
type Skipped = { readonly name: string; readonly reason: string }

/** What a Gerber's X2 file function names it: "Legend,Bot" for a back silkscreen. */
const fileFunction = (content: string) =>
  /%TF\.FileFunction,([^*%]*)/i.exec(content)?.[1] ?? "another layer"

/** The PCB files a plate already has, whose sides and flip axis an import keeps to. */
const plateFiles = (plate: Plate | null | undefined): PCBOperationData[] =>
  (plate?.operations ?? []).flatMap(({ source }) => {
    const data = source.kind === "pcb" ? readData(source.data) : null
    return data ? [data] : []
  })

/** "Not imported: board.gbrjob (not a Gerber or drill file)." */
const skippedText = (skipped: readonly Skipped[]) =>
  `Not imported: ${skipped.map(({ name, reason }) => `${name} (${reason})`).join("; ")}.`

/**
 * Says which files an import left out and which operations it suppressed, and why: an import
 * never drops a file silently.
 */
function reportImport(
  skipped: readonly Skipped[],
  suppressed: readonly Skipped[]
) {
  if (suppressed.length)
    toast.warning(
      `Suppressed ${suppressed.map(({ name, reason }) => `${name}: ${reason}`).join(" ")}`
    )
  if (skipped.length) toast.warning(skippedText(skipped))
}

/** Import at most 50 PCB files in one selection. */
const MAX_FILES = 50

/**
 * Import creates one pending operation per recognized file on the plate; each operation
 * keeps its own file and settings and is configured in the editor. `compact`, it is an Add
 * files button, which files can also be dropped on, in place of the drop zone.
 */
export function ImporterView({
  plateId,
  disabled = false,
  compact = false,
  onClose = closeDialog,
}: {
  plateId?: string
  disabled?: boolean
  compact?: boolean
  onClose?: () => void
}) {
  const workspace = useWorkspaceStore()
  const host = useHost()
  const queryClient = useQueryClient()
  const locked = usePcbLocked()
  const plates = useWorkspace((state) => state.plates)
  const selected = useWorkspace(selectedPlate)
  const context = useImportContext()
  const show = useShowOperation()
  const plate = plates.find((item) => item.id === plateId) ?? selected
  const input = useRef<HTMLInputElement>(null)
  const readLock = useRef(false)
  const active = useRef(true)
  const isActive = () => active.current
  useLayoutEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  const [reading, setReading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inactive = disabled || locked || reading

  const imported = useMutation({
    mutationKey: WORKSPACE_MUTATION,
    scope: workspaceScope,
    mutationFn: async ({
      files,
      session,
    }: {
      files: File[]
      session: number
    }) => {
      if (!isActive()) return
      readLock.current = true
      setReading(true)
      setError(null)
      try {
        if (pcbJobActive(queryClient))
          throw new Error("PCB editing is unavailable while running a job.")
        if (workspace.session !== session)
          throw new Error(
            "The project changed before this import started. Import the files again."
          )
        const target = targetPlate(plate, context(), true)
        const read: PCBOperationData[] = []
        const skipped: Skipped[] = []
        for (const file of files) {
          // Only Gerber and drill files; anything else dropped with them is left out, and said.
          if (!hasAcceptedExtension(file.name)) {
            skipped.push({
              name: file.name,
              reason: "not a Gerber or drill file",
            })
            continue
          }
          if (file.size > LIMITS.inputFile)
            throw new Error(`${file.name} exceeds the 8 MiB source limit.`)
          const content = await file.text()
          if (!isActive()) return
          const matches = matchInputs({ name: file.name, content })
          // Known non-machining Gerber layers should not create empty operations.
          if (!matches.length && /TF\.FileFunction,/i.test(content)) {
            skipped.push({
              name: file.name,
              reason: `${fileFunction(content)}: no PCB operation makes this layer`,
            })
            continue
          }
          // Any text file can end in .txt: only Excellon's M48 header makes it a drill file.
          if (!matches.length && /\.txt$/i.test(file.name)) {
            skipped.push({
              name: file.name,
              reason: "not an Excellon drill file",
            })
            continue
          }
          // Ambiguous and undetected files keep an empty role for the editor to set.
          const role = matches.length === 1 ? matches[0] : ""
          const data = newData(
            { name: file.name, content, link: linkOf(host, file) },
            role
          )
          if (dataBytes(data) > OPERATION_DATA_BYTES)
            throw new Error(
              `${file.name} is too large to keep in an operation.`
            )
          read.push(data)
        }
        // Sides, flip axis and tools for the board as a whole, with the plate's files.
        const suppressed: Skipped[] = []
        const laser = kitForPlate(target).laser
        // The library's laser materials, then the reference ones it lacks, as a layer offers them.
        const library = workspace.state.laserMaterials
        const offered = [
          ...library,
          ...missingSeeds(
            library,
            referenceLaserMaterials(),
            workspace.state.tools
          ),
        ]
        const defaults = importDefaults(
          read,
          plateFiles(target),
          workspace.state.tools,
          target.setup.stock?.material,
          laser && { materials: offered, picks: laser.pcbMaterials }
        )
        // A reference material a layer takes is saved to the library with the import.
        const taken = new Set(
          defaults.flatMap(({ data }) =>
            data.laserMaterial ? [data.laserMaterial.id] : []
          )
        )
        const saved = new Set(library.map((material) => material.id))
        const added = offered.filter(
          (material) => taken.has(material.id) && !saved.has(material.id)
        )
        const operations = defaults.map(
          ({ data, suppressed: reason }): Operation => {
            const operation = createOperation(operationName(data), {
              kind: "pcb",
              data,
              nc: null,
            })
            if (!reason) return operation
            suppressed.push({ name: data.file.name, reason })
            return { ...operation, suppressed: true }
          }
        )
        if (!operations.length)
          throw new Error(
            [
              "No supported PCB files found. Choose copper, solder mask, outline or drill files.",
              skipped.length ? skippedText(skipped) : "",
            ].join(" ")
          )
        if (operations.length > MAX_FILES)
          throw new Error(`Import at most ${MAX_FILES} PCB files at once.`)
        if (workspace.session !== session)
          throw new Error(
            "The project changed while these files were being read. Import them again."
          )
        if (pcbJobActive(queryClient))
          throw new Error("PCB editing is unavailable while running a job.")
        if (!isActive()) return
        const commands: WorkspaceCommand[] = operations.map((operation) => ({
          type: "operation.add",
          plateId: target.id,
          operation,
        }))
        if (added.length)
          commands.unshift({
            type: "library.laserMaterials",
            materials: [...library, ...added],
          })
        if (target !== plate)
          commands.unshift({
            type: "plates.add",
            plates: [target],
            select: true,
          })
        const result = workspace.dispatch({ type: "batch", commands })
        if (!result.ok) throw new Error(result.error)
        show(target.id, operations[0].id)
        reportImport(skipped, suppressed)
        onClose()
      } catch (problem) {
        if (!isActive()) return
        setError(
          problem instanceof Error
            ? problem.message
            : "Could not import the selected files."
        )
      } finally {
        readLock.current = false
        if (isActive()) setReading(false)
      }
    },
  })

  function selectFiles(files: File[]) {
    if (
      !isActive() ||
      inactive ||
      pcbLocked(queryClient) ||
      readLock.current ||
      !files.length
    )
      return
    readLock.current = true
    imported.mutate({ files, session: workspace.session })
  }

  let target = "Add PCB operations to a new plate."
  if (plate)
    target = `Add operations to ${plateLabel(plate, plates.indexOf(plate))} · ${plate.setup.stock?.name ?? "No stock assigned"}`

  // The workspace's own drop overlay stays hidden over this zone, which takes the files.
  const drop = {
    onDragEnter: (event: DragEvent) => event.stopPropagation(),
    onDragLeave: (event: DragEvent) => event.stopPropagation(),
    onDragOver: (event: DragEvent) => {
      event.preventDefault()
      event.stopPropagation()
    },
    onDrop: (event: DragEvent) => {
      event.preventDefault()
      event.stopPropagation()
      void selectFiles(Array.from(event.dataTransfer.files))
    },
  }
  const chooser = (
    <Input
      ref={input}
      hidden
      type="file"
      multiple
      accept={ACCEPT}
      aria-label="Choose PCB source files"
      disabled={inactive}
      onChange={(event) => {
        void selectFiles(Array.from(event.target.files ?? []))
        event.target.value = ""
      }}
    />
  )
  const errorLine = error && <p role="alert">{error}</p>

  if (compact)
    return (
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex" {...drop}>
          {chooser}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={inactive}
            title="Gerber and drill files, chosen or dropped here: each becomes an operation on this plate."
            onClick={() => input.current?.click()}
          >
            <FileUp data-icon="inline-start" />
            {reading ? "Importing files…" : "Add files…"}
          </Button>
        </div>
        {errorLine}
      </div>
    )

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <FieldDescription>{target}</FieldDescription>
      <div
        className="flex flex-col items-center gap-3 rounded-lg border border-dashed px-4 py-6"
        {...drop}
      >
        <FileUp />
        <span>Drop Gerber and drill files here</span>
        <FieldDescription>
          Each file creates its own operation on this plate, with a tool from
          the library for what it cuts. File types are detected automatically;
          files that make no operation are listed. Select an operation to check
          its tool and settings.
        </FieldDescription>
        {chooser}
        <Button
          type="button"
          variant="outline"
          disabled={inactive}
          onClick={() => input.current?.click()}
        >
          {reading ? "Importing files…" : "Choose files"}
        </Button>
      </div>
      {errorLine}
    </div>
  )
}
