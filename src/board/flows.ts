import type { Api } from "../api/client";
import type { StatusChange, TaskDetail, TskError } from "../api/types";

/** `note` says what tsk did not do although the change was written, such as a delivery to the agent. */
export type FlowResult = { ok: true; note: string | null } | { ok: false; replied: boolean; error: TskError };

/** Launches the task's agent, or sends a running agent the new replies and the failed checks. */
const START: StatusChange = { kind: "start", dispatch: true, again: false, force: false };
export const RELAUNCH: StatusChange = { kind: "start", dispatch: true, again: true, force: false };
export const WITHOUT_AGENT: StatusChange = { kind: "start", dispatch: false, again: false, force: false };

function asError(e: unknown): TskError {
  if (typeof e === "object" && e !== null && "kind" in e) return e as TskError;
  return { kind: "unexpected", exit: null, message: String(e) };
}

async function changeStatus(api: Api, task: TaskDetail, status: StatusChange, replied: boolean): Promise<FlowResult> {
  try {
    const outcome = await api.setStatus(task.number, status);
    return { ok: true, note: outcome.note };
  } catch (e) {
    return { ok: false, replied, error: asError(e) };
  }
}

/** Writes the reply, when there is one, and then the status. The start delivers the reply to the agent. */
async function replyThen(api: Api, task: TaskDetail, text: string, status: StatusChange): Promise<FlowResult> {
  const replies = text !== "";
  if (replies) {
    try {
      await api.reply(task.number, text);
    } catch (e) {
      return { ok: false, replied: false, error: asError(e) };
    }
  }
  return changeStatus(api, task, status, replies);
}

/** What follows an answered block: an agent's task starts, and a person or nobody picks up a ready task. */
function afterAnswer(task: TaskDetail): StatusChange {
  return task.assignee === null || task.assignee_kind === "person" ? { kind: "ready" } : START;
}

/** Whether a review has something to send back: text, or a failed check. A block needs text. */
export function canSendBack(task: TaskDetail, text: string): boolean {
  if (text.trim() !== "") return true;
  return task.status === "review" && (task.review?.checks.some((c) => c.state === "failed") ?? false);
}

/** Replies once, then unblocks. A failed status call never repeats the reply. */
export function answerBlock(api: Api, task: TaskDetail, text: string): Promise<FlowResult> {
  return replyThen(api, task, text, afterAnswer(task));
}

/** Replies once with the feedback, when there is any, then restarts the task. */
export function sendBack(api: Api, task: TaskDetail, feedback: string): Promise<FlowResult> {
  return replyThen(api, task, feedback, START);
}

/** How a second try starts the task: as before, with a new agent, or without an agent. */
export type Retry = "again" | "relaunch" | "withoutAgent";

/** Repeats only the status call after a flow could not change the status. */
export function retryStatus(api: Api, task: TaskDetail, how: Retry): Promise<FlowResult> {
  switch (how) {
    case "relaunch":
      return changeStatus(api, task, RELAUNCH, true);
    case "withoutAgent":
      return changeStatus(api, task, WITHOUT_AGENT, true);
    default:
      return changeStatus(api, task, task.status === "review" ? START : afterAnswer(task), true);
  }
}
