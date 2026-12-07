import type { PcbLaserMaterials } from "../fixture-kit"
import type {
  LaserMaterialFill,
  LaserMaterialSeed,
  LaserPurpose,
} from "../../laser/laser-material"

/** The library id of the Makera Z1 Laser Module (`public/tool-libraries/makera-laser.json`). */
export const Z1_LASER_MODULE_ID = "makera-z1-laser-module"

const WIKI = {
  kind: "reference",
  title:
    "Makera wiki, Speeds and feeds: Laser Module - Carvera (2.5w) and Carvera Air (5w)",
  url: "https://wiki.makera.com/en/speeds-and-feeds",
} as const

const WIKI_NOTE =
  "Makera's published setting for the Carvera 2.5 W and Carvera Air 5 W laser modules; not verified with the Z1's 5 W module. Burn a test grid before relying on it."

/** Whether a reference purpose fills an area: image engraving rasters, cutting follows outlines. */
function referenceFill(purpose: LaserPurpose): LaserMaterialFill | null {
  if (purpose === "image") return "raster"
  if (purpose === "cut") return "outline"
  return null
}

/** One row of Makera's table: a material, what it does, speed (mm/min), power (%) and passes. */
function reference(
  key: string,
  name: string,
  purpose: LaserPurpose,
  speed: number,
  power: number,
  passes: number,
  note = ""
): LaserMaterialSeed {
  return {
    schemaVersion: 1,
    id: `makera-wiki-laser-${key}-${purpose}`,
    name,
    purpose,
    laserId: null,
    power,
    speed,
    passes,
    spacing: null,
    fill: referenceFill(purpose),
    airAssist: "unknown",
    focusOffset: 0,
    notes: note ? `${WIKI_NOTE} ${note}` : WIKI_NOTE,
    source: WIKI,
    verified: false,
  }
}

/**
 * Makera's laser settings for the Carvera's modules (wiki.makera.com/en/speeds-and-feeds, "Laser
 * Module - Carvera (2.5w) and Carvera Air (5w)"), for any laser, unverified on the Z1. Where the
 * table gives a range of passes, the entry takes the number noted.
 */
const MAKERA_REFERENCE: readonly LaserMaterialSeed[] = [
  reference(
    "pcb-silk-light",
    "PCB silkscreen (light solder mask)",
    "silkscreen",
    100,
    20,
    1
  ),
  reference(
    "pcb-silk-dark",
    "PCB silkscreen (dark solder mask)",
    "silkscreen",
    100,
    30,
    1
  ),
  reference("mdf", "MDF", "engrave", 1000, 20, 1),
  reference("mdf", "MDF", "image", 1000, 30, 1),
  reference("paper", "Paper 0.1 mm", "engrave", 1000, 20, 1),
  reference("paper", "Paper 0.1 mm", "cut", 200, 40, 1),
  reference("cardboard", "Corrugated cardboard 3 mm", "engrave", 1000, 20, 1),
  reference(
    "cardboard",
    "Corrugated cardboard 3 mm",
    "cut",
    80,
    50,
    3,
    "The table gives 2–3 passes."
  ),
  reference("cardboard", "Corrugated cardboard 3 mm", "image", 1000, 40, 1),
  reference("eva-foam", "EVA foam 2 mm", "engrave", 1000, 15, 1),
  reference("eva-foam", "EVA foam 2 mm", "cut", 100, 15, 1),
  reference("eva-foam", "EVA foam 2 mm", "image", 1000, 20, 1),
  reference("felt", "Felt 1 mm", "engrave", 100, 5, 1),
  reference("felt", "Felt 1 mm", "cut", 100, 15, 1),
  reference("leather", "Genuine leather", "engrave", 1000, 10, 1),
  reference("leather", "Genuine leather", "image", 1000, 20, 1),
  reference(
    "rubber",
    "Engraving rubber",
    "engrave",
    500,
    30,
    2,
    "The table gives 2–3 passes."
  ),
  reference("veneer", "Wooden veneer 0.5 mm", "engrave", 500, 20, 1),
  reference("veneer", "Wooden veneer 0.5 mm", "cut", 60, 50, 1),
  reference("veneer", "Wooden veneer 0.5 mm", "image", 1000, 30, 1),
  reference("softwood", "Softwoods", "engrave", 500, 30, 1),
  reference("softwood", "Softwoods", "image", 1000, 30, 1),
  reference("hardwood", "Hardwoods", "engrave", 500, 40, 1),
  reference("hardwood", "Hardwoods", "image", 1000, 40, 1),
  reference("masking-tape", "Masking tape 0.015 mm", "cut", 200, 40, 1),
]

