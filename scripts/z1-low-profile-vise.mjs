#!/usr/bin/env node
/**
 * Tessellates Spinnvill's STEP models of the Makera Z1 Low-Profile Vise with OpenCascade, then
 * writes the vise and its movable jaw models, each with stepped and with flat jaw plates:
 *
 *   node scripts/z1-low-profile-vise.mjs
 *
 * The STEP files are Spinnvill's own, made by scripts/models/z1-low-profile-vise.py (CadQuery),
 * in millimetres, Z up, in the frames Z1LowProfileVise and Z1LowProfileViseJaw are measured in.
 * The GLBs are written by the app's own writer (src/formats/models/glb.ts) and name their
 * source, its SHA-256 and the conversion settings.
 */
import { createRequire } from "node:module"
import { readFile, writeFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { createHash } from "node:crypto"
import { writeGlb } from "../src/formats/models/glb.ts"

const require = createRequire(import.meta.url)
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const createOcct = require(process.env.OCCT_IMPORT_PATH || "occt-import-js")
/** Finer than an upload's: the counterbores, sockets and chamfers stay round and crisp. */
const options = {
  linearUnit: "millimeter",
  linearDeflectionType: "absolute_value",
  linearDeflection: 0.03,
  angularDeflection: 0.2,
}
const VISE = { min: [0, 0, 0], max: [225.5, 102.92, 35.08] }
const JAW = { min: [0, -50.12, -3], max: [64.03, 50.12, 20] }
const MODELS = [
  ["", "stepped"],
  ["-flat", "flat"],
].flatMap(([suffix, plates]) => [
  {
    name: `makera-z1-low-profile-vise${suffix}`,
    title: `Makera Z1 Low-Profile Vise, ${plates} jaw plates`,
    expected: VISE,
  },
  {
    name: `makera-z1-low-profile-vise-jaw${suffix}`,
    title: `Makera Z1 Low-Profile Vise movable jaw, ${plates} jaw plate`,
    expected: JAW,
  },
])

function bounds(array) {
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  array.forEach((value, index) => {
    const axis = index % 3
    min[axis] = Math.min(min[axis], value)
    max[axis] = Math.max(max[axis], value)
  })
  return { min, max, size: max.map((value, axis) => value - min[axis]) }
}

/** One indexed mesh from OpenCascade's bodies, each of which indexes its own vertices. */
function merge(bodies) {
  const positions = []
  const normals = []
  const indices = []
  for (const body of bodies) {
    const first = positions.length / 3
    positions.push(...body.attributes.position.array)
    normals.push(...body.attributes.normal.array)
    for (const index of body.index.array) indices.push(first + index)
  }
  return { positions, normals, indices }
}

const occt = await createOcct()
for (const model of MODELS) {
  const source = `scripts/models/${model.name}.step`
  const content = await readFile(resolve(projectRoot, source))
  const result = occt.ReadStepFile(content, options)
  if (!result.success || !result.meshes.length)
    throw new Error(`OpenCascade could not read ${source}.`)
  const mesh = merge(result.meshes)
  const box = bounds(mesh.positions)
  if (
    [box.min, box.max].some((corner, end) =>
      corner.some(
        (value, axis) =>
          Math.abs(
            value - [model.expected.min, model.expected.max][end][axis]
          ) > 0.005
      )
    )
  )
    throw new Error(
      `${model.title}'s box changed; measure its fixture's frame and points again before updating.`
    )
  const glb = writeGlb(mesh, {
    name: model.title,
    generator:
      "Spinnvill vise (scripts/z1-low-profile-vise.mjs, occt-import-js)",
    color: [0.62, 0.64, 0.66],
    extras: {
      source,
      sourceSha256: createHash("sha256").update(content).digest("hex"),
      tessellation: options,
      sourceCoordinates: "millimeters, Z-up",
      coordinates: "meters, Y-up",
    },
  })
  await writeFile(
    resolve(projectRoot, "public/models", `${model.name}.glb`),
    glb
  )
  console.log(
    `Converted ${model.title}: ${mesh.indices.length / 3} triangles, ${box.size.map((value) => value.toFixed(2)).join(" × ")} mm, ${(glb.byteLength / 1024).toFixed(0)} KB`
  )
}
