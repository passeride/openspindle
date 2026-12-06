/**
 * Probing placements that follow the stock: an anchored start keeps its offset from a stored
 * anchor, so when the stock moves on the bed (or the anchors change under a stock kept in bed
 * coordinates), what probed the stock would be left behind. These move with it.
 */

import type { BedAnchor } from "../anchors/stored-anchors"
import type { XY } from "../geometry/frame"
import { EPSILON, roundMillimetres } from "../geometry/millimetres"
import { contains, rectAt } from "../geometry/rect"
import type { Rect } from "../geometry/rect"
import { revise } from "../operations/operation"
import type { Operation, ProbingSource } from "../operations/operation"
import type { Plate, PlateSetup } from "../plate/plate"
import { placementAnchors } from "./placement"
import type { AnchorPlacement } from "./placement"

/** A probing source with an anchored start, which can follow the stock. */
type Placed = Exclude<ProbingSource, { task: "outline" }>

/**
 * Whether a probing source probes the workpiece where it starts: a grid, a touch-off, or a
 * 3D probing that finds an origin. Calibrations probe a reference on the bed instead.
 */
function placedSource(operation: Operation): Placed | null {
  const { source } = operation
  if (source.kind !== "probing" || source.task === "outline") return null
  if (
    source.task === "origin" &&
    (source.anchorCalibration || source.diameterCalibration)
  )
    return null
  return source
}

/** The two rectangles share some area or an edge. */
const touches = (a: Rect<"bed">, b: Rect<"bed">) =>
  a.min[0] <= b.max[0] + EPSILON &&
  b.min[0] <= a.max[0] + EPSILON &&
  a.min[1] <= b.max[1] + EPSILON &&
  b.min[1] <= a.max[1] + EPSILON

/** Whether what a source probes from `start` on the bed is on the stock's footprint. */
function probesStock(source: Placed, start: XY<"bed">, stock: Rect<"bed">) {
  if (source.task === "grid")
    return touches(rectAt(start, source.params.size), stock)
  return contains(stock, start)
}

/** The stock's footprint on the bed; null without stock. */
function stockRect(setup: PlateSetup): Rect<"bed"> | null {
  const { stock, stockAnchor } = setup
  if (!stock) return null
  return rectAt<"bed">(
    [stockAnchor[0], stockAnchor[1]],
    [stock.width, stock.depth]
  )
}

const anchorAt = (anchors: readonly BedAnchor[], id: string) =>
  anchors.find((anchor) => anchor.id === id)?.position

/**
 * The plate's probing operations after its setup changed from `before`: an anchored start that
 * probed the stock as it was (a touch point on it, a grid over any of it, a 3D probing starting
 * over it) moves as the stock moved, its height on the bed too, and is kept relative to the same
 * anchor as it is now. Starts off the stock, at the probe position, at an anchor the plate no
 * longer has, and calibrations stay as they are. The plate is returned unchanged when nothing
 * moves.
 */
export function withProbingOnStock(before: PlateSetup, plate: Plate): Plate {
  const after = plate.setup
  const was = stockRect(before)
  if (!was || !after.stock) return plate
  const previous = placementAnchors(before)
  const current = placementAnchors(after)
  const delta = [0, 1, 2].map(
    (axis) => after.stockAnchor[axis] - before.stockAnchor[axis]
  )
  const operations = plate.operations.map((operation) => {
    const source = placedSource(operation)
    const placement = source?.params.placement
    if (!source || placement?.kind !== "anchor") return operation
    const from = anchorAt(previous, placement.anchorId)
    const to = anchorAt(current, placement.anchorId)
    if (!from || !to) return operation
    const start: XY<"bed"> = [
      from[0] + placement.offset[0],
      from[1] + placement.offset[1],
    ]
    if (!probesStock(source, start, was)) return operation
    const offset: AnchorPlacement["offset"] = [
      roundMillimetres(start[0] + delta[0] - to[0]),
      roundMillimetres(start[1] + delta[1] - to[1]),
    ]
    const height =
      placement.height === undefined
        ? undefined
        : roundMillimetres(placement.height + delta[2])
    if (
      Math.abs(offset[0] - placement.offset[0]) <= EPSILON &&
      Math.abs(offset[1] - placement.offset[1]) <= EPSILON &&
      height === placement.height
    )
      return operation
    const next: AnchorPlacement = {
      ...placement,
      offset,
      ...(height !== undefined && { height }),
    }
    // The task's own parameters, with the start moved: the union does not narrow on spread.
    const moved: ProbingSource = {
      ...source,
      params: { ...source.params, placement: next },
    } as ProbingSource
    return revise(operation, { source: moved })
  })
  const unchanged = operations.every(
    (operation, index) => operation === plate.operations[index]
  )
  return unchanged ? plate : { ...plate, operations }
}
