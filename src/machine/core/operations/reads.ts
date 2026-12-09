import { HEIGHT_MAP_LIMITS } from "../../contract/index.ts"
import type {
  AnchorConfiguration,
  HeightMap,
  SwitchReport,
  Telemetry,
} from "../../contract/index.ts"
import { FAILURE_LINES, excerpt } from "../../firmware/adapter.ts"
import type { AddedSlot } from "../../firmware/adapter.ts"
import { MachineError } from "../errors.ts"
import type { ReplyEvent } from "../session.ts"
import { freshStatus, requireAdmission } from "./context.ts"
import type { OperationContext } from "./context.ts"

const ANCHOR_KEY_MS = 8000
const HEIGHT_MAP_MS = 8000
const SWITCHES_MS = 5000
/** Stray replies after a read are swallowed for this long. */
const DRAIN_MS = 200
/** A cancelled grid read may still be streaming rows. */
const CANCELLED_READ_DRAIN_MS = 2000

/** The machine's stored anchors, as its firmware adapter reads and writes them. */
export type AnchorSettings = NonNullable<OperationContext["adapter"]["anchors"]>

export const replyText = (event: ReplyEvent): string | null => {
  if (event.kind === "line") return event.line.text
  if (event.kind === "config-line") return event.text
  return null
}

/** Keeps the anchor settings' replies that arrive late away from later operations. */
export function drainAnchorReplies(
  session: OperationContext["session"],
  anchors: AnchorSettings
) {
  session.drainFor(
    DRAIN_MS,
    (event) =>
      event.kind === "config-line" ||
      (event.kind === "line" && anchors.isReply(event.line.text))
  )
}

/** The anchors the machine stores, read one keyed setting at a time. The configurator sends no acknowledgement. */
export async function readAnchorConfiguration(
  context: OperationContext
): Promise<AnchorConfiguration> {
  const { adapter, clock } = context
  const { anchors } = adapter
  if (!anchors)
    throw new MachineError("refused", "This machine does not store anchors.")
  const before = await freshStatus(
    context,
    "Timed out waiting for fresh device status. Anchors were not read."
  )
  requireAdmission(context, { key: "readAnchors" }, before)
  const values = await readAnchorValues(context, anchors)
  const rotary = await readRotary(context, anchors)
  const slots = anchors.added
    ? await readAddedSlots(context, anchors)
    : undefined
  try {
    return withRotary(
      withAdded(anchors.build(values, clock.now()), slots),
      rotary
    )
  } catch {
    throw new MachineError(
      "rejected",
      "Firmware anchor coordinates are invalid."
    )
  }
}

/** The values of the anchor settings, in the order of their keys, while the device stays idle. */
export async function readAnchorValues(
  context: OperationContext,
  anchors: AnchorSettings
): Promise<number[]> {
  const values = await readSettings(context, anchors, anchors.keys, false)
  return values.map((value) => value ?? 0)
}

/**
 * Where the machine has its 4th axis module (`AnchorSettings.rotaryKeys`), undefined when it
 * keeps none or any of them is unset or invalid.
 */
export async function readRotary(
  context: OperationContext,
  anchors: AnchorSettings
): Promise<[number, number, number] | undefined> {
  if (!anchors.rotaryKeys) return undefined
  const values = await readSettings(context, anchors, anchors.rotaryKeys, true)
  const [x, y, z] = values
  return x === null || y === null || z === null || values.length !== 3
    ? undefined
    : [x, y, z]
}

/** Settings' values, in order; null for one unset or invalid where `optional`, else it fails. */
async function readSettings(
  context: OperationContext,
  anchors: AnchorSettings,
  keys: readonly string[],
  optional: boolean
): Promise<(number | null)[]> {
  const { session, signal } = context
  const values: (number | null)[] = []
  try {
    for (const key of keys) {
      const current = session.store.telemetry
      if (current?.state !== "Idle" || current.job !== null)
        throw new MachineError(
          "cancelled",
          "Anchor retrieval stopped because the device is no longer idle. Retry when it is idle."
        )
      const reply = session.request<number | null>(
        [anchors.query(key)],
        (event) => {
          if (event.kind === "config-error")
            return {
              fail: new MachineError(
                "rejected",
                "Firmware could not read anchor settings."
              ),
            }
          const text = replyText(event)
          if (text === null) return "ignored"
          if (event.kind === "line" && FAILURE_LINES.has(event.line.kind))
            return {
              fail: new MachineError(
                "rejected",
                `Firmware rejected anchor retrieval: ${excerpt(text)}`
              ),
            }
          const value = anchors.parse(text, key)
          if (value === undefined)
            return anchors.isReply(text) ? "consumed" : "ignored"
          if (value === null && optional) return { done: null }
          if (value === null)
            return {
              fail: new MachineError(
                "rejected",
                `Firmware setting ${key} is unavailable or invalid.`
              ),
            }
          return { done: value }
        },
        {
          timeoutMs: ANCHOR_KEY_MS,
          timeoutMessage: `Timed out reading firmware setting ${key}.`,
          signal,
        }
      )
      values.push(await reply)
    }
  } finally {
    drainAnchorReplies(session, anchors)
  }
  return values
}

