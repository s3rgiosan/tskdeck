import type { Activity, Status } from "../api/types";
import { STATUS_LABELS } from "./status";

/** A field of an entry's detail when it is a string. */
function field(detail: unknown, name: string): string | null {
  if (typeof detail !== "object" || detail === null) return null;
  const value = (detail as Record<string, unknown>)[name];
  return typeof value === "string" ? value : null;
}

function statusName(value: string | null): string | null {
  return value !== null && value in STATUS_LABELS ? STATUS_LABELS[value as Status] : null;
}

/** What each field of an edit is called. */
const FIELD_NAMES: Record<string, string> = {
  title: "title",
  notes: "notes",
  thread: "thread",
  project: "project",
  after: "dependencies",
  due: "due date",
};

/** The edited fields as "title, notes and thread", or null when the entry names none or one this app does not know. */
function editedFields(detail: unknown): string | null {
  const fields = typeof detail === "object" && detail !== null ? (detail as { fields?: unknown }).fields : null;
  if (!Array.isArray(fields) || fields.length === 0) return null;
  const names = fields.map((f) => FIELD_NAMES[String(f)]);
  if (names.some((n) => n === undefined)) return null;
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function capitalised(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** An artifact entry, with the artifact's label or address when the entry has one. */
function artifactPhrase(verb: string, detail: unknown): { by: string; alone: string } {
  const name = field(detail, "label") ?? field(detail, "artifact");
  return name === null
    ? { by: `${verb} an artifact`, alone: `Artifact ${verb}` }
    : { by: `${verb} the artifact ${name}`, alone: `Artifact ${verb}: ${name}` };
}

/**
 * What an activity verb says: `by` reads as "alex added this task", without a person as
 * "Task added". Null for a verb this table does not know.
 */
function phrase(kind: string, detail: unknown): { by: string; alone: string } | null {
  switch (kind) {
    case "created":
      return { by: "added this task", alone: "Task added" };
    case "status_set": {
      const to = statusName(field(detail, "to"));
      return to === null
        ? { by: "changed the status", alone: "Status changed" }
        : { by: `changed the status to ${to}`, alone: `Status changed to ${to}` };
    }
    case "completed":
      return { by: "marked this done", alone: "Marked done" };
    case "reopened":
      return { by: "reopened this task", alone: "Reopened" };
    case "archived":
      return { by: "archived this task", alone: "Archived" };
    case "unarchived":
    case "restored":
      return { by: "restored this task", alone: "Restored" };
    case "step_added":
      return { by: "added a step", alone: "Step added" };
    case "step_checked":
      return { by: "checked a step", alone: "Step checked" };
    case "step_unchecked":
      return { by: "unchecked a step", alone: "Step unchecked" };
    case "step_renamed":
      return { by: "renamed a step", alone: "Step renamed" };
    case "step_removed":
      return { by: "removed a step", alone: "Step removed" };
    case "assigned": {
      const to = field(detail, "to") ?? field(detail, "assignee");
      return to === null
        ? { by: "changed the assignee", alone: "Assignee changed" }
        : { by: `assigned this to ${to}`, alone: `Assigned to ${to}` };
    }
    case "dispatched":
      return { by: "launched an agent", alone: "Agent launched" };
    case "replied":
      return { by: "replied", alone: "Reply added" };
    case "block_edited":
      return { by: "edited the block", alone: "Block edited" };
    case "review_edited":
      return { by: "edited the review", alone: "Review edited" };
    case "reply_edited":
      return { by: "edited a reply", alone: "Reply edited" };
    case "reply_deleted":
      return { by: "deleted a reply", alone: "Reply deleted" };
    case "check_set":
      return { by: "marked a check", alone: "Check marked" };
    case "edited": {
      const fields = editedFields(detail);
      return fields === null
        ? { by: "edited this task", alone: "Task edited" }
        : { by: `edited the ${fields}`, alone: `${capitalised(fields)} edited` };
    }
    case "base_set": {
      if (detail === null) return { by: "changed the base branch", alone: "Base branch changed" };
      const base = field(detail, "base");
      return base === null
        ? { by: "cleared the base branch", alone: "Base branch cleared" }
        : { by: `set the base branch to ${base}`, alone: `Base branch set to ${base}` };
    }
    case "cleaned":
      return { by: "cleaned up the agent's worktree", alone: "Agent's worktree cleaned up" };
    case "soft_deleted":
      return { by: "deleted this task", alone: "Task deleted" };
    case "artifact_added":
      return artifactPhrase("added", detail);
    case "artifact_labeled":
      return artifactPhrase("labeled", detail);
    case "artifact_removed":
      return artifactPhrase("removed", detail);
    case "on_set":
      return { by: "changed who it waits on", alone: "Waiting on changed" };
    default: {
      const status = statusName(kind);
      return status === null ? null : { by: `changed the status to ${status}`, alone: `Status changed to ${status}` };
    }
  }
}

/** An activity entry as a sentence; an unknown verb shows as tsk wrote it. */
export function activitySentence(entry: Activity): string {
  const known = phrase(entry.kind, entry.detail);
  if (known === null) {
    const detail = typeof entry.detail === "string" ? `: ${entry.detail}` : "";
    return `${entry.by ? `${entry.by} ` : ""}${entry.kind}${detail}`;
  }
  return entry.by ? `${entry.by} ${known.by}` : known.alone;
}
