import { ruleSetting } from "@/machine/contract"
import { ruleParameters } from "@/domain/rules/settings"
import type { RuleSettings } from "@/machine/contract"
import { PLATE_SUBJECT, error, warning } from "../diagnostics"
import type { Place } from "../diagnostics"
import { fixtureBounds, namedFixtures } from "../fixtures/definitions"
import { stockOverToolSetter } from "../fixtures/makera-z1/design-rules"
import { toolSetterPlacement } from "../fixtures/makera-z1/tool-setter-placement"
import type { Plate } from "../plate/plate"
import type { StageRule } from "../rules/stages"
import { stockOverhangsVacuumBed } from "./stock-placement-rule-list"
import type { DesignRuleViolation } from "./check"

/** How far below or above a vacuum bed's top a stock lying on it may be, mm. */
const RESTING = 0.5
/** How far past a vacuum bed's top a stock may reach before it overhangs, mm. */
const OVERHANG = 0.5

const mm = (value: number) => `${Math.round(value * 10) / 10}`
const code = (rule: string) => `design-rule/${rule}`

/** The stock's footprint on the bed, and its bottom; null without stock. */
function stockFootprint(plate: Plate) {
  const { stock, stockAnchor } = plate.setup
  if (!stock) return null
  return {
    min: [stockAnchor[0], stockAnchor[1]] as const,
    max: [stockAnchor[0] + stock.width, stockAnchor[1] + stock.depth] as const,
    bottom: stockAnchor[2],
    top: stockAnchor[2] + stock.height,
  }
}

function violation(
  rule: StageRule<"move">,
  severity: "error" | "warning",
  message: string,
  suggestion: string,
  places: readonly Place[]
): DesignRuleViolation {
  const report = severity === "error" ? error : warning
  return {
    ...report(code(rule.id), message, { subject: PLATE_SUBJECT, places }),
    rule: rule.id,
    label: rule.label,
    suggestion,
    lineCount: 0,
    lines: [],
  }
}

/** The stock covering the fixed tool setter (with the rule's margin), as the Z1 places it. */
function stockOverSetter(
  plate: Plate,
  settings: RuleSettings
): DesignRuleViolation | null {
  const setting = ruleSetting(stockOverToolSetter, settings)
  if (setting.severity === "ignore") return null
  const stock = stockFootprint(plate)
  const setter = toolSetterPlacement(plate, settings)
  if (!stock || !setter) return null
  const { margin } = ruleParameters(
    stockOverToolSetter,
    settings[stockOverToolSetter.id]
  )
  const [x, y] = setter.center
  // The nearest point of the stock's footprint to the setter's axis.
  const nearX = Math.min(Math.max(x, stock.min[0]), stock.max[0])
  const nearY = Math.min(Math.max(y, stock.min[1]), stock.max[1])
  if (Math.hypot(nearX - x, nearY - y) >= setter.radius + margin) return null
  return violation(
    stockOverToolSetter,
    setting.severity,
    `The stock covers the tool setter at X ${mm(x)} Y ${mm(y)}: a blank can't sit there, and tools couldn't be measured. Enter the blank's real size or move it.`,
    "Enter the blank's real size, or move it clear of the tool setter.",
    [
      setter,
      {
        kind: "area",
        min: [stock.min[0], stock.min[1], stock.top],
        max: [stock.max[0], stock.max[1], stock.top],
      },
    ]
  )
}

/** The stock reaching past the top of a vacuum bed it lies on. */
function stockOverhang(
  plate: Plate,
  settings: RuleSettings
): DesignRuleViolation | null {
  const setting = ruleSetting(stockOverhangsVacuumBed, settings)
  if (setting.severity === "ignore") return null
  const stock = stockFootprint(plate)
  if (!stock) return null
  for (const { instance, name } of namedFixtures(plate.setup.fixtures)) {
    if (instance.definition.kind !== "vacuum-bed") continue
    const bed = fixtureBounds(instance)
    if (!bed || Math.abs(bed.max[2] - stock.bottom) > RESTING) continue
    const lies =
      stock.min[0] < bed.max[0] &&
      stock.max[0] > bed.min[0] &&
      stock.min[1] < bed.max[1] &&
      stock.max[1] > bed.min[1]
    if (!lies) continue
    const past = Math.max(
      bed.min[0] - stock.min[0],
      stock.max[0] - bed.max[0],
      bed.min[1] - stock.min[1],
      stock.max[1] - bed.max[1]
    )
    if (past <= OVERHANG) continue
    return violation(
      stockOverhangsVacuumBed,
      setting.severity,
      `The stock reaches ${mm(past)} mm past the edge of the ${name}: the vacuum holds only what covers it.`,
      "Enter the blank's real size, or move it onto the vacuum bed.",
      [
        {
          kind: "area",
          min: [stock.min[0], stock.min[1], stock.top],
          max: [stock.max[0], stock.max[1], stock.top],
        },
      ]
    )
  }
  return null
}

/**
 * What the plate's setup breaks, rather than its moves: the stock over the tool setter, or
 * overhanging the vacuum bed it lies on.
 */
export function stockPlacementViolations(
  plate: Plate,
  settings: RuleSettings
): DesignRuleViolation[] {
  return [
    stockOverSetter(plate, settings),
    stockOverhang(plate, settings),
  ].filter((found) => found !== null)
}
