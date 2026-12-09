import { screwHeads } from "@/domain/plate/stock-holders"
import type {
  ViewerPinSet,
  ViewerPlate,
  ViewerToolRun,
} from "@/components/workspace/viewer/viewer-input"
import { dowelPinsId, standingPins } from "@/domain/compile/dowel-keep-out"
import { kitForPlate } from "@/domain/fixtures/catalog"
import { activePlate } from "@/domain/plate/active"
import type { CompiledPlate } from "@/domain/compile/compile"
import type { GCodeProgram } from "@/domain/nc/gcode"
import { plateToolpathBounds } from "@/domain/compile/toolpath-bounds"
import type { Plate } from "@/domain/plate/plate"
import { toolShape } from "@/domain/tools/tool-shape"
import type { Tool } from "@/domain/tools/tool"
import { anchorDisplayName, bedAnchors } from "@/domain/anchors/stored-anchors"
import { machineProgram } from "@/app/workspace/machine-program"
import { inStockFrame } from "@/domain/nc/rotary"
import { workRotaryAxis } from "@/domain/plate/workholding"
import type { RuleSettings } from "@/machine/contract"
import { toolSetterPlacement } from "@/domain/fixtures/makera-z1/tool-setter-placement"

/** How a run's tool is drawn: its 3D model, or else its shape. */
type ToolLook = Pick<ViewerToolRun, "shape" | "model">
const NO_TOOL: ToolLook = { shape: null, model: null }

const viewerPlates = new WeakMap<
  Plate,
  { viewerPlate: ViewerPlate; library: readonly Tool[]; settings: RuleSettings }
>()
const DEFAULT_RULE_SETTINGS: RuleSettings = {}

/**
 * The tools in the spindle through the program: each section's active tool, looked up in the
 * plate's tool table and the library, from its change on, so a tool shows before its first
 * move and while the probe probes. Before a section's operation changes tools, its lines are
 * the implicit tool's (the table's entry without a number), or else the tool still in the
 * spindle's.
 */
function toolRuns(
  plate: Plate,
  compiled: CompiledPlate,
  library: readonly Tool[]
): ViewerToolRun[] {
  const looks = new Map<number | null, ToolLook>()
  for (const entry of plate.tools) {
    const tool = library.find((item) => item.id === entry.toolId)
    looks.set(
      entry.number,
      tool ? { shape: toolShape(tool), model: tool.model } : NO_TOOL
    )
  }
  const runs: ViewerToolRun[] = []
  for (const section of compiled.sections) {
    const { startLine, endLine, segmentStart, segmentEnd } = section
    const previous = runs.at(-1)
    const inherited = section.tool === null && !looks.has(null)
    const tool = inherited ? (previous?.tool ?? null) : section.tool
    const { shape, model } = inherited
      ? (previous ?? NO_TOOL)
      : (looks.get(section.tool) ?? NO_TOOL)
    // Each tool change starts a run, as a probing operation's does after another's.
    if (
      section.kind !== "tool-change" &&
      previous?.tool === tool &&
      previous.shape === shape &&
      previous.model === model &&
      previous.segmentEnd === segmentStart
    )
      runs[runs.length - 1] = { ...previous, lineEnd: endLine, segmentEnd }
    else
      runs.push({
        lineStart: startLine,
        lineEnd: endLine,
        segmentStart,
        segmentEnd,
        tool,
        shape,
        model,
      })
  }
  return runs
}

/**
 * The plate's standing dowel pins as the view draws them: each through the stock into the
 * spoilboard and up to its height above the stock, with its keep-out round it. Pins put in after
 * their operation stand from the line after its program, where the program stops for them.
 */
function viewerPins(plate: Plate, compiled: CompiledPlate): ViewerPinSet[] {
  const machined = activePlate(plate)
  const [ox, oy, oz] = plate.setup.workOrigin
  return standingPins(machined, kitForPlate(machined)).map((set) => {
    const span = compiled.spans.find(
      ({ operationId }) => operationId === set.operationId
    )
    return {
      id: dowelPinsId(set.operationId),
      fromLine: set.installed || !span ? null : span.endLine + 1,
      pins: set.zones.map((zone) => {
        const bottom = zone.stockBottom - set.depth
        return {
          bottom: [ox + zone.x, oy + zone.y, oz + bottom],
          radius: zone.pinRadius,
          height: zone.pinTop - bottom,
          keepOut: {
            radius: zone.pinRadius + zone.margin,
            bottom: oz + zone.stockTop,
            top: oz + zone.top,
          },
        }
      }),
    }
  })
}

/**
 * What the 3D viewer draws for a plate: its compiled program at its single work origin, as its
 * machine moves through it (`machine`, such as a Run's plan from where the machine was, else the
 * plate's own placement), and the library's tools on its tool table. Cached per plate object, so
 * an unchanged plate keeps the same viewer plate.
 */
export function toViewerPlate(
  plate: Plate,
  compiled: CompiledPlate,
  library: readonly Tool[],
  machine: GCodeProgram | null = null,
  settings: RuleSettings = DEFAULT_RULE_SETTINGS
): ViewerPlate {
  const cached = viewerPlates.get(plate)
  // On a 4th axis, the moves are drawn on the stock as it stands at A 0.
  const axis = workRotaryAxis(plate.setup)
  const onStock = (program: GCodeProgram) =>
    axis ? inStockFrame(program, axis) : program
  const program = onStock(compiled.program)
  const machineProgramOf = onStock(
    machine ?? machineProgram(plate, compiled.program)
  )
  if (
    cached?.viewerPlate.program === program &&
    cached.viewerPlate.machineProgram === machineProgramOf &&
    cached.library === library &&
    cached.settings === settings
  )
    return cached.viewerPlate
  const anchors = plate.setup.anchors
  const toolpath = plateToolpathBounds(plate)
  const viewerPlate: ViewerPlate = {
    id: plate.id,
    operationColors: compiled.spans.flatMap((span) => {
      const color = plate.operations.find(
        (operation) => operation.id === span.operationId
      )?.displayColor
      return color
        ? [{ startLine: span.startLine, endLine: span.endLine, color }]
        : []
    }),
    name: plate.name,
    program,
    machineProgram: machineProgramOf,
    tools: toolRuns(plate, compiled, library),
    toolpathBounds: toolpath.ok ? toolpath.bounds : null,
    reference: plate.setup.reference,
    stock: plate.setup.stock,
    stockAnchor: plate.setup.stockAnchor,
    workOrigin: plate.setup.workOrigin,
    storedAnchors: bedAnchors(anchors ?? undefined).map((anchor) => ({
      ...anchor,
      name: anchorDisplayName(anchor, anchors?.source === "factory"),
    })),
    ...(anchors ? { anchorSetup: anchors } : {}),
    fixtures: plate.setup.fixtures,
    screws: screwHeads(plate.setup),
    deviceId: plate.setup.deviceId,
    toolSetter: toolSetterPlacement(plate, settings),
    pins: viewerPins(plate, compiled),
  }
  viewerPlates.set(plate, { viewerPlate, library, settings })
  return viewerPlate
}
