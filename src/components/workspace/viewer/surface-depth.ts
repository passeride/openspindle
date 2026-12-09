import type { Material } from "three"
import { cameraProjectionMatrix, positionView, vec4 } from "three/tsl"
import type { NodeMaterial } from "three/webgpu"

const PRIORITY = { fixture: 1, stock: 2, reference: 3 } as const

/**
 * How many units of depth bias part one layer from the next. A single unit is one step of the
 * depth buffer, which the rounding of each surface's own transform outweighs: stock lying on a
 * fixture then flickers through it wherever the two round apart, mostly in views looking
 * straight down, where the bias's slope term is nothing. Sixteen steps are still under a
 * hundredth of a millimetre.
 */
const UNITS_PER_LAYER = 16

/** Resolve coplanar display surfaces in the depth buffer, never by moving geometry. */
export function surfaceDepth<T extends Material>(
  material: T,
  layer: keyof typeof PRIORITY
): T {
  const priority = PRIORITY[layer]
  material.polygonOffset = true
  material.polygonOffsetFactor = -priority
  material.polygonOffsetUnits = -priority * UNITS_PER_LAYER
  return material
}

/**
 * Draws a line material's lines `millimetres` towards the eye, in depth only, so that lines
 * lying on a surface are not hidden in part by it. The depth bias `surfaceDepth` uses applies to
 * triangles only; lines get none.
 */
export function liftTowardEye<T extends NodeMaterial>(
  material: T,
  millimetres: number
): T {
  // The eye looks along −Z in view space, for either projection.
  material.vertexNode = cameraProjectionMatrix.mul(
    vec4(positionView.xy, positionView.z.add(millimetres), 1)
  )
  return material
}
