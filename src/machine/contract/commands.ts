import { z } from "zod"
import { AxisSchema } from "./telemetry.ts"
import type { Telemetry } from "./telemetry.ts"

/**
 * The ranges a machine's manual controls accept, which its firmware adapter declares:
 * application limits, not a claim about the machine's maximum rating. Commands are held to the
 * connected machine's limits when they are admitted (`outsideLimits`).
 */
export const ControlLimitsSchema = z.object({
  jogMinDistance: z.number(),
  jogMaxDistance: z.number(),
  /** Jog speeds are shares of the machine's maximum. */
  jogMinSpeedScale: z.number(),
  jogMaxSpeedScale: z.number(),
  spindleRpmMin: z.number(),
  spindleRpmMax: z.number(),
  /** Feed and spindle overrides, in percent. */
  overrideMin: z.number(),
  overrideMax: z.number(),
  /** Machine Z a move to coordinates rises to before it goes over in X and Y, mm. */
  clearanceZ: z.number(),
})
export type ControlLimits = z.infer<typeof ControlLimitsSchema>

/** Where a go-to move ends in X and Y. */
export const GoToTargetSchema = z.enum([
  "clearance",
  "origin",
  "anchor1",
  "anchor2",
])
export type GoToTarget = z.infer<typeof GoToTargetSchema>

/** The coordinates a move to coordinates is given in: the machine's, or work coordinates. */
export const MoveFrameSchema = z.enum(["machine", "work"])
export type MoveFrame = z.infer<typeof MoveFrameSchema>

const coordinate = z.number().finite().min(-10000).max(10000)

const toggle = <TType extends string>(type: TType) =>
  z.strictObject({ type: z.literal(type), enabled: z.boolean() })
const override = <TType extends string>(type: TType) =>
  z.strictObject({
    type: z.literal(type),
    percent: z.int().positive("Override must be a whole percentage."),
  })
const bare = <TType extends string>(type: TType) =>
  z.strictObject({ type: z.literal(type) })

/**
 * Closed command set. A line typed in the console is its own request (`ConsoleLineSchema`),
 * admitted like these and held to the machine's program rules, and Stop is its own procedure.
 */
export const MachineCommandSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("jog"),
    axis: AxisSchema,
    distance: z
      .number()
      .refine((distance) => distance !== 0, "Jog distance must not be 0."),
    speedScale: z
      .number()
      .positive()
      .max(1, "Jog speed is a share of the maximum, at most 1."),
  }),
  bare("home"),
  bare("unlock"),
  z.strictObject({
    type: z.literal("zero"),
    axes: z
      .array(AxisSchema)
      .min(1)
      .max(3)
      .refine(
        (axes) => new Set(axes).size === axes.length,
        "Choose unique axes to zero."
      ),
  }),
  /**
   * Sets where the tool is to `position` in work coordinates on `axis`, mm: zeroing is the same
   * at 0 (`zero`). Z also takes the tool now in the spindle as the one later lengths are from.
   */
  z.strictObject({
    type: z.literal("setWork"),
    axis: AxisSchema,
    position: z.number().min(-10000).max(10000),
  }),
  /**
   * Keeps work X0 Y0 at machine `x` and `y`, mm, as Run sets a plate's work origin from its
   * anchor: wherever the tool is. Work Z stays as it is.
   */
  z.strictObject({
    type: z.literal("setOrigin"),
    x: z.number().min(-10000).max(10000),
    y: z.number().min(-10000).max(10000),
  }),
  /**
   * Up to the clearance height, then over to `target` in X and Y: the clearance position, work
   * X0 Y0, or one of the anchors, where the machine keeps them.
   */
  z.strictObject({
    type: z.literal("goTo"),
    target: GoToTargetSchema,
  }),
  /**
   * Up to the clearance height (or staying higher), over to X and Y, then to Z when given, mm,
   * in machine or work coordinates; a null Z stays at that height.
   */
  z.strictObject({
    type: z.literal("moveTo"),
    frame: MoveFrameSchema,
    x: coordinate,
    y: coordinate,
    z: coordinate.nullable(),
  }),
  z.strictObject({
    type: z.literal("spindleStart"),
    rpm: z.int().positive("Spindle target must be a whole number of RPM."),
  }),
  bare("spindleStop"),
  toggle("light"),
  z.strictObject({
    type: z.literal("lightBrightness"),
    percent: z.int().min(1).max(100),
    connectionId: z.string().uuid(),
    /** Automatic synchronization must not turn a light back on after it was switched off. */
    onlyIfOn: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal("lightOffWhenIdle"),
    connectionId: z.string().uuid(),
  }),
  toggle("beep"),
  toggle("vacuum"),
  toggle("vacuumAuto"),
  z.strictObject({
    type: z.literal("spindleFan"),
    percent: z.int().min(0).max(100),
  }),
  override("feedOverride"),
  override("spindleOverride"),
  bare("pause"),
  bare("resume"),
  bare("confirmToolChange"),
  /** Stops applying the height map the machine probed last. */
  bare("clearHeightMap"),
  /**
   * Tells the machine which tool its spindle holds, -1 for none, without changing or measuring
   * it: its tool offset stays.
   */
  z.strictObject({
    type: z.literal("setTool"),
    tool: z.int().min(-1).max(999999),
  }),
  /**
   * The machine's own tool change to `tool`: it waits for the tool to be installed
   * (`confirmToolChange`), then measures it. A change to the tool it holds changes nothing.
   */
  z.strictObject({
    type: z.literal("changeTool"),
    tool: z.int().min(0).max(999999),
  }),
])
export type MachineCommand = z.infer<typeof MachineCommandSchema>

