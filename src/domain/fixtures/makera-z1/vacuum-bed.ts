import { Z1_FASTENERS } from "./z1-bed"
import type { FixtureBounds, FixtureModel } from "@/domain/fixtures/definitions"
import type { Point3 } from "@/domain/nc/gcode"
import { holePoints } from "@/domain/fixtures/mount-points"
import type { HoleXY, MountPoint } from "@/domain/fixtures/mount-points"
import { Fixture } from "../fixture"
import { MACHINED_ALUMINIUM } from "./aluminium"

/*
 * Spinnvill's model of Makera's Z1 Vacuum Bed (scripts/models/z1-vacuum-bed.py, where its
 * dimensions are listed). Makera publishes none: they were measured from a vacuum bed, and its
 * screws are in the bed's own holes, so it is placed by them.
 */

/** The plate's width, depth and height; the MDF's top is flush with its rim. */
const PLATE: Point3 = [216, 206, 19.95]
const RIM = 5
const MDF = 5.34
const SEAT = PLATE[2] - MDF
/** The tool setter's notch at the back-right corner: its width along X and depth along Y. */
const NOTCH: HoleXY = [24, 18]
/** Each side's suction manifold: from Y 15, 91 long, standing out 15.27, 19.74 high. */
const MANIFOLD = { from: 15, length: 91, out: 15.27, height: 19.74 }
/** The plate's front-left corner on the bed, from the bed's centre: it is centred on the bed. */
const PLATE_ON_BED: HoleXY = [-PLATE[0] / 2, -PLATE[1] / 2]

const toPlate = ([x, y]: HoleXY): HoleXY => [
  x - PLATE_ON_BED[0],
  y - PLATE_ON_BED[1],
]
/** In the bed's M5 holes: 184 apart across, 114 and 116.5 front to back. */
const SCREW_HOLES: readonly HoleXY[] = (
  [
    [-92.5, 56],
    [93, 56],
    [-91, -58],
    [93, -60.5],
  ] as const
).map(toPlate)

/**
 * The floor of its screws' 9.5 mm counterbores, under the MDF: 5.5 mm below its vacuum field,
 * 2 mm below the MDF's seat, 14.61 mm up.
 */
const SCREW_SEAT = 19.95 - 5.34 - 2 - 5.5

/** On the aluminium bed, Anchor 1 being 88, 88 from the bed's centre. */
const ON_BED: Point3 = [PLATE_ON_BED[0] + 88, PLATE_ON_BED[1] + 88, -6]

/** A point on a face's top, named for where it is. */
const top = (id: string, name: string, x: number, y: number): MountPoint => ({
  id,
  name,
  position: [x, y, PLATE[2]],
})

/**
 * Makera's Vacuum Bed for the Z1, which replaces the MDF bed: a 216 × 206 × 19.95 mm aluminium
 * plate centred on the bed, screwed down by four M5 screws in the bed's holes, with a notch at
 * its back-right corner for the tool setter and a suction manifold on each side. The MDF board
 * that lies in it is a fixture of its own (`Z1VacuumBedMdf`). Its frame has its origin at the
 * plate's front-left bottom corner, on the aluminium bed. Its points are its screw holes on its
 * underside and its rim's corners on its top.
 */
