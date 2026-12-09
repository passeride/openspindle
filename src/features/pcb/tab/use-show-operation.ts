import { useMatch, useNavigate } from "@tanstack/react-router"
import { useWorkspaceStore } from "@/app/workspace/workspace-context"
import { usePrepareSelection } from "@/features/prepare/plate-tree/use-prepare-selection"

/**
 * Shows an operation just added: in the PCB tab, at its step, while the PCB tab is open, else
 * selected in Prepare.
 */
export function useShowOperation() {
  const onPcb = useMatch({ from: "/_workspace/pcb", shouldThrow: false })
  const navigate = useNavigate()
  const workspace = useWorkspaceStore()
  const selection = usePrepareSelection()
  return (plateId: string, operationId: string) => {
    if (!onPcb) {
      selection.selectOperation(plateId, operationId)
      return
    }
    workspace.dispatch({ type: "plate.select", plateId })
    void navigate({
      to: "/pcb",
      search: { operation: operationId },
      replace: true,
    })
  }
}
