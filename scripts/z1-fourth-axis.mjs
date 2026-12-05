#!/usr/bin/env node
/**
 * Tessellates the parts of Makera's Z1 4th axis module with OpenCascade, then writes the module
 * (with its jaws as Makera draws them, and reversed) and tailstock models:
 *
 *   python3 scripts/models/z1-fourth-axis.py [Makera-Z1_Simplified_4Axis.step]
 *   node scripts/z1-fourth-axis.mjs
 *
 * The STEP files are split from Makera's own model by scripts/models/z1-fourth-axis.py into
 * out/makera-z1-fourth-axis/ (not committed), in millimetres, Z up, in the machine's coordinates
 * that Z1FourthAxis and Z1FourthAxisTailstock are measured in. The GLBs are written by the app's
 * own writer (src/formats/models/glb.ts) and name their source, its SHA-256 and the conversion
 * settings.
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
/** As fine as the module's model was before it was split: its jaws and live centre stay crisp. */
const options = {
  linearUnit: "millimeter",
  linearDeflectionType: "absolute_value",
  linearDeflection: 0.06,
  angularDeflection: 0.3,
}
const MODULE_BOX = { min: [-48, -71, -45], max: [232.31, 26, 26] }
/** Each jaw's box, on +Y, +Z, -Y and -Z of the axis, as Makera draws it and reversed alike. */
const JAW_BOXES = [
  { min: [20.9, 6.21, -4.75], max: [51.9, 31.74, 5.66] },
  { min: [20.9, -5.66, 6.18], max: [51.9, 4.75, 31.71] },
  { min: [20.5, -31.72, -5.66], max: [51.9, -6.19, 4.75] },
  { min: [20.5, -4.75, -31.66], max: [51.9, 5.66, -6.13] },
]
const JAWS = JAW_BOXES.flatMap((expected, index) => [
  {
    name: `makera-z1-fourth-axis-jaw-${index}`,
    title: `Makera Z1 4th axis jaw ${index + 1}`,
    expected,
    color: [0.45, 0.48, 0.52],
  },
  {
    name: `makera-z1-fourth-axis-reversed-jaw-${index}`,
    title: `Makera Z1 4th axis jaw ${index + 1}, reversed`,
    expected,
    color: [0.45, 0.48, 0.52],
  },
])
const MODELS = [
  {
    name: "makera-z1-fourth-axis",
    title: "Makera Z1 4th axis module",
    expected: MODULE_BOX,
    color: [0.45, 0.48, 0.52],
  },
  {
    name: "makera-z1-fourth-axis-reversed-jaws",
    title: "Makera Z1 4th axis module, for reversed jaws",
    expected: MODULE_BOX,
    color: [0.45, 0.48, 0.52],
  },
  {
    name: "makera-z1-fourth-axis-tailstock",
    title: "Makera Z1 4th axis tailstock",
    expected: { min: [185.19, -26, -39.5], max: [219.11, 26, 17.5] },
    color: [0.45, 0.48, 0.52],
  },
  ...JAWS,
]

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
  const source = `out/makera-z1-fourth-axis/${model.name}.step`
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
          ) > 0.01
      )
    )
  )
    throw new Error(
      `${model.title}'s box changed; measure its fixture's frame and points again before updating.`
    )
  const glb = writeGlb(mesh, {
    name: model.title,
    generator:
      "Spinnvill 4th axis (scripts/z1-fourth-axis.mjs, occt-import-js)",
    color: model.color,
    extras: {
      source,
      makeraSource:
        "github.com/MakeraInc/CarveraProfiles Machine_Design_Files/Makera-Z1_Simplified_4Axis.step",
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
