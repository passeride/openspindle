import type { Point3 } from "@/domain/primitives"
import type { Stock } from "@/domain/stock/stock"
import { fixtureModelFitsInHoles, fixtureModelSolids } from "./catalog"
import {
  boxCorners,
  fixturePointOnBed,
  isBedKind,
  namedFixtures,
  pointsBounds,
} from "./definitions"
import type { FixtureInstance } from "./definitions"

/** A box on the bed that a probe meets, and what it is part of, by the name the plate shows. */
export type Solid = {
  readonly name: string
  readonly min: Point3
  readonly max: Point3
}

/**
 * Where a plate's enabled fixtures are solid on the bed, but for its bed, which carries the
 * stock: each fixture's boxes (`fixtureModelSolids`) where it stands, turned with it, named as
 * the Fixtures panel lists it.
 */
export function fixtureSolids(fixtures: readonly FixtureInstance[]): Solid[] {
  return namedFixtures(fixtures).flatMap(({ instance, name }) =>
    isBedKind(instance.definition.kind) ? [] : placedSolids(instance, name)
  )
}

/** A fixture's boxes where it stands, turned with it; none while it is off or has no model. */
export function placedSolids(instance: FixtureInstance, name: string): Solid[] {
  const { model } = instance.definition
  if (!instance.enabled || !model) return []
  return fixtureModelSolids(model).map((box) => ({
    name,
    ...pointsBounds(
      boxCorners(box).map((corner) => fixturePointOnBed(instance, corner))
    ),
  }))
}

/** How far boxes must reach into each other along every axis to overlap, mm: less is touching. */
export const OVERLAP_TOLERANCE = 0.05

/** Two things on a plate that take up the same space, by their names, and the box they share. */
export type Overlap = {
  readonly first: string
  readonly second: string
  readonly min: Point3
  readonly max: Point3
}

/** The box two boxes share, where they reach into each other by more than the tolerance. */
function sharedBox(
  a: Pick<Solid, "min" | "max">,
  b: Pick<Solid, "min" | "max">
) {
  const min = a.min.map((value, axis) => Math.max(value, b.min[axis])) as Point3
  const max = a.max.map((value, axis) => Math.min(value, b.max[axis])) as Point3
  return min.every((value, axis) => max[axis] - value > OVERLAP_TOLERANCE)
    ? { min, max }
    : null
}

/**
 * Where a plate's enabled fixtures, its bed among them, and its stock take up the same space:
 * each pair that does, once, with the box their boxes share (the largest, where several do).
 * Boxes that only touch, as stock on a bed or a fixture against another, do not overlap. A
 * fixture that stands in holes (a dowel pin) is not taken to overlap other fixtures, whose
 * boxes do not show their holes, but it does overlap stock. Stock is not taken to overlap a
 * rotary module, whose chuck grips it.
 */
export function setupOverlaps(
  fixtures: readonly FixtureInstance[],
  stock: { readonly stock: Stock | null; readonly anchor: Point3 }
): Overlap[] {
  const parts = namedFixtures(fixtures).map(({ instance, name }) => {
    const { model } = instance.definition
    return {
      name,
      solids: placedSolids(instance, name),
      inHoles: model ? fixtureModelFitsInHoles(model) : false,
      holdsStock: instance.definition.kind === "rotary",
      stock: false,
    }
  })
  if (stock.stock) {
    const [x, y, z] = stock.anchor
    const { width, depth, height } = stock.stock
    parts.push({
      name: "Stock",
      solids: [
        {
          name: "Stock",
          min: [x, y, z],
          max: [x + width, y + depth, z + height],
        },
      ],
      inHoles: false,
      holdsStock: false,
      stock: true,
    })
  }
  const overlaps: Overlap[] = []
  parts.forEach((first, index) => {
    for (const second of parts.slice(index + 1)) {
      const withStock = first.stock || second.stock
      if (!withStock && (first.inHoles || second.inHoles)) continue
      if (withStock && (first.holdsStock || second.holdsStock)) continue
      let largest: { min: Point3; max: Point3 } | null = null
      let volume = 0
      for (const a of first.solids)
        for (const b of second.solids) {
          const box = sharedBox(a, b)
          if (!box) continue
          const size = box.max.reduce(
            (product, value, axis) => product * (value - box.min[axis]),
            1
          )
          if (size > volume) {
            largest = box
            volume = size
          }
        }
      if (largest)
        overlaps.push({ first: first.name, second: second.name, ...largest })
    }
  })
  return overlaps
}

/** Whether a box stands under a point on the bed: its footprint holds X and Y, edges included. */
export const standsUnder = (
  { min, max }: Pick<Solid, "min" | "max">,
  [x, y]: readonly number[]
) => x >= min[0] && x <= max[0] && y >= min[1] && y <= max[1]
