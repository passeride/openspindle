import { z } from "zod"
import { AnchorXYSchema } from "../anchors/stored-anchors"
import { EntityIdSchema, TextSchema } from "../primitives"

/** The most dowel pin positions a device keeps. */
export const DOWEL_POSITION_LIMIT = 32

/**
 * A place where the user keeps a locating dowel pin on a device's bed, such as a hole drilled in
 * its spoilboard, in machine X and Y with the machine homed. A device's profile keeps them; Dowel
 * holes operations offer them.
 */
export const DowelPositionSchema = z.object({
  id: EntityIdSchema,
  name: TextSchema,
  machine: AnchorXYSchema,
})
export type DowelPosition = z.infer<typeof DowelPositionSchema>

export const DowelPositionsSchema = z
  .array(DowelPositionSchema)
  .max(DOWEL_POSITION_LIMIT)
  .refine(
    (items) => new Set(items.map((item) => item.id)).size === items.length,
    "Dowel position ids repeat."
  )
