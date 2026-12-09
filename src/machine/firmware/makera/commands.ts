import {
  isHeightCompensationOff,
  moveTargetOnMachine,
} from "../../contract/index.ts"
import type {
  Axis,
  CommandKind,
  CommandOf,
  GoToTarget,
  JobState,
  MachineCommand,
  Telemetry,
} from "../../contract/index.ts"
import { CLEARANCE_Z } from "../../../domain/fixtures/makera-z1/work-envelope.ts"
import type { CommandPlan, FirmwareRules, Identity } from "../adapter.ts"
import { FRAME_TYPES } from "./codec.ts"
import { lineStartsSpindle } from "./dialect.ts"

const MM_PER_INCH = 25.4
const axisKey = (axis: Axis) => axis.toLowerCase() as "x" | "y" | "z"
const decimal = (value: number) => String(Number(value.toFixed(4)))

type PlanOptions = Partial<
  Pick<
    CommandPlan,
    "acknowledged" | "timeoutMs" | "motion" | "startsFromAlarm" | "then"
  >
>

const command = (
  payload: string,
  verify: CommandPlan["verify"],
  options: PlanOptions = {}
): CommandPlan => ({
  frame: { type: FRAME_TYPES.command, payload },
  acknowledged: options.acknowledged ?? true,
  timeoutMs: options.timeoutMs ?? 8000,
  motion: options.motion ?? false,
  verify,
  ...(options.startsFromAlarm ? { startsFromAlarm: true } : {}),
  ...(options.then ? { then: options.then } : {}),
})

/** ATCHandler's go-to codes: each lifts Z to the clearance height first. */
const GO_TO: Record<GoToTarget, string> = {
  clearance: "M496.1",
  origin: "M496.2",
  anchor1: "M496.3",
  anchor2: "M496.4",
}

/** How long a go-to that moved nothing stays Idle before it counts as there already, ms. */
const GO_TO_SETTLE_MS = 1500

/**
 * Whether a go-to has ended. ATCHandler moves in its main loop after the ok, so Idle alone does
 * not tell: the machine must have moved since, or stayed put long enough to have been there
 * already. Work X0 Y0 is also checked by position; the clearance position and the anchors are
 * the machine's own settings, which telemetry does not report.
 */
function arrived(target: GoToTarget): CommandPlan["verify"] {
  let moved = false
  let since: number | null = null
  return (after, before) => {
    since ??= after.receivedAt
    const [from, to] = [before.machine, after.machine]
    if (
      after.state !== "Idle" ||
      (from &&
        to &&
        (["x", "y", "z"] as const).some(
          (key) => Math.abs(to[key] - from[key]) > 0.001
        ))
    )
      moved = true
    if (after.state !== "Idle") return false
    if (
      target === "origin" &&
      !(
        after.work &&
        Math.abs(after.work.x) < 0.005 &&
        Math.abs(after.work.y) < 0.005
      )
    )
      return false
    return moved || after.receivedAt - since >= GO_TO_SETTLE_MS
  }
}

/** How far a move to coordinates may end from its target, mm: the reported position's rounding. */
const MOVE_TOLERANCE = 0.005

/**
 * One rapid in machine coordinates (`G53 G0`, converted for inch mode) of the axes `to` names,
 * verified by Idle at that position.
 */
function machineRapid(
  to: { x?: number; y?: number; z?: number },
  telemetry: Telemetry,
  then?: CommandPlan
): CommandPlan {
  const scale = telemetry.units === "in" ? 1 / MM_PER_INCH : 1
  const axes = (["x", "y", "z"] as const).flatMap((key) => {
    const value = to[key]
    return value === undefined ? [] : [[key, value] as const]
  })
  const words = axes.map(
    ([key, value]) => `${key.toUpperCase()}${decimal(value * scale)}`
  )
  return command(
    `G53 G0 ${words.join(" ")}`,
    (after) =>
      after.state === "Idle" &&
      !!after.machine &&
      axes.every(
        ([key, value]) =>
          Math.abs(after.machine![key] - value) <= MOVE_TOLERANCE
      ),
    { timeoutMs: 60000, motion: true, then }
  )
}

