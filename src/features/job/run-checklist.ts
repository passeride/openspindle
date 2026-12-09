import type { CompiledPlate } from "@/domain/compile/compile"
import type { DesignRuleCheck } from "@/domain/design-rules/check"
import {
  PLATE_SUBJECT,
  blocking,
  diagnosticOperation,
  keyDiagnostics,
  operationSubject,
} from "@/domain/diagnostics"
import type { Diagnostic, QuickFix, Severity } from "@/domain/diagnostics"
import type { Operation } from "@/domain/operations/operation"
import { operationPhase } from "@/domain/operations/kinds"
import { operationLabel } from "@/domain/operations/operation-label"
import { plateHoldDown } from "@/domain/plate/hold-down"
import type { Plate } from "@/domain/plate/plate"
import { PLATE_CHAIN } from "@/domain/plate/run-rules"
import { plural } from "@/domain/primitives"
import { failureDiagnostic } from "@/domain/rules/diagnostics"
import type { StageFailure } from "@/domain/rules/stages"
import { QUICK_FIX_LABELS } from "@/features/prepare/quick-fix"
import type { MachineSnapshot } from "@/machine/contract"
import type { PrepareSearch } from "@/routes/_workspace/prepare"
import type { ProgramCheck } from "./program-check"

/** What a check offers to resolve it: a Prepare or Device link, or a machine action. */
export type RunFix =
  | {
      readonly kind: "prepare"
      readonly label: string
      readonly search: PrepareSearch
    }
  | { readonly kind: "device"; readonly label: string }
  | { readonly kind: "program-line"; readonly line: number }
  | { readonly kind: "read-anchors"; readonly label: string }
  /** Opens the height map the machine applies, with its work Z. */
  | { readonly kind: "height-map"; readonly label: string }
  /** A change to the plate a diagnostic offers, made as Prepare makes it (`useQuickFix`). */
  | {
      readonly kind: "quick-fix"
      readonly label: string
      readonly plateId: string
      readonly fix: QuickFix
    }
  /** Includes every operation of the plate that is not suppressed in Run again. */
  | {
      readonly kind: "run-all"
      readonly label: string
      readonly plateId: string
    }
  /** Confirms the vacuum bed is set up as the check lists, for this plate's next Run. */
  | {
      readonly kind: "confirm-hold-down"
      readonly label: string
      readonly plateId: string
    }
  /** Checks the plate's design rules in Prepare, which shows what the check finds. */
  | {
      readonly kind: "design-rules"
      readonly label: string
      readonly plateId: string
    }

export type RunCheckStatus = "pass" | "fail" | "pending"

/** A problem a check lists, and what resolves it. */
export type RunIssue = {
  readonly key: string
  readonly severity: Severity
  readonly problem: string
  readonly suggestion: string
}

export type RunCheckResult = {
  readonly status: RunCheckStatus
  /** Why the check fails or waits; on a pass, a note that does not block Run. */
  readonly reason?: string
  readonly fix?: RunFix
  /** A pass whose note is a warning: Run is allowed, but it is worth a look first. */
  readonly warning?: boolean
  /** The first problems behind the reason, each with what resolves it. */
  readonly issues?: readonly RunIssue[]
}

/** Everything the checks read: the plate to run and the machine that would run it. */
export type RunContext = {
  /** The plate as Run machines it (`runPlate`): without what it suppresses or Run skips. */
  readonly plate: Plate | null
  /** The operations the plate machines that Run leaves out, in the plate's order. */
  readonly skipped: readonly Operation[]
  /** The plate's suppressed operations, which it never machines, in its order. */
  readonly suppressed: readonly Operation[]
  readonly compiled: CompiledPlate | null
  /** `plateDiagnostics` of the plate: everything that blocks or qualifies Run. */
  readonly diagnostics: readonly Diagnostic[]
  /**
   * What Run's rules find of the plate (or its absence) and its operations against the connected
   * machine (e.g. anchors read from it), in the order the rules find them.
   */
  readonly runFailures: readonly StageFailure<"run">[]
  /** What the plate breaks of the project's design rules; null without a plate. */
  readonly designRules: DesignRuleCheck | null
  readonly snapshot: MachineSnapshot
  readonly check: ProgramCheck
  /** The user confirmed the plate's vacuum bed setup for this Run. */
  readonly holdDownConfirmed: boolean
  /** The last job this window ran on the connected device was on a vacuum bed. */
  readonly lastRunOnVacuumBed: boolean
}

