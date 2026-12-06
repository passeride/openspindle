import { PROBE_3D_TOOL, PROBE_TOOL } from "@/domain/tools/tool-table"
import { probeProfile } from "@/domain/tools/tool"
import type { Tool } from "@/domain/tools/tool"
import type { Plate } from "@/domain/plate/plate"
import { workOriginOnMachine } from "@/domain/plate/work-origin"
import type { MachineOrigin } from "@/domain/plate/work-origin"
import { plateRotaryAxis, stockBox } from "@/domain/plate/workholding"
import { firmwareMillimetres } from "./probing-nc"
import { CLEARANCE_Z } from "./wired-probe/travel"

/*
 * Squaring the stock on the Z1's 4th axis. A has no home of its own, so the stock's faces can be
 * at any angle when it is seated in the chuck: the machine's Z probe touches its top across the
 * axis, Spinnvill works out how far the face leans, turns A to level it, and touches again until
 * the face is level. Then the 4th axis probe sets work Z0 on the axis, and A0 is the level face.
 */

/** How far apart, mm, the face's outer touches may be in height for it to be level. */
export const LEVEL = 0.02
/** How many times it touches and turns before it gives up. */
export const PASSES = 8
/** How far apart, degrees, the two halves of the face may lean before they are two faces. */
const ONE_FACE = 1
/** How far the touches are from the axis, as a share of the stock's half width or height. */
const SPREAD = 0.3

/** The library's probes that can square the stock: any that touches along Z, which all do. */
export const squaringProbes = (library: readonly Tool[]) =>
  library.filter((tool) => probeProfile(tool) !== null)

/** Where squaring touches, in work coordinates: three points across the axis on the stock's top. */
export type SquareFacePlan = {
  readonly origin: MachineOrigin
  /**
   * The tool number of the probe that touches, in the number the Z1 takes it in: a probe that
   * touches along Z only (the Makera Wired Probe) in T0, the 3D probe in T9999. Since 1.1.4
   * (ATCHandler, 2026-10-08) the firmware's Z probe runs with either without changing tools.
   */
  readonly probe: number
  /** Work X of the touches, halfway along the stock. */
  readonly x: number
  /** Work Y of the touches: one each side of the axis, and one over it. */
  readonly ys: readonly [number, number, number]
}

/**
 * Where squaring a plate's stock touches, or why it cannot: it needs the 4th axis along X, stock,
 * and work X and Y that its anchors set, on the axis. The touches are close enough to the axis
 * that a square stock leaning up to about 30° has all three on one face, and over the stock
 * however it leans.
 */
export function squareFacePlan(
  plate: Plate,
  probe: Tool | undefined
): { ok: true; plan: SquareFacePlan } | { ok: false; reason: string } {
  const { setup } = plate
  const axis = plateRotaryAxis(setup.fixtures)
  if (!axis?.along)
    return { ok: false, reason: "Squaring needs the 4th axis on the plate." }
  const stock = stockBox(setup)
  if (!setup.stock || !stock)
    return { ok: false, reason: "Enter the stock's size first." }
  if (!probe)
    return {
      ok: false,
      reason:
        "Squaring needs a probe: add the Makera Wired Probe or 3D probe to the tool library.",
    }
  const origin = workOriginOnMachine(setup)
  if (!origin)
    return {
      ok: false,
      reason:
        "Squaring touches in work coordinates: read the plate's anchors from its device.",
    }
  if (Math.abs(axis.y - setup.workOrigin[1]) > 0.01)
    return {
      ok: false,
      reason: "Put the work origin on the axis at the stock's end first.",
    }
  const half = Math.min(setup.stock.depth, setup.stock.height) / 2
  const spread = Number((half * SPREAD).toFixed(2))
  const x = Number(
    ((stock.min[0] + stock.max[0]) / 2 - setup.workOrigin[0]).toFixed(2)
  )
  return {
    ok: true,
    plan: {
      origin,
      probe: probeProfile(probe)?.touch === "xyz" ? PROBE_3D_TOOL : PROBE_TOOL,
      x,
      ys: [-spread, 0, spread],
    },
  }
}

const lines = (body: readonly string[]) => `${body.join("\n")}\n`
/** Up to the machine's clearance, where the stock turns under the probe. */
const LIFT = `G53 G0 Z${CLEARANCE_Z}`
/**
 * M5 stops the spindle, and M6 changes to the probe. Each pass runs as a job of its own whose
 * first change comes before any spindle start, so the run clears the held tool first (the job's
 * tool reset) and the change always changes tools: the firmware measures the probe on the tool
 * setter and halts there unless its input fired ("Probe dead or not set").
 */
