import type { HomeSwitch } from "@/machine/contract"
import type { MachineEvidence } from "@/domain/diagnosis/evidence"
import type { Resolution } from "@/domain/diagnosis/resolution"
import { ALARM_CHAIN, UNLOCK, alarmCode } from "@/domain/diagnosis/rules"
import type { StageRule } from "@/domain/rules/stages"
import { isProbeSlot } from "@/domain/tools/tool-table"
import { Z1_ALARMS } from "./alarms"
import { MAKERA_Z1_ID } from "./makera-z1"

/** HOME_FAIL (Kernel.h). */
const HOMING_FAILED = 2

/**
 * The X, Y and Z home switches the last inspection read; null before one. A's reads closed
 * without a rotary module, and homing then skips it (Endstops::home), so it tells nothing here.
 */
function homeSwitches({ switches }: MachineEvidence): HomeSwitch[] | null {
  return (
    switches?.homes.filter(
      (home) => home.axis === "X" || home.axis === "Y" || home.axis === "Z"
    ) ?? null
  )
}

const closedSwitches = (evidence: MachineEvidence) =>
  homeSwitches(evidence)?.filter((home) => home.closed) ?? []

const axesText = (homes: readonly HomeSwitch[]) =>
  homes.map((home) => home.axis).join(", ")

const readSwitches = ({ switches }: MachineEvidence): Resolution => ({
  kind: "inspect",
  label: switches ? "Read again" : "Read switches",
  inspection: "switches",
})

/** What to look at next, by what the switches read. */
function homingAdvice(evidence: MachineEvidence): string {
  const homes = homeSwitches(evidence)
  if (!homes)
    return "Read the switches: away from home, every home switch should read open."
  if (closedSwitches(evidence).length)
    return "Free the home switch that reads closed, then unlock the machine and home it again."
  return "Every home switch reads open, as it should away from home. Watch the next homing: Z rises first, then X and Y. The axis that stops short or keeps pushing is the one to check: press its switch by hand and read again, and it should read closed."
}

/** Whether the machine holds a probe (T0 or T9999), whose input its probe guard watches. */
const holdsProbe = ({ telemetry }: MachineEvidence) =>
  isProbeSlot(telemetry?.tool ?? null)

/** What to look at next, by what the probe input read. */
function probeGuardAdvice({ switches }: MachineEvidence): string {
  if (switches?.probe === true)
    return "The probe input reads triggered. Clear what it touches: lift the probe off the stock, and for a conductive rod, free the rod and its ground clip from each other. Read the switches again until it reads open, then unlock the machine and home it."
  if (switches?.probe === false)
    return 'The probe input reads open now. If the console showed "ALARM: unexpected probe trigger", the probe touched something as the machine moved: check its lead and, for a conductive rod, that nothing grounded brushes it. Then unlock the machine and home it.'
  return "Read the switches: the probe input should read open while nothing touches the probe."
}

/**
 * Alarm 2 with a probe held. The firmware's probe guard stops the axes when the probe's input
 * fires while the machine moves with T0 or T9999 held and halts with the probe alarm (3); when
 * that stops homing, homing then reports alarm 2 over it (alarms.ts), so the probe, not a
 * home switch, is the first thing to check.
 */
const homingStoppedByProbe: StageRule<"diagnosis"> = {
  id: "diagnosis/z1-homing-probe",
  stage: "diagnosis",
  label: "Homing stopped by the probe",
  description:
    "Homing failed (alarm 2) with a probe held: the probe's input firing as the machine moves stops it, and homing then reports alarm 2 rather than the probe alarm (3).",
  severity: "error",
  configurable: false,
  machines: [MAKERA_Z1_ID],
  chain: ALARM_CHAIN,
  test: (evidence) =>
    alarmCode(evidence) !== HOMING_FAILED || !holdsProbe(evidence),
  explain: ({ first }) => ({
    title: `Homing stopped by the probe (alarm ${HOMING_FAILED})`,
    problem: `A probe (T${first.telemetry?.tool}) is held, and the Z1 stops every move when the probe's input fires with one held. Homing stopped that way reports alarm ${HOMING_FAILED}, homing failed, so the probe is the first thing to check.`,
    advice: probeGuardAdvice(first),
  }),
  fixes: { offer: ({ first }) => [readSwitches(first), UNLOCK] },
}

const homingFailed: StageRule<"diagnosis"> = {
  id: "diagnosis/z1-homing-failed",
  stage: "diagnosis",
  label: "Homing failed",
  description:
    "Homing failed (alarm 2): what the home switches read tells a blocked axis from a switch that does not close.",
  severity: "error",
  configurable: false,
  machines: [MAKERA_Z1_ID],
  chain: ALARM_CHAIN,
  test: (evidence) => alarmCode(evidence) !== HOMING_FAILED,
  explain: ({ first }) => ({
    title: `${Z1_ALARMS[HOMING_FAILED].name} (alarm ${HOMING_FAILED})`,
    problem: Z1_ALARMS[HOMING_FAILED].meaning,
    advice: homingAdvice(first),
  }),
  fixes: { offer: ({ first }) => [readSwitches(first), UNLOCK] },
}

const homeSwitchClosed: StageRule<"diagnosis"> = {
  id: "diagnosis/z1-home-switch-closed",
  stage: "diagnosis",
  label: "Home switch reads closed",
  description:
    "A home switch reads closed only while its axis sits at it; away from it, the switch is stuck or held, or its cable is damaged.",
  severity: "warning",
  configurable: false,
  machines: [MAKERA_Z1_ID],
  test: (evidence) => closedSwitches(evidence).length === 0,
  explain: ({ first }) => {
    const closed = closedSwitches(first)
    return {
      title:
        closed.length === 1
          ? `${axesText(closed)} home switch reads closed`
          : `${axesText(closed)} home switches read closed`,
      problem:
        "A home switch reads closed only while its axis sits at it. Away from it, the switch is stuck or held, or its cable is damaged.",
      advice: "Check the switch and its cable, then read the switches again.",
    }
  },
  fixes: { offer: ({ first }) => [readSwitches(first)] },
}

/**
 * The Z1's own findings: its homing alarm, in the alarm chain, the probe's part in it first, and
 * its home switches.
 */
export const Z1_DIAGNOSIS_RULES: readonly StageRule<"diagnosis">[] = [
  homingStoppedByProbe,
  homingFailed,
  homeSwitchClosed,
]
