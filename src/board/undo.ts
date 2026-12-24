import type { Artifact, CheckMark, CheckState, EditInput, Place, Status, StatusChange, StatusOutcome, StepOp } from "../api/types";

export type Command =
  | { kind: "status"; number: number; change: StatusChange }
  | { kind: "edit"; number: number; input: EditInput }
  | { kind: "step"; number: number; op: StepOp }
  /** `n` counts the open review round's checks from 1. */
  | { kind: "check"; number: number; n: number; mark: CheckMark }
  | { kind: "archive"; number: number; archived: boolean }
  /** Archives the project at `path`, which task `number` belongs to, or brings it back. */
  | { kind: "project"; number: number; path: string; archived: boolean }
  | { kind: "undelete"; number: number }
  | { kind: "artifact"; number: number; op: ArtifactOp };

export type ArtifactOp = { kind: "add"; target: string; label: string | null } | { kind: "remove"; target: string };

export type Change =
  /**
   * `launched` is true when the change launched the task's agent, `cleaned` when it removed the worktree.
   * `attached` holds the artifacts that the change put on the task and that it did not have.
   */
  | {
      kind: "status";
      number: number;
      from: Status;
      to: Status;
      launched?: boolean;
      cleaned?: boolean;
      attached?: string[];
    }
  /** `before` is null when tsk refuses the edit that would restore the earlier values. */
  | { kind: "edit"; number: number; before: EditInput | null; after: EditInput }
  | {
      kind: "step";
      number: number;
      op: StepOp;
      /** `done` is true for a removed step that was checked. */
      before: { text?: string; place?: Place; newId?: string; done?: boolean };
    }
  | { kind: "check"; number: number; n: number; from: CheckState; to: CheckMark }
  | { kind: "archive"; number: number; archived: boolean }
  | { kind: "project"; number: number; path: string; archived: boolean }
  | { kind: "undelete"; number: number }
  /** `before` is the artifact with the same target that the task had, or null. */
  | { kind: "artifact"; number: number; op: ArtifactOp; before: Artifact | null }
  | { kind: "capture"; number: number }
  | { kind: "reply"; number: number };

export interface UndoEntry {
  label: string;
  changes: Change[];
}

function statusChangeTo(status: Status): StatusChange | null {
  switch (status) {
    case "open":
      return { kind: "open" };
    case "ready":
      return { kind: "ready" };
    case "started":
      return { kind: "start", dispatch: false, again: false, force: true };
    case "done":
      return { kind: "done", clean: false };
    default:
      return null;
  }
}

function inverseStep(change: Extract<Change, { kind: "step" }>): Command | null {
  const { number, op, before } = change;
  const step = (inverse: StepOp): Command => ({ kind: "step", number, op: inverse });
  switch (op.kind) {
    case "add":
      return before.newId ? step({ kind: "remove", id: before.newId }) : null;
    case "remove":
      return before.text !== undefined && before.place
        ? step({ kind: "add", text: before.text, place: before.place })
        : null;
    case "toggle":
      return step({ kind: "toggle", id: op.id });
    case "rename":
      return before.text !== undefined ? step({ kind: "rename", id: op.id, text: before.text }) : null;
    case "move":
      return before.place ? step({ kind: "move", id: op.id, place: before.place }) : null;
    default:
      return null;
  }
}

/**
 * `change` with what tsk reported about it. The tasks that a completion started come first, as changes
 * of their own: undo runs from the last change to the first, so it takes the completion back before it
 * makes them ready again. The artifacts that the change attached come next, for the same reason.
 */
export function withOutcome(change: Change, outcome: StatusOutcome): Change[] {
  if (change.kind !== "status") return [change];
  const released = outcome.released.map(
    ({ number, launched }): Change => ({ kind: "status", number, from: "ready", to: "started", launched }),
  );
  const { number, attached = [] } = change;
  const artifacts = attached.map(
    (target): Change => ({ kind: "artifact", number, op: { kind: "add", target, label: null }, before: null }),
  );
  return [...released, ...artifacts, { ...change, launched: outcome.launched, cleaned: outcome.cleaned }];
}

/** The name tsk records for changes made in tskdeck. */
const ME = "you";

/**
 * An added artifact goes, and a removed one comes back. A label that replaced none can't be taken off. An
 * artifact that someone else added can't come back, because tsk would name the user as the one who added it.
 */
function inverseArtifact(change: Extract<Change, { kind: "artifact" }>): Command | null {
  const { number, op, before } = change;
  if (op.kind === "add" && before === null) {
    return { kind: "artifact", number, op: { kind: "remove", target: op.target } };
  }
  if (before === null || (op.kind === "add" && before.label === null)) return null;
  if (op.kind === "remove" && before.by !== ME) return null;
  return { kind: "artifact", number, op: { kind: "add", target: before.target, label: before.label } };
}

/** The command that reverses `change`, or null when it cannot be reversed. */
export function inverseOf(change: Change): Command | null {
  switch (change.kind) {
    case "status": {
      if (change.launched || change.cleaned) return null;
      const back = statusChangeTo(change.from);
      return back ? { kind: "status", number: change.number, change: back } : null;
    }
    case "edit":
      return change.before === null ? null : { kind: "edit", number: change.number, input: change.before };
    case "step":
      return inverseStep(change);
    // tsk cannot set a state that tskdeck does not know, so that change has no inverse.
    case "check":
      return change.from === "unknown" ? null : { kind: "check", number: change.number, n: change.n, mark: change.from };
    case "archive":
      return { kind: "archive", number: change.number, archived: !change.archived };
    case "project":
      return { kind: "project", number: change.number, path: change.path, archived: !change.archived };
    case "artifact":
      return inverseArtifact(change);
    default:
      return null;
  }
}
