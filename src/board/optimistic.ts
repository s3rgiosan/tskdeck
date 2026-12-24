import type { CheckMark, EditInput, Review, Status, StatusChange, Step, StepOp, TaskDetail, TaskRow } from "../api/types";
import type { Command } from "./undo";

/** The status a status change leaves a task in. */
export function statusOf(change: StatusChange): Status {
  switch (change.kind) {
    case "start":
      return "started";
    default:
      return change.kind;
  }
}

function patchTask<T extends TaskRow>(task: T, input: EditInput): T {
  const next = { ...task };
  if (input.title != null) next.title = input.title;
  if (input.unassign) next.assignee = null;
  else if (input.assignee != null) next.assignee = input.assignee;
  if (input.thread != null) next.thread = input.thread || null;
  if (input.due != null) next.due = input.due || null;
  if (input.base != null) next.base = input.base || null;
  return next;
}

/** Steps are addressed by `short_id`; the full id is accepted too. */
function stepIs(step: Step, id: string): boolean {
  return step.short_id === id || step.id === id;
}

function patchSteps(detail: TaskDetail, op: StepOp): TaskDetail {
  switch (op.kind) {
    case "toggle":
      return { ...detail, steps: detail.steps.map((s) => (stepIs(s, op.id) ? { ...s, done: !s.done } : s)) };
    case "rename":
      return { ...detail, steps: detail.steps.map((s) => (stepIs(s, op.id) ? { ...s, text: op.text } : s)) };
    case "remove":
      return { ...detail, steps: detail.steps.filter((s) => !stepIs(s, op.id)) };
    default:
      return detail;
  }
}

/** The task with check `n` (from 1) of its open review round set to `mark`. */
function patchCheck<T extends TaskRow>(task: T, n: number, mark: CheckMark): T {
  const review: Review | null | undefined = task.review;
  if (!review || review.checks[n - 1] === undefined) return task;
  const checks = review.checks.map((c, i) => (i === n - 1 ? { ...c, state: mark } : c));
  return { ...task, review: { ...review, checks } };
}

/** Applies `cmd` to the local copy so the UI updates before the CLI answers. Inputs are not mutated. */
export function applyOptimistic(
  rows: TaskRow[],
  detail: TaskDetail | null,
  cmd: Command,
): { rows: TaskRow[]; detail: TaskDetail | null } {
  const onDetail = detail !== null && detail.number === cmd.number;
  const mapRows = (fn: (r: TaskRow) => TaskRow) => rows.map((r) => (r.number === cmd.number ? fn(r) : r));

  switch (cmd.kind) {
    case "status": {
      const status = statusOf(cmd.change);
      return {
        rows: mapRows((r) => ({ ...r, status })),
        detail: onDetail ? { ...detail, status } : detail,
      };
    }
    case "edit": {
      const input = cmd.input;
      return {
        rows: mapRows((r) => patchTask(r, input)),
        detail: onDetail
          ? { ...patchTask(detail, input), notes: input.notes != null ? input.notes : detail.notes }
          : detail,
      };
    }
    case "step":
      return { rows, detail: onDetail ? patchSteps(detail, cmd.op) : detail };
    case "check": {
      const { n, mark } = cmd;
      return {
        rows: mapRows((r) => patchCheck(r, n, mark)),
        detail: onDetail ? patchCheck(detail, n, mark) : detail,
      };
    }
    case "project":
      return { rows: cmd.archived ? rows.filter((r) => r.project !== cmd.path) : rows, detail };
    case "artifact": {
      const { op } = cmd;
      if (!onDetail || op.kind !== "remove") return { rows, detail };
      return { rows, detail: { ...detail, artifacts: detail.artifacts?.filter((a) => a.target !== op.target) } };
    }
    case "archive":
      return { rows: rows.filter((r) => r.number !== cmd.number), detail };
    default:
      return { rows, detail };
  }
}
