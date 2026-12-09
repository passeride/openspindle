import type { LaserMaterialSeed } from "../laser/laser-material"
import type {
  NcWord,
  ProbeCheckBinding,
  ProbeMovePlan,
  PointZProbePlan,
  ZProbeSettings,
} from "@/machine/contract"
import type { FixtureDefinition } from "@/domain/fixtures/definitions"
import type { CamMarkers } from "@/domain/nc/cam-markers"
import type { Point3 } from "@/domain/nc/gcode"
import type { NcGlossaryEntry } from "@/domain/nc/glossary"
import type { StoredAnchorSetup } from "@/domain/anchors/stored-anchors"
import type { NcBlockEffect, NcUnitState } from "../compile/nc-unit"
import type { FirmwareModel } from "../firmware/firmware-model"
import type { MachineOrigin } from "../plate/work-origin"
import type { Result } from "../primitives"
import type { MachineProbing } from "../probing/strategy"
import type { BoundedDiameter } from "../probing/probe-calibration"
import type { OriginParams } from "../probing/tasks/origin/params"
import type { Fixture } from "./fixture"
import type { MachineBed } from "./machine-bed"

/** One of a kit's fixtures, with the kit versions it arrived and was last corrected in. */
export type KitFixture = {
  readonly fixture: Fixture
  /** The kit version that added it. */
  readonly addedIn: number
  /** The kit version that last corrected its model or default placement, if one did. */
  readonly changedIn?: number
  /**
   * The kit version that last gave it another colour, and the colours it had before: a
   * profile from before that version takes the new colour where it still has an old one.
   */
  readonly recolored?: KitRecolor
}

/** A kit version's new colour for a fixture, and the colours it gave the fixture before. */
export type KitRecolor = {
  readonly in: number
  /** Lower case, as `#rrggbb`. */
  readonly from: readonly string[]
}

/**
 * A camera fixed to the machine's frame: where its lens is and the point it looks at, in bed
 * coordinates with the spindle over bed Y 0. The bed moves along Y under the spindle and the
 * camera alike, so the camera is as far along the bed's Y as the spindle is.
 */
export type MachineCamera = {
  readonly position: Point3
  readonly target: Point3
  /** Its whole picture's vertical field of view, in degrees. */
  readonly fov: number
  /** Its whole picture's width over its height. */
  readonly aspect: number
}

/**
 * The vertical field of view of a picture of `aspect` (width over height), taken from the middle
 * of the camera's whole picture as Espressif's camera driver crops its sensors': a wider one
 * loses the top and bottom, a narrower one the sides.
 */
export function pictureFov(camera: MachineCamera, aspect: number): number {
  if (aspect <= camera.aspect) return camera.fov
  const tall = Math.tan((camera.fov * Math.PI) / 360) * (camera.aspect / aspect)
  return (Math.atan(tall) * 360) / Math.PI
}

/**
 * What a kind of machine is and comes with: its work area, bed and probing, the fixtures made for
 * it and its factory anchors. A device's fixture profile starts from its machine's kit and keeps
 * up with the kit's versions: each version adds fixtures or corrects them.
 */
/**
 * An alarm the machine halts with: what it is, what it means, and what clears it once its cause
 * is fixed: unlocking, a reset of the controller, or switching the machine off and on.
 */
export type MachineAlarm = {
  readonly name: string
  readonly meaning: string
  readonly clear: "unlock" | "reset" | "power"
}

/** A protected footprint and its top, in bed coordinates, with a minimum tool clearance. */
export type FacingKeepOut = {
  readonly name: string
  readonly min: readonly [number, number]
  readonly max: readonly [number, number]
  readonly top: number
  readonly margin: number
}

/**
 * The locating dowel pins a machine uses to put stock back where it was, such as a PCB after
 * solder mask or flipped for its back: what Dowel holes operations cut for them.
 */
export type DowelPins = {
  /** The pins' diameter, mm: what new Dowel holes operations start with. */
  readonly pinDiameter: number
  /**
   * How much wider than its pin a hole is cut, mm, for the pin to slide in snugly: a hole is the
   * pin's diameter and this.
   */
  readonly holeClearance: number
  /** How far a pin stands above the stock's top once it is in, mm. */
  readonly pinHeight: number
  /**
   * How far from a standing pin the tool's edge keeps, mm, besides going over it: what new Dowel
   * holes operations start with.
   */
  readonly keepOutMargin: number
  /** How far above a pin's top a move over it stays, mm. */
  readonly keepOutClearance: number
  /** The narrowest cutter that cuts a hole this deep without packing chips and snapping, mm. */
  readonly minCutterDiameter: number
  /** How much spoilboard a hole leaves under it, mm, so the cutter never reaches what is below. */
  readonly spoilboardFloor: number
  /** Fixtures, by definition id, a hole may cut into besides wasteboards: an MDF bed. */
  readonly spoilboards: readonly string[]
  /** The cutting values new operations start with, proven on the machine. */
  readonly cutting: {
    /** Depth per peck of the centre plunge, mm. */
    readonly peck: number
    /** Depth per turn opening the hole out to its diameter, mm. */
    readonly turnDepth: number
    /** Plunge feed, mm/min. */
    readonly plunge: number
    /** Feed going round the hole, mm/min. */
    readonly feed: number
    readonly rpm: number
    /** Into the spoilboard under the stock, mm. */
    readonly spoilboardDepth: number
  }
}

