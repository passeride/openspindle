import { toast } from "sonner"
import { useFixtureLibraryStore } from "@/app/fixtures/fixture-context"
import { profileAnchors } from "@/app/fixtures/fixture-library-store"
import { selectProjectProfile } from "@/app/fixtures/plate-profile"
import { useWorkspaceStore } from "@/app/workspace/workspace-context"
import { operationStart } from "@/domain/design-rules/check"
import { resolvedFileSource } from "@/domain/design-rules/program-rules"
import type { QuickFix } from "@/domain/diagnostics"
import { plateWorkArea } from "@/domain/compile/toolpath-bounds"
import { kitForPlate } from "@/domain/fixtures/catalog"
import type { ProbingSource } from "@/domain/operations/operation"
import { placementAnchors } from "@/domain/probing/placement"
import { methodSpecs } from "@/domain/probing/strategies"
import { fitGrid } from "@/domain/probing/tasks/grid/fit"
import { centerTouchOff } from "@/domain/probing/tasks/touch-off/fit"
import type { Plate } from "@/domain/plate/plate"
import { machineId } from "@/machine/contract"
import { openDialog } from "@/features/shell/dialogs"
import { useMachineSnapshot, useReadAnchors } from "@/platform/machine"
import { usePrepareSelection } from "./plate-tree/use-prepare-selection"

export const QUICK_FIX_LABELS: Record<QuickFix["kind"], string> = {
  "assign-tool": "Assign tool",
  "read-anchors": "Read anchors",
  "show-height-map": "Show height map",
  "edit-operation": "Edit",
  "fit-grid": "Fit grid",
  "center-touch-off": "Center",
  "resolve-rule": "Apply",
}

/**
 * The read-anchors fix of a plate as a machine action, gated by availability like the Device
 * tab's Read anchors button, so a double click cannot send two reads. The project then uses
 * the connected device and its anchors, also when it was set up for another one. `then` takes
 * the plate as it is with them, in place of saying the anchors were updated.
 */
export function useReadAnchorsFix(
  plateId: string | null,
  then?: (plate: Plate) => void
) {
  const { availability, connection } = useMachineSnapshot()
  const readAnchors = useReadAnchors()
  const fixtures = useFixtureLibraryStore()
  const workspace = useWorkspaceStore()
  const { device } = connection
  const entry = availability.readAnchors
  return {
    reason: entry.allowed ? null : (entry.reason ?? "Unavailable."),
    pending: readAnchors.isPending,
    run: () => {
      const session = workspace.session
      const projectDeviceId = workspace.state.project.profile.deviceId
      readAnchors.mutate(undefined, {
        onSuccess: (configuration) => {
          if (device && plateId) {
            // Recorded as the device sync records it, with its bed offset, for the plate.
            fixtures.recordDeviceAnchors(device, configuration)
            const deviceId = machineId(device)
            const { profiles } = fixtures.state
            const profile = Object.hasOwn(profiles, deviceId)
              ? profileAnchors(deviceId, profiles[deviceId])
              : null
            if (
              workspace.session === session &&
              workspace.state.project.profile.deviceId === projectDeviceId &&
              workspace.state.plates.some((plate) => plate.id === plateId) &&
              profile?.anchors.source === "firmware-config" &&
              profile.anchors.fetchedAt === configuration.fetchedAt
            )
              selectProjectProfile(workspace, fixtures, deviceId)
          }
          const plate = workspace.state.plates.find(({ id }) => id === plateId)
          if (then && plate) then(plate)
          else toast.success("Stored anchors updated.")
        },
        onError: (error) => toast.error(error.message),
      })
    },
  }
}

/** Changes an NC file operation's NC as a program rule of its plate's machine suggests. */
function useResolveRule() {
  const workspace = useWorkspaceStore()
  return (
    plateId: string,
    fix: Extract<QuickFix, { kind: "resolve-rule" }>
  ) => {
    // The operation as it is now, which the fix may have been found in before.
    const plate = workspace.state.plates.find((item) => item.id === plateId)
    const operation = plate?.operations.find(
      (item) => item.id === fix.operationId
    )
    if (!plate || !operation) return
    const kit = kitForPlate(plate)
    const source = resolvedFileSource(
      operation,
      kit,
      fix.rule,
      fix.resolution,
      operationStart(plate, operation.id, kit)
    )
    if (!source) return
    const result = workspace.dispatch({
      type: "operation.source",
      plateId,
      operationId: operation.id,
      source,
      expectedRevision: operation.revision,
    })
    if (!result.ok) toast.error(result.error)
  }
}

/**
 * A grid or touch-off placed over its plate's work area, as Fit grid and Center place them in its
 * settings; null for another operation, a strategy the machine does not support, or a plate
 * without anchors. A string says why there is no work area to place it over.
 */
function placedOverWorkArea(
  plate: Plate,
  source: ProbingSource
): ProbingSource | string | null {
  const area = plateWorkArea(plate)
  if (!area.ok) return area.reason
  const anchors = placementAnchors(plate.setup)
  const { probing } = kitForPlate(plate)
  if (source.task === "grid") {
    const specs = methodSpecs(source, probing, plate)
    if (!specs) return null
    const fitted = fitGrid(
      area.area,
      anchors,
      source.params.placement,
      null,
      specs
    )
    return { ...source, params: { ...source.params, ...fitted } }
  }
  if (source.task !== "touch-off") return null
  const placement = centerTouchOff(
    area.area,
    anchors,
    source.params.placement,
    null
  )
  if (!placement) return null
  return { ...source, params: { ...source.params, placement } }
}

/** Fits a grid or centres a touch point over its plate's work area. */
function usePlaceOverWorkArea() {
  const workspace = useWorkspaceStore()
  return (plateId: string, operationId: string) => {
    const plate = workspace.state.plates.find((item) => item.id === plateId)
    const operation = plate?.operations.find((item) => item.id === operationId)
    if (!plate || operation?.source.kind !== "probing") return
    const source = placedOverWorkArea(plate, operation.source)
    if (typeof source === "string") {
      toast.error(source)
      return
    }
    if (!source) return
    const result = workspace.dispatch({
      type: "operation.source",
      plateId,
      operationId,
      source,
      expectedRevision: operation.revision,
    })
    if (!result.ok) toast.error(result.error)
  }
}

/** Carries out the fix a diagnostic offers, other than reading anchors (`useReadAnchorsFix`). */
export function useQuickFix() {
  const selection = usePrepareSelection()
  const resolveRule = useResolveRule()
  const placeOverWorkArea = usePlaceOverWorkArea()
  return (plate: Plate, fix: QuickFix) => {
    switch (fix.kind) {
      case "assign-tool":
        openDialog({
          kind: "tools",
          assign: { plateId: plate.id, number: fix.toolNumber },
        })
        return
      case "read-anchors":
        // DiagnosticsList renders this fix through useReadAnchorsFix instead.
        return
      case "show-height-map":
        openDialog({ kind: "height-map" })
        return
      case "edit-operation":
        selection.selectOperation(plate.id, fix.operationId)
        return
      case "fit-grid":
      case "center-touch-off":
        placeOverWorkArea(plate.id, fix.operationId)
        return
      case "resolve-rule":
        resolveRule(plate.id, fix)
    }
  }
}
