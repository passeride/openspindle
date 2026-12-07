import type { Operation } from "../operations/operation"
import { pruneTools } from "../tools/tool-table"
import type { Plate } from "./plate"

/** Whether an operation is left out of what its plate machines. */
export const isSuppressed = (operation: Operation) =>
  operation.suppressed === true

/** Each operations array's operations that are not suppressed, so equal arrays stay equal. */
const activeOperations = new WeakMap<Plate["operations"], Operation[]>()

/** Each plate as it machines, so a plate keeps one projection while it does not change. */
const projected = new WeakMap<Plate, Plate>()

/**
 * A plate as it machines: without its suppressed operations, and its tool table without the
 * entries only they bind (numbers stay as they are). What compiles, runs and exports a plate,
 * and what checks it, reads this; editing reads the plate itself. The plate itself while
 * nothing is suppressed, and the same projection while it does not change, so what is cached
 * per plate or per operations array stays cached.
 */
export function activePlate(plate: Plate): Plate {
  if (!plate.operations.some(isSuppressed)) return plate
  let active = projected.get(plate)
  if (!active) {
    let operations = activeOperations.get(plate.operations)
    if (!operations) {
      operations = plate.operations.filter(
        (operation) => !isSuppressed(operation)
      )
      activeOperations.set(plate.operations, operations)
    }
    active = pruneTools({ ...plate, operations })
    projected.set(plate, active)
  }
  return active
}

/** Each plate as one Run machines it, for the last choice of operations it was asked for. */
const chosen = new WeakMap<
  Plate,
  { readonly key: string; readonly plate: Plate }
>()

/**
 * The operations of a plate that one Run leaves out: of those the plate machines (not
 * suppressed), the ones `skipped` names, in the plate's order.
 */
export const skippedOperations = (
  plate: Plate,
  skipped: ReadonlySet<string>
): Operation[] =>
  plate.operations.filter(
    (operation) => !isSuppressed(operation) && skipped.has(operation.id)
  )

/**
 * A plate as one Run machines it: as it machines (`activePlate`), and without the operations
 * `skipped` names either, which the plate itself keeps as they are. What that Run checks,
 * previews, plays and sends. The same projection while the plate and the operations it skips
 * do not change, so what is cached per plate stays cached; `activePlate` while it skips none.
 */
export function runPlate(plate: Plate, skipped: ReadonlySet<string>): Plate {
  const left = skippedOperations(plate, skipped)
  if (!left.length) return activePlate(plate)
  const key = left.map(({ id }) => id).join("\n")
  const cached = chosen.get(plate)
  if (cached?.key === key) return cached.plate
  const ids = new Set(key.split("\n"))
  const projection = activePlate({
    ...plate,
    operations: plate.operations.map((operation) =>
      ids.has(operation.id) ? { ...operation, suppressed: true } : operation
    ),
  })
  chosen.set(plate, { key, plate: projection })
  return projection
}
