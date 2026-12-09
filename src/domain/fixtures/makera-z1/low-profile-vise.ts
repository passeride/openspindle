import { Z1_FASTENERS } from "./z1-bed"
import type { FixtureBounds, FixtureModel } from "@/domain/fixtures/definitions"
import type { Point3 } from "@/domain/nc/gcode"
import { holePoints } from "@/domain/fixtures/mount-points"
import type { HoleXY, MountPoint } from "@/domain/fixtures/mount-points"
import { Fixture } from "../fixture"
import type { Clamping } from "../fixture"
import { MACHINED_ALUMINIUM } from "./aluminium"

/*
 * Spinnvill's model of Makera's Z1 Low-Profile Vise (scripts/models/z1-low-profile-vise.py,
 * where its dimensions are listed). Makera publishes none: they were measured from a vise, and
 * its holes are placed where the bed's are, so the vise is placed by the bed's own holes.
 */

/** The body's length, width and height; its ridge's top is where the jaws and stock stand. */
const BODY: Point3 = [225.5, 102.92, 15.08]
/** The body's front-left bottom corner on the bed, from the bed's centre (`Z1_DOWEL_HOLES`). */
const BODY_ON_BED: HoleXY = [-112.75, -102.96]
/** The jaws' width, centred on the body. */
const JAW_WIDTH = 100.24
/** The fixed jaw's clamping face, from the body's left end, and its jaw's height above the bed. */
const FIXED_FACE = 36.95
const JAW_TOP = 35.08
/** A stepped jaw plate's top 2.92 mm is set back 1.92 mm from its clamping face. */
const FACE_TOP = 32.16
const STEP_SETBACK = 1.92

/**
 * Which pair of jaw plates the vise has on: Makera ships stepped plates, whose step thin stock
 * stands on, and flat ones, the same size.
 */
export type JawPlates = "stepped" | "flat"
const PLATES: Record<JawPlates, { suffix: string; name: string }> = {
  stepped: { suffix: "", name: "" },
  flat: { suffix: "-flat", name: ", flat jaws" },
}

const toBody = ([x, y]: HoleXY): HoleXY => [
  x - BODY_ON_BED[0],
  y - BODY_ON_BED[1],
]
/** In the bed's holes: M5 at X −95.5, −8 and 95.5, Y −85 and −18; pins at X ±95.5, Y −7. */
const SCREW_HOLES: readonly HoleXY[] = (
  [
    [-95.5, -85],
    [-95.5, -18],
    [-8, -85],
    [-8, -18],
    [95.5, -85],
    [95.5, -18],
  ] as const
).map(toBody)
/** The floor of its screws' 9.5 mm counterbores, 5.5 mm below its top, under the ridge the movable jaw slides over. */
const SCREW_SEAT = 15.08 - 5.5
const PIN_HOLES: readonly HoleXY[] = (
  [
    [-95.5, -7],
    [95.5, -7],
  ] as const
).map(toBody)

const MIDDLE = BODY[1] / 2

/**
 * Where the fixed jaw's clamping face meets the ridge, in the middle of the jaws, on the bed
 * where the vise stands by default: where a parallel stands against it.
 */
export const FIXED_JAW_FOOT: Point3 = [
  BODY_ON_BED[0] + 88 + FIXED_FACE,
  BODY_ON_BED[1] + 88 + BODY[1] / 2,
  -6 + BODY[2],
]
const JAW_FRONT = MIDDLE - JAW_WIDTH / 2
const JAW_BACK = MIDDLE + JAW_WIDTH / 2

/**
 * Makera's Low-Profile Vise for the Z1, which replaces the MDF bed: a 225.5 × 102.9 × 15.1 mm
 * aluminium body on two 4 mm dowel pins in the bed's outermost dowel holes, screwed down by six
 * M5 screws, with the fixed jaw at its left end. Its frame has its origin at the body's
 * front-left bottom corner, on the aluminium bed. The movable jaw is a fixture of its own
 * (`Z1LowProfileViseJaw`), placed for each job. Its points are its pin and screw holes on its
 * underside, and its fixed jaw's clamping face at the ridge's top, where stock stands, and at
 * the top of the face, and a stepped plate's step, where thin stock stands.
 */
