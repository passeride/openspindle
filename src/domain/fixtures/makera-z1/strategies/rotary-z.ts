import { workOriginOnMachine } from "../../../plate/work-origin"
import { plateRotaryAxis, workRotaryAxis } from "../../../plate/workholding"
import { placementAnchors } from "../../../probing/placement"
import type { BoundProbe, ProbingMethod } from "../../../probing/strategy"
import { plateTouchOffParams } from "../../../probing/tasks/touch-off/fit"
import type {
  TouchOffParams,
  TouchOffSpecs,
} from "../../../probing/tasks/touch-off/params"
import { TOUCH_PARAMETERS } from "../probing-nc"

/** How close the work origin must be to the rotation axis in Y, mm; its Z stays on the axis. */
const ON_AXIS = 0.01

/** What the program is, by the probe it touches with. */
const title = ({ tool }: BoundProbe) => `; ${tool.name} - 4th axis zero`

const INTRODUCTION = [
  "; The firmware's 4th axis Z probe (M495 with O and no F, as Makera's controller runs it on",
  "; a 4th axis) touches the chuck's body over its rotation axis, where the machine's",
  "; configuration has the module (coordinate.rotation_offset_x, _y), and sets work Z0 on the",
  "; axis (rotation_offset_z above the touch). Then A's zero is where homing put the axis.",
  "; REQUIRE: machine homed with the 4th axis module plugged in (homing finds the module and",
  "; homes A), installed/calibrated probe, tested probe signal.",
]
const PRECAUTIONS = [
  "; The probe searches down as far as the firmware's tool rack Z; no contact alarms the machine.",
  "; Replaces work Z and A of the active coordinate system; the firmware saves G54.",
]

/**
 * The Z1 firmware's own Z probe for its 4th axis (ATCHandler::fill_zprobe_abs_scripts), with a Z
 * touch probe in T0: work Z0 on the rotation axis, then over to the machine's clearance away
 * from the chuck (P), and A's zero at its home (G10 L2 P0 A0). Work X and Y come from the
 * plate's anchors, as for the Z probe (`workOriginOnMachine`): its work origin must be on the
 * axis, as 4th axis programs have it.
 */
export const ROTARY_Z: ProbingMethod<
  "touch-off",
  TouchOffParams,
  TouchOffSpecs
> = {
  id: "makera-z1/rotary-z",
  task: "touch-off",
  strategies: ["touch-off"],
  description:
    "The machine's own 4th axis probe touches the chuck, sets work Z0 on the rotation axis and A's zero at its home.",
  // A Z touch probe in T0, or the 3D probe in T9999, which the firmware runs it with since 1.1.4.
  accepts: () => true,
  reportsMeasurements: () => true,
  blocked: (plate) => {
    const axis = plateRotaryAxis(plate.setup.fixtures)
    if (!axis?.along)
      return "The 4th axis probe needs the 4th axis module on the plate, its axis along X."
    if (!placementAnchors(plate.setup).length)
      return "The 4th axis probe needs the plate's anchors: select an anchor snapshot for this plate's device."
    if (!workOriginOnMachine(plate.setup))
      return "The 4th axis probe needs a plate whose program sets work X and Y from its anchors: read them from the plate's device, or keep the work origin relative to one."
    const work = workRotaryAxis(plate.setup)
    if (!work || Math.abs(work.y) > ON_AXIS)
      return "4th axis programs have work Y0 on the rotation axis: put the work origin on the axis."
    return null
  },
  parameters: () => TOUCH_PARAMETERS,
  // It touches where the machine's configuration says, and lifts to the machine's clearance.
  reads: () => ({ probeTravel: false, clearance: false }),
  defaults: plateTouchOffParams,
  generate: ({ probe, machine }) => {
    const lines = [
      title(probe),
      ...INTRODUCTION,
      ...PRECAUTIONS,
      ...machine.nc.select(probe),
      "M495 X0 Y0 O0 P1",
      "G90",
      "G10 L2 P0 A0",
      "M2",
    ]
    return {
      ok: true,
      program: { nc: `${lines.join("\n")}\n`, reviewLine: null },
    }
  },
}
