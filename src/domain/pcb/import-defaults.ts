import type { PcbLaserMaterials } from "../fixtures/fixture-kit"
import { forLaser, refOf, settingsOf } from "../laser/laser-material"
import type { LaserMaterial } from "../laser/laser-material"
import type { Tool } from "../tools/tool"
import { isLaser, toolKindKey } from "../tools/tool"
import { holeDiameters } from "./excellon"
import { laserLayerOf, layerValues } from "./laser-layer"
import type { PCBOperationData, Values } from "./operation-data"
import {
  drillMethod,
  operationRole,
  preferredPreset,
} from "./operation-settings"
import { plotOrigin } from "./plot-origin"

/** A side of the board. */
type Side = "front" | "back"

/**
 * The side a layer's file decides: copper, mask and silkscreen, each role named for its side
 * ("front", "back-mask", "front-silk"); null for drills and the outline.
 */
function layerSide(role: string): Side | null {
  if (role === "front" || role.startsWith("front-")) return "front"
  if (role === "back" || role.startsWith("back-")) return "back"
  return null
}

/** Whether a side of the board is bare laminate: no copper or mask of the board's is on it. */
function bareSide(files: readonly PCBOperationData[], side: Side): boolean {
  return !files.some((data) => {
    const role = operationRole(data.file)
    return role === side || role.startsWith(`${side}-mask`)
  })
}

/**
 * The side a board's copper is on: the side of all its copper layers when they are on one side,
 * null without copper or with copper on both.
 */
export function copperSide(files: readonly PCBOperationData[]): Side | null {
  const sides = new Set(
    files
      .map((data) => operationRole(data.file))
      .filter((role) => role === "front" || role === "back")
  )
  if (sides.size !== 1) return null
  return sides.has("back") ? "back" : "front"
}

/** The mirror axis a back-side operation sets, as its values write it; null for none. */
function setAxis(data: PCBOperationData): string | null {
  const axis = data.values.mirrorAxis
  return typeof axis === "string" && Number.isFinite(Number(axis)) ? axis : null
}

/**
 * The X the board flips about: the axis its back-side operations already set, else the middle
 * of its outline, so the flipped board covers the same part of the blank. Null without either.
 */
export function boardFlipAxis(
  files: readonly PCBOperationData[]
): string | null {
  for (const data of files) {
    const axis = setAxis(data)
    if (axis !== null) return axis
  }
  for (const data of files) {
    if (operationRole(data.file) !== "outline") continue
    const { min, max } = plotOrigin(data)
    if (min && max) return String(Number(((min[0] + max[0]) / 2).toFixed(2)))
  }
  return null
}

/** A hole this much wider than the end mill circling it, or wider, is too much for the mill. */
const HOLE_TO_CUTTER = 3
/** A hole wider than this, mm, is too much for a cutter under `SMALL_CUTTER` mm. */
const WIDE_HOLE = 2.5
const SMALL_CUTTER = 1
/** The narrowest end mill for wide holes and the outline, mm. */
export const STURDY_CUTTER = 2
/** The outline cutter a PCB is usually cut out with, mm (1/8 in). */
const OUTLINE_CUTTER = 3.175

/**
 * Whether a hole is too wide for the end mill circling it: more than three times the mill, or
 * over 2.5 mm with a mill under 1 mm.
 */
export const holeTooWideForCutter = (hole: number, cutter: number) =>
  hole > HOLE_TO_CUTTER * cutter || (hole > WIDE_HOLE && cutter < SMALL_CUTTER)

/** How close a tool's diameter must be to a hole's to drill it, mm. */
const SAME_SIZE = 0.01

const kindIs =
  (...kinds: string[]) =>
  (tool: Tool) =>
    kinds.includes(toolKindKey(tool.kind))
const hasPcbPreset = (tool: Tool) =>
  tool.presets.some((preset) => /\bpcb\b/i.test(preset.name))
const tip = (tool: Tool) => tool.geometry.tipDiameter ?? tool.diameter ?? 0
const size = (tool: Tool) => tool.diameter ?? 0

