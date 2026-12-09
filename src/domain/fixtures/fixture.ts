import type {
  FixtureBounds,
  FixtureDefinition,
  FixtureKind,
  FixtureMeshSource,
  FixtureModel,
} from "@/domain/fixtures/definitions"
import type { Point3 } from "@/domain/nc/gcode"
import type { MountPoint } from "@/domain/fixtures/mount-points"
import type { Finish } from "./machine-bed"
import type { StoredAnchorSetup } from "@/domain/anchors/stored-anchors"

/**
 * How a fixture clamps the stock (`Fixture.clamping`): its clamping faces, each at `at` along
 * `axis` of its frame (0 X, 1 Y), all looking the way `facing` says along that axis.
 *
 * - `holds: "sides"`, as a vise's jaws do: each face runs from `from` to `to` up its Z and spans
 *   `span` across the axis. Stock meets the highest face it stands at, such as a stepped jaw's
 *   set-back top for stock on its step.
 * - `holds: "end"`, as a 4th axis's chuck and tailstock do: the stock turns about a rotation axis
 *   along `axis`, at `span[0]` across it and `from` up (`to` and `span[1]` the same). Each face is
 *   a seat the stock's end stands against, a chuck's jaws holding it `depth` along the axis from
 *   there (none for a tailstock's centre); stock meets the seat nearest its end, such as one of
 *   reversed jaws' steps.
 *
 * `closes`: it moves onto the stock, as a vise's movable jaw and a tailstock do
 * (plate/closing-fixtures.ts); a fixed jaw and a chuck do not.
 */
export type Clamping = {
  readonly holds: "sides" | "end"
  readonly axis: 0 | 1
  readonly facing: 1 | -1
  readonly closes: boolean
  readonly span: readonly [number, number]
  readonly faces: readonly {
    readonly at: number
    readonly from: number
    readonly to: number
    readonly depth?: number
  }[]
}

/**
 * A chuck's jaws, which slide out from its rotation axis onto the stock (the axis runs along X
 * of the fixture's frame through `axis`, its Y and Z). Each jaw is a model of its own, in the
 * same frame as the fixture's, drawn where it is at rest; it slides along `slide` (a unit
 * direction from the axis) until its grip meets the stock. Its grip is its steps along the axis,
 * each the stretch of X it holds over and how far from the axis it is at rest.
 */
export type Chuck = {
  readonly axis: readonly [number, number]
  readonly jaws: readonly {
    readonly source: FixtureMeshSource
    readonly slide: Point3
    readonly steps: readonly {
      readonly from: number
      readonly to: number
      readonly radius: number
    }[]
  }[]
}

/**
 * How a fixture holds the stock down from above (`Fixture.holdsDown`), as a top clamp does: its
 * steps, each a ledge along one of its edges, `height` over its underside, that rests on the
 * stock's top edge while the pad behind it stands beside the stock. A step's wall is at `at`
 * along `axis` of its frame (0 X, 1 Y) and spans `span` across it; its ledge reaches `ledge`
 * further, the way `facing` says, which is where the stock is. `heel` is where its underside
 * ends on the other side, along the same axis: the edge it tips on when the stock is taller than
 * the step. The screw it is held down by goes through its mount points with a `fastener`.
 */
export type HoldDown = {
  readonly steps: readonly {
    readonly name: string
    readonly axis: 0 | 1
    readonly facing: 1 | -1
    readonly at: number
    readonly ledge: number
    readonly height: number
    readonly span: readonly [number, number]
    readonly heel: number
  }[]
}

/**
 * A corner the stock is pushed into (`Fixture.stopsStock`), as an L-bracket's: its inner corner
 * on its underside, and the way from there the stock lies along X and Y of its frame. Its arms
 * stand `height` high.
 */
export type StockStop = {
  readonly corner: Point3
  readonly inside: readonly [1 | -1, 1 | -1]
  readonly height: number
}

