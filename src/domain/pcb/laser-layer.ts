import type {
  LaserMaterialFill,
  LaserPurpose,
  LaserSettings,
} from "../laser/laser-material"
import type { Values } from "./operation-data"
import { operationGroup } from "./operation-settings"

/** A PCB laser layer: the purpose of the materials it takes, and the prefix of its settings' ids. */
export type LaserLayer = {
  readonly purpose: LaserPurpose
  readonly prefix: "maskLaser" | "silkLaser"
}

const LASER_LAYERS = {
  "laser-mask": { purpose: "clear-mask", prefix: "maskLaser" },
  "laser-silk": { purpose: "silkscreen", prefix: "silkLaser" },
} as const satisfies Record<string, LaserLayer>

/** The laser layer an operation of this role is: its mask or its silkscreen; null for others. */
export function laserLayerOf(role: string | null): LaserLayer | null {
  const group = operationGroup(role)
  return group === "laser-mask" || group === "laser-silk"
    ? LASER_LAYERS[group]
    : null
}

/** The fills a PCB laser layer has; an outline is none of them. */
const layerFill = (fill: LaserMaterialFill | null) =>
  fill === "raster" || fill === "shapes" ? fill : null

/** A laser layer's settings in its values, as a material holds them. */
export function layerSettings(
  values: Values,
  layer: LaserLayer
): LaserSettings {
  const { prefix } = layer
  const fill = values[`${prefix}Fill`]
  return {
    power: Number(values[`${prefix}Power`]),
    speed: Number(values[`${prefix}Speed`]),
    passes: Number(values[`${prefix}Passes`]),
    spacing: Number(values[`${prefix}Spacing`]),
    fill: fill === "raster" || fill === "shapes" ? fill : null,
  }
}

/**
 * Settings as a laser layer's values: its power, speed and passes, and its spacing and fill where
 * the settings give one it has.
 */
export function layerValues(
  settings: LaserSettings,
  layer: LaserLayer
): Values {
  const { prefix } = layer
  const values: Values = {
    [`${prefix}Power`]: String(settings.power),
    [`${prefix}Speed`]: String(settings.speed),
    [`${prefix}Passes`]: String(settings.passes),
  }
  if (settings.spacing !== null)
    values[`${prefix}Spacing`] = String(settings.spacing)
  const fill = layerFill(settings.fill)
  if (fill) values[`${prefix}Fill`] = fill
  return values
}
