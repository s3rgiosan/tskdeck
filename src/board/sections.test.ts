import { describe, expect, it } from "vitest";
import { blockOn, reviewOn, row } from "../test/fixtures";
import { buildBoard, missingWaits, openNumbersOf, sectionOf } from "./sections";

describe("sectionOf", () => {
  it("places a block waiting on a live task in motion", () => {
    expect(sectionOf(row({ status: "blocked", block: blockOn("task:7") }), new Set([7]))).toBe("inMotion");
  });
  it("places a block waiting on a finished task in needs you", () => {
    expect(sectionOf(row({ status: "blocked", block: blockOn("task:7") }), new Set())).toBe("needsYou");
  });
  it("treats a review with no record as needing you", () => {
    expect(sectionOf(row({ status: "review" }), new Set())).toBe("needsYou");
  });
  it("treats a block waiting on you as needing you", () => {
    expect(sectionOf(row({ status: "blocked", block: blockOn("you") }), new Set())).toBe("needsYou");
  });
  it("puts agent waits in motion", () => {
    expect(sectionOf(row({ status: "review", review: reviewOn("agent:builder") }), new Set())).toBe("inMotion");
    expect(sectionOf(row({ status: "blocked", block: blockOn("other:vendor") }), new Set())).toBe("inMotion");
    expect(sectionOf(row({ status: "review", review: reviewOn("builder") }), new Set())).toBe("inMotion");
  });
  it("maps the remaining statuses", () => {
    expect(sectionOf(row({ status: "started" }), new Set())).toBe("inMotion");
    expect(sectionOf(row({ status: "ready" }), new Set())).toBe("onDeck");
    expect(sectionOf(row({ status: "open" }), new Set())).toBe("onDeck");
    expect(sectionOf(row({ status: "done" }), new Set())).toBe("done");
  });
  it("puts a task with an unknown status in the inbox", () => {
    const board = buildBoard([row({ number: 1, status: "unknown" }), row({ number: 2, status: "ready" })], new Set());
    expect(board.inbox.map((r) => r.number)).toEqual([1]);
    expect(board.ready.map((r) => r.number)).toEqual([2]);
  });
});

describe("buildBoard", () => {
  it("splits ready from the inbox", () => {
    const b = buildBoard([row({ number: 1, status: "open" }), row({ number: 2, status: "ready" })], new Set());
    expect(b.ready.map((r) => r.number)).toEqual([2]);
    expect(b.inbox.map((r) => r.number)).toEqual([1]);
  });
  it("keeps row order inside each section and drops done rows", () => {
    const b = buildBoard(
      [
        row({ number: 3, status: "started" }),
        row({ number: 1, status: "review" }),
        row({ number: 2, status: "started" }),
        row({ number: 4, status: "done" }),
      ],
      new Set(),
    );
    expect(b.inMotion.map((r) => r.number)).toEqual([3, 2]);
    expect(b.needsYou.map((r) => r.number)).toEqual([1]);
  });
});

describe("openNumbersOf", () => {
  it("collects every number that is not done, archived tasks included", () => {
    const s = openNumbersOf([row({ number: 1, status: "done" }), row({ number: 2, status: "open" })], [7]);
    expect([...s]).toEqual([2, 7]);
  });
});

describe("missingWaits", () => {
  it("lists the awaited tasks that the listing lacks", () => {
    const rows = [
      row({ number: 1, status: "blocked", block: blockOn("task:2") }),
      row({ number: 2, status: "open" }),
      row({ number: 3, status: "blocked", block: blockOn("task:9") }),
      row({ number: 4, status: "blocked", block: blockOn("you") }),
    ];
    expect(missingWaits(rows)).toEqual([9]);
  });
});

describe("grouped sections", () => {
  const a = { project: "/home/test/a/site", group: "site" };
  const b = { project: "/home/test/b/site", group: "site" };

  it("keeps each group's rows together in order of first appearance", () => {
    const rows = [
      row({ number: 1, status: "blocked", group: "#a" }),
      row({ number: 2, status: "blocked", group: "#b" }),
      row({ number: 3, status: "review", group: "#a" }),
    ];
    expect(buildBoard(rows, new Set(), "thread").needsYou.map((r) => r.number)).toEqual([1, 3, 2]);
  });

  it("tells projects apart by path when tsk names them alike", () => {
    const rows = [
      row({ number: 1, status: "started", ...a }),
      row({ number: 2, status: "started", ...b }),
      row({ number: 3, status: "started", ...a }),
    ];
    expect(buildBoard(rows, new Set(), "project").inMotion.map((r) => r.number)).toEqual([1, 3, 2]);
  });
});
