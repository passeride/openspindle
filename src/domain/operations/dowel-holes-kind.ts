import { PLAIN_NC } from "../compile/nc-unit"
import { error, operationSubject } from "../diagnostics"
import type { QuickFix } from "../diagnostics"
import { fail, ok } from "../primitives"
import { dowelHolesIssue, dowelHolesNc, stockWorkZ } from "./dowel-holes"
import type { OperationKind } from "./kinds"

/**
 * Dowel holes: NC generated from its parameters, the plate's stock and spoilboard and the
 * library cutter its tool number holds (`dowelHolesIssue` says what stops it).
 */
export const dowelHolesKind: OperationKind<"dowel-holes"> = {
  kind: "dowel-holes",
  label: "Dowel holes",
  verbatim: false,
  generated: true,
  phase: () => "machining",
  tools: ({ source }) => [source.tool],
  resolve: (operation, plate, { tools, kit }) => {
    const { source } = operation
    const number = operation.tools.find(
      (binding) => binding.local === source.tool
    )?.plate
    const id = plate.tools.find((entry) => entry.number === number)?.toolId
    const tool = tools.find((candidate) => candidate.id === id)
    const issue = dowelHolesIssue(source.params, plate, kit, tool)
    const z = stockWorkZ(plate.setup)
    if (issue || !z || !tool?.diameter) {
      const fix: QuickFix = issue?.tool
        ? { kind: "assign-tool", toolNumber: number ?? source.tool }
        : { kind: "edit-operation", operationId: operation.id }
      return fail(
        error(
          "dowel-holes-invalid",
          `${operation.name}: ${issue?.message ?? "Assign a library cutter to its tool number."}`,
          {
            subject: operationSubject(operation.id),
            fix,
            places: issue?.places ?? [],
          }
        )
      )
    }
    return ok({
      nc: dowelHolesNc(
        source.params,
        source.tool,
        tool.diameter,
        z,
        kit.patternApproach
      ),
      policy: PLAIN_NC,
      reviewLines: [],
    })
  },
}
