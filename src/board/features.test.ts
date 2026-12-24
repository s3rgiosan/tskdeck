import { describe, expect, it } from "vitest";
import { hasFeature } from "./features";

const tsk = (version: string) => ({ path: "tsk", version, supported: true, minimum: "0.14.0" });

describe("hasFeature", () => {
  it.each([
    ["0.14.0", false],
    ["0.14.1", true],
    ["0.14.10", true],
    ["0.15.0", true],
    ["1.0.0", true],
  ])("answers for thread edits on %s", (version, expected) => {
    expect(hasFeature(tsk(version), "editThread")).toBe(expected);
  });
  it("has no feature without tsk", () => {
    expect(hasFeature(null, "sets")).toBe(false);
    expect(hasFeature(tsk("0.14.9"), "artifacts")).toBe(false);
  });
});
