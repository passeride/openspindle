import { createAtom } from "@tanstack/react-store"

/**
 * The plate whose vacuum bed setup the user confirmed in the Run checklist; Run asks again for
 * the next job, as the hoses or the vacuum may have changed between.
 */
export const confirmedHoldDown = createAtom<string | null>(null)

/**
 * Whether the last job this window ran on each device (by `machineId`) was on a vacuum bed,
 * for the checklist to remind to put the hoses back for dust extraction.
 */
export const lastRunOnVacuumBed = createAtom<ReadonlyMap<string, boolean>>(
  new Map()
)

/** Run of a plate on a device: the next Run confirms again, and the device remembers the bed. */
export function recordHoldDownRun(
  deviceId: string | null,
  onVacuumBed: boolean
) {
  confirmedHoldDown.set(() => null)
  if (deviceId === null) return
  lastRunOnVacuumBed.set((runs) => new Map(runs).set(deviceId, onVacuumBed))
}
