import type { Tool } from "../tools/tool"
import { toolKindKey } from "../tools/tool"
import { holeDiameters } from "./excellon"
import type { PCBOperationData, Values } from "./operation-data"
import {
  drillMethod,
  operationRole,
  preferredPreset,
} from "./operation-settings"
import { plotOrigin } from "./plot-origin"

/** A side of the board. */
type Side = "front" | "back"

/** The side a layer's file decides: copper and mask; null for drills and the outline. */
function layerSide(role: string): Side | null {
  if (role === "front" || role === "front-mask") return "front"
  if (role === "back" || role === "back-mask") return "back"
  return null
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
  /** Why it starts suppressed: it works the other side than the board's copper. Null when not. */
  readonly suppressed: string | null
}

/**
 * The settings an import's PCB files start with, among the plate's PCB files already there:
 *
 * - With the board's copper all on the back, its drills and outline machine from the back too,
 *   and a layer of the front (Front mask) starts suppressed: a plate machines one side.
 * - Every back-side operation flips about the same X: the axis the plate's back-side operations
 *   set, else the middle of the board outline, so the flipped board stays on the blank.
 * - Each takes a library tool for what it cuts (`defaultTool`), with its PCB preset, else for an
 *   outline or Mill drill end mill without one Spinnvill's values for its cutter
 *   (`cutterPreset`), else its preset for the stock's material.
 */
export function importDefaults(
  imported: readonly PCBOperationData[],
  existing: readonly PCBOperationData[],
  library: readonly Tool[],
  stockMaterial?: string | null
): ImportedFile[] {
  const board = [...existing, ...imported]
  const copper = copperSide(board)
  const axis = boardFlipAxis(board)
  return imported.map((data) => {
    const role = operationRole(data.file)
    const values: Values = { ...data.values }
    if (copper === "back" && role === "drill") values.drillSide = "back"
    if (copper === "back" && role === "outline") values.cutSide = "back"
    const side = layerSide(role)
    const back =
      side === "back" ||
      values.drillSide === "back" ||
      (role === "outline" && values.cutSide === "back")
    if (back && axis !== null) values.mirrorAxis = axis
    const placed: PCBOperationData = { ...data, values }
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
    const opposite = copper !== null && side !== null && side !== copper
    return {
      data: withTool,
      suppressed: opposite
        ? `${copper === "back" ? "Front" : "Back"} side: the board's copper is on the ${copper}, so it needs the board flipped onto a plate of its own.`
        : null,
    }
  })
}