/** One row of the Run checklist: a named condition of Run, as it shows for the context. */
export type RunCheckRow = {
  readonly id: string
  readonly label: string
  /** Whether it is a condition of Run for the context; always without. */
  readonly applies?: (context: RunContext) => boolean
  readonly show: (context: RunContext) => RunCheckResult
}

const pass = (reason?: string, fix?: RunFix): RunCheckResult => ({
  status: "pass",
  reason,
  fix,
})
const pending = (reason: string): RunCheckResult => ({
  status: "pending",
  reason,
})
const fail = (reason: string, fix?: RunFix): RunCheckResult => ({
  status: "fail",
  reason,
  fix,
})

const OPEN_DEVICE: RunFix = { kind: "device", label: "Open Device" }
const OPEN_PREPARE: RunFix = {
  kind: "prepare",
  label: "Open Prepare",
  search: {},
}

/**
 * Diagnostic quick fixes lead to Prepare, except machine actions, which run here, and changes to
 * the plate (`plateId`), which are made from here and show the change in Prepare.
 */
export function fixFor(
  diagnostic: Diagnostic,
  plateId: string | null = null
): RunFix {
  const fix = diagnostic.fix
  const operation = diagnosticOperation(diagnostic)
  if (!fix)
    return {
      kind: "prepare",
      label: operation ? "Open operation" : "Open Prepare",
      search: operation ? { operation } : {},
    }
  const label = QUICK_FIX_LABELS[fix.kind]
  switch (fix.kind) {
    case "assign-tool":
      return { kind: "prepare", label, search: { panel: "tools" } }
    case "edit-operation":
      return { kind: "prepare", label, search: { operation: fix.operationId } }
    case "read-anchors":
      return { kind: "read-anchors", label }
    case "show-height-map":
      return { kind: "height-map", label }
    case "fit-grid":
    case "center-touch-off":
    case "resolve-rule":
      return {
        kind: "prepare",
        label: "Open operation",
        search: { operation: fix.operationId },
      }
    case "pcb-side":
      return plateId
        ? { kind: "quick-fix", label, plateId, fix }
        : {
            kind: "prepare",
            label: "Open operation",
            search: { operation: fix.operationId },
          }
    case "add-height-map":
      return plateId ? { kind: "quick-fix", label, plateId, fix } : OPEN_PREPARE
  }
}

const OPERATION_FIXES: ReadonlySet<QuickFix["kind"]> = new Set([
  "edit-operation",
  "pcb-side",
  "fit-grid",
  "center-touch-off",
])

const isToolDiagnostic = (diagnostic: Diagnostic) =>
  diagnostic.fix?.kind === "assign-tool" || diagnostic.code.startsWith("tool-")
const isOperationDiagnostic = (diagnostic: Diagnostic) =>
  diagnostic.fix !== undefined && OPERATION_FIXES.has(diagnostic.fix.kind)
/** Whatever the tool and operation checks do not claim, so every error blocks through one check. */
const isProgramDiagnostic = (diagnostic: Diagnostic) =>
  !isToolDiagnostic(diagnostic) && !isOperationDiagnostic(diagnostic)

const summary = (diagnostic: Diagnostic, count: number) =>
  count > 1 ? `${diagnostic.message} (+${count - 1} more)` : diagnostic.message

/** Errors fail the check; warnings pass with a note. */
function diagnosticsResult(
  diagnostics: readonly Diagnostic[],
  plateId: string | null = null
): RunCheckResult {
  const errors = blocking(diagnostics)
  const error = errors.at(0)
  if (error) return fail(summary(error, errors.length), fixFor(error, plateId))
  const warning = diagnostics.at(0)
  return warning
    ? {
        ...pass(summary(warning, diagnostics.length), fixFor(warning, plateId)),
        warning: true,
      }
    : pass()
}

const compiles = (compiled: CompiledPlate | null) =>
  !!compiled &&
  compiled.mode !== "empty" &&
  !blocking(compiled.diagnostics).length

/** A failure of Run's rules as a diagnostic, about what its rule names, else its operation or the plate. */
const runDiagnostic = (failure: StageFailure<"run">) =>
  failureDiagnostic(
    failure,
    failure.first.operation
      ? operationSubject(failure.first.operation.id)
      : PLATE_SUBJECT
  )

export const deviceConnected: RunCheckRow = {
  id: "device",
  label: "Device connected",
  show: ({ snapshot }) => {
    const { status, device, error } = snapshot.connection
    if (status === "connected") return pass(device?.name)
    if (status === "connecting") return pending("Connecting…")
    return fail(error ?? "Connect a device first.", {
      kind: "device",
      label: "Connect",
    })
  },
}

