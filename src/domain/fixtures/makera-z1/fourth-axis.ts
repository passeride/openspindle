import type { FixtureBounds, FixtureModel } from "@/domain/fixtures/definitions"
import type { StoredAnchorSetup } from "@/domain/anchors/stored-anchors"
import type { Point3 } from "@/domain/nc/gcode"
import { boxBottomPoints } from "@/domain/fixtures/mount-points"
import type { MountPoint } from "@/domain/fixtures/mount-points"
import { Fixture } from "../fixture"
import type { Chuck, Clamping } from "../fixture"

/*
 * Spinnvill's models of Makera's Z1 4th axis module are split from Makera's own model of it
 * (scripts/models/z1-fourth-axis.py), whose coordinates the measurements below are in: the
 * rotation axis along X at Y 0, Z 0, the base's underside at Z −45.
 */

/** Where the module's frame is from Makera's coordinates: its footprint centred, its underside at Z 0. */
const OFFSET: Point3 = [-92.15494, 19.630155, 45]
/** Its rotation axis runs along X at this Y of its frame… */
const AXIS_Y = OFFSET[1]
/** …and this height above its underside. */
const AXIS_Z = OFFSET[2]
const toFrame = (x: number) => x + OFFSET[0]

/** The chuck's body, whose face the stock's end seats against, and its jaws' front. */
const BODY_FACE = toFrame(38)
const JAW_FRONT = toFrame(51.9)
/**
 * A jaw's stepped edge, which faces the axis when its jaws are reversed: from the body to X 41.9,
 * to 46.9 and to the front, each step about 8 mm further from the axis than the one behind it.
 */
const STEPS = [
  { id: "inner", name: "inner", seat: BODY_FACE },
  { id: "middle", name: "middle", seat: toFrame(41.9) },
  { id: "outer", name: "outer", seat: toFrame(46.9) },
] as const
/**
 * The chuck's four jaws, on +Y, +Z, −Y and −Z of the axis: the way each slides, and how far from
 * the axis its flat inner face is as Makera draws it, which holds the stock as its jaws are
 * shipped. Reversed, the same jaw holds it on its steps, about 8 mm further out for each step
 * from the body.
 */
const JAW_SLIDES: readonly Point3[] = [
  [0, 1, 0],
  [0, 0, 1],
  [0, -1, 0],
  [0, 0, -1],
]
const JAW_FACES = [6.21, 6.18, 6.19, 6.13]
const STEP_RISE = [0, 7.93, 15.94]

/** The live centre's point, where the tailstock's frame has its origin. */
const CENTRE = 185.19
/** The aluminium bed's top, which the module stands on with the MDF bed taken off. */
const ALUMINIUM_BED = -6

/**
 * Where the Z1's configuration has its 4th axis module from Anchor 1 as the firmware ships
 * (`coordinate.rotation_offset_x`, `_y`, `_z` in configZ1.default): the X its chuck seats the
 * stock at, its rotation axis's Y, and how far above the axis its Z probe for the 4th axis
 * (M495 without F) touches the chuck's body, 3 mm behind that X.
 */
export const Z1_ROTARY = [12, 85.5, 23] as const

/** Where a device's configuration has the module, else where the firmware ships it. */
const rotaryOf = (anchors: StoredAnchorSetup) => anchors.rotary ?? Z1_ROTARY

/** The module's frame on the bed, its chuck's seat and axis where `rotary` has them. */
function moduleAt([seatX, axisY]: readonly number[]): Point3 {
  return [seatX - BODY_FACE, axisY - AXIS_Y, ALUMINIUM_BED]
}

/**
 * The module as solid boxes in its frame, measured from its model to about a millimetre: the
 * motor beside the headstock, the headstock and its feet, the base and its two rails, and the
 * chuck with its jaws.
 */
