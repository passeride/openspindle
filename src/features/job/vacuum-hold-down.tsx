import { useId, useState } from "react"
import { toast } from "sonner"
import { createAtom, useSelector } from "@tanstack/react-store"
import { Alert, AlertDescription } from "@/components/ui/alert"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { Switch } from "@/components/ui/switch"
import { plateHoldDown } from "@/domain/plate/hold-down"
import type { VacuumHoldDown } from "@/domain/plate/hold-down"
import type { MachineCommand } from "@/machine/contract"
import { useMachineCommand, useMachineSnapshot } from "@/platform/machine"
import { useJobSession } from "./job-session"
import type { MachineAction } from "./job-hooks"
import { MachineActionButton } from "./stage-card"

/** The Run whose vacuum bed the user released on the Job tab: its board is no longer held. */
const releasedRun = createAtom<string | null>(null)

/**
 * How the vacuum bed holds the board of this window's Run, from Run until Dismiss or until the
 * user releases it; null when its plate is on no vacuum bed. The machine reports only its port:
 * a port reading Off does not mean the board is free, as the vacuum's own switch can keep it on.
 */
export function useHeldBoard(): VacuumHoldDown | null {
  const session = useJobSession()
  const released = useSelector(releasedRun)
  if (!session || released === session.runId) return null
  return plateHoldDown(session.plate.setup)
}

const HELD =
  "The board is held by the vacuum bed — turning the vacuum off releases it."

/** What a vacuum command does to a held board, in words; null for one that keeps it held. */
function releaseText(command: MachineCommand): string | null {
  if (command.type === "vacuum" && !command.enabled)
    return `${HELD} Lift the parts or hold the board before you confirm.`
  if (command.type === "vacuumAuto")
    return command.enabled
      ? `${HELD} Follow spindle switches it off whenever the spindle stops.`
      : `${HELD} Leaving Follow spindle switches it off while the spindle runs.`
  return null
}

/**
 * Sends vacuum commands, asking first where one would release a board the vacuum bed holds:
 * the vacuum off, or Follow spindle either way. Confirming releases the board for the rest of
 * the Run. `dialog` is to be rendered beside the controls.
 */
export function useHoldDownGuard(execute: (command: MachineCommand) => void) {
  const held = useHeldBoard()
  const session = useJobSession()
  const [asked, setAsked] = useState<MachineCommand | null>(null)
  const send = (command: MachineCommand) => {
    if (held && releaseText(command)) {
      setAsked(command)
      return
    }
    execute(command)
  }
  const text = asked ? releaseText(asked) : null
  const dialog = (
    <AlertDialog
      open={asked !== null}
      onOpenChange={(open) => {
        if (!open) setAsked(null)
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Release the vacuum bed?</AlertDialogTitle>
          <AlertDialogDescription>{text}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it held</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => {
              if (asked) execute(asked)
              if (asked?.type === "vacuum" && session)
                releasedRun.set(() => session.runId)
              setAsked(null)
            }}
          >
            Release
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
  return { send, dialog }
}

/** Sends a machine command from the Job tab, its failure a toast. */
function useJobCommand() {
  const command = useMachineCommand()
  return {
    pending: command.isPending,
    execute: (action: MachineCommand) =>
      command.mutate(action, {
        onError: (error) => toast.error(error.message),
      }),
  }
}

/**
 * The vacuum port's switch in the Job tab's machine status, as the Device page's Vacuum: on and
 * off, asking before it releases a board the vacuum bed holds.
 */
export function VacuumQuickToggle({ on }: { on: boolean | null }) {
  const id = useId()
  const { availability } = useMachineSnapshot()
  const { pending, execute } = useJobCommand()
  const { send, dialog } = useHoldDownGuard(execute)
  const entry = availability.vacuum
  const reason = entry.allowed ? null : (entry.reason ?? "Unavailable.")
  return (
    <Field
      orientation="horizontal"
      data-disabled={reason !== null || pending}
      className="items-center justify-between gap-2"
      title={reason ?? undefined}
    >
      <FieldLabel htmlFor={id}>Vacuum</FieldLabel>
      <Switch
        id={id}
        size="sm"
        aria-label="Vacuum"
        checked={on === true}
        disabled={reason !== null || pending}
        onCheckedChange={(enabled) => send({ type: "vacuum", enabled })}
      />
      {dialog}
    </Field>
  )
}

/** A board held by the vacuum bed, at a pause or a manual step: the vacuum stays on. */
export function HoldDownReminder() {
  const held = useHeldBoard()
  if (!held) return null
  return (
    <Alert>
      <AlertDescription>
        {held.nc
          ? "Leave the vacuum on: the vacuum bed holds the board, and the program keeps the vacuum port on to the end of the plate."
          : "Leave the vacuum on: the vacuum bed holds the board."}
      </AlertDescription>
    </Alert>
  )
}

/**
 * At the end of a Run on a vacuum bed: Release vacuum, once the user confirms, where the
 * program left it on; otherwise what turns it off.
 */
export function ReleaseVacuum() {
  const held = useHeldBoard()
  const { availability } = useMachineSnapshot()
  const { pending, execute } = useJobCommand()
  const { send, dialog } = useHoldDownGuard(execute)
  if (!held) return null
  if (!held.nc)
    return (
      <Alert>
        <AlertDescription>
          Turn the vacuum off at the vacuum when you're ready to lift the board.
        </AlertDescription>
      </Alert>
    )
  const note =
    "If you switched it on at the vacuum, switch it off there too: the machine reports only its port."
  if (held.release === "end")
    return (
      <Alert>
        <AlertDescription>
          The program switched the vacuum port off at its end. {note}
        </AlertDescription>
      </Alert>
    )
  const entry = availability.vacuum
  const action: MachineAction = {
    reason: entry.allowed ? null : (entry.reason ?? "Unavailable."),
    pending,
    run: () => send({ type: "vacuum", enabled: false }),
  }
  return (
    <div className="flex flex-col items-start gap-2">
      <Alert>
        <AlertDescription>
          The vacuum stays on, holding the board, until you release it. {note}
        </AlertDescription>
      </Alert>
      <MachineActionButton
        action={action}
        label="Release vacuum"
        pendingLabel="Releasing…"
        icon={null}
      />
      {dialog}
    </div>
  )
}
