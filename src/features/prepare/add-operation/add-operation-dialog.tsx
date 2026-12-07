import { useNavigate } from "@tanstack/react-router"
import { useState } from "react"
import {
  ArrowLeft,
  CircleDot,
  CircuitBoard,
  Crosshair,
  Grid3x3,
  Layers,
  Waves,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { FieldSet } from "@/components/ui/field"
import { ImporterView } from "@/features/pcb/importer"
import { AppDialog } from "@/features/shell/app-dialog"
import { createOperation } from "@/domain/operations/operation"
import { useAddLaserGrid } from "@/features/laser/new-laser-grid"
import { defaultPattern } from "@/features/patterns/presets"
import {
  newDowelHoles,
  useDowelHolesReason,
} from "@/features/dowels/new-dowel-holes"
import { useAddOperation } from "./use-add-operation"
import {
  PROBING_DESCRIPTION,
  ProbingSteps,
  useProbingReason,
} from "./probing-picker"
import { SourceItem } from "./source-item"

/** Built-in machining and probing sources for adding an operation. */
export function AddOperationDialog({
  preset,
  onClose,
}: {
  preset?: "pcb"
  onClose: () => void
}) {
  const navigate = useNavigate()
  const probingReason = useProbingReason()
  const addPattern = useAddOperation()
  const addDowelHoles = useAddOperation()
  const dowelHolesReason = useDowelHolesReason()
  const addLaserGrid = useAddLaserGrid()
  const [chosen, choose] = useState<"pcb" | "probing" | null>(preset ?? null)
  if (chosen === "probing")
    return (
      <AppDialog title="Probing" width="wide" onClose={onClose}>
        <ProbingSteps onAdded={onClose} onBack={() => choose(null)} />
      </AppDialog>
    )
  if (chosen === "pcb")
    return (
      <AppDialog title="PCB" width="wide" onClose={onClose}>
        <div className="flex flex-col gap-4">
          <Button
            variant="ghost"
            className="self-start"
            onClick={() => choose(null)}
          >
            <ArrowLeft />
            All sources
          </Button>
          <ImporterView onClose={onClose} />
        </div>
      </AppDialog>
    )
  return (
    <AppDialog title="Add operation" width="wide" onClose={onClose}>
      <FieldSet>
        <SourceItem
          icon={<Waves />}
          title="Pattern / Texture"
          description="Create a mathematical XYZ engraving pattern with adjustable sliders."
          onSelect={() => {
            const definition = defaultPattern()
            if (
              addPattern({
                operation: createOperation("Guilloché rosette", {
                  kind: "pattern",
                  tool: definition.tool,
                  definition,
                  nc: null,
                }),
                preferredTools: new Map(),
              })
            )
              onClose()
          }}
        />
        <SourceItem
          icon={<Layers />}
          title="Facing"
          description="Create a facing operation from the plate and cutter settings."
          onSelect={() => {
            onClose()
            void navigate({ to: "/facing" })
          }}
        />
        <SourceItem
          icon={<CircleDot />}
          title="Dowel holes"
          description="Cut holes for locating pins through the stock into the spoilboard, to put a board back or flip it."
          reason={dowelHolesReason}
          onSelect={() => {
            if (addDowelHoles(newDowelHoles)) onClose()
          }}
        />
        <SourceItem
          icon={<Grid3x3 />}
          title="Laser test grid"
          description="Burn squares at a range of laser powers and speeds to find what marks or clears the surface."
          onSelect={() => {
            if (addLaserGrid()) onClose()
          }}
        />
        <SourceItem
          icon={<CircuitBoard />}
          title="PCB"
          description="Create operations from KiCad Gerber and Excellon files."
          onSelect={() => choose("pcb")}
        />
        <SourceItem
          icon={<Crosshair />}
          title="Probing"
          description={PROBING_DESCRIPTION}
          reason={probingReason}
          onSelect={() => choose("probing")}
        />
      </FieldSet>
    </AppDialog>
  )
}
