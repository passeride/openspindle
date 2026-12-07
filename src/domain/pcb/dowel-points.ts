import { parseGCode } from "../nc/gcode"
import type { GCodeSegment } from "../nc/gcode"
import type { DowelPoint } from "../operations/dowel-holes"
import { mirrored } from "../operations/dowel-holes"
import type { Plate } from "../plate/plate"
import { fail, ok } from "../primitives"
import type { Result } from "../primitives"
import { formatMillimetres } from "../geometry/millimetres"
import { parameters } from "./manifest.mjs"
import { operationRole } from "./operation-settings"

/** How finely the board is searched, mm. */
const STEP = 0.5

/** What a suggestion keeps clear, mm, from the hole's edge. */
export type DowelClearances = {
  readonly holeDiameter: number
  /** From the copper, holes and mask openings the plate's PCB operations cut. */
  readonly features: number
  /** From the board outline's toolpath. */
  readonly outline: number
  /** The X the board flips about, which the holes are made symmetric about; null for none. */
  readonly mirrorAxis: number | null
}

/** The cutting moves of a program: feed moves, which follow the board's features. */
const cuts = (nc: string): GCodeSegment[] =>
  parseGCode(nc).segments.filter((segment) => !segment.rapid)

/** A grid over the board, a cell per `STEP`, padded so its edge is outside the outline. */
class Grid {
  readonly columns: number
  readonly rows: number
  constructor(
    readonly minX: number,
    readonly minY: number,
    maxX: number,
    maxY: number
  ) {
    this.columns = Math.ceil((maxX - minX) / STEP) + 1
    this.rows = Math.ceil((maxY - minY) / STEP) + 1
  }
  x = (column: number) => this.minX + column * STEP
  y = (row: number) => this.minY + row * STEP
  /** The cell a point is in; -1 off the grid. */
  cell(x: number, y: number) {
    const column = Math.round((x - this.minX) / STEP)
    const row = Math.round((y - this.minY) / STEP)
    if (column < 0 || row < 0 || column >= this.columns || row >= this.rows)
      return -1
    return row * this.columns + column
  }
  /** Marks every cell within `radius` of the segments' moves. */
  stamp(marks: Uint8Array, segments: readonly GCodeSegment[], radius: number) {
    const reach = Math.ceil(radius / STEP)
    for (const { start, end } of segments) {
      const length = Math.hypot(end[0] - start[0], end[1] - start[1])
      const samples = Math.max(1, Math.ceil(length / (STEP / 2)))
      for (let sample = 0; sample <= samples; sample++) {
        const t = sample / samples
        const x = start[0] + (end[0] - start[0]) * t
        const y = start[1] + (end[1] - start[1]) * t
        const column = Math.round((x - this.minX) / STEP)
        const row = Math.round((y - this.minY) / STEP)
        for (let dy = -reach; dy <= reach; dy++)
          for (let dx = -reach; dx <= reach; dx++) {
            const c = column + dx
            const r = row + dy
            if (c < 0 || r < 0 || c >= this.columns || r >= this.rows) continue
            if (Math.hypot(this.x(c) - x, this.y(r) - y) <= radius)
              marks[r * this.columns + c] = 1
          }
      }
    }
  }
}

/** Cells reachable from the grid's edge without crossing `walls`: outside the outline. */
function outside(grid: Grid, walls: Uint8Array): Uint8Array {
  const seen = new Uint8Array(walls.length)
  const queue: number[] = []
  const visit = (index: number) => {
    if (seen[index] || walls[index]) return
    seen[index] = 1
    queue.push(index)
  }
  for (let column = 0; column < grid.columns; column++) {
    visit(column)
    visit((grid.rows - 1) * grid.columns + column)
  }
  for (let row = 0; row < grid.rows; row++) {
    visit(row * grid.columns)
    visit(row * grid.columns + grid.columns - 1)
  }
  // The queue grows as it is walked: the iterator reaches what is pushed.
  for (const index of queue) {
    const column = index % grid.columns
    if (column > 0) visit(index - 1)
    if (column < grid.columns - 1) visit(index + 1)
    if (index >= grid.columns) visit(index - grid.columns)
    if (index + grid.columns < walls.length) visit(index + grid.columns)
  }
  return seen
}

type XY = readonly [number, number]

/** The convex hull of points (Andrew's monotone chain). */
function hull(points: readonly XY[]): XY[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  if (sorted.length < 3) return sorted
  const cross = (o: XY, a: XY, b: XY) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const half = (list: readonly XY[]) => {
    const chain: XY[] = []
    for (const point of list) {
      while (
        chain.length >= 2 &&
        cross(chain[chain.length - 2], chain[chain.length - 1], point) <= 0
      )
        chain.pop()
      chain.push(point)
    }
    chain.pop()
    return chain
  }
  return [...half(sorted), ...half([...sorted].reverse())]
}

/** The two points farthest apart. */
function farthest(points: readonly XY[]): [XY, XY] | null {
  const corners = hull(points)
  let best: [XY, XY] | null = null
  let distance = -1
  for (let i = 0; i < corners.length; i++)
    for (let j = i + 1; j < corners.length; j++) {
      const d = Math.hypot(
        corners[i][0] - corners[j][0],
        corners[i][1] - corners[j][1]
      )
      if (d > distance) {
        distance = d
        best = [corners[i], corners[j]]
      }
    }
  return best
}

const round = (value: number) => Number(value.toFixed(3)) + 0
const point = ([x, y]: XY): DowelPoint => ({ x: round(x), y: round(y) })

