import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useDeck } from "../state/store";
import { blockOn, row } from "../test/fixtures";
import { Board } from "./Board";

const A = "/home/test/a/wordpress/wp-content";
const B = "/home/test/b/wordpress/wp-content";

beforeEach(() => {
  localStorage.clear();
  useDeck.setState(useDeck.getInitialState(), true);
  const rows = [
    row({ number: 1, status: "started", project: A, group: "wp-content" }),
    row({ number: 2, status: "started", project: B, group: "wp-content" }),
  ];
  useDeck.setState({
    loaded: true,
    rows,
    allRows: rows,
    options: { ...useDeck.getInitialState().options, group: "project" },
  });
});
afterEach(cleanup);

function groupTitles(): string[] {
  return [...document.querySelectorAll(".group-title")].map((h) => h.textContent ?? "");
}

describe("Board grouped by project", () => {
  it("heads each project's rows with its label, even when tsk names them alike", () => {
    render(<Board onNewTask={() => {}} />);
    expect(groupTitles()).toEqual(["a/wordpress/wp-content", "b/wordpress/wp-content"]);
  });

  it("heads a named project's rows with its name", () => {
    const rows = useDeck.getState().rows.map((r) => (r.project === A ? { ...r, project_title: "Alpha" } : r));
    useDeck.setState({ rows, allRows: rows });
    render(<Board onNewTask={() => {}} />);
    expect(groupTitles()).toEqual(["Alpha", "wp-content"]);
    expect(screen.getByRole("group", { name: "In Motion — Alpha" })).toBeInTheDocument();
  });

  it("keeps tsk's group name for desk rows", () => {
    const rows = [row({ number: 3, status: "started", project: null, group: "desk" })];
    useDeck.setState({ rows, allRows: rows });
    render(<Board onNewTask={() => {}} />);
    expect(groupTitles()).toEqual(["desk"]);
  });
});

describe("Board grouped by thread", () => {
  it("heads each thread one time in Needs You and moves the cursor in the order shown", () => {
    const rows = [
      row({ number: 1, status: "blocked", group: "#a" }),
      row({ number: 2, status: "blocked", group: "#b" }),
      row({ number: 3, status: "review", group: "#a" }),
    ];
    useDeck.setState({ rows, allRows: rows, cursor: 1, options: { ...useDeck.getState().options, group: "thread" } });
    render(<Board onNewTask={() => {}} />);
    expect(groupTitles()).toEqual(["#a", "#b"]);
    useDeck.getState().moveCursor(1);
    expect(useDeck.getState().cursor).toBe(3);
  });
});

describe("Board multi-select", () => {
  beforeEach(() => {
    const rows = [
      row({ number: 1, status: "started" }),
      row({ number: 2, status: "started" }),
      row({ number: 3, status: "started" }),
    ];
    useDeck.setState({ rows, allRows: rows, options: { ...useDeck.getInitialState().options, group: "none" } });
  });

  it("is a single-select list outside mark mode, selecting the cursor row", () => {
    useDeck.setState({ cursor: 2 });
    render(<Board onNewTask={() => {}} />);
    const list = screen.getByRole("listbox", { name: "Tasks" });
    expect(list).not.toHaveAttribute("aria-multiselectable");
    expect(screen.getByRole("option", { name: /T2/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("option", { name: /T1/ })).toHaveAttribute("aria-selected", "false");
  });

  it("selects the marked rows in mark mode and leaves the cursor to the active descendant", () => {
    useDeck.setState({ cursor: 2, marks: [1, 3], markMode: true });
    render(<Board onNewTask={() => {}} />);
    const list = screen.getByRole("listbox", { name: "Tasks" });
    expect(list).toHaveAttribute("aria-multiselectable", "true");
    expect(screen.getByRole("option", { name: /T1/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("option", { name: /T3/ })).toHaveAttribute("aria-selected", "true");
    const cursorRow = screen.getByRole("option", { name: /T2/ });
    expect(cursorRow).toHaveAttribute("aria-selected", "false");
    expect(list).toHaveAttribute("aria-activedescendant", cursorRow.id);
  });

  it("shows a check beside each marked row so marks and cursor differ", () => {
    useDeck.setState({ cursor: 2, marks: [1], markMode: true });
    render(<Board onNewTask={() => {}} />);
    const marked = screen.getByRole("option", { name: /T1/ });
    const other = screen.getByRole("option", { name: /T2/ });
    expect(marked.querySelector(".row-check")).toHaveClass("is-checked");
    expect(other.querySelector(".row-check")).not.toHaveClass("is-checked");
  });
});

describe("folding a group", () => {
  it("hides its rows, shows how many there are, and opens again", async () => {
    render(<Board onNewTask={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "In Motion — a/wordpress/wp-content, 1 task" }));
    expect(screen.getAllByRole("option")).toHaveLength(1);
    const folded = screen.getByRole("button", { name: "In Motion — a/wordpress/wp-content, 1 task" });
    expect(folded).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(folded);
    expect(screen.getAllByRole("option")).toHaveLength(2);
  });

  it("lists the headings in a group of their own, and turns folding off during a search", () => {
    const { rerender } = render(<Board onNewTask={() => {}} />);
    const owned = screen.getByRole("group", { name: "Groups" }).getAttribute("aria-owns")?.split(" ") ?? [];
    const buttons = [...document.querySelectorAll(".group-fold")];
    expect(owned).toEqual(buttons.map((b) => b.id));
    expect(owned).toHaveLength(2);
    useDeck.setState({ query: "example" });
    rerender(<Board onNewTask={() => {}} />);
    for (const button of document.querySelectorAll(".group-fold")) expect(button).toBeDisabled();
  });

  it("doesn't call the board empty when every group is folded", async () => {
    render(<Board onNewTask={() => {}} />);
    for (const button of document.querySelectorAll<HTMLElement>(".group-fold")) await userEvent.click(button);
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.getByText("In Motion")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New Task" })).not.toBeInTheDocument();
  });
});

describe("row details", () => {
  it("shows the steps done, the due day and what a block says", () => {
    const block = { ...blockOn("you"), why: null, needs: "A decision" };
    const rows = [row({ number: 1, status: "blocked", block, steps_done: 1, steps_total: 3, due: "2020-01-02" }), row({ number: 2 })];
    useDeck.setState({ rows, allRows: rows });
    render(<Board onNewTask={() => {}} />);
    expect(screen.getByRole("img", { name: "1 of 3 steps done" })).toHaveTextContent("1/3");
    expect(screen.getByText(/^Overdue /)).toBeInTheDocument();
    expect(screen.getByText("A decision")).toBeInTheDocument();
    expect(document.querySelectorAll(".row-tag")).toHaveLength(2);
  });
});
