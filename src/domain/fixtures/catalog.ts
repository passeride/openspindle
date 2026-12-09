import type { StoredAnchorSetup } from "@/domain/anchors/stored-anchors"
import { machineId } from "@/machine/contract"
import {
  boxCorners,
  inModelFrame,
  isMatteKind,
  pointsBounds,
} from "@/domain/fixtures/definitions"
import { SURFACE_FINISHES } from "@/domain/materials/surface-material"
import type { SurfaceFinish } from "@/domain/materials/surface-material"
import type {
  FixtureBounds,
  FixtureDefinition,
  FixtureInstance,
  FixtureModel,
} from "@/domain/fixtures/definitions"
import { boxMountPoints } from "@/domain/fixtures/mount-points"
import type { Point3 } from "@/domain/primitives"
import type { MountPoint } from "@/domain/fixtures/mount-points"
import type { Chuck, Clamping, Fixture } from "./fixture"
import type { FixtureKit } from "./fixture-kit"
import { MakeraZ1 } from "./makera-z1/makera-z1"

const MAKERA_Z1 = new MakeraZ1()

/** The kits of the machines Spinnvill knows. */
export const FIXTURE_KITS: readonly FixtureKit[] = [MAKERA_Z1]

/**
 * The kit a new workspace starts from, and the machine of a plate whose device and fixtures name
 * none (`kitForSetup`).
 */
export const DEFAULT_KIT: FixtureKit = MAKERA_Z1

/** The kit made for a device model; null when there is none. */
export const kitForDevice = (deviceModel: string) =>
  FIXTURE_KITS.find((kit) => kit.isFor(deviceModel)) ?? null

/** The kit definitions come from: the one whose fixtures' models they draw; null for none. */
export const kitOf = (definitions: readonly FixtureDefinition[]) =>
  FIXTURE_KITS.find((kit) =>
    definitions.some((definition) => kit.draws(definition))
  ) ?? null

/**
 * The kit of a device by its id (`machineId`, its model and name); null for no device, or one
 * whose model has none.
 */
export function kitForDeviceId(deviceId: string | null): FixtureKit | null {
  if (deviceId === null) return null
  return (
    FIXTURE_KITS.find((kit) =>
      kit.deviceModels.some((model) =>
        deviceId.startsWith(machineId({ model, name: "" }))
      )
    ) ?? null
  )
}

/** What a plate's machine is known by: the device it is set up for and its fixtures. */
export type KitSubject = {
  readonly deviceId: string | null
  readonly fixtures: readonly Pick<FixtureInstance, "definition">[]
}

/**
 * The kit of the machine a plate is set up for: its device's, else the one its fixtures come
 * from, else the default kit.
 */
export const kitForSetup = (setup: KitSubject): FixtureKit =>
  kitForDeviceId(setup.deviceId) ??
  kitOf(setup.fixtures.map((instance) => instance.definition)) ??
  DEFAULT_KIT

/** The kit of the machine a plate is set up for (`kitForSetup`). */
export const kitForPlate = (plate: { readonly setup: KitSubject }) =>
  kitForSetup(plate.setup)

/** Every kit fixture that draws a bundled model, by the model's URL. */
const BY_MODEL = new Map<string, Fixture>(
  FIXTURE_KITS.flatMap((kit) =>
    kit.fixtures.flatMap(({ fixture }) => {
      const { source } = fixture.model
      return source.kind === "bundled" ? [[source.url, fixture] as const] : []
    })
  )
)

/**
 * The points a fixture model mounts and lines up by, in its frame: its own, else those of the
 * fixture whose bundled model it draws (moved with the model when a definition gave it another
 * origin), else the corners and centres of its box.
 */
export function fixtureModelMountPoints(
  model: FixtureModel
): readonly MountPoint[] {
  if (model.mountPoints) return model.mountPoints
  const fixture =
    model.source.kind === "bundled" ? BY_MODEL.get(model.source.url) : null
  if (!fixture) return boxMountPoints(model.bounds)
  return inModelFrame(fixture.mountPoints, fixture.model, model)
}

/**
 * The chuck of the fixture whose bundled model a model draws, its jaws in the model's frame;
 * null for any other model, or one a definition gave another origin or turned.
 */
