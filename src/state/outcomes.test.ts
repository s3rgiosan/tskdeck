import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import type { StatusChange, TaskRow } from "../api/types";
import { blockOn, detail, outcome, row } from "../test/fixtures";
import { boardOrder, resetBoardReads, useDeck } from "./store";

vi.mock("../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api/client")>();
  return {
    ...actual,
    api: {
      listScope: vi.fn(),
      getTask: vi.fn(),
      setStatus: vi.fn(),
      step: vi.fn(),
      unarchiveProject: vi.fn(),
    },
    onBoardChanged: vi.fn(),
  };
});

const START: StatusChange = { kind: "start", dispatch: true, again: false, force: false };

beforeEach(() => {
  resetBoardReads();
  vi.resetAllMocks();
  useDeck.setState(useDeck.getInitialState(), true);
  vi.mocked(api.listScope).mockResolvedValue([]);
});

function start(number: number) {
  return useDeck
    .getState()
    .run({ kind: "status", number, change: START }, { kind: "status", number, from: "ready", to: "started" }, "Start");
}

function complete(number: number) {
  return useDeck
    .getState()
    .run(
      { kind: "status", number, change: { kind: "done", clean: false } },
      { kind: "status", number, from: "started", to: "done" },
      "Mark Done",
    );
}

describe("start outcomes", () => {
  it("says why no agent launched and undoes the start", async () => {
    vi.mocked(api.setStatus).mockResolvedValue(outcome({ note: "no agent launched: outside Herdr or Rex" }));
    await start(2);
    expect(useDeck.getState().notice).toEqual({ task: 2, text: "No agent launched: outside Herdr or Rex" });
    await useDeck.getState().undoLast();
    expect(api.setStatus).toHaveBeenLastCalledWith(2, { kind: "ready" });
    expect(useDeck.getState().notice).toBeNull();
  });

  it("does not undo a start that launched an agent", async () => {
    vi.mocked(api.setStatus).mockResolvedValue(outcome({ launched: true }));
    await start(2);
    await useDeck.getState().undoLast();
    expect(api.setStatus).toHaveBeenCalledTimes(1);
    expect(useDeck.getState().error).toBe("Can't undo Start");
  });

  it("names the tasks when several of a bulk change have something to say", async () => {
    vi.mocked(api.setStatus).mockImplementation(async (n) => outcome({ note: `note ${n}` }));
    await useDeck.getState().runBulk(
      [1, 2].map((number) => ({ kind: "status", number, change: START })),
      [1, 2].map((number) => ({ kind: "status", number, from: "ready", to: "started" })),
      "Start",
    );
    expect(useDeck.getState().notice).toEqual({ task: null, text: "T1: note 1. T2: note 2" });
  });

  it("clears the notice when another task opens", async () => {
    useDeck.setState({ openTask: 2, notice: { task: 2, text: "Note" } });
    vi.mocked(api.getTask).mockResolvedValue(detail({ number: 3 }));
    await useDeck.getState().open(3);
    expect(useDeck.getState().notice).toBeNull();
  });
});

describe("undo of a completion that started other tasks", () => {
  it("puts the completed task back, then the tasks it started", async () => {
    vi.mocked(api.setStatus).mockResolvedValue(outcome({ released: [{ number: 2, launched: false }] }));
    await complete(1);
    vi.mocked(api.setStatus).mockClear();
    await useDeck.getState().undoLast();
    expect(vi.mocked(api.setStatus).mock.calls).toEqual([
      [1, { kind: "start", dispatch: false, again: false, force: true }],
      [2, { kind: "ready" }],
    ]);
  });

  it("is not offered when a started task launched its agent", async () => {
    vi.mocked(api.setStatus).mockResolvedValue(outcome({ released: [{ number: 2, launched: true }] }));
    await complete(1);
    expect(useDeck.getState().undo).toHaveLength(0);
    expect(useDeck.getState().irreversible).toBe("Mark Done");
  });
});

describe("undo of a removed step that was checked", () => {
  const kept = { id: "i1", short_id: "a", done: false, text: "Same" };
  const added = { id: "i9", short_id: "z", done: false, text: "Same" };

  beforeEach(() => {
    useDeck.setState({
      undo: [
        {
          label: "Remove Step",
          changes: [
            {
              kind: "step",
              number: 1,
              op: { kind: "remove", id: "b" },
              before: { text: "Same", place: { kind: "after", id: "a" }, done: true },
            },
          ],
        },
      ],
    });
    vi.mocked(api.getTask)
      .mockResolvedValueOnce(detail({ number: 1, steps: [kept] }))
      .mockResolvedValueOnce(detail({ number: 1, steps: [kept, added] }));
  });

  it("adds the step again and checks it", async () => {
    await useDeck.getState().undoLast();
    expect(vi.mocked(api.step).mock.calls).toEqual([
      [1, { kind: "add", text: "Same", place: { kind: "after", id: "a" } }],
      [1, { kind: "toggle", id: "z" }],
    ]);
    expect(useDeck.getState().undo).toHaveLength(0);
  });

  it("does not add the step a second time when only the check failed", async () => {
    vi.mocked(api.step).mockResolvedValueOnce().mockRejectedValueOnce({ kind: "store", message: "locked" });
    await useDeck.getState().undoLast();
    expect(useDeck.getState().error).toContain("locked");
    await useDeck.getState().undoLast();
    expect(vi.mocked(api.step).mock.calls.map(([, op]) => op.kind)).toEqual(["add", "toggle", "toggle"]);
  });
});

describe("tasks that wait on an archived task", () => {
  const waiting = row({ number: 2, status: "blocked", block: blockOn("task:1") });

  function listing(archived: TaskRow[]) {
    vi.mocked(api.listScope).mockImplementation(async (_scope, options) =>
      options.shelf === "archived" ? archived : [waiting, row({ number: 3, status: "started" })],
    );
  }

  it("stay in motion while the archived task is not done", async () => {
    listing([row({ number: 1, status: "open", archived: "archived" })]);
    await useDeck.getState().refresh();
    expect(useDeck.getState().archivedOpen).toEqual([1]);
    expect(boardOrder(useDeck.getState(), useDeck.getState().rows).map((r) => r.number)).toEqual([2, 3]);
  });

  it("need you once the archived task is done", async () => {
    listing([row({ number: 1, status: "done", archived: "archived" })]);
    await useDeck.getState().refresh();
    expect(useDeck.getState().archivedOpen).toEqual([]);
  });

  it("cost no archived listing when every awaited task is live", async () => {
    vi.mocked(api.listScope).mockResolvedValue([waiting, row({ number: 1, status: "open" })]);
    await useDeck.getState().refresh();
    expect(vi.mocked(api.listScope).mock.calls.some(([, options]) => options.shelf === "archived")).toBe(false);
  });
});

describe("restoring a project", () => {
  it("unarchives it and reports that undo is not available", async () => {
    await useDeck
      .getState()
      .run({ kind: "restoreProject", number: 8, path: "/home/test/a" }, { kind: "restoreProject", number: 8 }, "Restore Project");
    expect(api.unarchiveProject).toHaveBeenCalledWith("/home/test/a");
    expect(useDeck.getState().irreversible).toBe("Restore Project");
  });
});
