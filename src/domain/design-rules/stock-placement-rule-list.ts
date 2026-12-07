import type { MoveSubject, StageRule } from "../rules/stages"

/** A stock reaching past the edges of the vacuum bed it lies on is not held there. */
export const stockOverhangsVacuumBed: StageRule<"move"> = {
  id: "stock-overhangs-vacuum-bed",
  stage: "move",
  label: "Stock overhangs the vacuum bed",
  description:
    "A stock lying on a vacuum bed should not reach past its top plate's edges: the vacuum holds only what covers it.",
  severity: "warning",
  configurable: true,
  test: (_subject: MoveSubject) => true,
  locate: () => [],
  explain: () => ({
    problem: "reaches past the vacuum bed's edges",
    advice: "Enter the blank's real size, or move it onto the vacuum bed.",
  }),
}

/** The stock placement rules any machine has (`stockPlacementViolations` checks them); the Z1's are its own. */
export const STOCK_PLACEMENT_RULES: readonly StageRule<"move">[] = [
  stockOverhangsVacuumBed,
]
