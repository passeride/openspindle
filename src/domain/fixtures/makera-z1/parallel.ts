import { boxModel } from "@/domain/fixtures/definitions"
import type { Point3 } from "@/domain/nc/gcode"
import { boxMountPoints } from "@/domain/fixtures/mount-points"
import { Fixture } from "../fixture"
import { FIXED_JAW_FOOT } from "./low-profile-vise"

/** 1/8 in thick, 1/2 in high and 6 in long, a common size of a set of vise parallels. */
const THICKNESS = 3.175
const HEIGHT = 12.7
const LENGTH = 152.4

/**
 * A ground steel vise parallel, which stock stands on in a vise to raise it above the jaws: a
 * plain box lying along Y, standing by default against the Low-Profile Vise's fixed jaw where
 * the vise stands by default. Stock rests on it as it does on a wasteboard. A pair is used, one
 * at each jaw; parallels of other sizes are added on the Device tab as boxes of the Parallel
 * kind.
 */
export class Z1Parallel extends Fixture {
  readonly id = "z1-parallel"
  readonly name = "Parallel, 1/8 × 1/2 × 6 in"
  readonly kind = "parallel"
  readonly color = "#8d949b"
  readonly defaultPosition: Point3 = [
    FIXED_JAW_FOOT[0] + THICKNESS / 2,
    FIXED_JAW_FOOT[1],
    FIXED_JAW_FOOT[2],
  ]
  readonly model = boxModel(THICKNESS, LENGTH, HEIGHT)
  readonly mountPoints = boxMountPoints(this.model.bounds)
}