/**
 * A move to coordinates in legs, each verified before the next: up to the clearance unless the
 * tool is higher already, over in X and Y, then to Z when one is given.
 */
function moveToPlan(
  action: CommandOf<"moveTo">,
  telemetry: Telemetry
): CommandPlan {
  const target = moveTargetOnMachine(action, telemetry)
  const at = telemetry.machine
  if (!target || !at)
    throw new Error("A move to coordinates needs the reported position.")
  const down =
    target.z === null ? undefined : machineRapid({ z: target.z }, telemetry)
  const over = machineRapid({ x: target.x, y: target.y }, telemetry, down)
  return at.z < CLEARANCE_Z - MOVE_TOLERANCE
    ? machineRapid({ z: CLEARANCE_Z }, telemetry, over)
    : over
}

/** SimpleShell, Robot, Player, SpindleControl and Switch handlers, each with its telemetry proof. */
export function planMakeraCommand(
  action: MachineCommand,
  telemetry: Telemetry
): CommandPlan {
  switch (action.type) {
    case "jog": {
      // $J distances follow the controller's unit mode; the UI works in millimetres.
      const distance =
        telemetry.units === "in"
          ? action.distance / MM_PER_INCH
          : action.distance
      const key = axisKey(action.axis)
      return command(
        `$J ${action.axis}${decimal(distance)} F${decimal(action.speedScale)}`,
        (after, before) => {
          const start = before.machine?.[key]
          const end = after.machine?.[key]
          return (
            after.state === "Idle" &&
            start !== undefined &&
            end !== undefined &&
            Math.abs(end - start - action.distance) <=
              Math.min(Math.abs(action.distance) * 0.4, 0.005)
          )
        },
        { acknowledged: false, timeoutMs: 30000, motion: true }
      )
    }
    case "home":
      return command("$H", (after) => after.state === "Idle", {
        timeoutMs: 80000,
        motion: true,
        startsFromAlarm: true,
      })
    case "unlock":
      // Clears the halt ("[Caution: Unlocked]"); a controller that is not halted says nothing.
      return command("$X", (after) => after.state !== "Alarm", {
        startsFromAlarm: true,
      })
    case "zero":
      return command(
        `G10 L20 P0 ${action.axes.map((axis) => `${axis}0`).join(" ")}`,
        (after) =>
          !!after.work &&
          action.axes.every(
            (axis) => Math.abs(after.work![axisKey(axis)]) < 0.001
          )
      )
    case "setWork": {
      // G10 L20 takes the controller's unit mode; the UI works in millimetres.
      const position =
        telemetry.units === "in"
          ? action.position / MM_PER_INCH
          : action.position
      const key = axisKey(action.axis)
      return command(
        `G10 L20 P0 ${action.axis}${decimal(position)}`,
        (after) =>
          !!after.work && Math.abs(after.work[key] - action.position) < 0.001
      )
    }
    case "setOrigin": {
      // G10 L2 takes the controller's unit mode; P0 is the work coordinate system in use.
      const scale = telemetry.units === "in" ? 1 / MM_PER_INCH : 1
      return command(
        `G10 L2 P0 X${decimal(action.x * scale)} Y${decimal(action.y * scale)}`,
        (after) =>
          !!after.workOrigin &&
          Math.abs(after.workOrigin.x - action.x) < 0.001 &&
          Math.abs(after.workOrigin.y - action.y) < 0.001
      )
    }
    case "goTo":
      return command(GO_TO[action.target], arrived(action.target), {
        timeoutMs: 60000,
        motion: true,
      })
    case "moveTo":
      return moveToPlan(action, telemetry)
    case "spindleStart":
      return command(
        `M3 S${action.rpm}`,
        (after) =>
          after.spindleOn === true && after.spindleTargetRpm === action.rpm,
        { motion: true }
      )
    case "spindleStop":
      return command("M5", (after) => after.spindleOn === false, {
        motion: true,
      })
    case "light":
      return command(
        action.enabled ? "M821" : "M822",
        (after) => after.lightOn === action.enabled
      )
    case "lightBrightness":
      // The firmware acknowledges the PWM value; telemetry reports only the light's on state.
      return command(
        `M821 S${Math.round((action.percent * 255) / 100)}`,
        (after) => after.lightOn === true
      )
    case "lightOffWhenIdle":
      return command("M822", (after) => after.lightOn === false)
    case "beep":
      return command(
        action.enabled ? "M861" : "M862",
        (after) => after.beepOn === action.enabled
      )
    case "vacuum":
      return command(
        action.enabled ? "M851 S100" : "M852",
        (after) => after.vacuumOn === action.enabled
      )
    case "vacuumAuto":
      return command(
        action.enabled ? "M331" : "M332",
        (after) => after.vacuumAuto === action.enabled
      )
    case "spindleFan":
      return command(
        action.percent === 0 ? "M812" : `M811 S${action.percent}`,
        (after) =>
          after.spindleAirOn === action.percent > 0 &&
          after.spindleAirPower === action.percent
      )
    case "feedOverride":
      return command(
        `M220 S${action.percent}`,
        (after) => after.feedOverride === action.percent
      )
    case "spindleOverride":
      return command(
        `M223 S${action.percent}`,
        (after) => after.spindleOverride === action.percent
      )
    case "pause":
      // Suspend first finishes queued motion (up to 32 blocks) and any spindle dwell.
      return command("suspend", (after) => after.state === "Pause", {
        acknowledged: false,
        timeoutMs: 80000,
      })
    case "resume":
      return command(
        "resume",
        (after) => after.state === "Run" || after.state === "Idle",
        { acknowledged: false }
      )
    case "confirmToolChange":
      return command(
        "M490.2",
        (after) => ["Idle", "Run", "Home"].includes(after.state),
        { acknowledged: false }
      )
    case "clearHeightMap":
      // CartGridStrategy: the grid is cleared and compensation off, so the status drops its O.
      return command("M370", (after) => after.compensation === null)
    case "setTool":
      // ATCHandler: sets the active tool (kept in EEPROM), which T reports; nothing moves.
      return command(
        `M493.2 T${action.tool}`,
        (after) => after.tool === action.tool
      )
    case "changeTool":
      // ATCHandler's manual change: over to where it waits for the tool, which Tool reports.
      return command(`M6 T${action.tool}`, (after) => after.state === "Tool", {
        acknowledged: false,
        timeoutMs: 60000,
        motion: true,
      })
  }
}