const SOLIDS: readonly FixtureBounds[] = [
  { min: [-140.155, -51.37, 0], max: [-82, -8, 46] },
  { min: [-140.155, -8, 0], max: [-122, 41.5, 66] },
  { min: [-122, 1, 0], max: [-88, 38, 62.5] },
  { min: [-122, -6.5, 0], max: [-88, 46.5, 13] },
  { min: [-88, -6.5, 0], max: [140.155, 46.5, 3.5] },
  { min: [-88, -6.5, 0], max: [140.155, 3.5, 8.5] },
  { min: [-88, 36.5, 0], max: [140.155, 46.5, 8.5] },
  { min: [-88, -12, 0], max: [-40.3, 51.37, 76.71] },
]

/** A point on the rotation axis at `x` of the module's frame. */
const onAxis = (
  id: string,
  name: string,
  x: number,
  centresStock?: true
): MountPoint => ({
  id,
  name,
  position: [x, AXIS_Y, AXIS_Z],
  ...(centresStock ? { centresStock } : {}),
})

/**
 * Which way the chuck's four jaws are on: as Makera ships them, gripping by their flat inner
 * faces, or reversed, end for end across the chuck, gripping larger stock on their steps.
 */
export type ChuckJaws = "normal" | "reversed"
const JAWS: Record<ChuckJaws, { suffix: string; name: string }> = {
  normal: { suffix: "", name: "" },
  reversed: { suffix: "-reversed-jaws", name: ", reversed jaws" },
}

/**
 * The Z1's 4th axis module, which turns the stock about X: its headstock with a four-jaw chuck,
 * and the base and rail its tailstock (`Z1FourthAxisTailstock`, a fixture of its own) slides
 * along. Its frame centres its footprint, its underside at Z 0; the axis is the centre of the
 * chuck's turned surfaces. The stock's end seats against the chuck's body, held 13.9 mm by its
 * jaws' flat faces; with reversed jaws, against one of their three steps, held 3.9 or 5 mm.
 * Its points are its footprint's, the jaws' front on the axis, and the seats, which centre the
 * stock's end on the axis.
 */
export class Z1FourthAxis extends Fixture {
  readonly id: string
  readonly name: string
  readonly kind = "rotary"
  readonly color = "#737b85"
  readonly defaultPosition: Point3 = moduleAt(Z1_ROTARY)
  readonly model: FixtureModel
  readonly mountPoints: readonly MountPoint[]
  /** Its chuck holds the stock's end, its seats looking +X along the axis; it does not move. */
  override readonly clamping: Clamping
  /** Its jaws, drawn on their own, which close on the stock. */
  override readonly chuck: Chuck

  constructor(readonly jaws: ChuckJaws = "normal") {
    super()
    const { suffix, name } = JAWS[jaws]
    this.id = `z1-fourth-axis${suffix}`
    this.name = `4th axis module${name}`
    this.model = {
      source: {
        kind: "bundled",
        url: `/models/makera-z1-fourth-axis${suffix}.glb`,
      },
      bounds: {
        min: [-140.154941, -51.369846, 0],
        max: [140.154941, 51.369846, 76.709954],
      },
      offset: OFFSET,
    }
    const seats =
      jaws === "normal"
        ? [onAxis("jaw-seat", "Jaws, seated", BODY_FACE, true)]
        : STEPS.map((step) =>
            onAxis(
              `jaw-step-${step.id}`,
              `Jaws, ${step.name} step`,
              step.seat,
              true
            )
          )
    this.mountPoints = [
      ...boxBottomPoints(this.model.bounds),
      onAxis("chuck-face", "Chuck face", JAW_FRONT),
      ...seats,
    ]
    const faces =
      jaws === "normal"
        ? [{ seat: BODY_FACE, depth: JAW_FRONT - BODY_FACE }]
        : STEPS.map(({ seat }, index) => ({
            seat,
            depth: (STEPS[index + 1]?.seat ?? JAW_FRONT) - seat,
          }))
    const named = jaws === "normal" ? "jaw" : "reversed-jaw"
    this.chuck = {
      axis: [AXIS_Y, AXIS_Z],
      jaws: JAW_SLIDES.map((slide, index) => ({
        source: {
          kind: "bundled",
          url: `/models/makera-z1-fourth-axis-${named}-${index}.glb`,
        },
        slide,
        steps:
          jaws === "normal"
            ? [{ from: BODY_FACE, to: JAW_FRONT, radius: JAW_FACES[index] }]
            : STEPS.map(({ seat }, step) => ({
                from: seat,
                to: STEPS[step + 1]?.seat ?? JAW_FRONT,
                radius: JAW_FACES[index] + STEP_RISE[step],
              })),
      })),
    }
    this.clamping = {
      holds: "end",
      axis: 0,
      facing: 1,
      closes: false,
      span: [AXIS_Y, AXIS_Y],
      faces: faces.map(({ seat, depth }) => ({
        at: seat,
        from: AXIS_Z,
        to: AXIS_Z,
        depth: Number(depth.toFixed(3)),
      })),
    }
  }

