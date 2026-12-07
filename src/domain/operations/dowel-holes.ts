import { z } from "zod"
import { machineToBed } from "../anchors/stored-anchors"
import { fixtureBounds } from "../fixtures/definitions"
import type { DowelPosition } from "../fixtures/dowel-positions"
import type { DowelPins, FixtureKit } from "../fixtures/fixture-kit"
import { formatMillimetres } from "../geometry/millimetres"
import type { Place } from "../diagnostics"
import type { Plate, PlateSetup } from "../plate/plate"
import type { Tool } from "../tools/tool"
import { toolKindKey } from "../tools/tool"

/** A hole's centre in work X and Y, from the plate's work origin. */
export const DowelPointSchema = z.object({
  x: z.number().finite().min(-10000).max(10000),
  y: z.number().finite().min(-10000).max(10000),
})
export type DowelPoint = z.infer<typeof DowelPointSchema>

/** The most holes one operation cuts. */
export const DOWEL_HOLE_LIMIT = 16

/**
 * Holes for locating dowel pins, cut through the stock into the spoilboard under it: each is
 * plunged in pecks at its centre, then opened out to its diameter going round it.
 */
export const DowelHolesParamsSchema = z.object({
  points: z.array(DowelPointSchema).max(DOWEL_HOLE_LIMIT),
  /**
   * The diameter of the pins the holes take, mm; absent in operations saved before it was
   * asked, whose pins are their holes less the machine's clearance (`dowelPinDiameter`).
   */
  pinDiameter: z.number().min(0.5).max(50).optional(),
  /**
   * The hole cut, mm: the pin's diameter and the machine's clearance when the pin's diameter is
   * entered (`dowelHoleDiameter`), or as entered over it.
   */
  holeDiameter: z.number().min(0.5).max(50),
  /** How far the pins stand above the stock's top once in, mm; the machine's without. */
  pinHeight: z.number().min(0).max(100).optional(),
  /** How far from a standing pin the tool's edge keeps, mm; the machine's without. */
  keepOutMargin: z.number().min(0).max(50).optional(),
  /**
   * The pins already stand in holes cut before, as for a board flipped or put back on them: the
   * operation cuts nothing, and its pins stand from the plate's first operation on. Absent is
   * false: it cuts the holes, and the pins are put in after it (`standingPins`).
   */
  installed: z.boolean().optional(),
  /** How far below the stock's bottom the holes go, into the spoilboard. */
  spoilboardDepth: z.number().min(0).max(50),
  peck: z.number().min(0.05).max(10),
  turnDepth: z.number().min(0.05).max(10),
  plunge: z.number().positive().max(10000),
  feed: z.number().positive().max(10000),
  rpm: z.number().int().positive().max(100000),
  /** Safe height above the stock top, mm. */
  clearance: z.number().min(0.5).max(100),
  /**
   * The X a board is flipped about for its back (a PCB operation's back-side flip axis), which
   * the holes must be symmetric about to take the pins either side up; null when it is not flipped.
   */
  mirrorAxis: z.number().finite().min(-1000).max(1000).nullable(),
})
export type DowelHolesParams = z.infer<typeof DowelHolesParamsSchema>

/** Straight moves per turn going round a hole: the Z1 can drop a played line, costing a chord. */
const SEGMENTS_PER_TURN = 36
/** How high above the stock top a peck retracts to clear chips, mm. */
const PECK_RETRACT = 1
/** How far apart a mirrored hole may be from its partner and still be one, mm. */
const MIRROR_TOLERANCE = 0.01
/** How far a spoilboard's top may be from the stock's bottom and still carry it, mm. */
const RESTING = 0.05

const mm = (value: number) => formatMillimetres(Number(value.toFixed(3)))
const n = (value: number) => value.toFixed(4)

/** The hole a pin of `pinDiameter` slides into snugly on a machine's pins, mm. */
export const dowelHoleDiameter = (pinDiameter: number, pins: DowelPins) =>
  Number((pinDiameter + pins.holeClearance).toFixed(3))

/**
 * The pins an operation's holes take, mm: as entered, else its holes less the machine's
 * clearance.
 */
export const dowelPinDiameter = (params: DowelHolesParams, pins: DowelPins) =>
  params.pinDiameter ??
  Number(Math.max(0.5, params.holeDiameter - pins.holeClearance).toFixed(3))

/**
 * A new operation's parameters on a machine's pins, for pins of `pinDiameter` (the machine's
 * own without); null for a machine without pins.
 */