/** The anchors with where the machine has its 4th axis module, when it keeps that. */
export const withRotary = (
  configuration: AnchorConfiguration,
  rotary: [number, number, number] | undefined
): AnchorConfiguration =>
  rotary ? { ...configuration, rotary } : configuration

/** The anchors a machine's places hold, each with its place; the first of an id counts. */
export function withAdded(
  configuration: AnchorConfiguration,
  slots: readonly AddedSlot[] | undefined
): AnchorConfiguration {
  if (!slots) return configuration
  const added: NonNullable<AnchorConfiguration["added"]> = []
  for (const [slot, anchor] of slots.entries())
    if (
      anchor &&
      anchor !== "other" &&
      !added.some((item) => item.id === anchor.id)
    )
      added.push({ ...anchor, slot })
  return { ...configuration, added }
}

/**
 * What each place for anchors the user added holds, in order, up to the first that is not there
 * (or the adapter's limit), while the device stays idle.
 */
export async function readAddedSlots(
  context: OperationContext,
  anchors: AnchorSettings
): Promise<AddedSlot[]> {
  const { session, signal } = context
  const added = anchors.added
  if (!added) return []
  const slots: AddedSlot[] = []
  try {
    for (let slot = 0; slot < added.limit; slot += 1) {
      const current = session.store.telemetry
      if (current?.state !== "Idle" || current.job !== null)
        throw new MachineError(
          "cancelled",
          "Anchor retrieval stopped because the device is no longer idle. Retry when it is idle."
        )
      const held = await session.request<AddedSlot | "absent">(
        [added.query(slot)],
        (event) => {
          if (event.kind === "config-error")
            return {
              fail: new MachineError(
                "rejected",
                "Firmware could not read anchor settings."
              ),
            }
          const text = replyText(event)
          if (text === null) return "ignored"
          if (event.kind === "line" && FAILURE_LINES.has(event.line.kind))
            return {
              fail: new MachineError(
                "rejected",
                `Firmware rejected anchor retrieval: ${excerpt(text)}`
              ),
            }
          const value = added.parse(text, slot)
          if (value === undefined)
            return anchors.isReply(text) ? "consumed" : "ignored"
          return { done: value }
        },
        {
          timeoutMs: ANCHOR_KEY_MS,
          timeoutMessage: "Timed out reading the device's added anchors.",
          signal,
        }
      )
      if (held === "absent") break
      slots.push(held)
    }
  } finally {
    drainAnchorReplies(session, anchors)
  }
  return slots
}

/** Read-only grid display (M375.1), never the command that loads and enables compensation. */
export async function readHeightMap(
  context: OperationContext,
  deviceId: string
): Promise<HeightMap> {
  const { session, adapter, clock, signal } = context
  const before = await freshStatus(
    context,
    "Timed out waiting for fresh device status. No height-map request was sent."
  )
  requireAdmission(context, { key: "readHeightMap" }, before)
  let raw = ""
  const response = session.request<string>(
    [adapter.heightMap.query],
    (event) => {
      if (event.kind !== "line") return "ignored"
      const { kind, text } = event.line
      if (kind === "ack") return { done: `${raw}ok\n` }
      if (FAILURE_LINES.has(kind))
        return {
          fail: new MachineError(
            "rejected",
            `The device rejected the height-map read: ${excerpt(text)}`
          ),
        }
      if (raw.length + text.length + 1 > HEIGHT_MAP_LIMITS.responseBytes)
        return {
          fail: new MachineError(
            "rejected",
            "Height map response exceeded its size limit."
          ),
        }
      raw += `${text}\n`
      return "consumed"
    },
    {
      timeoutMs: HEIGHT_MAP_MS,
      timeoutMessage:
        "Height-map retrieval timed out. The request was not retried.",
      signal,
    }
  )
  let complete: string
  try {
    complete = await response
  } catch (error) {
    // Rows may still arrive; keep them (and the acknowledgement) away from later commands.
    session.drainFor(
      CANCELLED_READ_DRAIN_MS,
      (event) =>
        event.kind === "line" &&
        (event.line.kind === "info" || event.line.kind === "ack")
    )
    throw error
  }
  session.drainFor(DRAIN_MS)
  try {
    return adapter.heightMap.parse(complete, clock.now(), deviceId)
  } catch (error) {
    throw new MachineError(
      "rejected",
      error instanceof Error ? error.message : "Invalid height map response."
    )
  }
}

