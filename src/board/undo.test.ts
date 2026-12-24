import { describe, expect, it } from "vitest";
import { outcome } from "../test/fixtures";
import { inverseOf, withOutcome } from "./undo";

describe("inverseOf", () => {
  it("cannot undo a start that launched an agent", () => {
    expect(inverseOf({ kind: "status", number: 1, from: "ready", to: "started", launched: true })).toBeNull();
  });

  it("cannot undo an edit that tsk refuses to reverse", () => {
    expect(inverseOf({ kind: "edit", number: 1, before: null, after: { after: [] } })).toBeNull();
  });

  it("splits a completion from the tasks it started, so undo takes the completion back first", () => {
    const done = { kind: "status" as const, number: 1, from: "started" as const, to: "done" as const };
    const released = [{ number: 2, launched: false }, { number: 3, launched: true }];
    expect(withOutcome(done, outcome({ released }))).toEqual([
      { kind: "status", number: 2, from: "ready", to: "started", launched: false },
      { kind: "status", number: 3, from: "ready", to: "started", launched: true },
      { ...done, launched: false },
    ]);
  });

  it("undoes a done back to started without dispatch", () => {
    expect(inverseOf({ kind: "status", number: 1, from: "started", to: "done" })).toEqual({
      kind: "status",
      number: 1,
      change: { kind: "start", dispatch: false, again: false, force: true },
    });
  });

  it("cannot undo leaving a block", () => {
    expect(inverseOf({ kind: "status", number: 1, from: "blocked", to: "ready" })).toBeNull();
  });

  it("cannot undo leaving a review", () => {
    expect(inverseOf({ kind: "status", number: 1, from: "review", to: "done" })).toBeNull();
  });

  it("maps plain statuses back", () => {
    const back = (from: "open" | "ready" | "done") =>
      inverseOf({ kind: "status", number: 2, from, to: "started" });
    expect(back("open")).toEqual({ kind: "status", number: 2, change: { kind: "open" } });
    expect(back("ready")).toEqual({ kind: "status", number: 2, change: { kind: "ready" } });
    expect(back("done")).toEqual({ kind: "status", number: 2, change: { kind: "done", clean: false } });
  });

  it("marks a check back to the state it had", () => {
    expect(inverseOf({ kind: "check", number: 4, n: 2, from: "open", to: "passed" })).toEqual({
      kind: "check",
      number: 4,
      n: 2,
      mark: "open",
    });
  });

  it("cannot undo a check whose state tskdeck did not know", () => {
    expect(inverseOf({ kind: "check", number: 4, n: 1, from: "unknown", to: "failed" })).toBeNull();
  });

  it("replays the before input for an edit", () => {
    expect(
      inverseOf({ kind: "edit", number: 3, before: { title: "Old", unassign: true }, after: { title: "New" } }),
    ).toEqual({ kind: "edit", number: 3, input: { title: "Old", unassign: true } });
  });

  it("undoes a step add by removing the new id", () => {
    const op = { kind: "add" as const, text: "x", place: null };
    expect(inverseOf({ kind: "step", number: 1, op, before: { newId: "ab" } })).toEqual({
      kind: "step",
      number: 1,
      op: { kind: "remove", id: "ab" },
    });
    expect(inverseOf({ kind: "step", number: 1, op, before: {} })).toBeNull();
  });

  it("undoes a step removal by re-adding at its place", () => {
    expect(
      inverseOf({
        kind: "step",
        number: 1,
        op: { kind: "remove", id: "cd" },
        before: { text: "x", place: { kind: "after", id: "ab" } },
      }),
    ).toEqual({
      kind: "step",
      number: 1,
      op: { kind: "add", text: "x", place: { kind: "after", id: "ab" } },
    });
  });

  it("inverts toggle, rename and move", () => {
    expect(inverseOf({ kind: "step", number: 1, op: { kind: "toggle", id: "ab" }, before: {} })).toEqual({
      kind: "step",
      number: 1,
      op: { kind: "toggle", id: "ab" },
    });
    expect(
      inverseOf({ kind: "step", number: 1, op: { kind: "rename", id: "ab", text: "new" }, before: { text: "old" } }),
    ).toEqual({ kind: "step", number: 1, op: { kind: "rename", id: "ab", text: "old" } });
    expect(
      inverseOf({
        kind: "step",
        number: 1,
        op: { kind: "move", id: "ab", place: { kind: "last" } },
        before: { place: { kind: "first" } },
      }),
    ).toEqual({ kind: "step", number: 1, op: { kind: "move", id: "ab", place: { kind: "first" } } });
  });

  it("returns null when a step inverse lacks its before data", () => {
    expect(inverseOf({ kind: "step", number: 1, op: { kind: "remove", id: "ab" }, before: {} })).toBeNull();
    expect(inverseOf({ kind: "step", number: 1, op: { kind: "rename", id: "ab", text: "n" }, before: {} })).toBeNull();
    expect(
      inverseOf({ kind: "step", number: 1, op: { kind: "move", id: "ab", place: { kind: "last" } }, before: {} }),
    ).toBeNull();
  });

  it("flips archive and ignores capture and reply", () => {
    expect(inverseOf({ kind: "archive", number: 4, archived: true })).toEqual({
      kind: "archive",
      number: 4,
      archived: false,
    });
    expect(inverseOf({ kind: "capture", number: 5 })).toBeNull();
    expect(inverseOf({ kind: "reply", number: 5 })).toBeNull();
  });
});

describe("inverse of artifact, project and cleanup changes", () => {
  const link = { target: "https://example.test", label: "L", by: "you", at: [1, 0] as [number, number] };
  const add = { kind: "add" as const, target: link.target, label: "New" };
  it("removes an added artifact and puts a removed one back", () => {
    expect(inverseOf({ kind: "artifact", number: 1, op: add, before: null })).toEqual({
      kind: "artifact",
      number: 1,
      op: { kind: "remove", target: link.target },
    });
    const back = { kind: "artifact", number: 1, op: { kind: "add", target: link.target, label: "L" } };
    expect(inverseOf({ kind: "artifact", number: 1, op: { kind: "remove", target: link.target }, before: link })).toEqual(back);
    expect(inverseOf({ kind: "artifact", number: 1, op: add, before: link })).toEqual(back);
  });
  it("has none for a label on an artifact that had no label", () => {
    expect(inverseOf({ kind: "artifact", number: 1, op: add, before: { ...link, label: null } })).toBeNull();
  });
  it("has none for a done that removed the worktree, or a restored task", () => {
    expect(inverseOf({ kind: "status", number: 1, from: "started", to: "done", cleaned: true })).toBeNull();
    expect(inverseOf({ kind: "undelete", number: 1 })).toBeNull();
  });
  it("has none for the removal of an artifact that someone else added", () => {
    const op = { kind: "remove" as const, target: link.target };
    expect(inverseOf({ kind: "artifact", number: 1, op, before: { ...link, by: "claude" } })).toBeNull();
  });
  it("takes attached artifacts off after the status is back", () => {
    const change = { kind: "status" as const, number: 1, from: "started" as const, to: "blocked" as const, attached: ["/tmp/a"] };
    const changes = withOutcome(change, { launched: false, note: null, released: [] });
    expect(changes.map((c) => inverseOf(c)?.kind)).toEqual(["artifact", "status"]);
    expect(inverseOf(changes[0])).toEqual({ kind: "artifact", number: 1, op: { kind: "remove", target: "/tmp/a" } });
  });
});