/**
 * The laser materials (`LaserMaterial` ids among `MachineLaser.materials`) a PCB laser layer an
 * import makes starts with: a silkscreen burnt into a side's bare laminate, one burnt into solder
 * mask, and mask cleared off the pads. Absent, the layer keeps its own defaults.
 */
export type PcbLaserMaterials = {
  readonly bareSilkscreen?: string
  readonly maskSilkscreen?: string
  readonly clearMask?: string
}

/**
 * How a machine's firmware runs a laser module, as its kit has it from the firmware's source:
 * the tool number it takes the module as, the blocks that enter and leave its laser mode, and
 * what S means there. Laser operations write machine-neutral moves (`laserBody`) whose S is the
 * share of full power; the kit's blocks wrap them (`laserProgram`).
 */
export type MachineLaser = {
  /** The tool number the firmware holds the module as in laser mode. */
  readonly toolNumber: number
  /**
   * The blocks that enter laser mode with the laser off, from milling mode: those that change
   * to the module and apply its offset.
   */
  readonly begin: readonly string[]
  /** The blocks that switch the laser off and return to milling mode. */
  readonly end: readonly string[]
  /** The S value of full power: a move's share of power is written as that share of it. */
  readonly fullPower: number
  /**
   * The laser materials a new library starts with (`LaserMaterial`), and Add reference materials
   * adds to one: the vendor's published settings and those found on this machine.
   */
  readonly materials: readonly LaserMaterialSeed[]
  /** The materials a PCB import starts its laser layers with (`PcbLaserMaterials`). */
  readonly pcbMaterials: PcbLaserMaterials
}

/**
 * How a machine holds a vacuum bed's suction on from its program: the output its vacuum hose
 * runs on, switched explicitly rather than following the spindle.
 */
export type VacuumHoldDownNc = {
  /** The output's power range in percent, and what a plate holds at unless it sets another. */
  readonly power: {
    readonly min: number
    readonly max: number
    readonly default: number
  }
  /** The blocks that switch the output on at `power` percent, leaving any spindle-following mode first. */
  readonly on: (power: number) => readonly string[]
  /** The blocks that switch it off. */
  readonly off: readonly string[]
  /**
   * What a block does to the held output: switches it on (holds), or off or into a mode that
   * switches it off later (releases), with why in words; null for a block that does neither.
   */
  readonly read: (
    words: readonly Pick<NcWord, "letter" | "value">[]
  ) => { readonly holds: boolean; readonly why: string } | null
}

