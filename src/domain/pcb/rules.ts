import { stockCuts } from "../compile/stock-depth"
import { operationSubject } from "../diagnostics"
import type { Area } from "../diagnostics"
import { translation } from "../geometry/frame"
import { formatMillimetres } from "../geometry/millimetres"
import { boxRect, contains, mapRect, rectAt } from "../geometry/rect"
import type { Rect } from "../geometry/rect"
import type { Operation } from "../operations/operation"
import type { Plate } from "../plate/plate"
import { probesGrid } from "../probing/tasks/grid/rules"
import { editOperation } from "../rules/diagnostics"
import type { OperationRuleSubject, StageRule } from "../rules/stages"
import { MASK_COVERED_NOTE } from "./manifest.mjs"
import type { PCBOperationData } from "./operation-data"
import {
  isSpringMounted,
  operationGroup,
  operationRole,
} from "./operation-settings"
import { plotOrigin } from "./plot-origin"
import { PCB_PROCESS_RULES } from "./process"
import { pcbSide, referenceSide, sameSide, sideText } from "./sides"

const mm = (value: number) => formatMillimetres(Number(value.toFixed(2)))

/** A rectangle's X and Y ranges, to hundredths: "X -67.4…-1.73, Y -101.47…-74.4". */
const ranges = ({ min, max }: Rect) =>
  `X ${mm(min[0])}…${mm(max[0])}, Y ${mm(min[1])}…${mm(max[1])}`

/**
 * Where a PCB operation's cuts leave the stock as placed: on the bed, and with the stock from the
 * work origin, which stands for the origin KiCad plotted the program from; whether they miss the
 * stock altogether. Null for another operation, without stock or cuts, or with its cuts on the
 * stock.
 */
function boardBeyondStock(subject: OperationRuleSubject): {
  readonly area: Area
  readonly cuts: Rect<"work">
  readonly stock: Rect<"work">
  readonly apart: boolean
} | null {
  if (subject.operation.source.kind !== "pcb") return null
  const placed = stockCuts(subject)
  const { stock, stockAnchor, workOrigin } = subject.plate.setup
  if (!placed || !stock) return null
  const cuts = boxRect<"bed">(placed.area)
  const onBed = rectAt<"bed">(
    [stockAnchor[0], stockAnchor[1]],
    [stock.width, stock.depth]
  )
  if (contains(onBed, cuts)) return null
  const fromOrigin = translation<"bed", "work">([
    -workOrigin[0],
    -workOrigin[1],
  ])
  return {
    area: placed.area,
    cuts: mapRect(cuts, fromOrigin),
    stock: mapRect(onBed, fromOrigin),
    apart:
      cuts.max[0] < onBed.min[0] ||
      cuts.max[1] < onBed.min[1] ||
      cuts.min[0] > onBed.max[0] ||
      cuts.min[1] > onBed.max[1],
  }
}

const boardOnStock: StageRule<"operation"> = {
  id: "pcb/outside-stock",
  stage: "operation",
  label: "PCB on the stock",
  description:
    "A PCB program keeps the origin KiCad plotted it from. Plotted from the page origin rather than a drill/place file origin at the work origin, the board lands beside the stock.",
  severity: "warning",
  configurable: false,
  test: (subject) => !boardBeyondStock(subject),
  explain: ({ first }) => {
    const beyond = boardBeyondStock(first)
    const { name } = first.operation
    return {
      problem: beyond
        ? `${name} ${beyond.apart ? "cuts outside the stock" : "reaches beyond the stock"}: ${ranges(beyond.cuts)} mm from the work origin, where the stock is ${ranges(beyond.stock)}.`
        : `${name} reaches beyond the stock.`,
      advice:
        "In KiCad, put the drill/place file origin where the work origin falls relative to the board (Place › Drill/Place File Origin), plot with Use drill/place file origin and drill files from the same origin, then replace this operation's file.",
      about: operationSubject(first.operation.id),
      places: beyond ? [beyond.area] : [],
    }
  },
  fixes: editOperation,
}

/** How far below the plot origin a coordinate may lie, as rounding leaves it, mm. */
const BELOW_ORIGIN = 0.05

/** How far from the plot origin a board outline may start, mm. */
const OUTLINE_FROM_ORIGIN = 0.5

/** How far a layer's coordinates may reach beyond the board outline's, mm, as pads on its edge do. */
const BEYOND_OUTLINE = 0.5