/**
 * A fixture Spinnvill implements: what it is, how it is drawn, where a new plate puts it and
 * the points it mounts by. Each is a class of its own that holds its measurements. A profile
 * holds the definition it gives, which the user may rename or recolour, and each plate a
 * snapshot of that. Fixtures the user adds on the Device tab are definitions only.
 */
export abstract class Fixture {
  /** Profiles and plates refer to it by this id, so it never changes. */
  abstract readonly id: string
  abstract readonly name: string
  abstract readonly kind: FixtureKind
  abstract readonly color: string
  /** Its model and frame (millimetres, Z up); its points and placement are in this frame. */
  abstract readonly model: FixtureModel
  /**
   * The points it mounts and lines up by, in its model's frame. Plates find a bundled model's
   * points here by the model, so corrections reach plates made before them.
   */
  abstract readonly mountPoints: readonly MountPoint[]
  /** Where a new plate puts it: its frame's origin on the bed, and its rotation in degrees. */
  abstract readonly defaultPosition: Point3
  readonly defaultRotation: Point3 = [0, 0, 0]
  /** Whether new plates have it. */
  readonly defaultEnabled: boolean = false
  /**
   * How it holds the stock down itself: "vacuum" for a vacuum bed, whose suction the machine's
   * program holds on (`FixtureKit.vacuumHoldDown`) from before the first cut to the end of the
   * plate. Plates find it by the model, like its points. Null: it holds nothing itself.
   */
  readonly holdDown: "vacuum" | null = null
  /**
   * How shiny its model is drawn, in the colour its definition gives: plates find it by the
   * model, like its points. Null: as fixtures of its kind are drawn.
   */
  readonly finish: Omit<Finish, "color"> | null = null

  /**
   * The boxes it is solid in, in its model's frame, where its model's box also holds open space
   * a probe reaches into, such as an L-bracket's open corner or a clamp's slot. Plates find them
   * by the model, like its points. Null: its model's box.
   */
  get solids(): readonly FixtureBounds[] | null {
    return null
  }

  /**
   * Whether it stands in other fixtures' holes, as a dowel pin does in the bed's and a
   * bracket's: their boxes do not show their holes, so it is not taken to overlap them.
   */
  readonly fitsInHoles: boolean = false

  /**
   * How it clamps the stock, as a vise's jaws do: its clamping faces, and whether it closes on
   * the stock (`Clamping`). Plates keep a closing one on the stock while it follows it, and the
   * workholding checks measure the stock's grip against the faces. Null: it does not clamp.
   */
  readonly clamping: Clamping | null = null
  /** Its chuck's jaws, which close on the stock; null for a fixture without them. */
  readonly chuck: Chuck | null = null

  /**
   * Where the machine's configuration has it on the bed, by the plate's anchors, as a machine
   * keeps its 4th axis module where its own probing expects it; null for a fixture placed
   * anywhere. A plate places it there when it is added.
   */
  registeredPosition(_anchors: StoredAnchorSetup): Point3 | null {
    return null
  }

  /**
   * How it holds the stock down from above, as a top clamp does (`HoldDown`). Plates place one
   * on the stock's edge, its screw over a bed hole, while it follows the stock. Null: it does not.
   */
  get holdsDown(): HoldDown | null {
    return null
  }

  /**
   * The corner the stock is pushed into, as an L-bracket's (`StockStop`). Plates place one at the
   * stock's corner where its holes meet the bed's, while it follows the stock. Null: it has none.
   */
  get stopsStock(): StockStop | null {
    return null
  }

  /** The definition a profile holds for it. */
  definition(): FixtureDefinition {
    return {
      id: this.id,
      name: this.name,
      kind: this.kind,
      color: this.color,
      defaultEnabled: this.defaultEnabled,
      defaultPosition: [...this.defaultPosition],
      defaultRotation: [...this.defaultRotation],
      model: structuredClone(this.model),
    }
  }
}