export abstract class FixtureKit {
  /** Its locating dowel pins; null for a machine without. */
  readonly dowelPins: DowelPins | null = null
  /** How its firmware runs a laser module; null for a machine without one. */
  readonly laser: MachineLaser | null = null
  readonly probePositioning: {
    readonly clearance: number
    readonly boundedNc: (
      binding: ProbeCheckBinding,
      plan: ProbeMovePlan
    ) => string
  } | null = null
  readonly zProbing: {
    readonly pointNc?: (
      binding: ProbeCheckBinding,
      plan: PointZProbePlan
    ) => string
    readonly tools: readonly number[]
    readonly boundedNc: (
      binding: ProbeCheckBinding,
      settings: ZProbeSettings
    ) => string
    readonly measurementNc: (tool: number) => string
  } | null = null
  /** The machine's supported physical reference for an inside-corner anchor calibration. */
  readonly anchorCalibration: {
    readonly anchorId: string
    readonly name: string
    readonly reference: string
    readonly fixtureIds: readonly string[]
    readonly params: Pick<OriginParams, "corner" | "distance" | "depth">
    readonly measurementNc?: () => string
    readonly startTolerance: number
    readonly boundedNc?: (
      binding: ProbeCheckBinding,
      gap: number,
      diameter: number,
      maxTravel: readonly [number, number, number]
    ) => string
  } | null = null
  readonly diameterCalibration: {
    readonly boundedNc: (plan: BoundedDiameter) => string
    readonly measurementNc: () => string
  } | null = null
  /** Modeled recesses only: the operator must verify clearance on the installed bed. */
  readonly facingEntryPockets: readonly {
    readonly name: string
    readonly xy: readonly [number, number]
    readonly diameter: number
    readonly depth: number
  }[] = []
  /** Built-in equipment which generated facing passes must avoid, independent of fixture visibility. */
  readonly facingKeepOuts: readonly FacingKeepOut[] = []
  /**
   * How its program holds a vacuum bed's suction on (a fixture's `holdDown`); null for a machine
   * whose program cannot switch it.
   */
  readonly vacuumHoldDown: VacuumHoldDownNc | null = null
  /** Known spindle operating range; absent for a kit that supplies no verified limits. */
  readonly spindleRange: { readonly min: number; readonly max: number } | null =
    null
  /** Unique among kits, and never changes: rules name the machines they hold for by it (`Rule.machines`). */
  abstract readonly id: string
  abstract readonly name: string
  /** The device models it is for, as devices announce them. */
  abstract readonly deviceModels: readonly string[]
  /** A picture of the machine, bundled with the app. */
  abstract readonly imageUrl: string
  /** How far the tool reaches in X, Y and Z, in millimetres, from `workAreaOrigin`. */
  abstract readonly workArea: Point3
  /** Where the work area's front-left corner is, in bed coordinates. */
  abstract readonly workAreaOrigin: readonly [number, number]
  abstract readonly bed: MachineBed
  /**
   * How it probes with the probes of the tool library: the tool numbers its firmware needs them
   * in, the NC generic methods are made of, its firmware's own cycles and how its NC reads as
   * probing; null for a machine that does not probe.
   */
  abstract readonly probing: MachineProbing | null
  /**
   * How its firmware moves for what the preview leaves to it (machine coordinates, probing,
   * tool changes); null when the preview does not follow it.
   */
  abstract readonly firmware: FirmwareModel | null
  /** Its camera, for a view like the camera's; null when it has none. */
  abstract readonly camera: MachineCamera | null
  /** Its fixtures, in the order profiles list them. */
  abstract readonly fixtures: readonly KitFixture[]
  /**
   * The NC block that retracts the tool to the machine's clearance height, moving only Z, in
   * machine coordinates and millimetres. Compiling puts it at every operation boundary, before
   * the spindle stops, so a tool left in the cut rises out of it turning and no later move
   * drags it.
   */
  abstract readonly clearanceRetract: string
  /**
   * The heads of the screws its fixtures are screwed down with, by fastener: how wide and how
   * tall each stands above what it holds down. A fastener without one (a dowel pin) stands in
   * its holes.
   */
  readonly screwHeads: Readonly<
    Record<string, { readonly diameter: number; readonly height: number }>
  > = {}
  /** Optional spindle-off approach after a generated pattern's tool change. */
  readonly patternApproach: readonly string[] = []
  /** The markers the CAM made for the machine writes in its programs; null for none. */
  abstract readonly camMarkers: CamMarkers | null
  /** The codes of the machine's NC, as the G-code glossary lists them. */
  abstract readonly glossary: readonly NcGlossaryEntry[]
  /** The alarms its firmware halts with, by the code its status reports. */
  abstract readonly alarms: Readonly<Record<number, MachineAlarm>>

  /**
   * The NC that puts the machine's work X and Y on a work origin kept relative to one of its
   * anchors, which a program runs before its operations. It leaves work Z as it is.
   */
  abstract workOffsetNc(origin: MachineOrigin): readonly string[]

  /**
   * A block of its own NC beyond plain three-axis machining, such as its probes' routines and its
   * park, as combining operations reads it: what the block does, or why it is refused where it
   * is. Null for a block that is not one of its own, which combining reads as plain machining.
   */
  abstract readNcBlock(
    words: readonly NcWord[],
    state: NcUnitState
  ): Result<NcBlockEffect> | null

  /**
   * Whether a block parks the machine, as the CAM made for it ends its programs. An operation may
   * park only after its last move, and an NC file's Park after machining keeps or leaves out the
   * parks its program closes with. False for every block of a machine without one.
   */
  abstract isPark(words: readonly Pick<NcWord, "letter" | "value">[]): boolean

  /**
   * Whether a block switches the machine's vacuum on (true) or off (false) itself, as the CAM
   * made for it does around the spindle's start and stop; null for a block that does neither.
   */
  abstract switchesVacuum(
    words: readonly Pick<NcWord, "letter" | "value">[]
  ): boolean | null

  /** The anchors a profile starts with, until they are read from its device. */
  abstract factoryAnchors(deviceId: string | null): StoredAnchorSetup

  /** The bed Z of its own bed's top, which carries what no bed fixture does. */
  get tableTop(): number {
    return this.bed.bounds.max[2]
  }

  /** The latest version: the last in which a fixture was added, corrected or recoloured. */
  get version() {
    return Math.max(
      1,
      ...this.fixtures.map(({ addedIn, changedIn = 0, recolored }) =>
        Math.max(addedIn, changedIn, recolored?.in ?? 0)
      )
    )
  }

  /** The definitions a new profile holds. */
  definitions(): FixtureDefinition[] {
    return this.fixtures.map(({ fixture }) => fixture.definition())
  }

  isFor(deviceModel: string) {
    return this.deviceModels.includes(deviceModel)
  }

  /** Whether a definition draws the model of one of the kit's fixtures. */
  draws(definition: FixtureDefinition) {
    const source = definition.model?.source
    return (
      source?.kind === "bundled" &&
      this.fixtures.some(
        ({ fixture }) =>
          fixture.model.source.kind === "bundled" &&
          fixture.model.source.url === source.url
      )
    )
  }
}
