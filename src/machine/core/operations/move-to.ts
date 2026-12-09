import { COMMAND_LABELS, moveTargetOnMachine } from "../../contract/index.ts"
import type { CommandOf } from "../../contract/index.ts"
import { MachineError } from "../errors.ts"
import { executeCommand } from "./command.ts"
import { freshStatus } from "./context.ts"
import type { OperationContext } from "./context.ts"
import { readAnchorConfiguration, readHomed } from "./reads.ts"

const HOMED_MS = 5000

const mm = (value: number) => `${Number(value.toFixed(3))} mm`

/**
 * A move to coordinates, checked before anything moves: the target within the machine's travel,
 * from the anchors it stores now, and every axis homed. Then the command's legs, each verified
 * (`executeCommand`); nothing is retried.
 */
export async function executeMoveTo(
  context: OperationContext,
  command: CommandOf<"moveTo">
): Promise<void> {
  const { adapter } = context
  const label = COMMAND_LABELS.moveTo
  if (!adapter.controllerStepBounds)
    throw new MachineError(
      "refused",
      "This machine has no modeled travel to check coordinates against."
    )
  const bounds = adapter.controllerStepBounds(
    await readAnchorConfiguration(context)
  )
  if (!bounds)
    throw new MachineError(
      "refused",
      "The device's anchors do not place its travel. Nothing moved."
    )
  const telemetry = await freshStatus(
    context,
    `Timed out waiting for fresh device status. ${label} sent nothing.`
  )
  const target = moveTargetOnMachine(command, telemetry)
  if (!target)
    throw new MachineError(
      "refused",
      "The device does not report its position. Nothing moved."
    )
  const axes = [
    ["X", target.x, 0],
    ["Y", target.y, 1],
    ["Z", target.z, 2],
  ] as const
  for (const [axis, value, index] of axes) {
    if (value === null) continue
    const [min, max] = [bounds.min[index], bounds.max[index]]
    if (value < min - 0.0001 || value > max + 0.0001)
      throw new MachineError(
        "refused",
        `Machine ${axis} ${mm(value)} is outside the machine's travel, ${mm(min)} to ${mm(max)}. Nothing moved.`
      )
  }
  const homed = await readHomed(
    context,
    HOMED_MS,
    `Timed out checking the homed axes. ${label} sent nothing.`
  )
  if (!homed)
    throw new MachineError(
      "refused",
      "Home all axes before going to coordinates. Nothing moved."
    )
  await executeCommand(context, command)
}
