import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"
import { PcbTabStepIdSchema } from "@/domain/pcb/progress"
import { PcbPage } from "@/features/pcb/tab/pcb-page"

/** UI selection only; the plate is the workspace's selected plate, as in Prepare. */
const PcbSearchSchema = z.object({
  /** The step shown; the next step to do without. */
  step: PcbTabStepIdSchema.optional().catch(undefined),
  /** The operation of the step shown; its first without. */
  operation: z.string().min(1).max(200).optional().catch(undefined),
})
export type PcbSearch = z.infer<typeof PcbSearchSchema>

export const Route = createFileRoute("/_workspace/pcb")({
  validateSearch: PcbSearchSchema,
  component: PcbPage,
})
