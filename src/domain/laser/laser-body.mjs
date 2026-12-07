/*
 * Laser moves, machine-neutral: regions traced round their edges and filled with parallel lines,
 * or rastered together with scan lines that burn only inside them,
 * as G0 travel and G1 burns. Each burn is one whole `G1 X Y S F` line, S the share of full power
 * (0 to 1), so a line the machine loses or repeats costs that line alone. The machine's laser
 * mode wraps them (`laserProgram`): its kit says how it enters it and what S is there. The PCB
 * converter (electron/main/pcb) and the laser test grid share this module.
 */

/** A coordinate to the micrometre, without trailing zeros or "-0". */
export const number = (value) =>
  String(Number((Math.abs(value) < 5e-4 ? 0 : value).toFixed(3)))

const close = (a, b) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
const swap = ({ x, y }) => ({ x: y, y: x })

/** Where the closed paths cross the line at `y`, left to right (even-odd). */
function crossings(paths, y) {
  const xs = []
  for (const path of paths)
    for (let index = 0; index < path.length; index++) {
      const a = path[index]
      const b = path[(index + 1) % path.length]
      // Half-open, so a vertex on the line counts once.
      if (a.y <= y === b.y <= y) continue
      xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y))
    }
  return xs.sort((a, b) => a - b)
}

/**
 * The lines that fill closed paths (an outer path and the holes in it), `spacing` apart and
 * centred across them, along X, or along Y when `vertical`; each line's spans inside, back and
 * forth from line to line. A region narrower than the spacing gets one line along its middle.
 */
export function hatch(paths, spacing, vertical = false) {
  const turned = vertical ? paths.map((path) => path.map(swap)) : paths
  const ys = turned.flat().map((point) => point.y)
  if (!ys.length) return []
  const low = Math.min(...ys)
  const span = Math.max(...ys) - low
  // Inside the edge, which the trace round it burns: centred, the edge lines half a spacing in.
  const count = Math.max(1, Math.floor(span / spacing))
  const first = low + (span - (count - 1) * spacing) / 2
  const lines = []
  for (let line = 0; line < count; line++) {
    const y = first + line * spacing
    const xs = crossings(turned, y)
    const spans = []
    for (let index = 0; index + 1 < xs.length; index += 2)
      if (xs[index + 1] - xs[index] > 1e-6)
        spans.push([
          { x: xs[index], y },
          { x: xs[index + 1], y },
        ])
    if (!spans.length) continue
    // Back and forth: every other line runs the other way.
    const forward = lines.length % 2 === 0
    lines.push(
      forward ? spans : spans.reverse().map(([start, end]) => [end, start])
    )
  }
  const segments = lines.flat()
  return vertical
    ? segments.map(([start, end]) => [swap(start), swap(end)])
    : segments
}

/**
 * How far a raster's travel runs on past each end of a scan line, mm, with the laser off: the
 * rapid in and out is along the line, so the machine is at the burning speed where a burn starts
 * and still at it where one ends, rather than lingering there.
 */
export const OVERSCAN = 1

/** Where a region's closed paths cross the line at `y`, as spans inside (even-odd). */
function spansOf(paths, y) {
  const xs = crossings(paths, y)
  const spans = []
  for (let index = 0; index + 1 < xs.length; index += 2)
    if (xs[index + 1] - xs[index] > 1e-6) spans.push([xs[index], xs[index + 1]])
  return spans
}

/** Spans that overlap or touch made one, left to right. */
function merged(spans) {
  const sorted = [...spans].sort((a, b) => a[0] - b[0])
  const result = []
  for (const span of sorted) {
    const last = result.at(-1)
    if (last && span[0] <= last[1] + 1e-6) last[1] = Math.max(last[1], span[1])
    else result.push([...span])
  }
  return result
}

/**
 * A raster across regions: scan lines `spacing` apart, centred across all of them, along X, or
 * along Y when `vertical`, back and forth from line to line. Each line is its spans inside any
 * region, in the direction it runs, with `before` and `after` the points its travel leads in from
 * and out to, `OVERSCAN` beyond its first and last span. A region no line crosses, narrower than
 * the spacing, gets lines of its own (`hatch`) after the raster.
 */
