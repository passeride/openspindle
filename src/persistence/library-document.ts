import { z } from "zod"
import type { WorkspaceLibrary } from "@/domain/workspace/library"
import { TOOL_COUNT_LIMIT, ToolShapeSchema, isTool } from "@/domain/tools/tool"
import type { Tool } from "@/domain/tools/tool"
import { restoreTools, upgradeTool } from "@/formats/tool-library/upgrade"
import { StockSchema, isStock } from "@/domain/stock/stock"
import type { Stock } from "@/domain/stock/stock"
import {
  LASER_MATERIAL_LIMIT,
  LaserMaterialSchema,
  readLaserMaterials,
} from "@/domain/laser/laser-material"
import type { StoragePort } from "@/platform/host"
import { Repository } from "./repository"
import type { Decoded } from "./repository"

const MAX_STOCKS = 1000

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value)

/** The same item schemas `decodeTools` and `decodeStocks` read with, so saving can never keep
 * an item the next load would drop. */
const LibraryDataSchema = z.object({
  tools: z.array(ToolShapeSchema).max(TOOL_COUNT_LIMIT),
  stocks: z.array(StockSchema).max(MAX_STOCKS),
  defaultToolId: z.string().nullable(),
  defaultStockId: z.string().nullable(),
  laserMaterials: z.array(LaserMaterialSchema).max(LASER_MATERIAL_LIMIT),
})

/**
 * Tools of earlier versions are brought up to date; unreadable tools are dropped and counted;
 * a repeated id gets a unique one.
 */
function decodeTools(value: unknown, dropped: string[]): Tool[] {
  if (!Array.isArray(value)) throw new Error("the tool list is missing")
  const tools = value.map(upgradeTool).filter(isTool).slice(0, TOOL_COUNT_LIMIT)
  if (tools.length < value.length)
    dropped.push(
      `${value.length - tools.length} unreadable tools were dropped from the library.`
    )
  return restoreTools(tools) ?? []
}

function decodeStocks(value: unknown, dropped: string[]): Stock[] {
  if (!Array.isArray(value)) throw new Error("the stock list is missing")
  const stocks = value.filter(isStock).slice(0, MAX_STOCKS)
  if (stocks.length < value.length)
    dropped.push(
      `${value.length - stocks.length} unreadable stock entries were dropped.`
    )
  return stocks
}

function decodeLaserMaterials(value: unknown, dropped: string[]) {
  if (!Array.isArray(value))
    throw new Error("the laser material list is missing")
  const read = readLaserMaterials(value)
  if (read.dropped)
    dropped.push(
      `${read.dropped} unreadable laser materials were dropped from the library.`
    )
  return read.materials
}

/**
 * Version 2 adds the laser material library. A library of version 1 starts with none: the
 * reference materials a new library starts with are offered (Add reference materials), never
 * added to the user's saved library unasked.
 */
function upgradeLibrary(data: unknown, version: number): unknown {
  if (version === 1 && record(data)) return { ...data, laserMaterials: [] }
  return data
}

function decodeLibrary(data: unknown): Decoded<WorkspaceLibrary> {
  if (!record(data)) throw new Error("it is not a tool and stock library")
  const dropped: string[] = []
  const tools = decodeTools(data.tools, dropped)
  const stocks = decodeStocks(data.stocks, dropped)
  const laserMaterials = decodeLaserMaterials(data.laserMaterials, dropped)
  return {
    dropped,
    value: {
      tools,
      stocks,
      // library.tools keeps it only if it still names a tool, else the first: no need to check here.
      defaultToolId:
        typeof data.defaultToolId === "string" ? data.defaultToolId : null,
      defaultStockId: stocks.some((stock) => stock.id === data.defaultStockId)
        ? (data.defaultStockId as string)
        : (stocks.at(0)?.id ?? null),
      laserMaterials,
    },
  }
}

/** The tool, stock and laser material libraries, kept between launches (projects are not). */
export function libraryRepository(storage: StoragePort) {
  return new Repository<WorkspaceLibrary>(storage, {
    key: "library",
    title: "The tool, stock and laser material libraries",
    version: 2,
    upgrade: { oldest: 1, from: upgradeLibrary },
    decode: decodeLibrary,
    encode: ({
      tools,
      stocks,
      defaultToolId,
      defaultStockId,
      laserMaterials,
    }) => ({
      tools,
      stocks,
      defaultToolId,
      defaultStockId,
      laserMaterials,
    }),
    schema: LibraryDataSchema,
  })
}
