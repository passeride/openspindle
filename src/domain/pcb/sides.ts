import type { Operation } from "../operations/operation"
import type { Plate } from "../plate/plate"
import { parameters } from "./manifest.mjs"
import type { PCBOperationData, Values } from "./operation-data"
import { operationRole } from "./operation-settings"

export type BoardSide = "front" | "back"

/** Where a PCB operation machines its board from: its side, and for the back, the X it mirrors about. */
export type PcbSide = {
  readonly side: BoardSide
  /** The mirror axis as the operation's values write it; null on the front, which mirrors nothing. */
  readonly mirrorAxis: string | null
  /** Whether its file decides its side (copper and mask), so only its mirror axis can change. */
  readonly fixed: boolean
}

/** How far apart two mirror axes may be and still mirror alike, mm. */
const SAME_AXIS = 0.005

const DEFAULTS: Values = Object.fromEntries(
  parameters.map((parameter) => [
    parameter.id,
    parameter.type === "boolean"
      ? parameter.default
      : String(parameter.default),
  ])
)

/**
 * The values a PCB operation's program was made with: those it was generated from while it has
 * a program, else its own (a pending operation's), over the defaults.
 */
function machinedValues(operation: Operation, data: PCBOperationData): Values {
  const generated =
    operation.source.kind === "pcb" && operation.source.nc !== null
      ? data.generatedValues
      : undefined
  return { ...DEFAULTS, ...(generated ?? data.values) }
}

/**
 * The side a file's role machines from, where its role decides it: a layer of one side (copper,
 * mask, and any other layer role named for its side, as "front-…" or "back-…").
 */
function roleSide(role: string): BoardSide | null {
  if (role === "front" || role.startsWith("front-")) return "front"
  if (role === "back" || role.startsWith("back-")) return "back"
  return null
}

/** The side a drill or outline operation is set to machine from. */
function chosenSide(role: string, values: Values): BoardSide | null {
  let id: string | null = null
  if (role === "drill") id = "drillSide"
  if (role === "outline") id = "cutSide"
  if (!id) return null
  return values[id] === "back" ? "back" : "front"
}

/** Where a PCB operation machines from; null for another operation, or one without a type yet. */
export function pcbSide(operation: Operation): PcbSide | null {
  if (operation.source.kind !== "pcb") return null
  const { data } = operation.source
  const role = operationRole(data.file)
  const values = machinedValues(operation, data)
  const fixedSide = roleSide(role)
  const side = fixedSide ?? chosenSide(role, values)
  if (!side) return null
  return {
    side,
    mirrorAxis: side === "back" ? String(values.mirrorAxis) : null,
    fixed: fixedSide !== null,
  }
}

/** Whether two operations machine from the same side, mirrored about the same X. */
export function sameSide(a: PcbSide, b: PcbSide): boolean {
  if (a.side !== b.side) return false
  if (a.mirrorAxis === null || b.mirrorAxis === null) return true
  return Math.abs(Number(a.mirrorAxis) - Number(b.mirrorAxis)) <= SAME_AXIS
}

/**
 * The PCB operation the others of a plate machine alike to: its first copper operation, else its
 * first mask, else its first with a side. Null without one.
 */
export function referenceSide(
  plate: Plate
): { readonly operation: Operation; readonly side: PcbSide } | null {
  const sided = plate.operations.flatMap((operation) => {
    const side = pcbSide(operation)
    return side ? [{ operation, side }] : []
  })
  const copper = sided.find(({ operation }) => {
    const role =
      operation.source.kind === "pcb"
        ? operationRole(operation.source.data.file)
        : ""
    return role === "front" || role === "back"
  })
  return copper ?? sided.find(({ side }) => side.fixed) ?? sided.at(0) ?? null
}

/** "the front", or "the back, mirrored about X 53.6 mm". */
export function sideText({ side, mirrorAxis }: PcbSide): string {
  return mirrorAxis === null
    ? `the ${side}`
    : `the ${side}, mirrored about X ${Number(mirrorAxis)} mm`
}

/**
 * A PCB operation's data set to machine from a side, mirrored about an X on the back: a drill
 * or outline operation takes the side; copper and mask keep their file's and take only the axis.
 */
export function withSide(
  data: PCBOperationData,
  side: BoardSide,
  mirrorAxis: string | null
): PCBOperationData {
  const role = operationRole(data.file)
  const values: Values = { ...data.values }
  if (role === "drill") values.drillSide = side
  if (role === "outline") values.cutSide = side
  if (mirrorAxis !== null) values.mirrorAxis = mirrorAxis
  return { ...data, values }
}