  override get solids() {
    return SOLIDS
  }

  /** It stands where the machine's configuration has it (`Z1_ROTARY`). */
  override registeredPosition(anchors: StoredAnchorSetup): Point3 {
    return moduleAt(rotaryOf(anchors))
  }
}

/** The tailstock's frame on the bed, on the module's rail, its centre where it stands by default. */
function tailstockAt(rotary: readonly number[]): Point3 {
  const [x, y, z] = moduleAt(rotary)
  return [x + CENTRE + OFFSET[0], y + AXIS_Y, z + AXIS_Z]
}

/**
 * The tailstock of the Z1's 4th axis module, which slides along its rail and is locked where its
 * live centre presses on the stock's end. Its frame has its origin at the centre's point on the
 * axis, looking −X towards the chuck; place it there for each job, which it does by itself while
 * it follows the stock. Its solids are its quill, with the centre, its body over the rails and its foot in the slot
 * between them, 3 mm below their top; its point is the centre's.
 */
export class Z1FourthAxisTailstock extends Fixture {
  readonly id = "z1-fourth-axis-tailstock"
  readonly name = "4th axis tailstock"
  readonly kind = "rotary"
  readonly color = "#737b85"
  /** On the module's rail, where the module stands by default. */
  readonly defaultPosition: Point3 = tailstockAt(Z1_ROTARY)
  readonly model: FixtureModel = {
    source: {
      kind: "bundled",
      url: "/models/makera-z1-fourth-axis-tailstock.glb",
    },
    bounds: { min: [0, -26, -39.5], max: [33.92, 26, 17.5] },
    offset: [-CENTRE, 0, 0],
  }
  readonly mountPoints: readonly MountPoint[] = [
    { id: "centre", name: "Centre", position: [0, 0, 0] },
    ...boxBottomPoints(this.model.bounds),
  ]
  /** Its centre presses on the stock's end from +X; it follows the stock. */
  override readonly clamping: Clamping = {
    holds: "end",
    axis: 0,
    facing: -1,
    closes: true,
    span: [0, 0],
    faces: [{ at: 0, from: 0, to: 0, depth: 0 }],
  }

  /** On the module's rail, where the machine's configuration has the module; it closes from there. */
  override registeredPosition(anchors: StoredAnchorSetup): Point3 {
    return tailstockAt(rotaryOf(anchors))
  }

  override get solids(): readonly FixtureBounds[] {
    return [
      { min: [0, -7.5, -7.5], max: [14.91, 7.5, 7.5] },
      // Its body over the rails, and its foot in the slot between them.
      { min: [14.91, -26, -36.5], max: [33.92, 26, 17.5] },
      { min: [14.91, -16, -39.5], max: [33.92, 16, -36.5] },
    ]
  }
}