/**
 * The plate chain's failure (no plate, or one without operations: Prepare reports nothing for an
 * empty plate, but there is nothing to run yet), else what the plate's program reports.
 */
export const plateCompiles: RunCheckRow = {
  id: "program",
  label: "Plate compiles",
  show: ({ plate, runFailures, diagnostics }) => {
    const failure = runFailures.find(({ rule }) => rule.chain === PLATE_CHAIN)
    if (failure)
      return fail(failure.rule.explain(failure).problem, OPEN_PREPARE)
    return diagnosticsResult(
      diagnostics.filter(isProgramDiagnostic),
      plate?.id ?? null
    )
  },
}

const names = (operations: readonly Operation[]) =>
  operations.map(operationLabel).join(", ")

/**
 * Which operations Run includes: all the plate machines, or a choice that leaves some out. A
 * choice passes with a warning that names what it leaves out, and setup it skips, such as
 * probing work Z or a height map: the machine keeps what earlier probing left.
 */
export const operationsChosen: RunCheckRow = {
  id: "selection",
  label: "Operations in this Run",
  show: ({ plate, skipped, suppressed }) => {
    if (!plate) return pending("Waits for a plate.")
    const runs = plate.operations.length
    const total = runs + skipped.length + suppressed.length
    const off = suppressed.length
      ? `Suppressed, so never run: ${names(suppressed)}.`
      : null
    if (!skipped.length)
      return pass(
        [`Runs ${runs} of ${total} operations.`, off]
          .filter((sentence) => sentence !== null)
          .join(" ")
      )
    const setup = skipped.filter(
      (operation) => operationPhase(operation) === "setup"
    )
    const reason = [
      `Runs ${runs} of ${total} operations; leaves out ${names(skipped)}.`,
      off,
      setup.length
        ? `Skips setup (${names(setup)}): work Z and any height map stay as the machine has them from earlier.`
        : null,
    ]
      .filter((sentence) => sentence !== null)
      .join(" ")
    return {
      ...pass(reason, { kind: "run-all", label: "Run all", plateId: plate.id }),
      warning: true,
    }
  },
}

export const toolsAssigned: RunCheckRow = {
  id: "tools",
  label: "Tools assigned",
  show: ({ plate, diagnostics }) =>
    plate
      ? diagnosticsResult(diagnostics.filter(isToolDiagnostic), plate.id)
      : pending("Waits for a plate."),
}

export const operationsCurrent: RunCheckRow = {
  id: "operations",
  label: "Operations up to date",
  show: ({ plate, diagnostics }) =>
    plate
      ? diagnosticsResult(diagnostics.filter(isOperationDiagnostic), plate.id)
      : pending("Waits for a plate."),
}

/** Problems a check lists at most; its reason counts them all. */
const LISTED_ISSUES = 3

/** "2 errors, 1 warning". */
function counts(diagnostics: readonly Diagnostic[]) {
  const errors = blocking(diagnostics).length
  const warnings = diagnostics.length - errors
  return [
    errors ? plural(errors, "error") : null,
    warnings ? plural(warnings, "warning") : null,
  ]
    .filter((count) => count !== null)
    .join(", ")
}

/**
 * The project's design rules, which the plate's moves and its operations' NC must keep: errors
 * fail, warnings pass with a note. The first problems are listed with what resolves them; Prepare
 * shows them all, with Show and Apply.
 */
export const designRulesMet: RunCheckRow = {
  id: "design-rules",
  label: "Design rules met",
  show: ({ plate, designRules }) => {
    if (!plate || !designRules) return pending("Waits for a plate.")
    const { violations } = designRules
    if (!violations.length) return pass()
    const reason = `${counts(violations)}.`
    const fix: RunFix = {
      kind: "design-rules",
      label: "Show in Prepare",
      plateId: plate.id,
    }
    const issues = keyDiagnostics(violations)
      .slice(0, LISTED_ISSUES)
      .map(({ key, diagnostic }) => ({
        key,
        severity: diagnostic.severity,
        problem: diagnostic.message,
        suggestion: diagnostic.suggestion,
      }))
    return blocking(violations).length
      ? { status: "fail", reason, fix, issues }
      : { status: "pass", warning: true, reason, fix, issues }
  },
}

/**
 * What Run's rules find of the plate against the connected machine, as diagnostics: the work
 * origin's and the probing operations' failures, every one but the plate chain's.
 */
export const matchesMachine: RunCheckRow = {
  id: "setup",
  label: "Plate matches the machine",
  show: ({ plate, snapshot, runFailures }) => {
    if (!plate) return pending("Waits for a plate.")
    if (snapshot.connection.status !== "connected")
      return pending("Waits for a connected device.")
    return diagnosticsResult(
      runFailures
        .filter(({ rule }) => rule.chain !== PLATE_CHAIN)
        .map(runDiagnostic),
      plate.id
    )
  },
}