/** Two far-apart symmetric holes: on the flip axis, or a pair mirrored across it. */
function mirroredPair(
  grid: Grid,
  free: (x: number, y: number) => boolean,
  axis: number
): [DowelPoint, DowelPoint] | null {
  let onAxis: [number, number] | null = null
  for (let row = 0; row < grid.rows; row++) {
    const y = grid.y(row)
    if (!free(axis, y)) continue
    onAxis = onAxis ? [onAxis[0], y] : [y, y]
  }
  let across: XY | null = null
  for (let row = 0; row < grid.rows; row++)
    for (let column = 0; column < grid.columns; column++) {
      const x = grid.x(column)
      const y = grid.y(row)
      if (x <= axis || !free(x, y)) continue
      const partner = mirrored({ x, y }, axis)
      if (!free(partner.x, partner.y)) continue
      if (!across || x - axis > across[0] - axis) across = [x, y]
    }
  const axisSpan = onAxis ? onAxis[1] - onAxis[0] : -1
  const acrossSpan = across ? 2 * (across[0] - axis) : -1
  if (across && acrossSpan >= axisSpan) {
    const first = point(across)
    const partner = mirrored(first, axis)
    return [first, point([partner.x, partner.y])]
  }
  if (onAxis && axisSpan > 0)
    return [point([axis, onAxis[0]]), point([axis, onAxis[1]])]
  return null
}

/**
 * The X the plate's PCB is flipped about for its back: the back-side flip axis of its first
 * operation that mirrors (Back, Back mask, or drilling or the outline from the back); null when
 * none does.
 */
export function pcbFlipAxis(plate: Plate): number | null {
  const fallback = parameters.find(({ id }) => id === "mirrorAxis")
  for (const { source } of plate.operations) {
    if (source.kind !== "pcb") continue
    const { data } = source
    const values = { ...data.generatedValues, ...data.values }
    const role = operationRole(data.file)
    const flips =
      role === "back" ||
      role === "back-mask" ||
      (role === "drill" && values.drillSide === "back") ||
      (role === "outline" && values.cutSide === "back")
    if (!flips) continue
    const axis = Number(values.mirrorAxis)
    if (typeof values.mirrorAxis === "string" && Number.isFinite(axis))
      return axis
    return typeof fallback?.default === "number" ? fallback.default : 0
  }
  return null
}

/**
 * Two holes for dowel pins inside a PCB, as far apart as it allows, so the pins travel with the
 * board once its outline is cut: where they clear every feature the plate's PCB operations cut
 * (copper, holes, mask openings) by `features`, lie `outline` inside the board outline's
 * toolpath and on the stock, and, with a flip axis, are symmetric about it. Read from the
 * operations' generated programs, in work coordinates.
 */
export function suggestDowelPoints(
  plate: Plate,
  clearances: DowelClearances
): Result<[DowelPoint, DowelPoint], string> {
  const outlines: GCodeSegment[] = []
  const features: GCodeSegment[] = []
  for (const operation of plate.operations) {
    const { source } = operation
    if (source.kind !== "pcb" || source.nc === null || operation.suppressed)
      continue
    const moves = cuts(source.nc)
    if (operationRole(source.data.file) === "outline") outlines.push(...moves)
    else features.push(...moves)
  }
  if (!outlines.length)
    return fail(
      "Add and generate the board's Outline operation: the holes go inside it."
    )
  const min = [Infinity, Infinity]
  const max = [-Infinity, -Infinity]
  for (const { start, end } of outlines)
    for (const axis of [0, 1]) {
      min[axis] = Math.min(min[axis], start[axis], end[axis])
      max[axis] = Math.max(max[axis], start[axis], end[axis])
    }
  const pad = 2 * STEP
  const grid = new Grid(min[0] - pad, min[1] - pad, max[0] + pad, max[1] + pad)
  const radius = clearances.holeDiameter / 2
  const walls = new Uint8Array(grid.columns * grid.rows)
  grid.stamp(walls, outlines, Math.max(STEP, clearances.outline + radius))
  const blocked = new Uint8Array(walls.length)
  grid.stamp(blocked, features, clearances.features + radius)
  const beyond = outside(grid, walls)
  const { stock, stockAnchor, workOrigin } = plate.setup
  const onStock = (x: number, y: number) => {
    if (!stock) return true
    const minX = stockAnchor[0] - workOrigin[0]
    const minY = stockAnchor[1] - workOrigin[1]
    return (
      x - radius >= minX &&
      y - radius >= minY &&
      x + radius <= minX + stock.width &&
      y + radius <= minY + stock.depth
    )
  }
  const free = (x: number, y: number) => {
    const index = grid.cell(x, y)
    return (
      index >= 0 &&
      !walls[index] &&
      !beyond[index] &&
      !blocked[index] &&
      onStock(x, y)
    )
  }
  const none = `No place inside the board is ${formatMillimetres(clearances.features)} mm from its features and ${formatMillimetres(clearances.outline)} mm inside its outline${clearances.mirrorAxis === null ? "" : `, symmetric about X ${formatMillimetres(clearances.mirrorAxis)}`}.`
  if (clearances.mirrorAxis !== null) {
    const pair = mirroredPair(grid, free, clearances.mirrorAxis)
    return pair ? ok(pair) : fail(none)
  }
  const candidates: XY[] = []
  for (let row = 0; row < grid.rows; row++)
    for (let column = 0; column < grid.columns; column++)
      if (free(grid.x(column), grid.y(row)))
        candidates.push([grid.x(column), grid.y(row)])
  const pair = candidates.length >= 2 ? farthest(candidates) : null
  if (!pair) return fail(none)
  return ok([point(pair[0]), point(pair[1])])
}
