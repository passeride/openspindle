import { createAtom, useSelector } from "@tanstack/react-store"
import { isSuppressed, runPlate } from "@/domain/plate/active"
import type { Plate } from "@/domain/plate/plate"

/**
 * Operations the next Run leaves out (`runPlate`), by id: a choice for Run, never saved and
 * not a change to the plate. Every operation that is not suppressed runs until it is skipped
 * here.
 */
const skippedOperationsAtom = createAtom<ReadonlySet<string>>(new Set<string>())

export const useSkippedOperations = () => useSelector(skippedOperationsAtom)

/** A plate as the next Run machines it (`runPlate`), with the operations skipped now. */
export const nextRunPlate = (plate: Plate) =>
  runPlate(plate, skippedOperationsAtom.get())

/** The ids of a plate's operations that are not suppressed. */
const runnable = (plate: Plate) =>
  plate.operations
    .filter((operation) => !isSuppressed(operation))
    .map(({ id }) => id)

/** The skipped set with a plate's operations taken out, and `skip` put in. */
function replaceFor(plate: Plate, skip: readonly string[]) {
  skippedOperationsAtom.set((set) => {
    const next = new Set(set)
    for (const { id } of plate.operations) next.delete(id)
    for (const id of skip) next.add(id)
    return next
  })
}

/** Includes an operation in the next Run, or leaves it out. */
export function setOperationRun(operationId: string, included: boolean) {
  skippedOperationsAtom.set((set) => {
    const next = new Set(set)
    if (included) next.delete(operationId)
    else next.add(operationId)
    return next
  })
}

/** Runs every operation of a plate that is not suppressed again. */
export const runAllOperations = (plate: Plate) => replaceFor(plate, [])

/** Runs only one operation of a plate. */
export const runOnlyOperation = (plate: Plate, operationId: string) =>
  replaceFor(
    plate,
    runnable(plate).filter((id) => id !== operationId)
  )

/** Runs an operation of a plate and those after it, leaving out those before it. */
export function runFromOperation(plate: Plate, operationId: string) {
  const ids = runnable(plate)
  const index = ids.indexOf(operationId)
  replaceFor(plate, index < 0 ? [] : ids.slice(0, index))
}

/** Runs only some operations of a plate, by id, such as a PCB step's. */
export function runOnlyOperations(
  plate: Plate,
  operationIds: readonly string[]
) {
  const ids = new Set(operationIds)
  replaceFor(
    plate,
    runnable(plate).filter((id) => !ids.has(id))
  )
}
