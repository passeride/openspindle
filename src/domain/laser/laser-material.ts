import { z } from "zod"
import { TextSchema, newId } from "../primitives"
import { isLaser } from "../tools/tool"
import type { Tool } from "../tools/tool"

/** At most this many laser materials in a library. */
export const LASER_MATERIAL_LIMIT = 2000

/** What a laser setting is for: what an operation using it does to the material. */
export const LaserPurposeSchema = z.enum([
  "clear-mask",
  "silkscreen",
  "engrave",
  "image",
  "cut",
  "etch-resist",
  "other",
])
export type LaserPurpose = z.infer<typeof LaserPurposeSchema>

export const LASER_PURPOSES: readonly {
  readonly value: LaserPurpose
  readonly label: string
}[] = [
  { value: "clear-mask", label: "Clear mask" },
  { value: "silkscreen", label: "Silkscreen / mark" },
  { value: "engrave", label: "Engrave" },
  { value: "image", label: "Image" },
  { value: "cut", label: "Cut" },
  { value: "etch-resist", label: "Etch resist / paint removal" },
  { value: "other", label: "Other" },
]

export const purposeLabel = (purpose: LaserPurpose) =>
  LASER_PURPOSES.find((item) => item.value === purpose)?.label ?? purpose

/**
 * How a setting fills what it burns: the whole area scanned line by line (`raster`), each shape
 * traced and filled in turn (`shapes`), or only its outline (`outline`, for cutting); null when the
 * source does not say.
 */
export const LaserMaterialFillSchema = z.enum(["raster", "shapes", "outline"])
export type LaserMaterialFill = z.infer<typeof LaserMaterialFillSchema>

export const LASER_FILLS: readonly {
  readonly value: LaserMaterialFill
  readonly label: string
}[] = [
  { value: "raster", label: "Raster" },
  { value: "shapes", label: "Each shape" },
  { value: "outline", label: "Outline" },
]

export const fillLabel = (fill: LaserMaterialFill) =>
  LASER_FILLS.find((item) => item.value === fill)?.label ?? fill

export const AirAssistSchema = z.enum(["on", "off", "unknown"])
export type AirAssist = z.infer<typeof AirAssistSchema>

const DateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.")
const NoteSchema = z.string().max(2000)

/**
 * Where a setting comes from: a published reference (a vendor's table), a cell of a test grid
 * burnt on a date, or an entry of the user's own.
 */
export const LaserMaterialSourceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("reference"),
    /** The reference's title, such as "Makera wiki: Speeds and feeds". */
    title: TextSchema,
    url: z.url().max(2000).nullable(),
  }),
  z.object({
    kind: z.literal("test-grid"),
    date: DateSchema,
    /** The test grid operation's name. */
    operation: z.string().max(200),
    /** The cell, such as "row 2 (32.5%), column 4 (2,325 mm/min)". */
    cell: z.string().max(200),
    /** What the grid's cells were: squares, or rows of pads. */
    pattern: z.enum(["squares", "pads"]).nullable(),
  }),
  z.object({ kind: z.literal("manual") }),
])
export type LaserMaterialSource = z.infer<typeof LaserMaterialSourceSchema>

/**
 * A laser setting for a material and a purpose, kept in the library beside the tools: settings
 * depend on the material and what is done to it more than on the laser, but each laser keeps its
 * own (`laserId`, a library tool's id); null is any laser, as a vendor's reference is.
 */
export const LaserMaterialSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().trim().min(1).max(200),
  name: TextSchema,
  purpose: LaserPurposeSchema,
  laserId: z.string().min(1).max(200).nullable(),
  /** Percent of full power. */
  power: z.number().min(0.1).max(100),
  /** mm/min. */
  speed: z.number().min(1).max(20000),
  passes: z.int().min(1).max(20),
  /** Between fill lines, mm; null where the source gives none. */
  spacing: z.number().min(0.01).max(1).nullable(),
  fill: LaserMaterialFillSchema.nullable(),
  airAssist: AirAssistSchema,
  /** Focus offset from the work surface, mm (0 is focused on it); kept for later use. */
  focusOffset: z.number().min(-20).max(20),
  notes: NoteSchema,
  source: LaserMaterialSourceSchema,
  /** Whether the setting has been burnt and checked on this machine and laser. */
  verified: z.boolean(),
})
export type LaserMaterial = z.infer<typeof LaserMaterialSchema>

export const isLaserMaterial = (value: unknown): value is LaserMaterial =>
  LaserMaterialSchema.safeParse(value).success

/** A new material of the user's own, entered by hand. */
export function createLaserMaterial(
  patch: Partial<Omit<LaserMaterial, "schemaVersion" | "id">> = {}
): LaserMaterial {
  return {
    schemaVersion: 1,
    id: newId(),
    name: "New material",
    purpose: "engrave",
    laserId: null,
    power: 20,
    speed: 1000,
    passes: 1,
    spacing: 0.1,
    fill: null,
    airAssist: "unknown",
    focusOffset: 0,
    notes: "",
    source: { kind: "manual" },
    verified: false,
    ...patch,
  }
}

const grouped = (value: number) =>
  value.toLocaleString("en-US", { maximumFractionDigits: 3 })

/** Where a material comes from, as a line: "Makera wiki …", "Test grid 2026-12-06, …", "Manual". */
export function sourceLabel(source: LaserMaterialSource): string {
  switch (source.kind) {
    case "reference":
      return source.title
    case "test-grid": {
      const parts = [
        `Test grid ${source.date}`,
        source.operation,
        source.cell,
        source.pattern === "pads" ? "pads" : null,
      ].filter((part): part is string => !!part)
      return parts.join(", ")
    }
    case "manual":
      return "Manual"
  }
}