/** Tools ordered by their comparisons in turn, each a number to sort ascending. */
function best(
  tools: readonly Tool[],
  ...keys: ((tool: Tool) => number)[]
): Tool | undefined {
  return [...tools].sort((a, b) => {
    for (const key of keys) {
      const difference = key(a) - key(b)
      if (difference) return difference
    }
    return 0
  })[0]
}
/** Tools with a preset named PCB before those without. */
const pcbFirst = (tool: Tool) => (hasPcbPreset(tool) ? 0 : 1)

/** Copper isolation: the finest engraving bit, else chamfer mill, with a PCB preset first. */
function isolationTool(library: readonly Tool[]) {
  const tapered = library.filter(kindIs("engraving", "chamfer mill"))
  return best(
    tapered,
    pcbFirst,
    (tool) => (kindIs("engraving")(tool) ? 0 : 1),
    tip
  )
}

/**
 * A milled mask: a chamfer mill, else an engraving bit, with a PCB preset, the widest-tipped,
 * which clears a pad in the fewest rings; none without a PCB preset, as no copper engraver is
 * a mask tool.
 */
function maskTool(library: readonly Tool[]) {
  const tapered = library.filter(
    (tool) => kindIs("engraving", "chamfer mill")(tool) && hasPcbPreset(tool)
  )
  return best(
    tapered,
    (tool) => (kindIs("chamfer mill")(tool) ? 0 : 1),
    (tool) => -tip(tool)
  )
}

/** The outline: a flat end mill of 2 mm or more, nearest 3.175 mm, with a PCB preset first. */
function outlineTool(library: readonly Tool[]) {
  const mills = library.filter(
    (tool) => kindIs("flat end mill")(tool) && size(tool) >= STURDY_CUTTER
  )
  return best(mills, pcbFirst, (tool) => Math.abs(size(tool) - OUTLINE_CUTTER))
}

/**
 * Milled holes: a flat end mill that fits the narrowest hole and is not too thin for the widest
 * (`holeTooWideForCutter`): 2 mm or more where one fits, with a PCB preset first, then the
 * thinnest.
 */
function millDrillTool(library: readonly Tool[], holes: readonly number[]) {
  const narrowest = Math.min(...holes)
  const widest = Math.max(...holes)
  const fits = library.filter(
    (tool) =>
      kindIs("flat end mill")(tool) &&
      size(tool) > 0 &&
      size(tool) <= narrowest + SAME_SIZE &&
      !holeTooWideForCutter(widest, size(tool))
  )
  return best(
    fits,
    (tool) => (size(tool) >= STURDY_CUTTER ? 0 : 1),
    pcbFirst,
    size
  )
}

/** Drilled holes of one size: a drill of that size, with a PCB preset first. */
function drillTool(library: readonly Tool[], holes: readonly number[]) {
  if (holes.length !== 1) return undefined
  const drills = library.filter(
    (tool) =>
      kindIs("drill")(tool) && Math.abs(size(tool) - holes[0]) <= SAME_SIZE
  )
  return best(drills, pcbFirst)
}

/**
 * The library tool a PCB operation starts with: chosen by what it cuts (`docs/pcb.md`, Import
 * defaults). Undefined where the library has none that suits it.
 */
export function defaultTool(
  data: PCBOperationData,
  library: readonly Tool[]
): Tool | undefined {
  const role = operationRole(data.file)
  if (laserLayerOf(role)) return library.find(isLaser)
  if (role === "front" || role === "back") return isolationTool(library)
  if (role === "front-mask" || role === "back-mask") return maskTool(library)
  if (role === "outline") return outlineTool(library)
  if (role !== "drill") return undefined
  const holes = holeDiameters(data.file.content)
  if (!holes.length) return undefined
  return drillMethod(data) === "mill"
    ? millDrillTool(library, holes)
    : drillTool(library, holes)
}

/** A PCB file as an import makes it: its data, and whether it starts suppressed and why. */
export type ImportedFile = {
  readonly data: PCBOperationData
  /**
   * Why it starts suppressed: it works the other side than the board's copper, or burns with a
   * laser the library lacks. Null when not.
   */
  readonly suppressed: string | null
}

/** The laser an import can use: the library's laser materials, and the kit's picks among them. */
export type ImportLaser = {
  readonly materials: readonly LaserMaterial[]
  readonly picks: PcbLaserMaterials
}

