import { useWorkspace } from "@/app/workspace/workspace-context"
import { defaultLaserGrid } from "@/domain/laser/laser-grid"
import { createOperation } from "@/domain/operations/operation"
import { isLaser } from "@/domain/tools/tool"
import { useAddOperation } from "@/features/prepare/add-operation/use-add-operation"

/**
 * Adds a Laser test grid to the selected plate, with the library's laser on its tool, at `index`
 * among its operations (at their end without); whether it was added.
 */
export function useAddLaserGrid(): (index?: number) => boolean {
  const add = useAddOperation({ stock: false })
  const library = useWorkspace((state) => state.tools)
  return (index) => {
    const laser = library.find(isLaser)
    return add({
      operation: createOperation("Laser test grid", {
        kind: "laser-grid",
        params: defaultLaserGrid(),
      }),
      preferredTools: new Map(laser ? [[null, laser.id]] : []),
      index,
    })
  }
}
