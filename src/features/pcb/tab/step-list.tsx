import { Check } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Item, ItemContent, ItemGroup, ItemTitle } from "@/components/ui/item"
import type { PcbTabStepState } from "@/domain/pcb/board-steps"
import { stepShortLabel } from "@/domain/pcb/process"
import type { PcbTabStepId } from "@/domain/pcb/progress"
import { STEP_STATUS } from "../pcb-step-actions"

/** How a step shows: done, out of order, next, or as the plate plans it. */
export function StepStatusBadge({ state }: { state: PcbTabStepState }) {
  if (state.done)
    return (
      <Badge variant="default">
        <Check data-icon="inline-start" />
        Done
      </Badge>
    )
  if (state.next && state.status !== "out-of-order")
    return <Badge variant="default">Next</Badge>
  const { label, variant } = STEP_STATUS[state.status]
  return <Badge variant={variant}>{label}</Badge>
}

/**
 * The steps of making the plate's board, in order, each with where it stands and how many
 * problems its operations have; choosing one shows it.
 */
export function StepList({
  states,
  selected,
  problems,
  onSelect,
}: {
  states: readonly PcbTabStepState[]
  selected: PcbTabStepId
  /** How many problems each step has, by step. */
  problems: ReadonlyMap<PcbTabStepId, number>
  onSelect: (step: PcbTabStepId) => void
}) {
  return (
    <ItemGroup aria-label="PCB steps" className="gap-1">
      {states.map((state, index) => {
        const { step } = state
        const active = step.id === selected
        const count = problems.get(step.id) ?? 0
        return (
          <div key={step.id} role="listitem">
            <Item
              size="xs"
              variant={active ? "muted" : "default"}
              render={
                <button
                  type="button"
                  aria-current={active ? "step" : undefined}
                  onClick={() => onSelect(step.id)}
                />
              }
            >
              <ItemContent className="min-w-0">
                <ItemTitle className="w-full">
                  <span className="font-numeric text-muted-foreground">
                    {index + 1}
                  </span>
                  <span
                    className="min-w-0 flex-1 truncate text-left"
                    title={step.label}
                  >
                    {stepShortLabel(step)}
                  </span>
                  {count > 0 && (
                    <Badge
                      variant="destructive"
                      className="font-numeric"
                      title={`${count} problems`}
                    >
                      {count}
                    </Badge>
                  )}
                  <StepStatusBadge state={state} />
                </ItemTitle>
              </ItemContent>
            </Item>
          </div>
        )
      })}
    </ItemGroup>
  )
}
