import type { Place } from "../diagnostics"
import type { FixtureKit } from "../fixtures/fixture-kit"
import { dowelPinDiameter, stockWorkZ } from "../operations/dowel-holes"
import type { Operation } from "../operations/operation"
import type { Plate } from "../plate/plate"
import type { Tool } from "../tools/tool"
import type { NcLine } from "./nc-unit"

/**
 * A locating pin standing in a hole a Dowel holes operation cut, for the operations after it:
 * where it is in work X and Y, and the zone around it a tool keeps out of below `top`.
 */
export type PinZone = {
  /** The Dowel holes operation that cut its hole, and the hole's number in it (1-based). */
  readonly operationId: string
  readonly hole: number
  readonly x: number
  readonly y: number
  readonly pinRadius: number
  /** How far from the pin the tool's edge keeps, mm. */
  readonly margin: number
  /** The pin's top, work Z. */
  readonly pinTop: number
  /** How low a move over the zone may go, work Z: the pin's top and the machine's clearance. */
  readonly top: number
  /** The stock's top, work Z, where the pin comes out of it. */
  readonly stockTop: number
  /** The stock's bottom, work Z, below which the pin goes into the spoilboard. */
  readonly stockBottom: number
}

/** A move of an operation that goes into a pin's zone below its top, which lifting cannot fix. */
export type KeepOutCrossing = {
  readonly operationId: string
  /** 1-based line of the operation's resolved NC. */
  readonly line: number
  readonly zone: PinZone
  /** A cutting move (or a laser's), rather than a rapid that could not be lifted. */
  readonly cutting: boolean
}

/**
 * The Dowel pins on a plate: the pins of one Dowel holes operation, at its holes, with its pin
 * diameter and height. They stand once its holes are cut and the pins put in, for the operations
 * after it; or, when it says they are already installed, from the plate's first operation on.
 * The plate tree lists them under Fixtures and the 3D view draws them; they are not a fixture
 * instance of their own, but follow the operation: removing or suppressing it removes them.
 */
export type PinSet = {
  readonly operationId: string
  /** They stand from the plate's first operation, rather than after their operation. */
  readonly installed: boolean
  /** How deep they go below the stock's bottom, into the spoilboard, mm. */
  readonly depth: number
  readonly zones: readonly PinZone[]
}

/** How the plate tree and the 3D view name a Dowel holes operation's pins among the fixtures. */
export const dowelPinsId = (operationId: string) => `dowel-pins:${operationId}`

/** The plate's Dowel pins (`PinSet`), in its order. None without stock or a machine without pins. */
export function standingPins(plate: Plate, kit: FixtureKit): PinSet[] {
  const pins = kit.dowelPins
  const z = stockWorkZ(plate.setup)
  if (!pins || !z) return []
  return plate.operations.flatMap((operation): PinSet[] => {
    const { source } = operation
    if (source.kind !== "dowel-holes" || !source.params.points.length) return []
    const { params } = source
    const pinTop = z.top + (params.pinHeight ?? pins.pinHeight)
    return [
      {
        operationId: operation.id,
        installed: params.installed === true,
        depth: params.spoilboardDepth,
        zones: params.points.map(({ x, y }, index): PinZone => ({
          operationId: operation.id,
          hole: index + 1,
          x,
          y,
          pinRadius: dowelPinDiameter(params, pins) / 2,
          margin: params.keepOutMargin ?? pins.keepOutMargin,
          pinTop,
          top: pinTop + pins.keepOutClearance,
          stockTop: z.top,
          stockBottom: z.bottom,
        })),
      },
    ]
  })
}

/**
 * The pins standing for each operation of a plate as it machines, by operation id: the Dowel
 * pins already installed, and those whose holes a Dowel holes operation before it cut.
 */
export function pinZones(
  plate: Plate,
  kit: FixtureKit
): ReadonlyMap<string, readonly PinZone[]> {
  const sets = standingPins(plate, kit)
  const order = new Map(plate.operations.map(({ id }, index) => [id, index]))
  return new Map(
    plate.operations.map((operation, index) => [
      operation.id,
      sets
        .filter(
          (set) =>
            set.operationId !== operation.id &&
            (set.installed || (order.get(set.operationId) ?? index) < index)
        )
        .flatMap(({ zones }) => zones),
    ])
  )
}

/**
 * Whether the pins of a Dowel holes operation are put in during the plate's program: it cuts
 * holes, and an operation follows it, before which the program stops for them.
 */
export const installsPins = (operation: Operation) =>
  operation.source.kind === "dowel-holes" &&
  !operation.source.params.installed &&
  operation.source.params.points.length > 0