export const programTransfers: RunCheckRow = {
  id: "transfer",
  label: "Program transfers",
  show: ({ compiled, check }) => {
    if (!compiles(compiled)) return pending("Waits for a plate that compiles.")
    switch (check.status) {
      case "unavailable":
        return pending(check.reason)
      case "checking":
        return pending("Checking the program against the machine's dialect…")
      case "rejected":
        return fail(check.error)
      case "ready": {
        const { changeCount, parts } = check.program
        const notes = [
          parts.length > 1
            ? `Sent in ${parts.length} parts, split at tool changes; every part is uploaded before the first plays.`
            : null,
          changeCount
            ? `${changeCount.toLocaleString()} lines adjusted for the machine; see the G-code list.`
            : null,
        ].filter((note) => note !== null)
        return pass(notes.length ? notes.join(" ") : undefined)
      }
    }
  },
}

export const machineReady: RunCheckRow = {
  id: "machine",
  label: "Machine ready",
  show: ({ snapshot }) => {
    if (snapshot.connection.status !== "connected")
      return pending("Waits for a connected device.")
    const run = snapshot.availability.run
    return run.allowed
      ? pass()
      : fail(
          run.reason ?? "The machine cannot start a program now.",
          OPEN_DEVICE
        )
  },
}

/** The vacuum hoses on the back of the Z1 or any machine a vacuum bed's suction runs on. */
const REVERSE_HOSES =
  "Reverse the vacuum hoses on the back of the machine (bed suction, not extraction)."
const NO_EXTRACTION =
  "Dust extraction is off while the hoses are reversed — clear chips."

/**
 * A plate on a vacuum bed: the hoses reversed and the vacuum ready, which the user confirms
 * for each Run. A plate on none, after a job on the vacuum bed: the hoses back for extraction.
 */
export const vacuumBedReady: RunCheckRow = {
  id: "vacuum-bed",
  label: "Vacuum bed ready",
  applies: ({ plate, lastRunOnVacuumBed }) =>
    !!plate && (lastRunOnVacuumBed || plateHoldDown(plate.setup) !== null),
  show: ({ plate, holdDownConfirmed }) => {
    const holdDown = plate && plateHoldDown(plate.setup)
    if (!plate || !holdDown)
      return {
        ...pass(
          "The last job on this device was on the vacuum bed: put the vacuum hoses on the back of the machine back for dust extraction."
        ),
        warning: true,
      }
    const vacuum = holdDown.nc
      ? "Leave the vacuum's own switch on Auto (port control) or On — switching it off at the vacuum releases the board. The program switches the vacuum port on before the first cut and keeps it on to the end."
      : "Switch the vacuum on at the vacuum and check it holds the board; leave it on until the parts are lifted."
    const reason = `${REVERSE_HOSES} ${NO_EXTRACTION} ${vacuum}`
    if (holdDownConfirmed) return pass(reason)
    return fail(reason, {
      kind: "confirm-hold-down",
      label: holdDown.nc ? "Confirm" : "Vacuum on and holding the board",
      plateId: plate.id,
    })
  },
}

/** In the order a user resolves them: machine access, the plate, then the machine itself. */
export const RUN_CHECKLIST: readonly RunCheckRow[] = [
  deviceConnected,
  plateCompiles,
  operationsChosen,
  toolsAssigned,
  operationsCurrent,
  designRulesMet,
  matchesMachine,
  vacuumBedReady,
  programTransfers,
  machineReady,
]

export type RunCheck = {
  readonly id: string
  readonly label: string
  readonly result: RunCheckResult
}

export type RunChecklist = {
  readonly checks: readonly RunCheck[]
  /** Every check passes: the only condition under which Run is offered. */
  readonly ready: boolean
  /** Why Run is unavailable: the first check that does not pass. */
  readonly blocker: string | null
}

export function evaluateRunChecklist(
  context: RunContext,
  rows: readonly RunCheckRow[] = RUN_CHECKLIST
): RunChecklist {
  const checks = rows
    .filter((row) => row.applies?.(context) ?? true)
    .map((row) => ({
      id: row.id,
      label: row.label,
      result: row.show(context),
    }))
  const blocked = checks.find((check) => check.result.status !== "pass")
  return {
    checks,
    ready: !blocked,
    blocker: blocked
      ? `${blocked.label}: ${blocked.result.reason ?? "not yet."}`
      : null,
  }
}
