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
      setProjectArchived: vi.fn(),
      setArchived: vi.fn(),
      writeSet: vi.fn(),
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

describe("archiving a project", () => {
  it("takes its tasks off the board, and Undo brings them back", async () => {
    const change = { kind: "project" as const, number: 8, path: "/home/test/a", archived: true };
    vi.mocked(api.listScope).mockResolvedValue([row({ number: 8, project: "/home/test/a" })]);
    await useDeck.getState().refresh();
    vi.mocked(api.listScope).mockResolvedValue([]);
    await useDeck.getState().run(change, change, "Archive Project");
    expect(api.setProjectArchived).toHaveBeenCalledWith("/home/test/a", true);
    expect(useDeck.getState().rows).toEqual([]);
    await useDeck.getState().undoLast();
    expect(api.setProjectArchived).toHaveBeenLastCalledWith("/home/test/a", false);
  });
});

describe("a change to a set of tasks", () => {
  const DONE: StatusChange = { kind: "done", clean: false };
  const cmds = [1, 2].map((number) => ({ kind: "status" as const, number, change: DONE }));
  const changes = [1, 2].map((number) => ({ kind: "status" as const, number, from: "started" as const, to: "done" as const }));
  const tsk = (version: string) => ({ path: "tsk", version, supported: true, minimum: "0.14.0" });

  it("is one write on a tsk that takes sets, with one Undo", async () => {
    useDeck.setState({ tsk: tsk("0.15.0") });
    vi.mocked(api.writeSet).mockResolvedValue(outcome({ released: [{ number: 3, launched: false }] }));
    expect(await useDeck.getState().runBulk(cmds, changes, "Mark Done")).toBe(true);
    expect(api.writeSet).toHaveBeenCalledWith([1, 2], { kind: "status", change: DONE });
    expect(api.setStatus).not.toHaveBeenCalled();
    vi.mocked(api.setStatus).mockResolvedValue(outcome());
    await useDeck.getState().undoLast();
    expect(vi.mocked(api.setStatus).mock.calls).toEqual([
      [2, { kind: "start", dispatch: false, again: false, force: true }],
      [1, { kind: "start", dispatch: false, again: false, force: true }],
      [3, { kind: "ready" }],
    ]);
  });

  it("says that no task changed when tsk refuses the set", async () => {
    useDeck.setState({ tsk: tsk("0.15.0") });
    vi.mocked(api.writeSet).mockRejectedValue({ kind: "refused", code: "unknown-task", message: "T2 is not on the board" });
    expect(await useDeck.getState().runBulk(cmds, changes, "Mark Done")).toBe(false);
    expect(useDeck.getState().error).toContain("None of the 2 tasks changed.");
    expect(useDeck.getState().undo).toEqual([]);
  });

  it("is one write for each task on an earlier tsk", async () => {
    useDeck.setState({ tsk: tsk("0.14.1") });
    vi.mocked(api.setStatus).mockResolvedValue(outcome());
    await useDeck.getState().runBulk(cmds, changes, "Mark Done");
    expect(api.writeSet).not.toHaveBeenCalled();
    expect(api.setStatus).toHaveBeenCalledTimes(2);
  });

  it("is one write for each task when the changes differ", async () => {
    useDeck.setState({ tsk: tsk("0.15.0") });
    vi.mocked(api.setStatus).mockResolvedValue(outcome());
    await useDeck.getState().runBulk([cmds[0], { ...cmds[1], change: { kind: "ready" } }], changes, "Mixed");
    expect(api.writeSet).not.toHaveBeenCalled();
  });
});

describe("folded groups", () => {
  const board = [
    row({ number: 1, status: "ready", thread: "a", group: "a" }),
    row({ number: 2, status: "ready", thread: "b", group: "b" }),
    row({ number: 3, status: "open", thread: "a", group: "a" }),
  ];

  beforeEach(async () => {
    localStorage.clear();
    vi.mocked(api.listScope).mockResolvedValue(board);
    useDeck.setState({ options: { shelf: "live", group: "thread", sort: "recent" } });
    await useDeck.getState().refresh();
  });

  const order = () => boardOrder(useDeck.getState(), useDeck.getState().visibleRows()).map((r) => r.number);

  it("hides the group under the cursor in its section only, and moves the cursor off it", () => {
    useDeck.setState({ cursor: 1, marks: [1, 2] });
    expect(useDeck.getState().foldCursorGroup()).toBe(true);
    expect(order()).toEqual([2, 3]);
    expect(useDeck.getState().cursor).toBe(2);
    expect(useDeck.getState().marks).toEqual([2]);
    expect(JSON.parse(localStorage.getItem("tskdeck.foldedGroups") ?? "")).toEqual(["thread/ready/a"]);
    useDeck.getState().unfoldAll();
    expect(order()).toHaveLength(3);
  });

  it("shows folded rows that match a search, and keeps the folds as they are", () => {
    useDeck.getState().toggleFold("thread/ready/a");
    useDeck.setState({ query: "example" });
    expect(order()).toContain(1);
    useDeck.getState().toggleFold("thread/ready/a");
    expect(useDeck.getState().folded).toEqual(["thread/ready/a"]);
  });

  it("drops the mark of a folded row when the search that showed it ends", () => {
    useDeck.getState().toggleFold("thread/ready/a");
    useDeck.getState().setQuery("example");
    useDeck.setState({ marks: [1, 2] });
    useDeck.getState().setQuery("exampl");
    expect(useDeck.getState().marks).toEqual([1, 2]);
    useDeck.getState().setQuery("");
    expect(useDeck.getState().marks).toEqual([2]);
  });

  it("drops the mark of a row that a refresh moves into a folded group", async () => {
    useDeck.getState().toggleFold("thread/inMotion/a");
    useDeck.setState({ marks: [1, 2] });
    vi.mocked(api.listScope).mockResolvedValue([{ ...board[0], status: "started" }, board[1], board[2]]);
    await useDeck.getState().refresh();
    expect(useDeck.getState().marks).toEqual([2]);
  });

  it("opens the folded group that a new task lands in, and keeps the others folded", async () => {
    useDeck.getState().toggleFold("thread/ready/b");
    useDeck.getState().toggleFold("thread/inbox/a");
    useDeck.setState({ pendingCursor: 3 });
    await useDeck.getState().refresh();
    expect(useDeck.getState().folded).toEqual(["thread/ready/b"]);
    expect(useDeck.getState().cursor).toBe(3);
  });
});