export function dowelHolesDefaults(
  pins: DowelPins | null,
  pinDiameter: number = pins?.pinDiameter ?? 0
): DowelHolesParams | null {
  if (!pins) return null
  const { cutting } = pins
  return {
    points: [],
    pinDiameter,
    holeDiameter: dowelHoleDiameter(pinDiameter, pins),
    pinHeight: pins.pinHeight,
    keepOutMargin: pins.keepOutMargin,
    spoilboardDepth: cutting.spoilboardDepth,
    peck: cutting.peck,
    turnDepth: cutting.turnDepth,
    plunge: cutting.plunge,
    feed: cutting.feed,
    rpm: cutting.rpm,
    clearance: 5,
    mirrorAxis: null,
  }
}

/** The stock's top and bottom in work Z, from the plate's work origin; null without stock. */
export function stockWorkZ(
  setup: PlateSetup
): { readonly top: number; readonly bottom: number } | null {
  const { stock, stockAnchor, workOrigin } = setup
  if (!stock) return null
  const bottom = stockAnchor[2] - workOrigin[2]
  return { top: bottom + stock.height, bottom }
}

/** A work point on the bed. */
const onBed = (setup: PlateSetup, { x, y }: DowelPoint) =>
  [x + setup.workOrigin[0], y + setup.workOrigin[1]] as const

/**
 * How thick the spoilboard is under the stock at a bed point, mm: the wasteboards, and the
 * fixtures the machine's pins name (an MDF bed), stacked directly under the stock's bottom. 0
 * where the stock lies on something else.
 */
export function spoilboardThickness(
  setup: PlateSetup,
  pins: DowelPins,
  [x, y]: readonly [number, number]
): number {
  const boards = setup.fixtures.flatMap((instance) => {
    const { kind, id } = instance.definition
    if (kind !== "wasteboard" && !pins.spoilboards.includes(id)) return []
    const box = fixtureBounds(instance)
    if (
      !box ||
      box.max[2] - box.min[2] <= 2 * RESTING ||
      x < box.min[0] ||
      x > box.max[0] ||
      y < box.min[1] ||
      y > box.max[1]
    )
      return []
    return [box]
  })
  // Each board is thicker than the gap allowed between boards, so the level only goes down.
  const resting = (level: number) =>
    boards.find((box) => Math.abs(box.max[2] - level) <= RESTING)
  let thickness = 0
  let board = resting(setup.stockAnchor[2])
  while (board) {
    thickness += board.max[2] - board.min[2]
    board = resting(board.min[2])
  }
  return thickness
}

/** A saved pin position, in work X and Y, and whether the stock covers a hole there. */
export type PlacedDowelPosition = {
  readonly id: string
  readonly name: string
  readonly point: DowelPoint
  readonly covered: boolean
}

/**
 * The device's saved pin positions (`DowelPosition`, in machine X and Y) in the plate's work
 * coordinates: on the bed by the plate's anchors (the kit's factory anchors without), then from
 * its work origin. Covered where a hole there lies wholly on the stock.
 */
export function placedDowelPositions(
  plate: Plate,
  kit: FixtureKit,
  positions: readonly DowelPosition[],
  holeDiameter: number
): PlacedDowelPosition[] {
  const { setup } = plate
  const anchors = setup.anchors ?? kit.factoryAnchors(setup.deviceId)
  if (!anchors.anchors.length) return []
  const toBed = machineToBed(anchors)
  return positions.map(({ id, name, machine }) => {
    const [bx, by] = toBed(machine)
    const point = {
      x: Number((bx - setup.workOrigin[0]).toFixed(3)) + 0,
      y: Number((by - setup.workOrigin[1]).toFixed(3)) + 0,
    }
    return {
      id,
      name,
      point,
      covered: offStock(setup, point, holeDiameter / 2) === null,
    }
  })
}

/** Where the stock is in work X and Y, as "X 0…107.2, Y 0…79", when a hole is off it. */
function offStock(
  setup: PlateSetup,
  point: DowelPoint,
  radius: number
): string | null {
  const { stock, stockAnchor, workOrigin } = setup
  if (!stock) return null
  const minX = stockAnchor[0] - workOrigin[0]
  const minY = stockAnchor[1] - workOrigin[1]
  const maxX = minX + stock.width
  const maxY = minY + stock.depth
  if (
    point.x - radius >= minX &&
    point.x + radius <= maxX &&
    point.y - radius >= minY &&
    point.y + radius <= maxY
  )
    return null
  return `X ${mm(minX)}…${mm(maxX)}, Y ${mm(minY)}…${mm(maxY)}`
}

/** A hole's partner across the flip axis: itself on the axis. */
export const mirrored = (point: DowelPoint, axis: number): DowelPoint => ({
  x: 2 * axis - point.x,
  y: point.y,
})