export class Z1LowProfileVise extends Fixture {
  readonly id: string
  readonly name: string
  readonly kind = "vise"
  readonly color = MACHINED_ALUMINIUM.color
  override readonly finish = MACHINED_ALUMINIUM
  /** On the aluminium bed, its pins in the bed's outermost dowel holes (Anchor 1 is 88, 88). */
  readonly defaultPosition: Point3 = [
    BODY_ON_BED[0] + 88,
    BODY_ON_BED[1] + 88,
    -6,
  ]
  readonly model: FixtureModel
  readonly mountPoints: readonly MountPoint[]
  /** Its fixed jaw's clamping face looks +X towards the movable jaw; it does not move. */
  override readonly clamping: Clamping

  constructor(readonly plates: JawPlates = "stepped") {
    super()
    const { suffix, name } = PLATES[plates]
    this.clamping = jawFaces(FIXED_FACE, BODY[2], 1, false, plates, [
      JAW_FRONT,
      JAW_BACK,
    ])
    this.id = `z1-low-profile-vise${suffix}`
    this.name = `Low-profile vise${name}`
    this.model = {
      source: {
        kind: "bundled",
        url: `/models/makera-z1-low-profile-vise${suffix}.glb`,
      },
      bounds: { min: [0, 0, 0], max: [BODY[0], BODY[1], JAW_TOP] },
      offset: [0, 0, 0],
    }
    this.mountPoints = [
      ...holePoints("pin", "Pin hole", PIN_HOLES, 0),
      ...holePoints(
        "screw",
        "Screw hole",
        SCREW_HOLES,
        0,
        [0, 0],
        "hole",
        Z1_FASTENERS.screw
      ).map((point): MountPoint => ({ ...point, screwSeat: SCREW_SEAT })),
      ...jawFacePoints(
        "fixed-jaw",
        "Fixed jaw",
        FIXED_FACE,
        MIDDLE,
        BODY[2],
        plates,
        1
      ),
    ]
  }

  override get solids(): readonly FixtureBounds[] {
    return [
      // The body to its ledges, and its ridge.
      { min: [0, 0, 0], max: [BODY[0], BODY[1], 12.08] },
      { min: [0, 10.86, 12.08], max: [BODY[0], BODY[1] - 10.86, BODY[2]] },
      // The fixed jaw's block, then its plate (a stepped one to its set-back top).
      {
        min: [0, JAW_FRONT, BODY[2]],
        max: [24.95, JAW_BACK, BODY[2] + 11.37],
      },
      ...(this.plates === "stepped"
        ? [
            {
              min: [24.95, JAW_FRONT, BODY[2]],
              max: [FIXED_FACE, JAW_BACK, FACE_TOP],
            } satisfies FixtureBounds,
            {
              min: [24.95, JAW_FRONT, FACE_TOP],
              max: [FIXED_FACE - STEP_SETBACK, JAW_BACK, JAW_TOP],
            } satisfies FixtureBounds,
          ]
        : [
            {
              min: [24.95, JAW_FRONT, BODY[2]],
              max: [FIXED_FACE, JAW_BACK, JAW_TOP],
            } satisfies FixtureBounds,
          ]),
    ]
  }
}

/**
 * The movable jaw of Makera's Z1 Low-Profile Vise: its jaw plate and block, and the nut block
 * behind them that its lead screw pushes from, which slide along the vise's T-slots. Its frame
 * has its origin in the middle of its clamping face at its foot, on the vise's ridge, its face
 * looking −X towards the fixed jaw; place it there for each job, its face the stock's width from
 * the fixed jaw's. Its points are on its clamping face, like the fixed jaw's.
 */
export class Z1LowProfileViseJaw extends Fixture {
  readonly id: string
  readonly name: string
  readonly kind = "vise"
  readonly color = MACHINED_ALUMINIUM.color
  override readonly finish = MACHINED_ALUMINIUM
  /** 60 mm from the fixed jaw, on the vise where it stands by default. */
  readonly defaultPosition: Point3 = [
    BODY_ON_BED[0] + 88 + FIXED_FACE + 60,
    BODY_ON_BED[1] + 88 + MIDDLE,
    -6 + BODY[2],
  ]
  readonly model: FixtureModel
  readonly mountPoints: readonly MountPoint[]
  /**
   * It closes on the stock: its clamping face, its origin, looks −X towards the fixed jaw; stock
   * on a stepped plate's step meets its set-back top instead.
   */
  override readonly clamping: Clamping

