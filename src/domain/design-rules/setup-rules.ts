import type { StageRule } from "../rules/stages"

/** A rule checked on the plate's setup by its own check, with no moves of its own to test. */
const setupRule = (
  rule: Omit<StageRule<"move">, "stage" | "configurable" | "test" | "locate">
): StageRule<"move"> => ({
  ...rule,
  stage: "move",
  configurable: true,
  test: () => true,
  locate: () => [],
})

/**
 * Fixtures, the bed among them, and the stock must not take up the same space: a vise left on
 * the MDF bed, two beds at once, stock sunk into a vise's body. The check compares their solid
 * boxes, which is what this rule's setting turns on and off; it holds no moves of its own.
 */
export const setupOverlap = setupRule({
  id: "setup-overlap",
  label: "Overlapping fixtures and stock",
  description:
    "Two fixtures, or a fixture and the stock, must not take up the same space on the bed.",
  severity: "warning",
  explain: () => ({
    problem: "take up the same space",
    advice: "Move one of them, or turn off the one that is not on the machine.",
  }),
})

/**
 * The rules below check how the stock is held (plate/workholding-check.ts): the first wherever
 * the stock is, the others where it stands between clamping fixtures, such as a vise's jaws.
 */

/** The stock stands on a fixture's top, the bed's or the machine's table, or is held by a rotary module. */
export const stockSupported = setupRule({
  id: "stock-supported",
  label: "Stock rests on something",
  description:
    "The stock's underside must rest on the bed, a wasteboard, parallels or a vise, not float above them.",
  severity: "warning",
  explain: () => ({
    problem: "does not rest on anything",
    advice: "Place it on a fixture point, or on the bed.",
  }),
})

/** Each clamping face the stock stands in front of touches it, and one faces each of its sides. */
export const jawsTouchStock = setupRule({
  id: "vise-jaws-touch",
  label: "Jaws on the stock",
  description:
    "Stock in a vise must touch both jaws: one on each side, without a gap.",
  severity: "warning",
  explain: () => ({
    problem: "does not touch the stock",
    advice: "Close the jaw on the stock.",
  }),
})

/**
 * How much of the stock's height the jaws hold: at least a depth, and at least a share of it. The
 * depth's default, 2.5 mm, passes thin stock on the Z1 vise's 2.92 mm step.
 */
export const gripDepth = setupRule({
  id: "vise-grip",
  label: "Grip in the jaws",
  description:
    "How much of the stock's height the jaws hold: at least this, and at least the share of its height below.",
  severity: "warning",
  parameters: [
    {
      id: "depth",
      label: "Depth",
      unit: "mm",
      min: 0,
      max: 100,
      default: 2.5,
    },
    {
      id: "share",
      label: "Share of its height",
      unit: "%",
      min: 0,
      max: 100,
      default: 33,
    },
  ],
  explain: () => ({
    problem: "is held too shallow",
    advice: "Lower the stock in the jaws, or take parallels out from under it.",
  }),
})

/** The stock's middle is within the limit of the jaws' middle, along their width. */
export const stockCentred = setupRule({
  id: "vise-centred",
  label: "Stock centred in the jaws",
  description:
    "How far the stock's middle may be from the jaws' middle along their width: off-centre stock twists the movable jaw and holds less.",
  severity: "warning",
  limit: { unit: "mm", min: 0, max: 1_000, default: 10 },
  explain: () => ({
    problem: "is off-centre in the jaws",
    advice: "Centre the stock between the jaws' ends.",
  }),
})

/** A cut at the stock's side against a jaw stays this far above the jaw's top. */
export const cutAboveJaws = setupRule({
  id: "vise-jaw-clearance",
  label: "Cuts clear of the jaws",
  description:
    "How far above a jaw's top a cut must stay where the tool reaches the stock's side against the jaw: the stock must stand that much proud of the jaws.",
  severity: "warning",
  limit: { unit: "mm", min: 0, max: 100, default: 1 },
  explain: () => ({
    problem: "cuts too close to a jaw's top",
    advice: "Raise the stock on parallels, or cut less deep at its side.",
  }),
})

/** No move takes the tool into a fixture: a vise, a clamp, parallels, the vacuum bed's rim. */
export const movesClearFixtures = setupRule({
  id: "fixture-collision",
  label: "Moves clear of fixtures",
  description:
    "A tool must not move into a fixture other than the bed or a wasteboard, which cuts are meant to reach.",
  severity: "error",
  explain: () => ({
    problem: "moves the tool into a fixture",
    advice: "Keep the toolpath clear of the fixture, or move it.",
  }),
})

/**
 * Stock on a 4th axis sweeps a circle about its rotation axis as it turns, as far as its
 * furthest edge: nothing that stays still, the module's base and rail, another fixture or the
 * bed, may be within it along the stock's length.
 */
export const stockSwingsClear = setupRule({
  id: "rotary-swing",
  label: "Stock turns clear",
  description:
    "Stock on a 4th axis must clear the module's base, the bed and other fixtures as it turns.",
  severity: "error",
  explain: () => ({
    problem: "hits something as it turns",
    advice: "Use smaller stock, or move what it hits.",
  }),
})

/** A program that turns the rotary axis (A) needs a 4th axis on the plate, along X. */
export const rotaryAxisPresent = setupRule({
  id: "rotary-axis",
  label: "4th axis for A moves",
  description:
    "A program that turns the rotary axis (A) needs a 4th axis module on the plate, its axis along X.",
  severity: "error",
  explain: () => ({
    problem: "turns the rotary axis without a 4th axis",
    advice: "Add the 4th axis module, or export the program without A moves.",
  }),
})

/** The rules a plate's setup is checked against, whatever its machine. */
export const SETUP_RULES: readonly StageRule<"move">[] = [
  setupOverlap,
  stockSupported,
  jawsTouchStock,
  gripDepth,
  stockCentred,
  cutAboveJaws,
  movesClearFixtures,
  stockSwingsClear,
  rotaryAxisPresent,
]