const validTool = (tool: number | null) =>
  tool !== null && tool > 0 && tool < 1000
const spindleStopped = (telemetry: Telemetry) =>
  telemetry.spindleOn === false && (telemetry.spindleRpm ?? 0) === 0

function toolSetterReason(telemetry: Telemetry): string | null {
  if (telemetry.toolSetterTriggered === true)
    return "The fixed tool setter is triggered. Inspect it before running or measuring a tool."
  if (telemetry.toolSetterTriggered === null)
    return "Waiting for the device to report that the fixed tool setter is released."
  return null
}

/** Machine-state preconditions; connection, freshness, busy and job-stream checks live in the core. */
export const makeraRules: FirmwareRules = {
  supports(kind: CommandKind, telemetry: Telemetry, identity: Identity) {
    switch (kind) {
      case "jog":
      case "goTo":
        return telemetry.machine !== null
      case "moveTo":
        return telemetry.machine !== null && telemetry.work !== null
      case "zero":
      case "setWork":
        return telemetry.work !== null
      case "setOrigin":
        return telemetry.workOrigin !== null
      case "spindleStart":
      case "spindleStop":
        return telemetry.spindleRpm !== null && telemetry.laserMode !== true
      case "light":
      case "lightBrightness":
        return telemetry.lightOn !== null
      case "lightOffWhenIdle":
        return (
          telemetry.lightOn !== null &&
          telemetry.spindleOn !== null &&
          telemetry.spindleRpm !== null
        )
      case "beep":
        return telemetry.beepOn !== null
      case "vacuum":
        return telemetry.vacuumOn !== null
      case "vacuumAuto":
        return telemetry.vacuumAuto !== null
      case "spindleFan":
        return (
          telemetry.spindleAirOn !== null &&
          telemetry.spindleAirPower !== null &&
          telemetry.laserMode !== true
        )
      case "feedOverride":
        return telemetry.feedOverride !== null
      case "spindleOverride":
        return (
          telemetry.spindleOverride !== null && telemetry.laserMode !== true
        )
      case "confirmToolChange":
        // On ATC machines M490.2 loosens the tool instead of ending a manual change.
        return !identity.atc
      case "setTool":
      case "changeTool":
        // A tool changer would take a tool set by hand to be in its spindle and on the rack,
        // and changes tools from its rack rather than waiting for one.
        return !identity.atc && telemetry.tool !== null
      case "home":
      case "unlock":
      case "pause":
      case "resume":
      case "clearHeightMap":
        return true
    }
  },

  command(action, telemetry) {
    const state = telemetry.state
    switch (action.type) {
      case "lightOffWhenIdle":
        if (state !== "Idle" || telemetry.job !== null)
          return "Automatic work light off requires an idle machine with no active program."
        if (telemetry.spindleOn !== false || telemetry.spindleRpm !== 0)
          return "Automatic work light off requires the spindle to be stopped."
        return telemetry.lightOn === true
          ? null
          : "The work light is already off."
      case "lightBrightness":
        if (state !== "Idle" || telemetry.job !== null)
          return "Work light brightness requires an idle machine with no active program."
        return action.onlyIfOn && telemetry.lightOn !== true
          ? "The work light is off."
          : null
      case "light":
      case "beep":
        // A halted controller answers these M-codes with "error:Alarm lock".
        return state === "Alarm"
          ? "Clear the alarm before using this control."
          : null
      case "spindleFan":
        if (
          action.percent === 0 &&
          (state !== "Idle" ||
            telemetry.job !== null ||
            telemetry.spindleOn !== false)
        )
          return "The spindle fan can be switched off only while idle with the spindle stopped."
        // Manual fan power shares the same idle/run/pause admission as overrides.
        if (telemetry.estop !== false)
          return "The device must report a released emergency stop first."
        return ["Idle", "Run", "Pause"].includes(state)
          ? null
          : "Spindle fan control requires an idle, running or paused machine."
      case "feedOverride":
      case "spindleOverride":
        if (telemetry.estop === true)
          return "Release the machine emergency stop first."
        return ["Idle", "Run", "Pause"].includes(state)
          ? null
          : "Overrides require an idle, running or paused machine."
      case "pause":
        if (telemetry.estop === true)
          return "Release the machine emergency stop first."
        return state === "Run" && telemetry.job !== null
          ? null
          : "Pause requires a running program."
      case "resume":
        if (telemetry.estop === true)
          return "Release the machine emergency stop first."
        return state === "Pause" ? null : "Resume requires a paused program."
      case "confirmToolChange":
        if (telemetry.estop !== false)
          return "Waiting for the device to report a released emergency stop."
        if (telemetry.spindleOn !== false)
          return "The device must report the spindle stopped first."
        return state === "Tool" && telemetry.spindleRpm === 0
          ? toolSetterReason(telemetry)
          : "Tool confirmation requires a tool-change wait with the spindle stopped."
      case "spindleStop":
        return state === "Idle" ||
          state === "Pause" ||
          (state === "Run" && telemetry.job === null && telemetry.feed === 0)
          ? null
          : "Use Stop to interrupt machine motion."
      case "spindleStart":
        if (telemetry.estop !== false)
          return "Waiting for the device to report a released emergency stop."
        if (telemetry.toolSetterTriggered !== false)
          return telemetry.toolSetterTriggered === true
            ? "The tool setter is triggered. Release it and inspect the sensor before starting the spindle."
            : "The tool-setter state is unknown. Wait for a fresh diagnostic report before starting the spindle."
        if (!validTool(telemetry.tool))
          return "The device must report a cutting tool before starting the spindle."
        // A running spindle without motion accepts a new target speed.
        if (telemetry.spindleOn === true)
          return state === "Run" &&
            telemetry.job === null &&
            telemetry.feed === 0
            ? null
            : "Change the speed while the spindle runs without motion."
        if (telemetry.spindleOn !== false)
          return "Waiting for the device to report the spindle state."
        return state === "Idle"
          ? null
          : "This control requires an idle machine."
      case "unlock":
        if (telemetry.estop === true)
          return "Release the machine emergency stop first."
        return state === "Alarm"
          ? null
          : "Unlock clears an alarm; the machine is not in one."
      case "home":
        if (telemetry.estop !== false)
          return "Waiting for the device to report a released emergency stop."
        return (state === "Idle" || state === "Alarm") &&
          spindleStopped(telemetry)
          ? null
          : "Homing requires an idle machine with the spindle stopped."
      case "jog":
      case "goTo":
      case "zero":
      case "setWork":
      case "setOrigin":
        if (telemetry.estop !== false)
          return "Waiting for the device to report a released emergency stop."
        if (telemetry.spindleOn !== false)
          return "The device must report the spindle stopped first."
        return state === "Idle"
          ? null
          : "This control requires an idle machine."
      case "moveTo":
        if (telemetry.estop !== false)
          return "Waiting for the device to report a released emergency stop."
        if (telemetry.spindleOn !== false)
          return "The device must report the spindle stopped first."
        if (state !== "Idle") return "This control requires an idle machine."
        // The machine applies a height map to machine-coordinate moves too.
        return isHeightCompensationOff(telemetry)
          ? null
          : "Clear the height map first: the machine applies it to every move."
      case "vacuum":
      case "vacuumAuto":
        if (telemetry.estop === true)
          return "Release the machine emergency stop first."
        return state === "Idle"
          ? null
          : "This control requires an idle machine."
      case "clearHeightMap":
        if (telemetry.compensation === null)
          return "The machine applies no height map."
        return state === "Idle" && telemetry.job === null
          ? null
          : "Clearing the height map requires an idle machine with no active program."
      case "setTool":
        return state === "Idle" && telemetry.job === null
          ? null
          : "Setting the tool requires an idle machine with no active program."
      case "changeTool":
        if (state !== "Idle" || telemetry.job !== null)
          return "Changing the tool requires an idle machine with no active program."
        // The firmware halts a change while the spindle runs.
        return spindleStopped(telemetry)
          ? toolSetterReason(telemetry)
          : "Stop the spindle before changing the tool."
    }
  },

  run(telemetry) {
    if (telemetry.state !== "Idle" || telemetry.job !== null)
      return "Run requires an idle machine with no active program."
    if (telemetry.estop !== false)
      return "The device must report a released emergency stop before Run."
    if (!spindleStopped(telemetry) || telemetry.spindleRpm !== 0)
      return "Stop the spindle before starting a program."
    if (telemetry.laserMode !== false)
      return "Run requires the device to report milling mode."
    if (telemetry.toolSetterTriggered !== false)
      return telemetry.toolSetterTriggered === true
        ? "The tool setter is triggered. Release it and inspect the sensor before Run."
        : "The tool-setter state is unknown. Wait for a fresh diagnostic report before Run."
    if (telemetry.bedCleanAuto === null)
      return "The device does not report its bed-clean mode; job completion cannot be verified."
    return toolSetterReason(telemetry)
  },

  startsSpindle: lineStartsSpindle,

  readHeightMap(telemetry, job: JobState | null) {
    if (job?.wait?.reason === "program-pause" && telemetry.state === "Pause")
      return null
    return telemetry.state === "Idle" && telemetry.job === null
      ? null
      : "The device must be idle, or paused at a program pause."
  },
}
