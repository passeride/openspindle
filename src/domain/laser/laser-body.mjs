/*
 * Laser moves, machine-neutral: regions filled with parallel lines and traced round their edges,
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
 * The moves that burn `regions`, nearest first from the start: each region `passes` times, each
 * pass round its paths' edges, then filled with lines `spacing` apart, along X on odd passes and
 * along Y on even ones so repeated passes cross. A region is `{ paths, power, speed }`: closed
 * paths of points in mm, the share of full power (0 to 1) and the burning speed in mm/min. The
 * laser goes to `z` (work Z, where the machine's laser offset puts the focus) from `zsafe` and
 * back; travel between burns is G0, which the laser does not fire on. Starts with M3 S0, the
 * laser on at no power, and ends with M5.
 */
export function laserBody({ regions, spacing, passes, z, zsafe }) {
  const burns = regions.filter((region) =>
    region.paths.some((path) => path.length >= 2)
  )
  if (!burns.length) return null
  const lines = ["G21 G90 G17", `G0 Z${number(zsafe)}`]
  let at = null
  const travel = (point) => {
    if (at && close(at, point)) return
    lines.push(`G0 X${number(point.x)} Y${number(point.y)}`)
    at = point
  }
  const burn = (point, region) => {
    lines.push(
      `G1 X${number(point.x)} Y${number(point.y)} S${number(region.power)} F${number(region.speed)}`
    )
    at = point
  }
  const remaining = [...burns]
  let first = true
  while (remaining.length) {
    const from = at ?? { x: 0, y: 0 }
    remaining.sort(
      (a, b) =>
        Math.min(...a.paths.flat().map((point) => distance(point, from))) -
        Math.min(...b.paths.flat().map((point) => distance(point, from)))
    )
    const region = remaining.shift()
    for (let pass = 0; pass < passes; pass++) {
      for (const path of region.paths) {
        if (path.length < 2) continue
        travel(path[0])
        if (first) {
          lines.push(`G0 Z${number(z)}`, "M3 S0")
          first = false
        }
        for (const point of [...path.slice(1), path[0]]) burn(point, region)
      }
      for (const [start, end] of hatch(region.paths, spacing, pass % 2 === 1)) {
        travel(start)
        burn(end, region)
      }
    }
  }
  lines.push("M5", `G0 Z${number(zsafe)}`)
  return lines
}