/**
 * The material a laser layer starts with, as the kit picks it (`PcbLaserMaterials`) and the
 * library holds it for the laser: for a silkscreen, the bare laminate's on a side without copper
 * or mask, else the mask's; for the mask, the mask clearing one. Undefined for none.
 */
function layerMaterial(
  role: string,
  board: readonly PCBOperationData[],
  laser: ImportLaser,
  tool: Tool
): LaserMaterial | undefined {
  const side = layerSide(role)
  const layer = laserLayerOf(role)
  if (!side || !layer) return undefined
  let id: string | undefined = laser.picks.clearMask
  if (layer.purpose === "silkscreen")
    id = bareSide(board, side)
      ? laser.picks.bareSilkscreen
      : laser.picks.maskSilkscreen
  return laser.materials.find(
    (material) => material.id === id && forLaser(material, tool.id)
  )
}

/** A milled mask role's laser version: "back-mask" burns as "back-mask-laser". */
const laserMask = (role: string) =>
  role === "front-mask" || role === "back-mask" ? `${role}-laser` : role

/**
 * The settings an import's PCB files start with, among the plate's PCB files already there:
 *
 * - With the board's copper all on the back, its drills and outline machine from the back too,
 *   and a layer of the front (a front silkscreen or mask) starts suppressed: a plate machines one
 *   side, and Flip board makes a plate for the other.
 * - Every back-side operation flips about the same X: the axis the plate's back-side operations
 *   set, else the middle of the board outline, so the flipped board stays on the blank.
 * - With a laser in the library, a mask burns with it (raster) rather than being milled; a laser
 *   layer takes the material the kit picks for it (`layerMaterial`). Without one, a silkscreen
 *   starts suppressed.
 * - Each takes a library tool for what it does (`defaultTool`), with its PCB preset, else for an
 *   outline or Mill drill end mill without one Spinnvill's values for its cutter
 *   (`cutterPreset`), else its preset for the stock's material.
 */
export function importDefaults(
  imported: readonly PCBOperationData[],
  existing: readonly PCBOperationData[],
  library: readonly Tool[],
  stockMaterial?: string | null,
  laser?: ImportLaser | null
): ImportedFile[] {
  const board = [...existing, ...imported]
  const copper = copperSide(board)
  const axis = boardFlipAxis(board)
  const laserTool = library.find(isLaser)
  return imported.map((data) => {
    const detected = operationRole(data.file)
    const role = laserTool ? laserMask(detected) : detected
    const values: Values = { ...data.values }
    if (copper === "back" && role === "drill") values.drillSide = "back"
    if (copper === "back" && role === "outline") values.cutSide = "back"
    const side = layerSide(role)
    const back =
      side === "back" ||
      values.drillSide === "back" ||
      (role === "outline" && values.cutSide === "back")
    if (back && axis !== null) values.mirrorAxis = axis
    if (role.endsWith("-mask-laser")) values.maskLaserFill = "raster"
    const placed: PCBOperationData = {
      ...data,
      file: { ...data.file, role },
      values,
    }
    const tool = defaultTool(placed, library)
    const withTool: PCBOperationData = tool
      ? {
          ...placed,
          toolId: tool.id,
          presetId:
            preferredPreset(tool, stockMaterial, role, drillMethod(placed))
              ?.id ?? "",
        }
      : placed
    const layer = laserLayerOf(role)
    const material =
      tool && layer && laser
        ? layerMaterial(role, board, laser, tool)
        : undefined
    const made: PCBOperationData =
      material && layer
        ? {
            ...withTool,
            values: {
              ...withTool.values,
              ...layerValues(settingsOf(material), layer),
            },
            laserMaterial: refOf(material),
          }
        : withTool
    return { data: made, suppressed: suppression(role, copper, !!laserTool) }
  })
}

/** Why an imported layer starts suppressed; null when it does not. */
function suppression(
  role: string,
  copper: Side | null,
  hasLaser: boolean
): string | null {
  const side = layerSide(role)
  if (copper !== null && side !== null && side !== copper) {
    const other = side === "front" ? "Front" : "Back"
    return `${other} side: the board's copper is on the ${copper}, so it is made with the board flipped. Flip board makes a plate for the ${side}, where it runs.`
  }
  if (laserLayerOf(role) && !hasLaser)
    return "The tool library has no laser to burn it with. Add the laser to the library, then choose it as this operation's tool and include it again."
  return null
}