/** The settings line of a material: "10% · 760 mm/min · 1 pass · 0.1 mm · Each shape". */
export function settingsLabel(material: LaserMaterial): string {
  const parts = [
    `${grouped(material.power)}%`,
    `${grouped(material.speed)} mm/min`,
    material.passes === 1 ? "1 pass" : `${material.passes} passes`,
  ]
  if (material.spacing !== null) parts.push(`${grouped(material.spacing)} mm`)
  if (material.fill) parts.push(fillLabel(material.fill))
  return parts.join(" · ")
}

/** Whether a material is meant for this laser: its own, or any laser's. */
export const forLaser = (material: LaserMaterial, laserId: string | null) =>
  material.laserId === null || material.laserId === laserId

/** The library's materials for a purpose and a laser, the laser's own before any laser's. */
export function materialsFor(
  materials: readonly LaserMaterial[],
  purpose: LaserPurpose,
  laserId: string | null
): LaserMaterial[] {
  const matching = materials.filter(
    (material) => material.purpose === purpose && forLaser(material, laserId)
  )
  return [
    ...matching.filter((material) => material.laserId !== null),
    ...matching.filter((material) => material.laserId === null),
  ]
}

/** The name of the laser a material is for: its tool's name, "Any laser", or the missing tool. */
export function laserLabel(
  material: LaserMaterial,
  tools: readonly Tool[]
): string {
  if (material.laserId === null) return "Any laser"
  const tool = tools.find((item) => item.id === material.laserId)
  return tool?.name ?? "Laser not in the library"
}

/** The library's lasers, which a material can be for. */
export const libraryLasers = (tools: readonly Tool[]) => tools.filter(isLaser)

/**
 * A reference material a machine's kit offers (`MachineLaser.materials`): its `laserId` is the
 * library id of the laser it was found with, which a library without that tool reads as any
 * laser.
 */
export type LaserMaterialSeed = LaserMaterial

/** Seeds for this library: each seed's laser kept when the library holds it, else any laser. */
export function seededMaterials(
  seeds: readonly LaserMaterialSeed[],
  tools: readonly Tool[]
): LaserMaterial[] {
  const ids = new Set(tools.map((tool) => tool.id))
  return seeds.map((seed) =>
    seed.laserId === null || ids.has(seed.laserId)
      ? seed
      : { ...seed, laserId: null }
  )
}

/** The seeds a library lacks (by id), as `seededMaterials` makes them for its tools. */
export function missingSeeds(
  library: readonly LaserMaterial[],
  seeds: readonly LaserMaterialSeed[],
  tools: readonly Tool[]
): LaserMaterial[] {
  const known = new Set(library.map((material) => material.id))
  return seededMaterials(
    seeds.filter((seed) => !known.has(seed.id)),
    tools
  )
}

/**
 * What a laser operation takes from a material, in its own fields: power (%), speed (mm/min),
 * passes, line spacing (mm) and fill.
 */
export const LaserSettingsSchema = z.object({
  power: z.number(),
  speed: z.number(),
  passes: z.number(),
  spacing: z.number().nullable(),
  fill: LaserMaterialFillSchema.nullable(),
})
export type LaserSettings = z.infer<typeof LaserSettingsSchema>

/**
 * The material an operation's laser settings were taken from: its id, its name and source as they
 * were (the material may since be changed or deleted), and the settings it applied, so a later
 * edit shows the operation as modified from it.
 */
export const LaserMaterialRefSchema = z.object({
  id: z.string().min(1).max(200),
  name: z.string().max(200),
  source: z.string().max(400),
  applied: LaserSettingsSchema,
})
export type LaserMaterialRef = z.infer<typeof LaserMaterialRefSchema>

export const settingsOf = (material: LaserMaterial): LaserSettings => ({
  power: material.power,
  speed: material.speed,
  passes: material.passes,
  spacing: material.spacing,
  fill: material.fill,
})

export const refOf = (material: LaserMaterial): LaserMaterialRef => ({
  id: material.id,
  name: material.name,
  source: sourceLabel(material.source),
  applied: settingsOf(material),
})

/** Whether settings differ from those a material applied (a fill or spacing it gave none of is no difference). */
export function modifiedFrom(
  applied: LaserSettings,
  current: LaserSettings
): boolean {
  if (applied.power !== current.power) return true
  if (applied.speed !== current.speed) return true
  if (applied.passes !== current.passes) return true
  if (applied.spacing !== null && applied.spacing !== current.spacing)
    return true
  return applied.fill !== null && applied.fill !== current.fill
}

/** A material's settings replaced with an operation's, keeping what it is and where it came from. */
export const withSettings = (
  material: LaserMaterial,
  settings: LaserSettings
): LaserMaterial => ({
  ...material,
  power: settings.power,
  speed: settings.speed,
  passes: settings.passes,
  spacing: settings.spacing ?? material.spacing,
  fill: settings.fill ?? material.fill,
})

/** Today's date as a source's date, YYYY-MM-DD in local time. */
export function today(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** Materials of a library read item by item: unreadable ones are dropped, a repeated id is renewed. */
export function readLaserMaterials(value: unknown): {
  readonly materials: LaserMaterial[]
  readonly dropped: number
} {
  if (!Array.isArray(value)) return { materials: [], dropped: 0 }
  const seen = new Set<string>()
  const materials: LaserMaterial[] = []
  for (const item of value.slice(0, LASER_MATERIAL_LIMIT)) {
    const parsed = LaserMaterialSchema.safeParse(item)
    if (!parsed.success) continue
    const material = seen.has(parsed.data.id)
      ? { ...parsed.data, id: newId() }
      : parsed.data
    seen.add(material.id)
    materials.push(material)
  }
  return { materials, dropped: value.length - materials.length }
}
