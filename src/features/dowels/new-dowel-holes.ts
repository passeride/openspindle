import { useSelectedPlate } from "@/app/workspace/workspace-context"
import { DEFAULT_KIT, kitForPlate } from "@/domain/fixtures/catalog"
import { dowelHolesDefaults } from "@/domain/operations/dowel-holes"
import { createOperation } from "@/domain/operations/operation"
import { pcbFlipAxis } from "@/domain/pcb/dowel-points"
import type { Plate } from "@/domain/plate/plate"
import { lowestFree } from "@/domain/tools/tool-table"
import type { AddedOperation } from "@/features/prepare/add-operation/use-add-operation"

/** Why Dowel holes cannot be added to the selected plate; null when they can. */
export function useDowelHolesReason(): string | null {
  const plate = useSelectedPlate()
  const kit = plate ? kitForPlate(plate) : DEFAULT_KIT
  return kit.dowelPins ? null : `The ${kit.name} has no locating dowel pins.`
}

/**
 * A new Dowel holes operation for a plate: for pins of `pinDiameter` (its machine's own without),
 * or, `installed`, "Dowel pins" already standing in holes cut before, which it cuts nothing for,
 * with its machine's cutting values, on a tool number of its own (so it never shares a PCB
 * operation's cutter), symmetric about the plate's PCB flip axis when it flips one. Holes are
 * added in its settings.
 */
export function newDowelHoles(
  plate: Plate,
  pinDiameter?: number,
  installed = false
): AddedOperation {
  const kit = kitForPlate(plate)
  const defaults = dowelHolesDefaults(kit.dowelPins, pinDiameter)
  if (!defaults) throw new Error(`The ${kit.name} has no locating dowel pins.`)
  const tool = lowestFree(new Set(plate.tools.map((entry) => entry.number)))
  return {
    operation: createOperation(installed ? "Dowel pins" : "Dowel holes", {
      kind: "dowel-holes",
      tool,
      params: {
        ...defaults,
        mirrorAxis: pcbFlipAxis(plate),
        ...(installed && { installed }),
      },
    }),
    preferredTools: new Map(),
  }
}
