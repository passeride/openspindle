import { pinPlace } from "../compile/dowel-keep-out"
import type { KeepOutCrossing } from "../compile/dowel-keep-out"
import { operationSubject } from "../diagnostics"
import { formatMillimetres } from "../geometry/millimetres"
import { plural } from "../primitives"
import { editOperation } from "../rules/diagnostics"
import type { OperationRuleSubject, StageRule } from "../rules/stages"
import { ownLine } from "./toolpath-parts"

const mm = (value: number) => formatMillimetres(Number(value.toFixed(2)))

/** The moves of an operation that go into a standing pin's zone, which no lift fixes. */
const crossingsOf = ({ operation, compiled }: OperationRuleSubject) =>
  (compiled.keepOut ?? []).filter(
    (crossing) => crossing.operationId === operation.id
  )

/** A pin as a message names it: its hole, where it is, and its Dowel holes operation. */
function pinName(subject: OperationRuleSubject, crossing: KeepOutCrossing) {
  const { zone } = crossing
  const cut = subject.plate.operations.find(({ id }) => id === zone.operationId)
  return `the pin in hole ${zone.hole} of ${cut?.name ?? "Dowel holes"} (X ${mm(zone.x)}, Y ${mm(zone.y)})`
}

const keepOut: StageRule<"operation"> = {
  id: "dowels/keep-out",
  stage: "operation",
  label: "Clear of standing dowel pins",
  description:
    "After a Dowel holes operation, pins stand in its holes for the operations after it. Travel over a pin is lifted over its top automatically; a cut, a laser's move or a move that cannot be lifted inside a pin's keep-out zone would hit it.",
  severity: "error",
  configurable: false,
  test: (subject) => !crossingsOf(subject).length,
  explain: ({ first }) => {
    const crossings = crossingsOf(first)
    const crossing = crossings.at(0)
    const more =
      crossings.length > 1
        ? `, and ${plural(crossings.length - 1, "more line")}`
        : ""
    const line = crossing ? ownLine(first.operation, crossing.line) : null
    const what = crossing?.cutting ? "cuts" : "moves"
    return {
      problem: crossing
        ? `${first.operation.name} ${what} inside the keep-out of ${pinName(first, crossing)} on line ${line}${more}: the tool would hit the pin.`
        : `${first.operation.name} goes inside a standing dowel pin's keep-out.`,
      advice:
        "Move the hole away from what the operation cuts, lower the Dowel holes operation's Keep-out margin or Pin height, or run this operation before the Dowel holes.",
      about: operationSubject(first.operation.id),
      places: crossings.map((item) => pinPlace(first.plate, item.zone)),
    }
  },
  fixes: editOperation,
}

/** What standing dowel pins leave to check of the operations after them. */
export const DOWEL_RULES: readonly StageRule<"operation">[] = [keepOut]