  constructor(readonly plates: JawPlates = "stepped") {
    super()
    const { suffix, name } = PLATES[plates]
    this.id = `z1-low-profile-vise-jaw${suffix}`
    this.name = `Low-profile vise jaw${name}`
    this.model = {
      source: {
        kind: "bundled",
        url: `/models/makera-z1-low-profile-vise-jaw${suffix}.glb`,
      },
      bounds: {
        min: [0, -JAW_WIDTH / 2, -3],
        max: [64.03, JAW_WIDTH / 2, 20],
      },
      offset: [0, 0, 0],
    }
    this.mountPoints = jawFacePoints("face", "Jaw", 0, 0, 0, plates, -1)
    this.clamping = jawFaces(0, 0, -1, true, plates, [
      -JAW_WIDTH / 2,
      JAW_WIDTH / 2,
    ])
  }

  override get solids(): readonly FixtureBounds[] {
    const side = JAW_WIDTH / 2
    return [
      // The plate (a stepped one to its set-back top), then the block and the nut block.
      ...(this.plates === "stepped"
        ? [
            {
              min: [0, -side, 0],
              max: [12, side, FACE_TOP - BODY[2]],
            } satisfies FixtureBounds,
            {
              min: [STEP_SETBACK, -side, FACE_TOP - BODY[2]],
              max: [12, side, JAW_TOP - BODY[2]],
            } satisfies FixtureBounds,
          ]
        : [
            {
              min: [0, -side, 0],
              max: [12, side, JAW_TOP - BODY[2]],
            } satisfies FixtureBounds,
          ]),
      { min: [12, -side, 0], max: [36.95, side, 11.37] },
      { min: [39.35, -side, 0], max: [59.03, side, 11.37] },
      // The lead screw's head.
      { min: [59.03, -4.25, 1.62], max: [64.03, 4.25, 10.12] },
    ]
  }
}

/**
 * A jaw's clamping faces along X, its face at `face` with its foot at `foot`, looking `facing`
 * and spanning `span` along Y:
 * the plate's face to the jaw's top, or a stepped plate's face to its step and its set-back
 * top above.
 */
function jawFaces(
  face: number,
  foot: number,
  facing: 1 | -1,
  closes: boolean,
  plates: JawPlates,
  span: readonly [number, number]
): Clamping {
  const top = foot + JAW_TOP - BODY[2]
  const step = foot + FACE_TOP - BODY[2]
  return {
    holds: "sides",
    axis: 0,
    facing,
    closes,
    span,
    faces:
      plates === "stepped"
        ? [
            { at: face, from: foot, to: step },
            { at: face - facing * STEP_SETBACK, from: step, to: top },
          ]
        : [{ at: face, from: foot, to: top }],
  }
}

/**
 * A clamping face's middle and ends at its foot, and its middle at its top: a stepped plate's
 * on its step, where its top is set back. A stepped plate's step has points too, its inner
 * corner's middle and ends, where thin stock stands on it against the set-back top. `facing` is
 * the way along X the face looks: +1 for the fixed jaw's, −1 for the movable jaw's.
 */
function jawFacePoints(
  prefix: string,
  name: string,
  face: number,
  middle: number,
  foot: number,
  plates: JawPlates,
  facing: 1 | -1
): MountPoint[] {
  const side = JAW_WIDTH / 2
  const stepped = plates === "stepped"
  const top = foot + (stepped ? FACE_TOP : JAW_TOP) - BODY[2]
  const points: MountPoint[] = [
    {
      id: `${prefix}-face`,
      name: `${name} face`,
      position: [face, middle, foot],
    },
    {
      id: `${prefix}-face-front`,
      name: `${name} face, front`,
      position: [face, middle - side, foot],
    },
    {
      id: `${prefix}-face-back`,
      name: `${name} face, back`,
      position: [face, middle + side, foot],
    },
    {
      id: `${prefix}-face-top`,
      name: `${name} face, top`,
      position: [face, middle, top],
    },
  ]
  if (!stepped) return points
  const step = face - facing * STEP_SETBACK
  return [
    ...points,
    {
      id: `${prefix}-step`,
      name: `${name} step`,
      position: [step, middle, top],
    },
    {
      id: `${prefix}-step-front`,
      name: `${name} step, front`,
      position: [step, middle - side, top],
    },
    {
      id: `${prefix}-step-back`,
      name: `${name} step, back`,
      position: [step, middle + side, top],
    },
  ]
}
