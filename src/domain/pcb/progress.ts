import { z } from "zod"
import type { PcbStepId } from "./process"

/** The steps the PCB tab follows: the board first, then those of `PCB_PROCESS`. */
export const PCB_TAB_STEP_IDS = [
  "board",
  "pins",
  "pins-installed",
  "height-map",
  "copper",
  "mask-applied",
  "mask",
  "silkscreen",
  "holes",
  "outline",
] as const satisfies readonly ("board" | PcbStepId)[]

export type PcbTabStepId = (typeof PCB_TAB_STEP_IDS)[number]

export const PcbTabStepIdSchema = z.enum(PCB_TAB_STEP_IDS)

/**
 * How far making a plate's board has come: the steps done, which the PCB tab marks as the user
 * says, or as a completed job that ran them shows. Saved with the plate, so a board can be
 * made over several sessions. Absent on a plate none of whose steps is done.
 */
export const PcbProgressSchema = z.object({
  done: z
    .array(PcbTabStepIdSchema)
    .max(PCB_TAB_STEP_IDS.length)
    .refine(
      (done) => new Set(done).size === done.length,
      "A PCB step is marked done more than once."
    ),
})
export type PcbProgress = z.infer<typeof PcbProgressSchema>

/**
 * The progress with `steps` marked done or not; the steps keep the order of `PCB_TAB_STEP_IDS`.
 * Undefined once none is done, so a plate without progress is saved without it.
 */
export function withStepsDone(
  progress: PcbProgress | undefined,
  steps: readonly PcbTabStepId[],
  done: boolean
): PcbProgress | undefined {
  const marked = new Set(progress?.done ?? [])
  for (const step of steps) {
    if (done) marked.add(step)
    else marked.delete(step)
  }
  const ordered = PCB_TAB_STEP_IDS.filter((step) => marked.has(step))
  return ordered.length ? { done: ordered } : undefined
}