/** A pin's zone as the 3D view marks it: from the stock's top to the pin's, on the bed. */
export function pinPlace(plate: Plate, zone: PinZone): Place {
  const [ox, oy, oz] = plate.setup.workOrigin
  return {
    kind: "cylinder",
    center: [ox + zone.x, oy + zone.y, oz + zone.stockTop],
    radius: zone.pinRadius + zone.margin,
    height: zone.pinTop - zone.stockTop,
  }
}

type Point = readonly [x: number, y: number, z: number]

/** One move of an operation's NC, as the check reads it. */
type Move = {
  readonly index: number
  readonly motion: number
  /** Where it starts; null X and Y where they are unknown, after a block the machine runs. */
  readonly from: readonly [x: number | null, y: number | null, z: number]
  readonly to: Point
  /** An arc's centre in X and Y, and whether it goes clockwise. */
  readonly arc: {
    readonly cx: number
    readonly cy: number
    readonly cw: boolean
  } | null
  /** The line that set the Z it moves at, which a lift raises; null for a start not on a line. */
  readonly zLine: number | null
  /** The tool's radius, mm. */
  readonly radius: number
}

const PLANE_MOTION = new Set([0, 1, 2, 3])
/** The G codes the check follows; any other block is the machine's, which may move anywhere. */
const FOLLOWED = new Set([0, 1, 2, 3, 17, 18, 19, 21, 54, 90, 94])

/**
 * An operation's moves in work coordinates, with Z raised where `raises` says, as far as they can
 * be followed: in millimetres and absolute; a block the machine runs itself (a tool change, its
 * probing, a move in machine coordinates) ends with the tool up, wherever it is.
 */
function movesOf(
  lines: readonly NcLine[],
  raises: ReadonlyMap<number, number>,
  radiusOf: (tool: number | null) => number
): Move[] {
  const moves: Move[] = []
  let x: number | null = null
  let y: number | null = null
  let z = Number.POSITIVE_INFINITY
  let zLine: number | null = null
  let motion: number | null = null
  let plane = 17
  let selected: number | null = null
  let active: number | null = null
  for (const [index, { words }] of lines.entries()) {
    if (!words.length) continue
    const value = (letter: string) =>
      words.find((word) => word.letter === letter)?.value
    const gCodes = words.filter(({ letter }) => letter === "G")
    if (gCodes.some(({ value: code }) => code === 20 || code === 91)) break
    const tool = value("T")
    if (tool !== undefined) selected = tool
    const changes = words.some(
      ({ letter, value: code }) => letter === "M" && code === 6
    )
    if (changes || gCodes.some(({ value: code }) => !FOLLOWED.has(code))) {
      if (changes) active = selected
      x = null
      y = null
      z = Number.POSITIVE_INFINITY
      zLine = null
      continue
    }
    for (const { value: code } of gCodes) {
      if (PLANE_MOTION.has(code)) motion = code
      if (code >= 17 && code <= 19) plane = code
    }
    const nx = value("X")
    const ny = value("Y")
    let nz = value("Z")
    if (nx === undefined && ny === undefined && nz === undefined) continue
    if (motion === null) continue
    if (nz !== undefined) {
      nz = raises.get(index) ?? nz
      zLine = index
    }
    const to: Point = [nx ?? x ?? 0, ny ?? y ?? 0, nz ?? z]
    const i = value("I")
    const j = value("J")
    const arc =
      (motion === 2 || motion === 3) &&
      plane === 17 &&
      x !== null &&
      y !== null &&
      i !== undefined &&
      j !== undefined
        ? { cx: x + i, cy: y + j, cw: motion === 2 }
        : null
    moves.push({
      index,
      motion,
      from: [x, y, z],
      to,
      arc,
      zLine,
      radius: radiusOf(active),
    })
    x = to[0]
    y = to[1]
    z = to[2]
  }
  return moves
}

/** Points along a move, close enough together to find a pin a few millimetres wide. */
function pointsOf(move: Move): Point[] {
  const [fx, fy, fz] = move.from
  if (fx === null || fy === null) return [move.to]
  const [tx, ty, tz] = move.to
  if (!move.arc) {
    const length = Math.hypot(tx - fx, ty - fy)
    const steps = Math.max(1, Math.min(2000, Math.ceil(length / 0.25)))
    return Array.from({ length: steps + 1 }, (_, step) => {
      const t = step / steps
      return [fx + (tx - fx) * t, fy + (ty - fy) * t, fz + (tz - fz) * t]
    })
  }
  const { cx, cy, cw } = move.arc
  const radius = Math.hypot(fx - cx, fy - cy)
  const start = Math.atan2(fy - cy, fx - cx)
  let sweep = Math.atan2(ty - cy, tx - cx) - start
  if (cw && sweep >= 0) sweep -= 2 * Math.PI
  if (!cw && sweep <= 0) sweep += 2 * Math.PI
  const steps = Math.max(
    8,
    Math.min(2000, Math.ceil((Math.abs(sweep) * radius) / 0.25))
  )
  return Array.from({ length: steps + 1 }, (_, step) => {
    const t = step / steps
    const angle = start + sweep * t
    return [
      cx + radius * Math.cos(angle),
      cy + radius * Math.sin(angle),
      fz + (tz - fz) * t,
    ]
  })
}

