import type { MachineLaser } from "../fixtures/fixture-kit"
import type { Operation } from "../operations/operation"
import { readData } from "../pcb/operation-data"
import { isLaserRole } from "../pcb/operation-settings"
import type { Plate, PlateTool } from "../plate/plate"

/**
 * Whether an operation runs in its machine's laser mode (`resolveLaser`): a laser test grid, or a
 * PCB layer a laser burns.
 */
export function isLaserOperation(operation: Operation): boolean {
  const { source } = operation
  if (source.kind === "laser-grid") return true
  return (
    source.kind === "pcb" &&
    isLaserRole(readData(source.data)?.file.role ?? null)
  )
}

/** The plate's entry a laser operation's moves run with: the program's tool, as they select none. */
export function laserEntry(
  operation: Operation,
  plate: Plate
): PlateTool | null {
  const number =
    operation.tools.find((binding) => binding.local === null)?.plate ?? null
  return plate.tools.find((item) => item.number === number) ?? null
}

/**
 * The tool number a laser operation changes to as it enters laser mode (`MachineLaser`), which no
 * tool change in its program names; null for any other operation or a machine without a laser.
 */
export const laserChange = (
  operation: Operation,
  laser: MachineLaser | null
): number | null =>
  laser && isLaserOperation(operation) ? laser.toolNumber : null

/**
 * The entry a plate's laser operations run with, when the machine reports `number` as the tool it
 * waits for: the kit's laser tool number, entering laser mode. Null when it is another number, or
 * the plate has no laser operation or its machine no laser.
 */
export function laserEntryFor(
  plate: Plate,
  laser: MachineLaser | null,
  number: number
): PlateTool | null {
  if (laser?.toolNumber !== number) return null
  const operation = plate.operations.find(isLaserOperation)
  return operation ? laserEntry(operation, plate) : null
}

/** The ids of the laser materials a plate's operations took their settings from. */
export function usedLaserMaterials(plates: readonly Plate[]): Set<string> {
  const ids = new Set<string>()
  for (const plate of plates)
    for (const { source } of plate.operations) {
      if (source.kind !== "pcb") continue
      const id = readData(source.data)?.laserMaterial?.id
      if (id) ids.add(id)
    }
  return ids
}
