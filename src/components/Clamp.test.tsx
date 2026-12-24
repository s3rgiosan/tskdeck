import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Clamp } from "./Clamp";

function heights(scroll: number, client: number) {
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get: () => scroll });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => client });
}

afterEach(() => {
  cleanup();
  delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight;
  delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
});

describe("Clamp", () => {
  it("offers no Show More when only the padding of the text reaches past its line", () => {
    heights(22, 20);
    render(<Clamp>Add notes</Clamp>);
    expect(screen.queryByRole("button", { name: "Show More" })).not.toBeInTheDocument();
  });

  it("offers Show More when one line is hidden", () => {
    heights(135, 120);
    render(<Clamp>Seven lines</Clamp>);
    expect(screen.getByRole("button", { name: "Show More" })).toBeInTheDocument();
  });
});