const GRID = {
  kind: "test-grid",
  date: "2026-12-06",
  operation: "Laser test grid",
  cell: "",
  pattern: "squares",
} as const

/**
 * Settings found with a test grid of 5 mm squares on cured green UV solder mask over a 1 oz
 * copper pour, with the Z1 Laser Module (5 W, 450 nm), as docs/laser.md describes.
 */
const Z1_GRID_RESULTS: readonly LaserMaterialSeed[] = [
  {
    schemaVersion: 1,
    id: "z1-grid-2026-12-06-green-mask-silkscreen",
    name: "Green UV solder mask on 1 oz copper",
    purpose: "silkscreen",
    laserId: Z1_LASER_MODULE_ID,
    power: 10,
    speed: 760,
    passes: 1,
    spacing: 0.1,
    fill: "shapes",
    airAssist: "unknown",
    focusOffset: 0,
    notes: "The whitest of the grid.",
    source: { ...GRID, cell: "10%, 760 mm/min" },
    verified: true,
  },
  {
    schemaVersion: 1,
    id: "z1-grid-2026-12-06-green-mask-clear-pour",
    name: "Green UV solder mask on 1 oz copper (copper pour)",
    purpose: "clear-mask",
    laserId: Z1_LASER_MODULE_ID,
    power: 100,
    speed: 760,
    passes: 1,
    spacing: 0.1,
    fill: null,
    airAssist: "unknown",
    focusOffset: 0,
    notes:
      "Clean on a 5 mm square on a copper pour; burned the copper off isolated 1.8 mm THT pads: use raster, lower power, 2–3 passes on pads. 100% at 200 mm/min delaminated the copper.",
    source: { ...GRID, cell: "100%, 760 mm/min" },
    verified: true,
  },
]

/**
 * Starting points for a material no reference or grid gives yet: unverified guesses, each to be
 * confirmed with a test grid on the material before relying on it.
 */
const Z1_STARTING_GUESSES: readonly LaserMaterialSeed[] = [
  {
    schemaVersion: 1,
    // Silkscreen on a board's bare side: the laser lightly chars the FR4 laminate, darkening its
    // surface without cutting into the glass weave.
    id: "z1-guess-fr4-bare-silkscreen",
    name: "FR4, bare (light char)",
    purpose: "silkscreen",
    laserId: Z1_LASER_MODULE_ID,
    power: 30,
    speed: 800,
    passes: 1,
    spacing: 0.1,
    fill: "shapes",
    airAssist: "unknown",
    focusOffset: 0,
    notes:
      "A starting guess, not a tested setting: confirm it with a test grid on the same laminate. The char should only discolour the surface; lower the power or raise the speed if it cuts into the glass weave. FR4 is glass-reinforced epoxy with a brominated flame retardant: lasering it gives off harmful fumes, so keep the enclosure closed and the extraction running.",
    source: {
      kind: "reference",
      title: "Spinnvill starting guess, to confirm with a test grid",
      url: null,
    },
    verified: false,
  },
]

/**
 * The laser materials a new library starts with on a Z1: the Z1's own results, the starting
 * guesses, then Makera's reference.
 */
export const Z1_LASER_MATERIALS: readonly LaserMaterialSeed[] = [
  ...Z1_GRID_RESULTS,
  ...Z1_STARTING_GUESSES,
  ...MAKERA_REFERENCE,
]

/**
 * The materials a PCB import starts the Z1's laser layers with: the bare FR4 guess for a silkscreen
 * on a side without copper or mask, the grid's green mask silkscreen on mask. None for clearing
 * mask: the grid's Clear mask result is for copper pours, and burnt isolated pads off.
 */
export const Z1_PCB_LASER_MATERIALS: PcbLaserMaterials = {
  bareSilkscreen: "z1-guess-fr4-bare-silkscreen",
  maskSilkscreen: "z1-grid-2026-12-06-green-mask-silkscreen",
}
