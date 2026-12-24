import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import type { DeckState } from "../state/store";
import { useDeck } from "../state/store";
import { row } from "../test/fixtures";
import { CaptureDialog } from "./CaptureDialog";

vi.mock("../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api/client")>();
  return {
    ...actual,
    api: { capture: vi.fn(), listScope: vi.fn(), getTask: vi.fn() },
    onBoardChanged: vi.fn(),
  };
});

/** The fields under More Options as they start. */
const NO_EXTRAS = { due: null, steps: [], after: [], ready: false };

beforeEach(() => {
  vi.resetAllMocks();
  useDeck.setState(useDeck.getInitialState(), true);
  vi.mocked(api.capture).mockResolvedValue({ number: 5, left: null });
  vi.mocked(api.listScope).mockResolvedValue([row({ number: 5 })]);
});
afterEach(cleanup);

async function submitIn(scope: Partial<DeckState>) {
  useDeck.setState(scope);
  const onClose = vi.fn();
  render(<CaptureDialog onClose={onClose} />);
  await userEvent.type(screen.getByLabelText("Title"), "New{Enter}");
  return onClose;
}

describe("CaptureDialog", () => {
  it("captures into the selected project", async () => {
    const onClose = await submitIn({ scope: { kind: "project", path: "/home/test/site" } });
    expect(api.capture).toHaveBeenCalledWith({
      title: "New",
      notes: null,
      project: "/home/test/site",
      thread: null,
      assignee: null,
      ...NO_EXTRAS,
    });
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("captures a thread scope onto the desk with the thread", async () => {
    await submitIn({ scope: { kind: "thread", name: "release" } });
    expect(api.capture).toHaveBeenCalledWith({ title: "New", notes: null, project: null, thread: "release", assignee: null, ...NO_EXTRAS });
  });

  it("captures an assignee scope onto the desk with the assignee", async () => {
    await submitIn({ scope: { kind: "assignee", name: "ada" } });
    expect(api.capture).toHaveBeenCalledWith({ title: "New", notes: null, project: null, thread: null, assignee: "ada", ...NO_EXTRAS });
  });

  it("captures the desk and all views onto the desk", async () => {
    await submitIn({ scope: { kind: "all" } });
    expect(api.capture).toHaveBeenCalledWith({ title: "New", notes: null, project: null, thread: null, assignee: null, ...NO_EXTRAS });
  });

  it("requires a title", async () => {
    render(<CaptureDialog onClose={() => {}} />);
    await userEvent.type(screen.getByLabelText("Title"), "   {Enter}");
    expect(api.capture).not.toHaveBeenCalled();
  });

  it("stays open and keeps the text when tsk refuses", async () => {
    vi.mocked(api.capture).mockRejectedValue({ kind: "refused", code: "project-archived", message: "project is archived" });
    const onClose = await submitIn({ scope: { kind: "project", path: "/home/test/site" } });
    await vi.waitFor(() => expect(useDeck.getState().error).toBe("project is archived"));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Title")).toHaveValue("New");
  });
});

describe("CaptureDialog target", () => {
  const path = "/home/test/a/wordpress/wp-content";

  function into(): string | null {
    return screen.getByText("Into").nextElementSibling?.textContent ?? null;
  }

  it("names a project by the name given to it", () => {
    useDeck.setState({
      scope: { kind: "project", path },
      allRows: [row({ project: path, project_title: "Alpha" })],
    });
    render(<CaptureDialog onClose={() => {}} />);
    expect(into()).toBe("Alpha");
  });

  it("names an unnamed project as the sidebar does", () => {
    useDeck.setState({
      scope: { kind: "project", path },
      allRows: [row({ project: path }), row({ project: "/home/test/b/wordpress/wp-content" })],
    });
    render(<CaptureDialog onClose={() => {}} />);
    expect(into()).toBe("a/wordpress/wp-content");
  });

  it("sends the fields under More Options", async () => {
    useDeck.setState({ allRows: [row({ number: 2, title: "Before" })] });
    render(<CaptureDialog onClose={() => {}} />);
    await userEvent.click(screen.getByText("More Options"));
    await userEvent.type(screen.getByLabelText("Thread"), "launch");
    await userEvent.type(screen.getByLabelText("Assignee"), "me");
    fireEvent.change(screen.getByLabelText("Due"), { target: { value: "2030-01-02" } });
    await userEvent.type(screen.getByLabelText("Steps"), "One{Enter}{Enter}  Two ");
    await userEvent.click(screen.getByLabelText("Mark as ready"));
    expect(screen.getByText(/launch thread, assigned to me/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Title"), "New{Enter}");
    expect(api.capture).toHaveBeenCalledWith({
      title: "New",
      notes: null,
      project: null,
      thread: "launch",
      assignee: "me",
      due: "2030-01-02",
      steps: ["One", "Two"],
      after: [],
      ready: true,
    });
  });

  it("refuses a thread name that tsk can't take", async () => {
    render(<CaptureDialog onClose={() => {}} />);
    await userEvent.click(screen.getByText("More Options"));
    await userEvent.type(screen.getByLabelText("Thread"), "two words");
    await userEvent.type(screen.getByLabelText("Title"), "New{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("only letters, numbers, hyphens and dots");
    expect(api.capture).not.toHaveBeenCalled();
  });

  it("says which part of a new task tsk did not write", async () => {
    vi.mocked(api.capture).mockResolvedValue({ number: 5, left: "after-cycle: T5 waits on itself" });
    await submitIn({ scope: { kind: "desk" } });
    await vi.waitFor(() => expect(useDeck.getState().notice?.text).toContain("Added, but not in full: after-cycle"));
  });
});
