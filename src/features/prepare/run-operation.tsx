import { useNavigate } from "@tanstack/react-router"
import { Play } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { runFromOperation, runOnlyOperation } from "@/app/job/run-selection"
import { useWorkspaceStore } from "@/app/workspace/workspace-context"
import type { Operation } from "@/domain/operations/operation"
import { isSuppressed } from "@/domain/plate/active"
import type { Plate } from "@/domain/plate/plate"

/** What choosing an operation's Run does, on its button and in its menus. */
export const RUN_OPERATION_HINT =
  "Chooses what the next Run includes and opens the Job tab, where Run starts it. The plate is not changed."

/**
 * Choosing the next Run from an operation: only it, or it and those after it. A suppressed
 * operation is included again first, in one change with selecting its plate. Nothing runs: the
 * Job tab opens with the choice, and Run there starts it.
 */
export function useRunOperation(plate: Plate, operation: Operation) {
  const workspace = useWorkspaceStore()
  const navigate = useNavigate()
  const suppressed = isSuppressed(operation)
  const run = (choose: typeof runOnlyOperation) => {
    const select = { type: "plate.select", plateId: plate.id } as const
    const result = workspace.dispatch(
      suppressed
        ? {
            type: "batch",
            commands: [
              {
                type: "operation.suppress",
                plateId: plate.id,
                operationId: operation.id,
                value: false,
              },
              select,
            ],
          }
        : select
    )
    if (!result.ok) {
      toast.error(result.error)
      return
    }
    const current = workspace.state.plates.find(({ id }) => id === plate.id)
    if (!current) return
    choose(current, operation.id)
    void navigate({ to: "/job" })
  }
  const prefix = suppressed ? "Unsuppress and run" : "Run"
  return {
    suppressed,
    onlyLabel: `${prefix} only this`,
    fromLabel: `${prefix} from here`,
    runOnly: () => run(runOnlyOperation),
    runFrom: () => run(runFromOperation),
  }
}

/**
 * An operation's Run menu: run only it, or it and those after it, unsuppressing it first when it
 * is suppressed. Compact, it is an icon button for a row; else a button named Run.
 */
export function RunOperationMenu({
  plate,
  operation,
  label,
  compact = false,
}: {
  plate: Plate
  operation: Operation
  /** What the operation is called, for its button's name. */
  label: string
  compact?: boolean
}) {
  const run = useRunOperation(plate, operation)
  const name = `Run ${label}`
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant={compact ? "ghost" : "outline"}
            size={compact ? "icon-sm" : "sm"}
            aria-label={name}
            title={`${name}: ${RUN_OPERATION_HINT}`}
          />
        }
      >
        <Play data-icon={compact ? undefined : "inline-start"} />
        {!compact && "Run"}
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{RUN_OPERATION_HINT}</DropdownMenuLabel>
          <DropdownMenuItem onClick={run.runOnly}>
            {run.onlyLabel}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={run.runFrom}>
            {run.fromLabel}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
