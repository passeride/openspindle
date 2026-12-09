import { laserGridBody } from "../laser/laser-grid"
import { resolveLaser } from "../laser/laser-program"
import type { OperationKind } from "./kinds"

/**
 * A laser test grid: its squares' moves written from its parameters (`laserGridBody`), run in the
 * machine's laser mode with the program's tool, which must be a laser (`resolveLaser`).
 */
export const laserGridKind: OperationKind<"laser-grid"> = {
  kind: "laser-grid",
  label: "Laser test grid",
  verbatim: true,
  generated: true,
  phase: () => "machining",
  tools: () => [null],
  resolve: (operation, plate, context) =>
    resolveLaser(
      operation,
      plate,
      context,
      laserGridBody(operation.source.params)
    ),
}