/** The first pin zone a move goes into below its top; null when it keeps out of them all. */
function zoneHit(move: Move, zones: readonly PinZone[]): PinZone | null {
  const low = Math.min(move.from[2], move.to[2])
  const [fx, fy] = move.from
  const [tx, ty] = move.to
  // The square round the move: its ends, or an arc's whole circle.
  const span = move.arc ? Math.hypot(tx - move.arc.cx, ty - move.arc.cy) : 0
  const xs = move.arc
    ? [move.arc.cx - span, move.arc.cx + span]
    : [fx ?? tx, tx]
  const ys = move.arc
    ? [move.arc.cy - span, move.arc.cy + span]
    : [fy ?? ty, ty]
  const near = zones.filter((zone) => {
    const reach = zone.pinRadius + zone.margin + move.radius
    return (
      low < zone.top - 1e-6 &&
      zone.x + reach > Math.min(...xs) &&
      zone.x - reach < Math.max(...xs) &&
      zone.y + reach > Math.min(...ys) &&
      zone.y - reach < Math.max(...ys)
    )
  })
  if (!near.length) return null
  const points = pointsOf(move)
  return (
    near.find((zone) => {
      const reach = zone.pinRadius + zone.margin + move.radius
      return points.some(
        ([px, py, pz]) =>
          pz < zone.top - 1e-6 && Math.hypot(px - zone.x, py - zone.y) < reach
      )
    }) ?? null
  )
}

/**
 * How an operation's NC keeps clear of the pins standing for it (`pinZones`). A move through a
 * pin's zone below its top that only travels, at a height above the stock set by a line of its
 * own, is lifted: that line's Z is raised to the zone's top (`raises`, by line index), and the
 * travel goes over the pin. A cut there, a laser's move, or travel that cannot be lifted so is a
 * crossing, which the operation's design rule reports. Lines keep their numbers.
 */
export function keepOutOf(
  operation: Operation,
  lines: readonly NcLine[],
  zones: readonly PinZone[],
  {
    laser,
    radiusOf,
  }: { laser: boolean; radiusOf: (tool: number | null) => number }
): { raises: Map<number, number>; crossings: KeepOutCrossing[] } {
  const raises = new Map<number, number>()
  const crossings: KeepOutCrossing[] = []
  if (!zones.length) return { raises, crossings }
  const stockTop = Math.min(...zones.map((zone) => zone.stockTop))
  const zOf = new Map<number, number>()
  const moves = movesOf(lines, raises, radiusOf)
  for (const move of moves)
    if (move.zLine === move.index) zOf.set(move.index, move.to[2])
  // Lines whose Z height carries a cut, a laser's move or a move into the stock: never raised.
  const held = new Set<number>()
  for (const move of moves) {
    if (move.zLine === null) continue
    const air = !laser && Math.min(move.from[2], move.to[2]) >= stockTop - 1e-6
    if (move.motion !== 0 && !air) held.add(move.zLine)
  }
  for (const move of moves) {
    const zone = zoneHit(move, zones)
    if (!zone) continue
    const line = move.zLine
    const liftable =
      line !== null &&
      line !== move.index &&
      !held.has(line) &&
      (zOf.get(line) ?? -Infinity) >= stockTop - 1e-6
    if (liftable)
      raises.set(line, Math.max(raises.get(line) ?? -Infinity, zone.top))
  }
  // What still goes into a zone with the lifts made: those the lifts did not fix.
  const lifted = movesOf(lines, raises, radiusOf)
  const reported = new Set<number>()
  for (const move of lifted) {
    const zone = zoneHit(move, zones)
    if (!zone || reported.has(move.index)) continue
    reported.add(move.index)
    crossings.push({
      operationId: operation.id,
      line: move.index + 1,
      zone,
      cutting: move.motion !== 0,
    })
  }
  return { raises, crossings }
}

/** A tool's radius by its number in the plate's table: 0 for a tool the library does not know. */
export function tableRadius(
  plate: Plate,
  tools: readonly Tool[]
): (number: number | null) => number {
  return (number) => {
    const entry = plate.tools.find((item) => item.number === number)
    const tool = tools.find((item) => item.id === entry?.toolId)
    return (tool?.diameter ?? 0) / 2
  }
}
