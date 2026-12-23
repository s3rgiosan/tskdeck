import { describe, expect, it } from "vitest";
import { activitySentence } from "./activity";

const at: [number, number] = [0, 0];

describe("activitySentence", () => {
  it("names the person who acted", () => {
    expect(activitySentence({ at, by: "alex", kind: "created", detail: null })).toBe("alex added this task");
  });

  it("reads without a person", () => {
    expect(activitySentence({ at, by: null, kind: "status_set", detail: { from: "ready", to: "started" } })).toBe(
      "Status changed to Started",
    );
  });

  it("names a status set without a readable target plainly", () => {
    expect(activitySentence({ at, by: null, kind: "status_set", detail: null })).toBe("Status changed");
  });

  it("reads a status word as a status change", () => {
    expect(activitySentence({ at, by: "claude", kind: "blocked", detail: { on: "human" } })).toBe(
      "claude changed the status to Blocked",
    );
  });

  it.each([
    ["edited", { fields: ["due"] }, "alex edited the due date"],
    ["edited", { fields: ["title", "notes", "after"] }, "alex edited the title, notes and dependencies"],
    ["edited", {}, "alex edited this task"],
    ["edited", { fields: ["title", "colour"] }, "alex edited this task"],
    ["check_set", null, "alex marked a check"],
    ["base_set", { base: "main" }, "alex set the base branch to main"],
    ["base_set", {}, "alex cleared the base branch"],
    ["base_set", null, "alex changed the base branch"],
    ["cleaned", null, "alex cleaned up the agent's worktree"],
    ["soft_deleted", null, "alex deleted this task"],
    ["reply_edited", null, "alex edited a reply"],
    ["reply_deleted", null, "alex deleted a reply"],
    ["artifact_added", { artifact: "https://example.test/1" }, "alex added the artifact https://example.test/1"],
    ["artifact_added", { artifact: "https://example.test/1", label: "Build" }, "alex added the artifact Build"],
    ["artifact_labeled", null, "alex labeled an artifact"],
    ["artifact_removed", null, "alex removed an artifact"],
  ])("writes %s %j as a sentence", (kind, detail, sentence) => {
    expect(activitySentence({ at, by: "alex", kind, detail })).toBe(sentence);
  });

  it("writes an edit without a person", () => {
    expect(activitySentence({ at, by: null, kind: "edited", detail: { fields: ["title", "notes"] } })).toBe(
      "Title and notes edited",
    );
  });

  it("shows an unknown verb as tsk wrote it", () => {
    expect(activitySentence({ at, by: "alex", kind: "juggled", detail: "main" })).toBe("alex juggled: main");
    expect(activitySentence({ at, by: null, kind: "juggled", detail: null })).toBe("juggled");
  });
});