/** The machine's switches as it reads them now (`FirmwareAdapter.switches`): it changes nothing. */
export async function readSwitches(
  context: OperationContext,
  onStart?: (before: Telemetry) => void
): Promise<{ report: SwitchReport; before: Telemetry; after: Telemetry }> {
  const { session, adapter, clock, signal } = context
  const switches = adapter.switches
  if (!switches)
    throw new MachineError(
      "refused",
      "This machine does not report its switches."
    )
  const before = await freshStatus(
    context,
    "Timed out waiting for fresh device status. The switches were not read."
  )
  requireAdmission(context, { key: "readSwitches" }, before)
  onStart?.(before)
  let report: Omit<SwitchReport, "at"> | null = null
  const response = session.request<Omit<SwitchReport, "at">>(
    [switches.query],
    (event) => {
      if (event.kind !== "line") return "ignored"
      const { kind, text } = event.line
      const parsed = switches.parse(text)
      if (parsed) {
        if (report)
          return {
            fail: new MachineError(
              "unverified",
              "Duplicate or ambiguous switch reports. The probe signal check was not accepted."
            ),
          }
        report = parsed
        return "consumed"
      }
      if (kind === "ack") {
        if (report) return { done: report }
        return {
          fail: new MachineError(
            "unverified",
            "The switch read was acknowledged without a switch report."
          ),
        }
      }
      if (FAILURE_LINES.has(kind))
        return {
          fail: new MachineError(
            "rejected",
            `The device rejected the switch read: ${excerpt(text)}`
          ),
        }
      return "ignored"
    },
    {
      timeoutMs: SWITCHES_MS,
      timeoutMessage: "Reading the switches timed out. It was not retried.",
      signal,
    }
  )
  const read = await response
  const after = await freshStatus(
    context,
    "No fresh device status after the switch read. The probe signal check was not accepted."
  )
  session.drainFor(DRAIN_MS)
  return { report: { ...read, at: clock.now() }, before, after }
}

const PLAYING_FILE_MS = 5000

/**
 * The path of the file the machine's player plays, by the firmware's read-only query; null when
 * it plays none or does not say which. Nothing else is sent.
 */
export function readPlayingFile(
  context: OperationContext
): Promise<string | null> {
  const { session, adapter } = context
  const playing = adapter.job.playing
  if (!playing) return Promise.resolve(null)
  return session.request(
    [playing.query],
    (event) => {
      if (event.kind !== "line") return "ignored"
      const reply = playing.reply(event.line.text)
      return reply ? { done: reply.path } : "ignored"
    },
    {
      timeoutMs: PLAYING_FILE_MS,
      timeoutMessage: "The machine did not say which file it plays.",
      signal: context.signal,
    }
  )
}

/** Whether every axis the machine reports is homed (its homed query and acknowledgement). */
export function readHomed(
  context: OperationContext,
  timeoutMs: number,
  timeoutMessage: string
): Promise<boolean> {
  const { session, adapter } = context
  let homed: boolean | null = null
  return session.request<boolean>(
    [adapter.job.homedQuery],
    (event) => {
      if (event.kind !== "line") return "ignored"
      const parsed = adapter.job.homed(event.line.text)
      if (parsed) {
        homed = parsed.homed
        return parsed.acknowledged ? { done: parsed.homed } : "consumed"
      }
      if (event.line.kind === "ack" && homed !== null) return { done: homed }
      if (FAILURE_LINES.has(event.line.kind))
        return {
          fail: new MachineError(
            "rejected",
            `The device rejected the homed-axes check: ${excerpt(event.line.text)}`
          ),
        }
      return "ignored"
    },
    { timeoutMs, timeoutMessage, signal: context.signal }
  )
}