export class Z1VacuumBed extends Fixture {
  readonly id = "z1-vacuum-bed"
  readonly name = "Vacuum bed"
  readonly kind = "vacuum-bed"
  readonly color = MACHINED_ALUMINIUM.color
  override readonly finish = MACHINED_ALUMINIUM
  /** Its suction runs on the extend-out port, the Z1's vacuum output, with the hoses reversed. */
  override readonly holdDown = "vacuum"
  readonly defaultPosition: Point3 = ON_BED
  readonly model: FixtureModel = {
    source: { kind: "bundled", url: "/models/makera-z1-vacuum-bed.glb" },
    bounds: {
      min: [-MANIFOLD.out, 0, 0],
      max: [PLATE[0] + MANIFOLD.out, PLATE[1], PLATE[2]],
    },
    offset: [0, 0, 0],
  }
  readonly mountPoints: readonly MountPoint[] = [
    ...holePoints(
      "screw",
      "Screw hole",
      SCREW_HOLES,
      0,
      [0, 0],
      "hole",
      Z1_FASTENERS.screw
    ).map((point): MountPoint => ({ ...point, screwSeat: SCREW_SEAT })),
    top("rim-front-left", "Rim, front left", 0, 0),
    top("rim-front-right", "Rim, front right", PLATE[0], 0),
    top("rim-back-left", "Rim, back left", 0, PLATE[1]),
    top(
      "notch-corner",
      "Tool setter notch, inner corner",
      PLATE[0] - NOTCH[0],
      PLATE[1] - NOTCH[1]
    ),
  ]

  override get solids(): readonly FixtureBounds[] {
    const [width, depth, height] = PLATE
    const [notchX, notchY] = NOTCH
    const { from, length, out, height: manifold } = MANIFOLD
    return [
      // Under the MDF, beside the notch and in front of it.
      { min: [0, 0, 0], max: [width - notchX, depth, SEAT] },
      { min: [width - notchX, 0, 0], max: [width, depth - notchY, SEAT] },
      // The rim around the MDF: front, back, left, right and around the notch.
      { min: [0, 0, SEAT], max: [width, RIM, height] },
      {
        min: [0, depth - RIM, SEAT],
        max: [width - notchX, depth, height],
      },
      { min: [0, 0, SEAT], max: [RIM, depth, height] },
      {
        min: [width - RIM, 0, SEAT],
        max: [width, depth - notchY, height],
      },
      {
        min: [width - notchX - RIM, depth - notchY - RIM, SEAT],
        max: [width, depth - notchY, height],
      },
      {
        min: [width - notchX - RIM, depth - notchY, SEAT],
        max: [width - notchX, depth, height],
      },
      // The manifolds.
      { min: [-out, from, 0], max: [0, from + length, manifold] },
      {
        min: [width, from, 0],
        max: [width + out, from + length, manifold],
      },
    ]
  }
}

/**
 * The MDF board that lies in Makera's Z1 Vacuum Bed, 5.34 mm thick and flush with its rim,
 * where the stock is held. Its frame is the vacuum bed's: its top is at Z 19.95, 13.95 mm above
 * the MDF bed's top (Z 0). Its points are its top's corners and centre.
 */
export class Z1VacuumBedMdf extends Fixture {
  readonly id = "z1-vacuum-bed-mdf"
  readonly name = "Vacuum bed MDF"
  readonly kind = "wasteboard"
  readonly color = "#c7a477"
  readonly defaultPosition: Point3 = ON_BED
  readonly model: FixtureModel = {
    source: { kind: "bundled", url: "/models/makera-z1-vacuum-bed-mdf.glb" },
    bounds: {
      min: [RIM + 0.1, RIM + 0.1, SEAT],
      max: [PLATE[0] - RIM - 0.1, PLATE[1] - RIM - 0.1, PLATE[2]],
    },
    offset: [0, 0, 0],
  }
  readonly mountPoints: readonly MountPoint[] = [
    top("top-front-left", "Top, front left", RIM, RIM),
    top("top-front-right", "Top, front right", PLATE[0] - RIM, RIM),
    top("top-back-left", "Top, back left", RIM, PLATE[1] - RIM),
    top("top-centre", "Top, centre", PLATE[0] / 2, PLATE[1] / 2),
  ]

  override get solids(): readonly FixtureBounds[] {
    const inner = RIM + 0.1
    const [notchX, notchY] = NOTCH
    return [
      {
        min: [inner, inner, SEAT],
        max: [PLATE[0] - inner, PLATE[1] - notchY - inner, PLATE[2]],
      },
      {
        min: [inner, PLATE[1] - notchY - inner, SEAT],
        max: [PLATE[0] - notchX - inner, PLATE[1] - inner, PLATE[2]],
      },
    ]
  }
}
