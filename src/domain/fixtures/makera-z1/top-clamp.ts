import type { FixtureBounds, FixtureModel } from "@/domain/fixtures/definitions"
import type { Point3 } from "@/domain/nc/gcode"
import { holePoints } from "@/domain/fixtures/mount-points"
import type { HoleXY, MountPoint } from "@/domain/fixtures/mount-points"
import { Fixture } from "../fixture"
import type { HoldDown } from "../fixture"
import { MACHINED_ALUMINIUM } from "./aluminium"
import { Z1_FASTENERS } from "./z1-bed"

/** Where the STEP's origin, which the slot is measured from, is in the clamp's frame. */
const STEP_ORIGIN: HoleXY = [-32.5, -10]

/** The centres of the slot's round ends, in the STEP's coordinates turned Z up. */
const SLOT_ENDS: readonly HoleXY[] = [
  [9.5, 10],
  [55.5, 10],
]

/**
 * The plate as solid boxes in its frame, from its model: the pad 2 mm in from each edge, with
 * the 6.5 mm slot through it from X −26.25 to 26.25, and the steps around it, from 1 mm up at
 * the +X end and front and from 3.5 mm up at the −X end and back. The deeper step takes the two
 * corners where the steps meet (the model's 3.5 mm faces run to the clamp's front at its −X end
 * and to its +X end at its back), so stock passes under each step along its whole length.
 */
const SOLIDS: readonly FixtureBounds[] = [
  { min: [-30.5, -8, 0], max: [30.5, -3.25, 5] },
  { min: [-30.5, 3.25, 0], max: [30.5, 8, 5] },
  { min: [-30.5, -3.25, 0], max: [-26.25, 3.25, 5] },
  { min: [26.25, -3.25, 0], max: [30.5, 3.25, 5] },
  { min: [-30.5, -10, 1], max: [32.5, -8, 5] },
  { min: [30.5, -8, 1], max: [32.5, 8, 5] },
  { min: [-32.5, 8, 3.5], max: [32.5, 10, 5] },
  { min: [-32.5, -10, 3.5], max: [-30.5, 8, 5] },
]

/** Its steps, from its solids: the wall of each, the 2 mm ledge past it, and the pad's far edge. */
const HOLD_DOWN: HoldDown = {
  steps: [
    {
      name: "1 mm step, end",
      axis: 0,
      facing: 1,
      at: 30.5,
      ledge: 2,
      height: 1,
      span: [-8, 8],
      heel: -30.5,
    },
    {
      name: "1 mm step, side",
      axis: 1,
      facing: -1,
      at: -8,
      ledge: 2,
      height: 1,
      span: [-30.5, 32.5],
      heel: 8,
    },
    {
      name: "3.5 mm step, end",
      axis: 0,
      facing: -1,
      at: -30.5,
      ledge: 2,
      height: 3.5,
      span: [-10, 8],
      heel: 30.5,
    },
    {
      name: "3.5 mm step, side",
      axis: 1,
      facing: 1,
      at: 8,
      ledge: 2,
      height: 3.5,
      span: [-32.5, 32.5],
      heel: -8,
    },
  ],
}

/**
 * Makera's top clamp, a 65 × 20 × 5 mm plate screwed to the bed with an M5 screw through its
 * 46 mm slot. Its underside is a pad with a 2 mm wide step around it, 1 mm high at its +X end
 * and front and 3.5 mm high at its −X end and back: the pad stands beside the stock and a step
 * holds the stock's edge. Its frame centres its footprint, which is the slot's centre, on its
 * underside (its STEP turned Z up and moved by −32.5, −10 mm). Its points are the slot's
 * centres on the underside, and the middle of each step's inner edge, where the stock's top
 * edge goes.
 */
export class Z1TopClamp extends Fixture {
  readonly id = "z1-top-clamp"
  readonly name = "Top clamp"
  readonly kind = "clamp"
  readonly color = MACHINED_ALUMINIUM.color
  override readonly finish = MACHINED_ALUMINIUM
  /** On the MDF bed along its back edge, its slot centred on the rightmost M5 hole there. */
  readonly defaultPosition: Point3 = [155, 181, 0]
  readonly model: FixtureModel = {
    source: { kind: "bundled", url: "/models/makera-z1-top-clamp.glb" },
    bounds: { min: [-32.5, -10, 0], max: [32.5, 10, 5] },
    offset: [STEP_ORIGIN[0], STEP_ORIGIN[1], 0],
  }
  readonly mountPoints: readonly MountPoint[] = [
    {
      id: "slot-center",
      name: "Slot center",
      position: [0, 0, 0],
      feature: "slot",
    },
    ...holePoints(
      "slot-end",
      "Slot end",
      SLOT_ENDS,
      0,
      STEP_ORIGIN,
      "slot",
      Z1_FASTENERS.screw
    ),
    { id: "step-1mm-end", name: "1 mm step, end", position: [30.5, 0, 1] },
    { id: "step-1mm-side", name: "1 mm step, side", position: [0, -8, 1] },
    {
      id: "step-3.5mm-end",
      name: "3.5 mm step, end",
      position: [-30.5, 0, 3.5],
    },
    {
      id: "step-3.5mm-side",
      name: "3.5 mm step, side",
      position: [0, 8, 3.5],
    },
  ]

  override get solids() {
    return SOLIDS
  }

  /**
   * Its four steps: 2 mm ledges, 1 mm up at its +X end and front and 3.5 mm up at its −X end and
   * back, each resting on the stock's edge with the pad behind it beside the stock.
   */
  override get holdsDown(): HoldDown {
    return HOLD_DOWN
  }
}
