import { isLaserOperation } from "../laser/laser-operation"
import { isFileName, readData } from "../pcb/operation-data"
import {
  drillMethod,
  operationGroup,
  operationTitle,
} from "../pcb/operation-settings"
import type { Operation } from "./operation"

/** How an operation works the stock: what its badge says wherever operations are listed. */
export type OperationMethod = "laser" | "mill" | "drill" | "probe"

export const METHOD_LABELS: Readonly<Record<OperationMethod, string>> = {
  laser: "Laser",
  mill: "Mill",
  drill: "Drill",
  probe: "Probe",
}

/**
 * How an operation works the stock: a laser burns it, probing touches it, a drill file's holes
 * made with drills are drilled, and the rest is milled. Null for an NC program, which only its
 * own NC says.
 */
export function operationMethod(operation: Operation): OperationMethod | null {
  const { source } = operation
  if (source.kind === "probing") return "probe"
  if (isLaserOperation(operation)) return "laser"
  if (source.kind === "file" || source.kind === "unsupported") return null
  // Pins already installed cut nothing.
  if (source.kind === "dowel-holes" && source.params.installed) return null
  if (source.kind !== "pcb") return "mill"
  const data = readData(source.data)
  if (!data) return "mill"
  return operationGroup(data.file.role) === "drilling" &&
    drillMethod(data) === "drill"
    ? "drill"
    : "mill"
}

/**
 * The file name a KiCad plot gives a layer, without the project's name before it:
 * "monitor-v1-B_Cu.gbr" is "B_Cu.gbr". The whole name for a file not named so.
 */
export function layerFileName(name: string): string {
  const layer =
    /(?:[FB][_.](?:Cu|Mask|Silkscreen|SilkS|Paste)|Edge[_.]Cuts|In\d+[_.]Cu|N?PTH)(?:[-_.][a-z]+)?\.[a-z0-9]+$/i.exec(
      name
    )
  return layer ? layer[0] : name
}

/**
 * An operation as lists show it, leading with what it does: a PCB operation named from its file
 * is "Back copper · B_Cu.gbr", its kind and then its layer's file. Any other operation, or one
 * the user named, goes by its name; the full name stays in its tooltip.
 */
export function operationLabel(operation: Operation): string {
  const { source, name } = operation
  if (source.kind !== "pcb") return name
  const data = readData(source.data)
  if (!data || !isFileName(name, data)) return name
  return `${operationTitle(data)} · ${layerFileName(data.file.name)}`
}