export function raster(regions, spacing, vertical = false) {
  const turn = (point) => (vertical ? swap(point) : point)
  const turned = regions.map((paths) => paths.map((path) => path.map(turn)))
  let low = Infinity
  let high = -Infinity
  for (const point of turned.flat(2)) {
    low = Math.min(low, point.y)
    high = Math.max(high, point.y)
  }
  if (low > high) return { lines: [], rest: [] }
  const span = high - low
  // Centred, the outermost lines are at most half a spacing inside the regions' edges.
  const count = Math.floor(span / spacing) + 1
  const first = low + (span - (count - 1) * spacing) / 2
  const crossed = regions.map(() => false)
  const lines = []
  for (let line = 0; line < count; line++) {
    const y = first + line * spacing
    const found = []
    turned.forEach((paths, index) => {
      const spans = spansOf(paths, y)
      if (spans.length) crossed[index] = true
      found.push(...spans)
    })
    if (!found.length) continue
    const spans = merged(found)
    const forward = lines.length % 2 === 0
    const ordered = forward
      ? spans
      : spans.reverse().map(([start, end]) => [end, start])
    const step = forward ? OVERSCAN : -OVERSCAN
    lines.push({
      before: turn({ x: ordered[0][0] - step, y }),
      spans: ordered.map(([start, end]) => [
        turn({ x: start, y }),
        turn({ x: end, y }),
      ]),
      after: turn({ x: ordered.at(-1)[1] + step, y }),
    })
  }
  const rest = regions.flatMap((paths, index) =>
    crossed[index] ? [] : hatch(paths, spacing, vertical)
  )
  return { lines, rest }
}

/** Regions burnt at the same power and speed, together: one raster burns them. */
function groupsOf(regions) {
  const groups = []
  for (const region of regions) {
    const group = groups.find(
      (item) => item.power === region.power && item.speed === region.speed
    )
    if (group) group.regions.push(region)
    else
      groups.push({
        regions: [region],
        power: region.power,
        speed: region.speed,
      })
  }
  return groups
}

/**
 * The moves that burn `regions`, `passes` times, along X on odd passes and along Y on even ones
 * so repeated passes cross. A region is `{ paths, power, speed }`: closed paths of points in mm,
 * the share of full power (0 to 1) and the burning speed in mm/min.
 *
 * `fill` says how. `"shapes"`: each region in turn, nearest first from the start, each pass round
 * its paths' edges, then filled with lines `spacing` apart. `"raster"`: the regions burnt at the
 * same power and speed together, nearest group first, each pass scan lines `spacing` apart across
 * all of them, back and forth, burning only where a line is inside a region and travelling between
 * (`raster`), so neighbouring shapes take their heat a line at a time.
 *
 * The laser goes to `z` (work Z, where the machine's laser offset puts the focus) from `zsafe` and
 * back; travel between burns is G0, which the laser does not fire on. Starts with M3 S0, the
 * laser on at no power, and ends with M5.
 */
export function laserBody({
  regions,
  spacing,
  passes,
  z,
  zsafe,
  fill = "shapes",
}) {
  const burns = regions.filter((region) =>
    region.paths.some((path) => path.length >= 2)
  )
  if (!burns.length) return null
  const lines = ["G21 G90 G17", `G0 Z${number(zsafe)}`]
  let at = null
  let first = true
  const travel = (point) => {
    if (!(at && close(at, point))) {
      lines.push(`G0 X${number(point.x)} Y${number(point.y)}`)
      at = point
    }
    if (first) {
      lines.push(`G0 Z${number(z)}`, "M3 S0")
      first = false
    }
  }
  const burn = (point, unit) => {
    lines.push(
      `G1 X${number(point.x)} Y${number(point.y)} S${number(unit.power)} F${number(unit.speed)}`
    )
    at = point
  }
  const traceAndHatch = (region, pass) => {
    for (const path of region.paths) {
      if (path.length < 2) continue
      travel(path[0])
      for (const point of [...path.slice(1), path[0]]) burn(point, region)
    }
    for (const [start, end] of hatch(region.paths, spacing, pass % 2 === 1)) {
      travel(start)
      burn(end, region)
    }
  }
  const scan = (group, pass) => {
    const paths = group.regions.map((region) => region.paths)
    const { lines: scanLines, rest } = raster(paths, spacing, pass % 2 === 1)
    for (const line of scanLines) {
      travel(line.before)
      for (const [start, end] of line.spans) {
        travel(start)
        burn(end, group)
      }
      travel(line.after)
    }
    for (const [start, end] of rest) {
      travel(start)
      burn(end, group)
    }
  }
  const units =
    fill === "raster"
      ? groupsOf(burns)
      : burns.map((region) => ({ ...region, regions: [region] }))
  // How near a unit comes to a point: by its nearest vertex.
  const nearness = (unit, from) => {
    let nearest = Infinity
    for (const region of unit.regions)
      for (const path of region.paths)
        for (const point of path)
          nearest = Math.min(nearest, distance(point, from))
    return nearest
  }
  const remaining = [...units]
  while (remaining.length) {
    const from = at ?? { x: 0, y: 0 }
    const near = new Map(remaining.map((unit) => [unit, nearness(unit, from)]))
    remaining.sort((a, b) => near.get(a) - near.get(b))
    const unit = remaining.shift()
    for (let pass = 0; pass < passes; pass++) {
      if (fill === "raster") scan(unit, pass)
      else traceAndHatch(unit, pass)
    }
  }
  lines.push("M5", `G0 Z${number(zsafe)}`)
  return lines
}