/** The extent of the plate's first board outline other than `except`, with its name; null without one. */
function boardOutline(
  plate: Plate,
  except: Operation
): (Rect & { readonly name: string }) | null {
  for (const operation of plate.operations) {
    if (operation === except || operation.source.kind !== "pcb") continue
    const { data } = operation.source
    if (data.file.role !== "outline") continue
    const { min, max } = plotOrigin(data)
    if (min && max) return { name: operation.name, min, max }
  }
  return null
}

/** Whether a rectangle lies within another, widened by `margin`. */
const within = (inner: Rect, outer: Rect, margin: number) =>
  inner.min[0] >= outer.min[0] - margin &&
  inner.min[1] >= outer.min[1] - margin &&
  inner.max[0] <= outer.max[0] + margin &&
  inner.max[1] <= outer.max[1] + margin

/**
 * Why a PCB operation's file was not plotted from a drill/place file origin on the board's
 * bottom-left corner, as its coordinates tell: some left of or below its origin; for the board
 * outline, which reaches the board's corner, starting away from it; for another layer, lying
 * beyond the plate's board outline, so the two were plotted from different origins. The file's
 * own word that it was plotted from the page origin only adds to a reason. Null where it was, or
 * the coordinates do not tell.
 */
function plotOriginProblem({
  operation,
  plate,
}: OperationRuleSubject): string | null {
  if (operation.source.kind !== "pcb") return null
  const { data } = operation.source
  const { pageOrigin, min, max } = plotOrigin(data)
  if (!min || !max) return null
  const hint = pageOrigin
    ? " (the file says it was plotted from KiCad's page origin)"
    : ""
  const [x, y] = min
  if (x < -BELOW_ORIGIN || y < -BELOW_ORIGIN)
    return `reaches ${x < -BELOW_ORIGIN ? `X ${mm(x)}` : `Y ${mm(y)}`} mm, left of or below its origin${hint}, so its drill/place file origin is not on the board's bottom-left corner`
  if (data.file.role === "outline") {
    if (x > OUTLINE_FROM_ORIGIN || y > OUTLINE_FROM_ORIGIN)
      return `starts at X ${mm(x)}, Y ${mm(y)} mm from its origin${hint}, so its drill/place file origin is not on the board's bottom-left corner`
    return null
  }
  const outline = boardOutline(plate, operation)
  if (outline && !within({ min, max }, outline, BEYOND_OUTLINE))
    return `lies at ${ranges({ min, max })} mm, beyond the board outline of ${outline.name} at ${ranges(outline)} mm${hint}, so the two were not plotted from the same origin`
  return null
}

const plotOriginBottomLeft: StageRule<"operation"> = {
  id: "pcb/plot-origin",
  stage: "operation",
  label: "PCB plotted from its bottom-left corner",
  description:
    "Gerber and drill files plotted from a drill/place file origin on the board's bottom-left corner machine from that corner, which the work origin then stands for, as the stock's front-left corner.",
  severity: "warning",
  configurable: true,
  test: (subject) => !plotOriginProblem(subject),
  explain: ({ first }) => ({
    problem: `${first.operation.name} ${plotOriginProblem(first) ?? "was not plotted from the board's bottom-left corner"}.`,
    advice:
      "In KiCad, put the drill/place file origin on the board's bottom-left corner (Place › Drill/Place File Origin), plot with Use drill/place file origin and the drill files from the same origin, then replace this operation's file.",
    about: operationSubject(first.operation.id),
  }),
  fixes: editOperation,
}

/** A milled mask operation's data (Front mask or Back mask, not the laser's); null for another. */
function millMask({
  operation,
}: OperationRuleSubject): PCBOperationData | null {
  if (operation.source.kind !== "pcb") return null
  const { data } = operation.source
  return operationGroup(data.file.role) === "mask" ? data : null
}

/**
 * Whether a milled mask operation cuts at a fixed depth without a height map probed on its
 * plate before it: its rigid tool then follows the bed rather than the board. A spring-loaded
 * tool rides the board's surface and needs none.
 */
function maskWithoutHeightMap(subject: OperationRuleSubject): boolean {
  const data = millMask(subject)
  if (!data || isSpringMounted(data.generatedValues ?? data.values))
    return false
  const { operations } = subject.plate
  const index = operations.findIndex(({ id }) => id === subject.operation.id)
  return !operations
    .slice(0, Math.max(0, index))
    .some(({ source }) => source.kind === "probing" && source.task === "grid")
}

