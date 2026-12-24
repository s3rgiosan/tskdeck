import { describe, expect, it, vi } from "vitest";
import type { Api } from "../api/client";
import { blockOn, detail, outcome, reviewOn, row } from "../test/fixtures";
import { answerBlock, canSendBack, retryStatus, sendBack } from "./flows";

const START = { kind: "start", dispatch: true, again: false, force: false };

function fakeApi() {
  return {
    reply: vi.fn().mockResolvedValue(undefined),
    setStatus: vi.fn().mockResolvedValue(outcome()),
  } as unknown as Api & { reply: ReturnType<typeof vi.fn>; setStatus: ReturnType<typeof vi.fn> };
}

const forAgent = { assignee: "claude", assignee_kind: "agent" };
const forPerson = { assignee: "alex", assignee_kind: "person" };

describe("answerBlock", () => {
  it("does not repeat the reply when the status call fails", async () => {
    const api = fakeApi();
    api.setStatus.mockRejectedValueOnce({ kind: "store", message: "x" });
    const r = await answerBlock(api, detail({ ...row({ number: 4, status: "blocked", assignee: null }) }), "use postgres");
    expect(r).toEqual({ ok: false, replied: true, error: { kind: "store", message: "x" } });
    expect(api.reply).toHaveBeenCalledTimes(1);
    await retryStatus(api, detail({ number: 4, assignee: null }), "again");
    expect(api.reply).toHaveBeenCalledTimes(1);
  });

  it("lets the start deliver the reply to a dispatched agent", async () => {
    const api = fakeApi();
    await answerBlock(api, detail({ number: 4, ...forAgent, dispatch: {} }), "yes");
    expect(api.reply).toHaveBeenCalledWith(4, "yes");
    expect(api.setStatus).toHaveBeenCalledWith(4, START);
  });

  it("marks an unassigned task ready", async () => {
    const api = fakeApi();
    await answerBlock(api, detail({ number: 4, assignee: null }), "yes");
    expect(api.setStatus).toHaveBeenCalledWith(4, { kind: "ready" });
  });

  it("marks a person's task ready", async () => {
    const api = fakeApi();
    await answerBlock(api, detail({ number: 4, ...forPerson }), "yes");
    expect(api.setStatus).toHaveBeenCalledWith(4, { kind: "ready" });
  });

  it("launches an agent's task that has no dispatch record", async () => {
    const api = fakeApi();
    await answerBlock(api, detail({ number: 4, ...forAgent }), "yes");
    expect(api.setStatus).toHaveBeenCalledWith(4, START);
  });

  it("skips the status call when the reply fails", async () => {
    const api = fakeApi();
    api.reply.mockRejectedValueOnce({ kind: "usage", message: "no" });
    const r = await answerBlock(api, detail({ number: 4 }), "yes");
    expect(r).toEqual({ ok: false, replied: false, error: { kind: "usage", message: "no" } });
    expect(api.setStatus).not.toHaveBeenCalled();
  });

  it("passes on what tsk did not deliver", async () => {
    const api = fakeApi();
    api.setStatus.mockResolvedValueOnce(outcome({ note: "could not reach @bot" }));
    expect(await answerBlock(api, detail({ number: 4, ...forAgent }), "yes")).toEqual({
      ok: true,
      note: "could not reach @bot",
    });
  });
});

describe("sendBack", () => {
  it("starts the task so tsk delivers the feedback with the failed checks", async () => {
    const api = fakeApi();
    expect(await sendBack(api, detail({ number: 5, ...forAgent, dispatch: {} }), "fix it")).toEqual({ ok: true, note: null });
    expect(api.reply).toHaveBeenCalledWith(5, "fix it");
    expect(api.setStatus).toHaveBeenCalledWith(5, START);
  });

  it("sends back without a reply when there is no text", async () => {
    const api = fakeApi();
    await sendBack(api, detail({ number: 5, ...forAgent, dispatch: {} }), "");
    expect(api.reply).not.toHaveBeenCalled();
    expect(api.setStatus).toHaveBeenCalledWith(5, START);
  });

  it("reports a failed start without a reply as nothing sent", async () => {
    const api = fakeApi();
    api.setStatus.mockRejectedValueOnce({ kind: "store", message: "x" });
    expect(await sendBack(api, detail({ number: 5 }), "")).toEqual({
      ok: false,
      replied: false,
      error: { kind: "store", message: "x" },
    });
  });
});

describe("retryStatus", () => {
  it("relaunches the agent when asked", async () => {
    const api = fakeApi();
    await retryStatus(api, detail({ number: 5, status: "review", ...forAgent, dispatch: {} }), "relaunch");
    expect(api.setStatus).toHaveBeenCalledWith(5, { ...START, again: true });
  });
});

describe("canSendBack", () => {
  const checks = (state: "open" | "failed") => ({ ...reviewOn("you"), checks: [{ text: "Builds", state }] });

  it("needs text, or a failed check in the open review", () => {
    expect(canSendBack(detail({ status: "review", review: checks("open") }), "")).toBe(false);
    expect(canSendBack(detail({ status: "review", review: checks("open") }), "fix it")).toBe(true);
    expect(canSendBack(detail({ status: "review", review: checks("failed") }), " ")).toBe(true);
    expect(canSendBack(detail({ status: "blocked", block: blockOn("you") }), "")).toBe(false);
  });
});