/** A machine position, mm; Z is null where a move to coordinates leaves it. */
export type MoveTarget = {
  readonly x: number
  readonly y: number
  readonly z: number | null
}

/**
 * Where a move to coordinates ends in machine coordinates, mm. Work coordinates are placed where
 * the machine reports the tool in both, so its work offsets and tool length are the machine's
 * own; null while it does not report them.
 */
export function moveTargetOnMachine(
  command: { frame: MoveFrame; x: number; y: number; z: number | null },
  telemetry: Pick<Telemetry, "machine" | "work">
): MoveTarget | null {
  if (command.frame === "machine")
    return { x: command.x, y: command.y, z: command.z }
  const { machine, work } = telemetry
  if (!machine || !work) return null
  const round = (value: number) => Number(value.toFixed(4)) + 0
  return {
    x: round(command.x + machine.x - work.x),
    y: round(command.y + machine.y - work.y),
    z: command.z === null ? null : round(command.z + machine.z - work.z),
  }
}

const percent = (share: number) => Number((share * 100).toFixed(6))
const rpm = (value: number) => value.toLocaleString("en-US")

/** Why a command's values fall outside a machine's control limits; null when they are within. */
export function outsideLimits(
  command: MachineCommand,
  limits: ControlLimits
): string | null {
  switch (command.type) {
    case "jog": {
      const distance = Math.abs(command.distance)
      if (distance < limits.jogMinDistance || distance > limits.jogMaxDistance)
        return `Jog distance must be ${limits.jogMinDistance}–${limits.jogMaxDistance} mm.`
      if (
        command.speedScale < limits.jogMinSpeedScale ||
        command.speedScale > limits.jogMaxSpeedScale
      )
        return `Jog speed must be ${percent(limits.jogMinSpeedScale)}–${percent(limits.jogMaxSpeedScale)}%.`
      return null
    }
    case "spindleStart":
      if (
        command.rpm < limits.spindleRpmMin ||
        command.rpm > limits.spindleRpmMax
      )
        return `Spindle target must be an integer from ${rpm(limits.spindleRpmMin)} to ${rpm(limits.spindleRpmMax)} RPM.`
      return null
    case "feedOverride":
    case "spindleOverride":
      if (
        command.percent < limits.overrideMin ||
        command.percent > limits.overrideMax
      )
        return `Override must be an integer from ${limits.overrideMin} to ${limits.overrideMax} percent.`
      return null
    default:
      return null
  }
}
export type CommandKind = MachineCommand["type"]
export type CommandOf<TKind extends CommandKind> = Extract<
  MachineCommand,
  { type: TKind }
>

export const COMMAND_KINDS = [
  "jog",
  "home",
  "unlock",
  "zero",
  "setWork",
  "setOrigin",
  "goTo",
  "moveTo",
  "spindleStart",
  "spindleStop",
  "light",
  "lightBrightness",
  "lightOffWhenIdle",
  "beep",
  "vacuum",
  "vacuumAuto",
  "spindleFan",
  "feedOverride",
  "spindleOverride",
  "pause",
  "resume",
  "confirmToolChange",
  "clearHeightMap",
  "setTool",
  "changeTool",
] as const satisfies readonly CommandKind[]

/** Admitted while a program streams; verified by telemetry only, never by acknowledgements. */
export const JOB_CONCURRENT_COMMANDS: ReadonlySet<CommandKind> = new Set([
  "light",
  "beep",
  "spindleFan",
  "feedOverride",
  "spindleOverride",
  "pause",
  "resume",
  "confirmToolChange",
])

export const COMMAND_LABELS: Record<CommandKind, string> = {
  jog: "Jog",
  home: "Home",
  unlock: "Unlock",
  zero: "Set work zero",
  setWork: "Set work position",
  setOrigin: "Set work origin",
  goTo: "Go to",
  moveTo: "Go to coordinates",
  spindleStart: "Start spindle",
  spindleStop: "Stop spindle",
  light: "Work light",
  lightBrightness: "Work light brightness",
  lightOffWhenIdle: "Automatic work light off",
  beep: "Beep",
  vacuum: "Vacuum",
  vacuumAuto: "Vacuum follows spindle",
  spindleFan: "Spindle fan",
  feedOverride: "Feed override",
  spindleOverride: "Spindle override",
  pause: "Pause",
  resume: "Resume",
  confirmToolChange: "Tool installed",
  clearHeightMap: "Clear height map",
  setTool: "Set tool",
  changeTool: "Change tool",
}