const maskHeightMap: StageRule<"operation"> = {
  id: "pcb/mask-height-map",
  stage: "operation",
  label: "Milled mask follows a height map",
  description:
    "Milled mask clearing cuts a few hundredths of a millimetre deep, less than a board varies in height across the bed. A rigid tool follows the board only along a height map probed before it; a spring-loaded tool rides the surface and needs none.",
  severity: "warning",
  configurable: true,
  test: (subject) => !maskWithoutHeightMap(subject),
  explain: ({ first }) => ({
    problem: `${first.operation.name} clears mask with a rigid tool, and no height map is probed on this plate before it.`,
    advice:
      "Probe a height map on this plate before the mask operation, on bare copper: before the mask is applied, or on spots left taped, with the board kept on its dowels. Or set the operation's Tool mount to Spring-loaded for a spring-loaded engraver.",
    about: operationSubject(first.operation.id),
  }),
  fixes: editOperation,
}

/** What a milled mask operation's program leaves covered, as its note says; null for none. */
function coveredOpenings(subject: OperationRuleSubject): string | null {
  if (!millMask(subject) || subject.operation.source.kind !== "pcb") return null
  const nc = subject.operation.source.nc ?? ""
  const note = nc
    .split("\n", 12)
    .find((line) => line.startsWith(`; ${MASK_COVERED_NOTE}`))
  if (!note) return null
  return note.slice(`; ${MASK_COVERED_NOTE}`.length).replace(/^\s*\d+\.\s*/, "")
}

const maskOpeningsCovered: StageRule<"operation"> = {
  id: "pcb/mask-covered",
  stage: "operation",
  label: "Mask openings fit the tool",
  description:
    "A milled mask opening narrower than the tool's effective diameter after the pad inset is skipped, and its pad stays covered.",
  severity: "warning",
  configurable: true,
  test: (subject) => !coveredOpenings(subject),
  explain: ({ first }) => ({
    problem: `${first.operation.name}: ${coveredOpenings(first) ?? "some mask openings are narrower than the tool and stay covered."}`,
    advice:
      "Choose a narrower tool or a smaller pad inset, or clear those pads another way, such as with the laser.",
    about: operationSubject(first.operation.id),
  }),
  fixes: editOperation,
}

/**
 * How a PCB operation machines against its plate's reference operation (`referenceSide`): null
 * where alike, or where it is the reference; `other-layer` for a layer whose file puts it on the
 * other side than the reference's own layer (a front silkscreen with back copper), which belongs
 * on a plate of its own for that side; `misaligned` otherwise: a drill file or the outline from
 * another side, or a flip about another X, whose cuts would not line up with the board.
 */
function sideMismatch({ operation, plate }: OperationRuleSubject) {
  const side = pcbSide(operation)
  const reference = side && referenceSide(plate)
  if (
    !side ||
    !reference ||
    reference.operation.id === operation.id ||
    sameSide(side, reference.side)
  )
    return null
  const otherLayer =
    side.fixed && reference.side.fixed && side.side !== reference.side.side
  return { side, reference, otherLayer }
}

const misaligned = (subject: OperationRuleSubject) =>
  sideMismatch(subject)?.otherLayer === false

const otherSideLayer = (subject: OperationRuleSubject) =>
  sideMismatch(subject)?.otherLayer === true

const sameBoardSide: StageRule<"operation"> = {
  id: "pcb/same-side",
  stage: "operation",
  label: "PCB machined from one side",
  description:
    "A plate's PCB operations machine one board in one setup: its holes and outline line up with its copper only when they machine from the copper's side, mirrored about the same X on the back.",
  severity: "error",
  configurable: false,
  test: (subject) => !misaligned(subject),
  explain: ({ first }) => {
    const mismatch = sideMismatch(first)
    const { name } = first.operation
    return {
      problem: mismatch
        ? `${name} machines from ${sideText(mismatch.side)}, but ${mismatch.reference.operation.name} from ${sideText(mismatch.reference.side)}, so its cuts would not line up with the board.`
        : `${name} machines from another side than the plate's other PCB operations.`,
      advice:
        "Machine the holes and outline from the copper's side, mirrored about the same X on the back: Align sets them to match.",
      about: operationSubject(first.operation.id),
    }
  },
  fixes: {
    // A drill or outline takes the reference's side and axis; copper and mask, whose file
    // decides their side, only its axis.
    offer: (failure) => {
      const mismatch = sideMismatch(failure.first)
      if (!mismatch || mismatch.otherLayer) return editOperation.offer(failure)
      const { side, mirrorAxis } = mismatch.reference.side
      return [
        {
          kind: "pcb-side",
          operationId: failure.first.operation.id,
          side,
          mirrorAxis,
        },
      ]
    },
  },
}