export function fixtureModelChuck(model: FixtureModel): Chuck | null {
  const fixture =
    model.source.kind === "bundled" ? BY_MODEL.get(model.source.url) : null
  if (!fixture?.chuck) return null
  const same = (a?: readonly number[], b?: readonly number[]) =>
    (a ?? [0, 0, 0]).every((value, axis) => value === (b ?? [0, 0, 0])[axis])
  if (
    !same(model.offset, fixture.model.offset) ||
    !same(model.orientation, fixture.model.orientation)
  )
    return null
  return fixture.chuck
}

/**
 * The boxes a fixture model is solid in, in its frame: those of the fixture whose bundled model
 * it draws (moved with the model when a definition gave it another origin or turned its mesh),
 * else its box.
 */
export function fixtureModelSolids(
  model: FixtureModel
): readonly FixtureBounds[] {
  const fixture =
    model.source.kind === "bundled" ? BY_MODEL.get(model.source.url) : null
  const solids = fixture?.solids
  if (!fixture || !solids) return [model.bounds]
  return solids.map((solid) => {
    const corners = boxCorners(solid).map((position, index): MountPoint => ({
      id: `corner-${index}`,
      name: "Corner",
      position,
    }))
    return pointsBounds(
      inModelFrame(corners, fixture.model, model).map(
        (corner) => corner.position
      )
    )
  })
}

/**
 * A clamping face in a fixture model's frame: opposite corners of it, its foot at one end of its
 * bottom and its head at the other end of its top.
 */
export type ClampFace = {
  readonly foot: Point3
  readonly head: Point3
  /** How far a chuck's jaws hold the stock along the axis from its seat. */
  readonly depth?: number
}

/**
 * How a fixture model clamps the stock, in its frame: its clamping faces (lowest first), the way
 * they look, and whether it closes on the stock, from its bundled fixture's `clamping` (moved
 * and turned with the model when a definition gave it another origin or turned it); null if it
 * does not clamp.
 */
export function fixtureModelClamping(model: FixtureModel): {
  readonly faces: readonly ClampFace[]
  readonly look: Point3
  readonly closes: boolean
  readonly holds: Clamping["holds"]
} | null {
  const fixture =
    model.source.kind === "bundled" ? BY_MODEL.get(model.source.url) : null
  const clamping = fixture?.clamping
  if (!fixture || !clamping) return null
  const [low, high] = clamping.span
  const pointAt = (at: number, across: number, z: number): Point3 => {
    const point: Point3 = [0, 0, z]
    point[clamping.axis] = at
    point[1 - clamping.axis] = across
    return point
  }
  const [first] = clamping.faces
  const points = [
    pointAt(first.at + clamping.facing, low, first.from),
    ...clamping.faces.flatMap(({ at, from, to }) => [
      pointAt(at, low, from),
      pointAt(at, high, to),
    ]),
  ].map((position, index) => ({ id: `point-${index}`, name: "Face", position }))
  const [ahead, ...ends] = inModelFrame(points, fixture.model, model).map(
    (point) => point.position
  )
  const faces = clamping.faces.map(({ depth }, index) => ({
    foot: ends[index * 2],
    head: ends[index * 2 + 1],
    ...(depth === undefined ? {} : { depth }),
  }))
  return {
    faces,
    look: ahead.map((value, axis) => value - faces[0].foot[axis]) as Point3,
    closes: clamping.closes,
    holds: clamping.holds,
  }
}

/** The points of a fixture's frame, as they are in a model's frame that draws its bundled model. */
function bundledPoints(
  fixture: Fixture,
  model: FixtureModel,
  points: Point3[]
) {
  return inModelFrame(
    points.map((position, index) => ({
      id: `point-${index}`,
      name: "Point",
      position,
    })),
    fixture.model,
    model
  ).map((point) => point.position)
}

/**
 * A step a fixture holds the stock down by, in a model's frame (`HoldDown`): the ends of its
 * wall at its ledge's height, a point on its ledge's outer edge, and a point on its heel, on
 * its underside.
 */
export type HoldDownStep = {
  readonly name: string
  readonly wall: readonly [Point3, Point3]
  readonly ledge: Point3
  readonly heel: Point3
}

