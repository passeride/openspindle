import { createAtom, useSelector } from "@tanstack/react-store"
import { compilePlate } from "@/domain/compile/compile"
import { compileResume } from "@/domain/compile/resume"
import { nextRunPlate } from "./run-selection"
import type { ResumeProgram } from "@/domain/compile/resume"
import type { CompiledPlate } from "@/domain/compile/compile"
import type { Plate } from "@/domain/plate/plate"
import type { Result } from "@/domain/primitives"
import type { Tool } from "@/domain/tools/tool"

/**
 * A job to resume: the plate and program it ran, frozen as Run sent them, and where to play on
 * from. Transient, like the operations Run includes: never saved and not a change to the plate.
 */
export type ResumeRequest = {
  /** The plate as the job ran it (`runPlate`), whose id is the plate's. */
  readonly plate: Plate
  readonly label: string
  /** The program the job ran. */
  readonly original: CompiledPlate
  readonly tools: readonly Tool[]
  /** How the job ended: "failed" for an alarm or abort, "stopped", "lost", "unverified". */
  readonly outcome: string
  /** The last line the machine reported; null when it reported none. */
  readonly reported: number | null
  /** The line of the job's program to play on from. */
  readonly line: number
  /**
   * choose: the Job tab shows the job's program to pick the line on its timeline; review: it
   * shows the resume program, which Run sends.
   */
  readonly stage: "choose" | "review"
  /** Run the plate's height map probing again first; null follows the default. */
  readonly heightMap: boolean | null
}

const resumeAtom = createAtom<ResumeRequest | null>(null)

export const useResumeRequest = () => useSelector(resumeAtom)

export const resumeRequest = () => resumeAtom.get()

/** Starts choosing where to resume a job from. */
export function beginResume(
  request: Omit<ResumeRequest, "stage" | "heightMap">
) {
  resumeAtom.set({ ...request, stage: "choose", heightMap: null })
}

/** Changes the resume being prepared; nothing while there is none. */
export function updateResume(
  patch: Partial<Pick<ResumeRequest, "line" | "stage" | "heightMap">>
) {
  resumeAtom.set((current) => (current ? { ...current, ...patch } : null))
}

export const cancelResume = () => resumeAtom.set(null)

/**
 * Whether the machine is taken to have lost its height map: after an alarm or abort, which a
 * reset follows, or while it reports its height compensation off (or nothing).
 */
export const heightMapLost = (outcome: string, compensationOff: boolean) =>
  outcome === "failed" || compensationOff

/** Each request's resume program, built once per request. */
const programs = new WeakMap<ResumeRequest, Result<ResumeProgram>>()

/** The program a resume request runs: with its height map probed again unless it says not. */
export function resumeProgram(request: ResumeRequest): Result<ResumeProgram> {
  const saved = programs.get(request)
  if (saved) return saved
  const result = compileResume(request.plate, request.original, {
    line: request.line,
    heightMap: request.heightMap !== false,
  })
  programs.set(request, result)
  return result
}

/**
 * What the next Run of a plate sends: the resume program while one is being reviewed for the
 * plate, else the plate as Run machines it (`nextRunPlate`), compiled.
 */
export function nextRun(
  plate: Plate,
  tools: readonly Tool[]
): { readonly plate: Plate; readonly compiled: CompiledPlate } | null {
  const request = resumeAtom.get()
  if (request?.stage === "review" && request.plate.id === plate.id) {
    const resume = resumeProgram(request)
    return resume.ok
      ? { plate: resumePlate(request, plate), compiled: resume.value.compiled }
      : null
  }
  const runnable = nextRunPlate(plate)
  return { plate: runnable, compiled: compilePlate(runnable, tools) }
}

/** Each request's plate with the Z probing choice of the plate in the workspace. */
const plates = new WeakMap<ResumeRequest, Plate>()

/**
 * The plate a resume runs: the plate as the job ran it, with whether Run probes part Z first
 * as the plate in the workspace now has it, so the Job tab's Z probe option applies to the
 * resume too. The same object while neither changes.
 */
export function resumePlate(
  request: ResumeRequest,
  current: Plate | undefined
): Plate {
  const probe =
    current?.setup.probeBeforeRun ?? request.plate.setup.probeBeforeRun
  if (probe === request.plate.setup.probeBeforeRun) return request.plate
  const saved = plates.get(request)
  if (saved && saved.setup.probeBeforeRun === probe) return saved
  const plate = {
    ...request.plate,
    setup: { ...request.plate.setup, probeBeforeRun: probe },
  }
  plates.set(request, plate)
  return plate
}

/** Why Run cannot send a resume yet; null when it can. */
export function resumeIssue(
  request: ResumeRequest,
  lost: boolean
): string | null {
  if (request.stage === "choose") return "Review the resume program before Run."
  const resume = resumeProgram(request)
  if (!resume.ok) return resume.error
  if (lost && request.heightMap === false && resume.value.heightMaps.length)
    return "The machine has lost its height map. Probe it again first to resume."
  return null
}
