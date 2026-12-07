import { useEffect } from "react"
import { useWorkspaceStore } from "@/app/workspace/workspace-context"
import { stepsRun } from "@/domain/pcb/board-steps"
import { useJobSession } from "@/features/job/job-session"
import { useMachineSnapshot } from "@/platform/machine"

/** The Runs whose steps are marked done already, by id: each is marked once. */
const marked = new Set<string>()

/**
 * Marks the PCB steps a Run made done once its job completes (`stepsRun`): the Run this window
 * started, on its plate as it is now. Mounted once, with the workspace.
 */
export function usePcbProgressSync() {
  const workspace = useWorkspaceStore()
  const session = useJobSession()
  const job = useMachineSnapshot().job
  const completed =
    session !== null &&
    job?.id === session.runId &&
    job.phase === "completed" &&
    !marked.has(session.runId)
      ? session
      : null
  useEffect(() => {
    if (!completed) return
    marked.add(completed.runId)
    const plate = workspace.state.plates.find(
      ({ id }) => id === completed.plate.id
    )
    if (!plate) return
    const steps = stepsRun(completed.plate, plate)
    if (steps.length)
      workspace.dispatch({
        type: "plate.pcbProgress",
        plateId: plate.id,
        steps,
        done: true,
      })
  }, [completed, workspace])
}