const opening = ({ origin, probe }: SquareFacePlan) => [
  "M5",
  "G21 G90",
  `M6 T${probe}`,
  ...workOffsetLines(origin),
  LIFT,
]

/** G54's X and Y at the work origin, as the Z1's programs set them. */
function workOffsetLines({ position }: MachineOrigin) {
  const mm = firmwareMillimetres
  return ["G21 G54", `G10 L2 P0 X${mm(position[0])} Y${mm(position[1])}`]
}

/**
 * One pass: turn A by `turn` degrees (none on the first), then touch the stock's top at the
 * plan's three points with the machine's Z probe (M495), which reports each touch. Each touch
 * sets work Z0, which the last step sets again on the axis.
 */
export function squareFacePassNc(plan: SquareFacePlan, turn: number): string {
  const mm = firmwareMillimetres
  const turning = Math.abs(turn) >= 0.001
  return lines([
    "; Square the stock on the 4th axis: touch its top across the axis.",
    "; REQUIRE: homed machine, 4th axis module plugged in, stock in the chuck, wired probe.",
    ...opening(plan),
    ...(turning ? [`G91 G0 A${turn.toFixed(3)}`, "G90"] : []),
    ...plan.ys.flatMap((y) => [
      `M495 X${mm(plan.x)} Y${mm(y)} O0 F0`,
      "G90",
      LIFT,
    ]),
    "M2",
  ])
}

/**
 * The last step, with the face level: A0 there, then the 4th axis probe (M495 with O and P, as
 * ROTARY_Z runs it) touches the chuck's body and sets work Z0 on the rotation axis.
 */
export function squareFaceFinishNc(plan: SquareFacePlan): string {
  return lines([
    "; The stock's face is level: A0 here, and work Z0 on the rotation axis.",
    ...opening(plan),
    "G10 L20 P0 A0",
    "M495 X0 Y0 O0 P1",
    "G90",
    "M2",
  ])
}

/** How the stock's top leans, from the heights a pass touched, and whether it is level. */
export type FaceLean = {
  /** Degrees the face leans, rising towards +Y. */
  readonly degrees: number
  readonly level: boolean
  /** Whether the touches fell on two faces, either side of a corner. */
  readonly corner: boolean
}

const degreesOf = (rise: number, run: number) =>
  (Math.atan2(rise, run) * 180) / Math.PI
const tan = (degrees: number) => Math.tan((degrees * Math.PI) / 180)

/**
 * Where two faces at right angles meet, the first through `at` leaning `degrees`, the second
 * through `other` leaning 90° less: the Y of the corner between them. Null where they are parallel.
 */
function cornerY(
  at: readonly [number, number],
  degrees: number,
  other: readonly [number, number]
): number | null {
  const first = tan(degrees)
  const second = tan(degrees - 90)
  if (!Number.isFinite(first) || !Number.isFinite(second)) return null
  if (Math.abs(first - second) < 1e-9) return null
  return (
    (other[1] - at[1] + first * at[0] - second * other[0]) / (first - second)
  )
}

/**
 * How the face leans from its three touched heights, machine Z at the plan's Ys. Where the two
 * halves lean differently the touches straddle a corner, and one half is on a face of its own:
 * the left, where a face at right angles to it, through the right touch, meets it in the right
 * half; else the right, where one through the left touch meets it in the left half.
 */
export function faceLean(
  plan: SquareFacePlan,
  heights: readonly [number, number, number]
): FaceLean {
  const [y0, y1, y2] = plan.ys
  const [z0, z1, z2] = heights
  const left = degreesOf(z1 - z0, y1 - y0)
  const right = degreesOf(z2 - z1, y2 - y1)
  if (Math.abs(left - right) > ONE_FACE) {
    const leftCorner = cornerY([y1, z1], left, [y2, z2])
    const onLeft = leftCorner !== null && leftCorner >= y1 && leftCorner <= y2
    return { degrees: onLeft ? left : right, level: false, corner: true }
  }
  return {
    degrees: degreesOf(z2 - z0, y2 - y0),
    level: Math.abs(z2 - z0) <= LEVEL,
    corner: false,
  }
}
