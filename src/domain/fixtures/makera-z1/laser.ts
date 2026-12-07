import type { MachineLaser } from "../fixture-kit"
import { Z1_LASER_MATERIALS, Z1_PCB_LASER_MATERIALS } from "./laser-materials"

/**
 * The tool number the Z1 firmware takes its laser module as: M321 runs `M6 T8888`
 * (Laser.cpp:331), a manual tool change and the tool setter's calibration like any cutter's
 * (ATCHandler.cpp `fill_change_scripts`, `fill_cali_scripts`). The spindle refuses to start with
 * a tool numbered 1000 or more (SpindleControl.cpp), so the module never turns.
 */
export const LASER_TOOL = 8888

/** M321: laser mode on, with the change to the module and its offset (G92.5). */
export const LASER_MODE_ON = 321
/** M322: laser mode off, clearing the offset (G92.1). */
export const LASER_MODE_OFF = 322

/**
 * The Z1's laser mode (Laser.cpp). M321 changes to the module (T8888), sets the G92 offset to
 * the configured `laser_module_offset_*` (X 0, Y 0, Z −7 in configZ1.default, so the focus is at
 * the work Z the program moves to) and runs the cabinet fan. In laser mode M3 and M5 switch the
 * laser instead of the spindle, and the laser fires only during G1, G2 and G3 moves (`is_g123`),
 * at S over `laser_module_maximum_s_value` (1 by default) of full power, scaled with the move's
 * speed along its acceleration. M322 switches the laser off and clears the offset. An abort or
 * halt leaves laser mode too (Player.cpp `laserabort`, Laser.cpp `on_halt`).
 */
export const Z1_LASER: MachineLaser = {
  toolNumber: LASER_TOOL,
  // The spindle stops before the change to the module, as before any tool change.
  begin: ["M5", `M${LASER_MODE_ON}`],
  end: ["M5", `M${LASER_MODE_OFF}`],
  fullPower: 1,
  materials: Z1_LASER_MATERIALS,
  pcbMaterials: Z1_PCB_LASER_MATERIALS,
}
