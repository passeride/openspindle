import type { StageRule } from "../rules/stages"

/**
 * Fixtures, the bed among them, and the stock must not take up the same space: a vise left on
 * the MDF bed, two beds at once, stock sunk into a vise's body. The check compares their solid
 * boxes, which is what this rule's setting turns on and off; it holds no moves of its own.
 */
export const setupOverlap: StageRule<"move"> = {
  id: "setup-overlap",
  stage: "move",
  label: "Overlapping fixtures and stock",
  description:
    "Two fixtures, or a fixture and the stock, must not take up the same space on the bed.",
  severity: "warning",
  configurable: true,
  test: () => true,
  locate: () => [],
  explain: () => ({
    problem: "take up the same space",
    advice: "Move one of them, or turn off the one that is not on the machine.",
  }),
}

/** The rules a plate's setup is checked against, whatever its machine. */
export const SETUP_RULES: readonly StageRule<"move">[] = [setupOverlap]
