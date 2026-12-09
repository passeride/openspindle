import { useMemo } from "react"
import type { ViewerFrame } from "@/components/workspace/bed-viewer"
import type { ViewerBounds } from "@/components/workspace/bed-viewer-layout"
import { useWorkspace } from "@/app/workspace/workspace-context"
import type { Point3 } from "@/domain/nc/gcode"
import type { Operation } from "@/domain/operations/operation"
import type { PcbTabStepState } from "@/domain/pcb/board-steps"
import { pcbStepOf } from "@/domain/pcb/process"
import type { Plate } from "@/domain/plate/plate"
import type { Tool } from "@/domain/tools/tool"
import { operationProgram } from "@/features/viewer/viewer-ghosts"

/**
 * The box of what the operations cut or probe, in the plate's bed coordinates (each program's
 * work coordinates from the plate's work origin); null when they move nowhere but in rapids.
 */
function pathBounds(
  plate: Plate,
  operations: readonly Operation[],
  tools: readonly Tool[]
): ViewerBounds | null {
  const min: Point3 = [Infinity, Infinity, Infinity]
  const max: Point3 = [-Infinity, -Infinity, -Infinity]
  for (const operation of operations)
    for (const { start, end, rapid } of operationProgram(
      plate,
      operation,
      tools
    ).segments) {
      if (rapid) continue
      for (const axis of [0, 1, 2]) {
        min[axis] = Math.min(min[axis], start[axis], end[axis])
        max[axis] = Math.max(max[axis], start[axis], end[axis])
      }
    }
  if (!min.every(Number.isFinite)) return null
  const origin = plate.setup.workOrigin
  return {
    min: [min[0] + origin[0], min[1] + origin[1], min[2] + origin[2]],
    max: [max[0] + origin[0], max[1] + origin[1], max[2] + origin[2]],
  }
}

/** The plate's stock's box on its bed; null without stock. */
function stockBounds(plate: Plate): ViewerBounds | null {
  const { stock, stockAnchor } = plate.setup
  if (!stock) return null
  const [x, y, z] = stockAnchor
  return {
    min: [x, y, z],
    max: [x + stock.width, y + stock.depth, z + stock.height],
  }
}

/**
 * What the 3D view looks at for a step, once each time the step shown changes (`BedViewer`'s
 * `frame`): a machine step's paths, else the board's outline's; without paths, the blank.
 */
export function useStepFrame(
  plate: Plate,
  state: PcbTabStepState
): ViewerFrame {
  const tools = useWorkspace((workspace) => workspace.tools)
  return useMemo(() => {
    const { step } = state
    const machine = step.id !== "board" && !step.manual
    const operations = machine
      ? state.operations
      : plate.operations.filter(
          (operation) => pcbStepOf(operation) === "outline"
        )
    return {
      key: `${plate.id}:${step.id}`,
      plateId: plate.id,
      bounds: pathBounds(plate, operations, tools) ?? stockBounds(plate),
    }
  }, [plate, state, tools])
}
