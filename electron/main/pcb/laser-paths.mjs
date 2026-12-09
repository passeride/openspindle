/*
 * Laser paths for a PCB layer: the solder mask burnt off its pads, or the silkscreen marked into
 * the cured mask. pcb2gcode, given the layer inverted with a hairline tool (`LASER_TRACE`), goes
 * round the inside of every shape it draws: each pad opening, each legend stroke. Each shape is
 * shrunk by half the spot, so the burn's edge falls on the shape's edge, and for the mask by
 * the pad inset too, so the mask keeps covering the copper's edge; then, as the layer's Fill
 * says, each shape is traced round and filled with lines, or all of them are rastered together
 * (`laserBody`). A shape too narrow for that is burnt along its middle.
 */
// Used only while converting, once both modules are loaded.
import { InputError } from "./converter.mjs"
import { depthOf, openingsOf, readLoops, shrink } from "./mask-paths.mjs"
import { laserBody } from "../../../src/domain/laser/laser-body.mjs"

/** The tool pcb2gcode traces the shapes with, mm: its loops are half of it inside their edges. */
export const LASER_TRACE = 0.02

/** How close to its middle a narrow shape is shrunk, mm. */
const MIDDLE = 0.001

/** Whether a role burns the silkscreen rather than clearing mask off the pads. */
export const isSilk = (role) => role === "front-silk" || role === "back-silk"

/**
 * The machine-neutral laser moves for pcb2gcode's hairline program of a layer (`laserBody`);
 * `parameters` are the converter's validated values, `role` the layer's.
 */
export function laserProgram(program, parameters, role) {
  const read = readLoops(program)
  const prefix = isSilk(role) ? "silk" : "mask"
  const value = (name) => parameters[`${prefix}Laser${name}`]
  const inset = isSilk(role) ? 0 : parameters.maskLaserInset
  const inward = Math.max(0, inset + value("Spot") / 2 - LASER_TRACE / 2)
  const regions = []
  for (const opening of read ? openingsOf(read.loops) : []) {
    const paths = [opening.outer, ...opening.holes]
    let shrunk = shrink(paths, inward)
    if (!shrunk.length)
      shrunk = shrink(paths, Math.max(0, depthOf(paths) - MIDDLE))
    if (!shrunk.length) continue
    regions.push({
      paths: shrunk,
      power: Number((value("Power") / 100).toFixed(4)),
      speed: value("Speed"),
    })
  }
  const lines = laserBody({
    regions,
    spacing: value("Spacing"),
    passes: value("Passes"),
    z: value("Z"),
    zsafe: parameters.zsafe,
    fill: value("Fill"),
  })
  if (!lines)
    throw new InputError(
      `${isSilk(role) ? "The silkscreen" : "The mask"} layer has nothing for the laser to burn.`
    )
  return lines.join("\n")
}
