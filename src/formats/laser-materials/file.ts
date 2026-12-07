import { z } from "zod"
import {
  LASER_MATERIAL_LIMIT,
  readLaserMaterials,
} from "@/domain/laser/laser-material"
import type { LaserMaterial } from "@/domain/laser/laser-material"
import { newId } from "@/domain/primitives"

/** A laser material library file: `spinnvill-laser-materials`, version 1. */
const FORMAT = "spinnvill-laser-materials"
const VERSION = 1

const FileSchema = z.object({
  format: z.literal(FORMAT),
  version: z.int().positive(),
  materials: z.array(z.unknown()).max(LASER_MATERIAL_LIMIT),
})

/** The library's materials as a file's JSON text. */
export function exportLaserMaterials(
  materials: readonly LaserMaterial[]
): string {
  return `${JSON.stringify({ format: FORMAT, version: VERSION, materials }, null, 2)}\n`
}

export type LaserMaterialImport = {
  readonly materials: LaserMaterial[]
  /** How many entries could not be read. */
  readonly dropped: number
}

/**
 * The materials of a laser material file, each read on its own: an unreadable one is counted and
 * left out. Throws when the file is not one, or is of a newer version.
 */
export function importLaserMaterials(text: string): LaserMaterialImport {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error("This file is not a laser material library.")
  }
  const file = FileSchema.safeParse(json)
  if (!file.success)
    throw new Error("This file is not a laser material library.")
  if (file.data.version > VERSION)
    throw new Error(
      "This laser material library was saved by a newer version of Spinnvill."
    )
  return readLaserMaterials(file.data.materials)
}

/**
 * Imported materials added to the library's: one with an id the library has already is added
 * beside it with a new id, so an import never overwrites what the user has.
 */
export function mergeLaserMaterials(
  library: readonly LaserMaterial[],
  imported: readonly LaserMaterial[]
): { readonly materials: LaserMaterial[]; readonly added: number } {
  const ids = new Set(library.map((material) => material.id))
  const added = imported
    .slice(0, Math.max(0, LASER_MATERIAL_LIMIT - library.length))
    .map((material) =>
      ids.has(material.id) ? { ...material, id: newId() } : material
    )
  return { materials: [...library, ...added], added: added.length }
}