/** The first hole without a partner across the flip axis; null when they are symmetric. */
export function unmirroredHole(
  points: readonly DowelPoint[],
  axis: number
): number | null {
  const index = points.findIndex((point) => {
    const partner = mirrored(point, axis)
    return !points.some(
      (other) =>
        Math.abs(other.x - partner.x) <= MIRROR_TOLERANCE &&
        Math.abs(other.y - partner.y) <= MIRROR_TOLERANCE
    )
  })
  return index < 0 ? null : index
}

/** What is wrong with a dowel hole operation, with where on the bed. */
export type DowelHolesIssue = {
  readonly message: string
  readonly places?: readonly Place[]
  /** The library tool is what is wrong: assigning another fixes it. */
  readonly tool?: boolean
}

/** A hole as the 3D view marks it: a cylinder from its bottom up through the stock. */
function holePlace(
  setup: PlateSetup,
  point: DowelPoint,
  params: DowelHolesParams
): Place {
  const [x, y] = onBed(setup, point)
  const bottom = setup.stockAnchor[2] - params.spoilboardDepth
  return {
    kind: "cylinder",
    center: [x, y, bottom],
    radius: params.holeDiameter / 2,
    height: params.spoilboardDepth + (setup.stock?.height ?? 0),
  }
}

const label = (index: number, point: DowelPoint) =>
  `Hole ${index + 1} (X ${mm(point.x)}, Y ${mm(point.y)})`

/** Why the cutter cannot make the holes; null when it can. */
function cutterIssue(
  tool: Tool | undefined,
  params: DowelHolesParams,
  pins: DowelPins,
  depth: number
): string | null {
  if (!tool) return "Assign a library cutter to its tool number."
  const diameter = tool.diameter
  if (diameter === null || !(diameter > 0))
    return "Enter the cutter's diameter in the library."
  if (diameter < pins.minCutterDiameter)
    return `Use a cutter of at least ${mm(pins.minCutterDiameter)} mm: a ${mm(diameter)} mm cutter packs chips and snaps this deep.`
  if (diameter > params.holeDiameter + 1e-6)
    return `The ${mm(diameter)} mm cutter is wider than the ${mm(params.holeDiameter)} mm hole.`
  const kind = toolKindKey(tool.kind)
  if (diameter < params.holeDiameter - 1e-6 && kind === "drill")
    return "A drill cannot open a hole wider than itself. Use an end mill."
  const flutes = tool.geometry.fluteLength
  if (flutes !== null && flutes > 0 && flutes < depth)
    return `The holes are ${mm(depth)} mm deep, past the cutter's ${mm(flutes)} mm cutting length.`
  return null
}

/**
 * What stops a dowel hole operation from cutting on its plate with `tool`, its library cutter;
 * null when nothing does. The holes go through the stock and `spoilboardDepth` into the
 * spoilboard under it, which must leave the machine's floor (`DowelPins.spoilboardFloor`) under
 * every hole.
 */
export function dowelHolesIssue(
  params: DowelHolesParams,
  plate: Plate,
  kit: FixtureKit,
  tool: Tool | undefined
): DowelHolesIssue | null {
  const pins = kit.dowelPins
  if (!pins) return { message: `The ${kit.name} has no locating dowel pins.` }
  const { setup } = plate
  const height = stockWorkZ(setup)
  if (!height)
    return { message: "Set the plate's stock: the holes go through it." }
  if (!params.points.length) return { message: "Add the holes' positions." }
  // Pins already standing are where they are: nothing is cut for them.
  if (params.installed) return null
  const depth = height.top - height.bottom + params.spoilboardDepth
  if (params.holeDiameter < pins.minCutterDiameter)
    return {
      message: `A ${mm(params.holeDiameter)} mm hole is narrower than the ${mm(pins.minCutterDiameter)} mm cutter it takes to cut this deep without snapping: use pins of at least ${mm(pins.minCutterDiameter)} mm.`,
    }
  const cutter = cutterIssue(tool, params, pins, depth)
  if (cutter) return { message: cutter, tool: true }
  const radius = params.holeDiameter / 2
  for (const [index, point] of params.points.entries()) {
    const places = [holePlace(setup, point, params)]
    const stock = offStock(setup, point, radius)
    if (stock)
      return {
        message: `${label(index, point)} is off the stock, which is ${stock} mm from the work origin. Check the stock's size and where it lies.`,
        places,
      }
    const other = params.points.findIndex(
      (item, at) =>
        at > index &&
        Math.hypot(item.x - point.x, item.y - point.y) < params.holeDiameter
    )
    if (other >= 0)
      return {
        message: `${label(index, point)} overlaps hole ${other + 1}.`,
        places,
      }
    const thickness = spoilboardThickness(setup, pins, onBed(setup, point))
    if (thickness <= 0)
      return {
        message: `${label(index, point)} has no spoilboard under the stock to cut into. Put the stock on a wasteboard or MDF bed.`,
        places,
      }
    const most = thickness - pins.spoilboardFloor
    if (params.spoilboardDepth > most + 1e-6)
      return {
        message: `${label(index, point)} goes ${mm(params.spoilboardDepth)} mm into a ${mm(thickness)} mm spoilboard: leave at least ${mm(pins.spoilboardFloor)} mm under it, at most ${mm(Math.max(0, most))} mm deep.`,
        places,
      }
    const [x, y] = onBed(setup, point)
    const [ax, ay] = kit.workAreaOrigin
    if (
      x - radius < ax ||
      y - radius < ay ||
      x + radius > ax + kit.workArea[0] ||
      y + radius > ay + kit.workArea[1]
    )
      return {
        message: `${label(index, point)} is outside the ${kit.name}'s work area.`,
        places,
      }
  }
  if (params.mirrorAxis !== null) {
    const index = unmirroredHole(params.points, params.mirrorAxis)
    if (index !== null) {
      const point = params.points[index]
      const partner = mirrored(point, params.mirrorAxis)
      return {
        message: `${label(index, point)} has no partner across the flip axis X ${mm(params.mirrorAxis)}: add one at X ${mm(partner.x)}, Y ${mm(partner.y)}, or put it on the axis.`,
        places: [holePlace(setup, point, params)],
      }
    }
  }
  const range = kit.spindleRange
  if (range && (params.rpm < range.min || params.rpm > range.max))
    return {
      message: `Spindle RPM must be ${range.min}–${range.max} for the ${kit.name}.`,
    }
  return null
}

