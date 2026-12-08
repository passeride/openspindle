import { useId, useRef, useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { OptionSelect } from "@/components/option-select"
import { useWorkspace } from "@/app/workspace/workspace-context"
import {
  PASSES,
  faceLean,
  squareFaceFinishNc,
  squareFacePassNc,
  squareFacePlan,
  squaringProbes,
} from "@/domain/fixtures/makera-z1/square-face"
import type { Plate } from "@/domain/plate/plate"
import { isTerminalJobPhase, machineId } from "@/machine/contract"
import type { MachineSnapshot } from "@/machine/contract"
import type { MachineHost } from "@/platform/host"
import { useMachineHost, useMachineSnapshot } from "@/platform/machine"

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

/**
 * Runs one program to its end as a job of its own, and returns the stock's touched heights,
 * machine Z, in the order the machine reported them. The job is dismissed once read.
 */
async function runStep(
  host: MachineHost,
  plate: Plate,
  connectionId: string,
  name: string,
  source: string,
  stopped: () => boolean
): Promise<number[]> {
  if (stopped()) throw new Error("Squaring stopped.")
  const id = crypto.randomUUID()
  let unsubscribe = () => {}
  const ended = new Promise<MachineSnapshot>((resolve) => {
    unsubscribe = host.subscribe((snapshot) => {
      if (snapshot.job?.id === id && isTerminalJobPhase(snapshot.job.phase))
        resolve(snapshot)
    })
  })
  try {
    await host.run({
      id,
      name,
      expectedConnectionId: connectionId,
      source,
      assists: plate.setup.assists,
    })
    const snapshot = await ended
    const job = snapshot.job
    if (job?.phase !== "completed")
      throw new Error(job?.error ?? `${name} did not complete.`)
    await host.dismissJob(id)
    return job.measurements.flatMap((item) =>
      item.kind === "touch" && item.target === "surface"
        ? [item.machine[2]]
        : []
    )
  } finally {
    unsubscribe()
  }
}

/**
 * Squares the stock on the 4th axis with one press: the machine's Z probe touches its top across
 * the axis, A turns by how far the face leans, and it touches again until the face is level, at
 * most `PASSES` times; then A0 is there and work Z0 on the axis. A has no home, so the face may
 * lean any way. Should a turn make the lean worse, A turns the other way from then on.
 */
export function SquareFace({ plate }: { plate: Plate }) {
  const host = useMachineHost()
  const machine = useMachineSnapshot()
  const [status, setStatus] = useState<string | null>(null)
  const stopping = useRef(false)
  const id = useId()
  const library = useWorkspace((state) => state.tools)
  const probes = squaringProbes(library)
  const [chosenId, setChosenId] = useState<string | null>(null)
  // The one chosen, else the probe the plate's table already holds, else the library's first.
  const probe =
    probes.find((tool) => tool.id === chosenId) ??
    probes.find((tool) =>
      plate.tools.some((entry) => entry.toolId === tool.id)
    ) ??
    probes.at(0)
  const planned = squareFacePlan(plate, probe)
  const connectionId = machine.connection.id
  const device = machine.connection.device
  let blocker: string | null = null
  if (!planned.ok) blocker = planned.reason
  else if (
    machine.connection.status !== "connected" ||
    !connectionId ||
    !device ||
    machineId(device) !== plate.setup.deviceId
  )
    blocker = "Connect the plate's machine to square the stock."
  else if (!machine.availability.run.allowed)
    blocker = machine.availability.run.reason ?? "The machine is busy."
  const square = useMutation({
    mutationFn: async () => {
      if (!planned.ok || !connectionId) throw new Error(blocker ?? "")
      const { plan } = planned
      stopping.current = false
      const stopped = () => stopping.current
      let turn = 0
      let sign = 1
      let flipped = false
      let before: number | null = null
      for (let pass = 1; pass <= PASSES; pass++) {
        setStatus(`Touching the face, pass ${pass} of ${PASSES}`)
        const heights = await runStep(
          host,
          plate,
          connectionId,
          `Square the stock, pass ${pass}`,
          squareFacePassNc(plan, turn),
          stopped
        )
        if (heights.length !== 3)
          throw new Error(
            `The machine reported ${heights.length} touches on the stock, not 3. Nothing more was sent.`
          )
        const lean = faceLean(plan, [heights[0], heights[1], heights[2]])
        if (lean.level) {
          setStatus("Level: setting A0 and work Z0 on the axis")
          await runStep(
            host,
            plate,
            connectionId,
            "Zero the 4th axis",
            squareFaceFinishNc(plan),
            stopped
          )
          return pass
        }
        // A turn that made the lean worse went the wrong way: A turns the other way.
        if (
          before !== null &&
          !flipped &&
          Math.abs(lean.degrees) > Math.abs(before) * 0.9
        ) {
          sign = -sign
          flipped = true
        }
        before = lean.degrees
        turn = -sign * lean.degrees
      }
      throw new Error(
        `The face was not level after ${PASSES} passes. Check that the stock is held firmly.`
      )
    },
    onSuccess: (passes) => {
      setStatus(`Squared in ${passes} pass${passes === 1 ? "" : "es"}`)
      toast.success("Stock squared: A0 is its level face, work Z0 the axis.")
    },
    onError: (error) => {
      const text = message(error)
      setStatus(text)
      toast.error(text)
    },
  })
  return (
    <div className="flex flex-col gap-2">
      <Field>
        <FieldLabel htmlFor={`${id}-probe`}>Squaring probe</FieldLabel>
        <OptionSelect
          id={`${id}-probe`}
          className="w-full"
          options={probes.map((tool) => ({ value: tool.id, label: tool.name }))}
          value={probe?.id ?? ""}
          disabled={probes.length < 2 || square.isPending}
          onValueChange={setChosenId}
        />
        <FieldDescription>
          The wired probe changes to T0, the 3D probe to T9999.
        </FieldDescription>
      </Field>
      {square.isPending ? (
        <Button
          variant="outline"
          onClick={() => {
            stopping.current = true
            void host.stop()
          }}
        >
          Stop squaring
        </Button>
      ) : (
        <Button
          variant="outline"
          disabled={blocker !== null}
          onClick={() => square.mutate()}
        >
          Square the stock and zero the 4th axis
        </Button>
      )}
      <FieldDescription>
        {status ??
          blocker ??
          "The probe touches the stock's top across the axis and turns A until it is level, then sets A0 there and work Z0 on the axis."}
      </FieldDescription>
    </div>
  )
}