/**
 * How a fixture model holds the stock down from above: the steps of its bundled fixture's
 * `holdsDown`, moved and turned with the model; null if it does not.
 */
export function fixtureModelHoldDown(
  model: FixtureModel
): readonly HoldDownStep[] | null {
  const fixture =
    model.source.kind === "bundled" ? BY_MODEL.get(model.source.url) : null
  const holdDown = fixture?.holdsDown
  if (!fixture || !holdDown) return null
  return holdDown.steps.map((step) => {
    const pointAt = (at: number, across: number, z: number): Point3 => {
      const point: Point3 = [0, 0, z]
      point[step.axis] = at
      point[1 - step.axis] = across
      return point
    }
    const [low, high] = step.span
    const [start, end, ledge, heel] = bundledPoints(fixture, model, [
      pointAt(step.at, low, step.height),
      pointAt(step.at, high, step.height),
      pointAt(step.at + step.facing * step.ledge, low, step.height),
      pointAt(step.heel, low, 0),
    ])
    return { name: step.name, wall: [start, end], ledge, heel }
  })
}

/**
 * The corner a fixture model stops the stock in, in its frame (`StockStop`): the corner on its
 * underside, a point 1 mm into the stock along both arms, and the corner at the arms' top; null
 * if it has none.
 */
export function fixtureModelStop(model: FixtureModel): {
  readonly corner: Point3
  readonly inside: Point3
  readonly top: Point3
} | null {
  const fixture =
    model.source.kind === "bundled" ? BY_MODEL.get(model.source.url) : null
  const stop = fixture?.stopsStock
  if (!fixture || !stop) return null
  const { corner, inside, height } = stop
  const [placed, into, top] = bundledPoints(fixture, model, [
    corner,
    [corner[0] + inside[0], corner[1] + inside[1], corner[2]],
    [corner[0], corner[1], corner[2] + height],
  ])
  return { corner: placed, inside: into, top }
}

/** Whether a fixture model stands in other fixtures' holes: its bundled fixture's (`fitsInHoles`). */
export function fixtureModelFitsInHoles(model: FixtureModel) {
  const fixture =
    model.source.kind === "bundled" ? BY_MODEL.get(model.source.url) : null
  return fixture?.fitsInHoles ?? false
}

/**
 * How shiny a fixture model is drawn: the finish of the fixture whose bundled model it draws;
 * null for other models, which are drawn as their kind is.
 */
export function fixtureModelFinish(model: FixtureModel) {
  const fixture =
    model.source.kind === "bundled" ? BY_MODEL.get(model.source.url) : null
  return fixture?.finish ?? null
}

/**
 * How shiny a fixture is drawn: as the material it is made of, else as its bundled model's
 * fixture is, else as its kind is (beds and wasteboards matte, the rest metal).
 */
export function definitionFinish(definition: FixtureDefinition): SurfaceFinish {
  if (definition.material) return SURFACE_FINISHES[definition.material]
  const bundled = definition.model && fixtureModelFinish(definition.model)
  if (bundled) return bundled
  return isMatteKind(definition.kind) ? SURFACE_FINISHES.matte : FIXTURE_METAL
}

/** How a fixture of a metal kind is drawn without a finish or material of its own. */
const FIXTURE_METAL: SurfaceFinish = { metalness: 0.5, roughness: 0.55 }

/**
 * Where the machine's configuration has a fixture on the bed, by a plate's anchors: its bundled
 * fixture's (`Fixture.registeredPosition`); null for one placed anywhere.
 */
export function fixtureRegisteredPosition(
  model: FixtureModel | null | undefined,
  anchors: StoredAnchorSetup
) {
  const fixture =
    model?.source.kind === "bundled" ? BY_MODEL.get(model.source.url) : null
  return fixture?.registeredPosition(anchors) ?? null
}

/**
 * How a fixture model holds the stock down itself (`Fixture.holdDown`): as the fixture whose
 * bundled model it draws does; null for other models.
 */
export function fixtureModelHoldDownKind(model: FixtureModel) {
  const fixture =
    model.source.kind === "bundled" ? BY_MODEL.get(model.source.url) : null
  return fixture?.holdDown ?? null
}