const otherSideLayers: StageRule<"operation"> = {
  id: "pcb/other-side-layer",
  stage: "operation",
  label: "PCB layers of the other side on their own plate",
  description:
    "A layer of the board's other side, such as a front silkscreen on a board whose copper is on the back, is made with the board flipped: on a plate of its own for that side, not in the same setup as the copper.",
  severity: "warning",
  configurable: false,
  test: (subject) => !otherSideLayer(subject),
  explain: ({ first }) => {
    const mismatch = sideMismatch(first)
    const { name } = first.operation
    return {
      problem: mismatch
        ? `${name} works ${sideText(mismatch.side)}, but ${mismatch.reference.operation.name} ${sideText(mismatch.reference.side)}: they cannot run in one setup.`
        : `${name} works the other side of the board than the plate's copper.`,
      advice:
        "Suppress it on this plate and make it on a plate of its own for that side, with the board flipped onto its alignment pins.",
      about: operationSubject(first.operation.id),
    }
  },
  fixes: editOperation,
}

/**
 * The checks of a plate's board as a whole: its holes and outline from its copper's side, and
 * the other side's layers apart. The design rule check lists them with the moves' problems.
 */
export const PCB_SIDE_RULES: readonly StageRule<"operation">[] = [
  sameBoardSide,
  otherSideLayers,
]

/** Whether an operation isolates copper: a PCB operation of a Front or Back copper file. */
function isolatesCopper({ source }: Operation): boolean {
  if (source.kind !== "pcb") return false
  const role = operationRole(source.data.file)
  return role === "front" || role === "back"
}

/**
 * Where a height map goes among a plate's operations: before its first copper isolation, and
 * before the Z surfaces ahead of that, since a later grid measures from its own first point
 * (`touch-off/before-grid`); at the end without copper isolation.
 */
export function heightMapIndex(plate: Plate): number {
  const index = plate.operations.findIndex(
    (operation) =>
      isolatesCopper(operation) ||
      (operation.source.kind === "probing" &&
        operation.source.task === "touch-off")
  )
  const isolation = plate.operations.findIndex(isolatesCopper)
  return index < 0 || isolation < 0 ? plate.operations.length : index
}

const copperHeightMap: StageRule<"run"> = {
  id: "pcb/height-map",
  stage: "run",
  label: "Height map for copper isolation",
  description:
    "Copper isolation cuts a few hundredths of a millimetre deep: a board that is not flat to that, or not level on the bed, leaves copper uncut where it is high and cuts too deep where it is low. A height map lets the machine follow it.",
  severity: "warning",
  configurable: false,
  test: ({ plate, operation, machine }) =>
    !plate ||
    operation !== null ||
    !plate.operations.some(isolatesCopper) ||
    probesGrid(plate) ||
    machine.compensation !== null,
  explain: () => ({
    problem:
      "This plate isolates copper without a height map: it probes none, and the machine applies none. Isolation only a few hundredths deep needs the board's flatness measured.",
    advice:
      "Add a Height map probing operation before the copper isolation, so the machine follows the board's surface.",
  }),
  fixes: { offer: () => [{ kind: "add-height-map" }] },
}

/**
 * PCB operations, whose programs keep KiCad's plot origin: plotted from the board's bottom-left
 * corner, their cuts must land on the stock, all machined from the same side.
 */
export const PCB_RULES: readonly StageRule<"operation">[] = [
  plotOriginBottomLeft,
  boardOnStock,
  ...PCB_SIDE_RULES,
  maskHeightMap,
  maskOpeningsCovered,
  ...PCB_PROCESS_RULES,
]

/** What a plate's PCB operations depend on in the machine: a height map under copper isolation. */
export const PCB_RUN_RULES: readonly StageRule<"run">[] = [copperHeightMap]