/**
 * The holes' NC in work coordinates, with a cutter of `cutter` mm in tool `tool`, through the
 * stock from `top` to `bottom` (work Z) and into the spoilboard. Each hole is plunged at its
 * centre in pecks, retracting above the stock after each and going back down at the feed, then
 * opened out going round it in straight moves, `turnDepth` lower each turn, and once more round
 * at its bottom.
 */
export function dowelHolesNc(
  params: DowelHolesParams,
  tool: number,
  cutter: number,
  { top, bottom }: { readonly top: number; readonly bottom: number },
  approach: readonly string[] = []
): string {
  const p = DowelHolesParamsSchema.parse(params)
  const floor = bottom - p.spoilboardDepth
  const safe = top + p.clearance
  const retract = top + PECK_RETRACT
  const radius = Math.max(0, (p.holeDiameter - cutter) / 2)
  const lines = [
    "(Spinnvill dowel holes - check the stock's size and the holes on it before Run)",
    "G21 G90 G17 G94",
    `T${tool} M6`,
    ...approach,
    `S${p.rpm} M3`,
    `G0 Z${n(safe)}`,
  ]
  for (const [index, { x, y }] of p.points.entries()) {
    lines.push(
      `(Hole ${index + 1}: X${n(x)} Y${n(y)}, ${mm(p.holeDiameter)} mm to Z${n(floor)})`,
      `G0 X${n(x)} Y${n(y)}`,
      `G0 Z${n(retract)}`
    )
    let reached = top
    while (reached > floor + 1e-9) {
      const next = Math.max(floor, reached - p.peck)
      if (reached < top) lines.push(`G1 Z${n(reached)} F${n(p.feed)}`)
      lines.push(`G1 Z${n(next)} F${n(p.plunge)}`, `G0 Z${n(retract)}`)
      reached = next
    }
    if (radius > 0.0005) {
      const turns = Math.max(1, Math.ceil((top - floor) / p.turnDepth))
      const steps = turns * SEGMENTS_PER_TURN
      const at = (step: number) => {
        const angle = (2 * Math.PI * step) / SEGMENTS_PER_TURN
        return [x + radius * Math.cos(angle), y + radius * Math.sin(angle)]
      }
      lines.push(
        `G1 X${n(x + radius)} Y${n(y)} F${n(p.feed)}`,
        `G1 Z${n(top)} F${n(p.plunge)}`
      )
      for (let step = 1; step <= steps; step++) {
        const [px, py] = at(step)
        const pz = top - ((top - floor) * step) / steps
        lines.push(`G1 X${n(px)} Y${n(py)} Z${n(pz)} F${n(p.feed)}`)
      }
      for (let step = 1; step <= SEGMENTS_PER_TURN; step++) {
        const [px, py] = at(step)
        lines.push(`G1 X${n(px)} Y${n(py)} Z${n(floor)}`)
      }
      lines.push(`G1 X${n(x)} Y${n(y)}`)
    }
    lines.push(`G0 Z${n(safe)}`)
  }
  lines.push("M5", "M30")
  return lines.join("\n")
}
