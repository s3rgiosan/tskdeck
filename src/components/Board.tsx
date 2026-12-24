import { useEffect, useMemo, useRef } from "react";
import { showTaskMenu } from "../api/client";
import type { Group, TaskRow } from "../api/types";
import type { BoardModel } from "../board/sections";
import { buildBoard, foldKey, foldKeyOf, groupKeyOf, openNumbersOf, unfoldedRows } from "../board/sections";
import { projectLabelsOf } from "../board/sidebar";
import { STATUS_LABELS } from "../board/status";
import { isTextTarget } from "../keys/keymap";
import { filterRows, foldedNow, rowsInOrder, useDeck } from "../state/store";
import { useProjectNames } from "../state/projectNames";
import { formatDue } from "../when";
import { Loading } from "./Loading";
import { SymbolIcon } from "./SymbolIcon";

interface SectionProps {
  title: string;
  section: keyof BoardModel;
  rows: TaskRow[];
  cursorNumber: number | null;
  marks: number[];
  markMode: boolean;
  focused: boolean;
  groupOf: GroupOf;
  grouping: Group;
  folded: string[];
  searching: boolean;
  onPick: (row: TaskRow) => void;
  onFold: (key: string) => void;
}

export { STATUS_LABELS };

/** The id of a task's row, which the task list points at as its active descendant. */
/** The id of the heading that folds `key`. Encoded, because an id in a list of ids has no spaces. */
function foldId(key: string): string {
  return `fold-${encodeURIComponent(key)}`;
}

export function rowId(number: number): string {
  return `task-${number}`;
}

/** What an open block or review says, on one line: the reason or the work done, else what comes next. */
function messageOf(row: TaskRow): string | null {
  const text = row.block ? (row.block.why ?? row.block.needs) : (row.review?.done ?? row.review?.next);
  return text || null;
}

/** Selects the row, then shows the task context menu for it. */
function showRowMenu(e: React.MouseEvent, number: number) {
  e.preventDefault();
  useDeck.getState().select(number);
  showTaskMenu().catch(() => null);
}

function RowView(props: {
  row: TaskRow;
  isCursor: boolean;
  isMarked: boolean;
  markMode: boolean;
  focused: boolean;
  onPick: () => void;
}) {
  const { row, isCursor, isMarked, markMode, focused, onPick } = props;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (isCursor) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [isCursor]);
  const waiting = row.block ?? row.review;
  const status = STATUS_LABELS[row.status];
  const message = messageOf(row);
  const { steps_done: done = 0, steps_total: total = 0 } = row;
  return (
    <div
      ref={ref}
      id={rowId(row.number)}
      role="option"
      aria-selected={markMode ? isMarked : isCursor}
      className={`row${isCursor ? " is-cursor" : ""}${isCursor && focused ? " is-focused" : ""}${isMarked ? " is-marked" : ""}`}
      onClick={onPick}
      onContextMenu={(e) => showRowMenu(e, row.number)}
    >
      {markMode && <span className={isMarked ? "row-check is-checked" : "row-check"} aria-hidden="true" />}
      <span className="row-number">T{row.number}</span>
      <span className={`row-status status-${row.status}`} role="img" aria-label={status} title={status} />
      <span className="row-text">
        <span className="row-title">{row.title}</span>
        {message !== null && (
          <span className="row-message" title={message}>
            {message}
          </span>
        )}
      </span>
      {waiting && (
        <span className="row-wait">{row.status === "review" ? STATUS_LABELS.review : STATUS_LABELS.blocked}</span>
      )}
      {total > 0 && (
        <span className="row-tag" role="img" aria-label={`${done} of ${total} steps done`} title="Steps done">
          {done}/{total}
        </span>
      )}
      {row.due && (
        <span className="row-tag" title="Due date">
          {formatDue(row.due)}
        </span>
      )}
      {row.thread && (
        <span className="row-tag row-thread" title="Thread">
          <SymbolIcon name="number-small" />
          {row.thread}
        </span>
      )}
      {row.assignee && (
        <span className="row-tag" title="Assignee">
          <SymbolIcon name="person-small" />
          {row.assignee}
        </span>
      )}
    </div>
  );
}

/** A row's group: the key that tells groups apart and the name its heading shows. */
type GroupOf = (row: TaskRow) => { key: string; name: string } | null;

/** Consecutive rows that share a group. */
function chunksOf(rows: TaskRow[], groupOf: GroupOf): { key: string | null; group: string | null; rows: TaskRow[] }[] {
  const chunks: { key: string | null; group: string | null; rows: TaskRow[] }[] = [];
  for (const row of rows) {
    const group = groupOf(row);
    const key = group?.key ?? null;
    const last = chunks[chunks.length - 1];
    if (last && last.key === key) last.rows.push(row);
    else chunks.push({ key, group: group?.name ?? null, rows: [row] });
  }
  return chunks;
}

/** One labelled group of rows in the task list, with the visual headings shown above its rows. */
interface RowGroup {
  label: string;
  sectionHeading: boolean;
  subTitle: string | null;
  groupTitle: string | null;
  /** The key that folds the group; null for rows outside a group. */
  fold: string | null;
  rows: TaskRow[];
}

/**
 * The groups of a section. Each sub-group (a group name, the Inbox) is its own group labelled
 * after the section, so every row sits in exactly one group of the list.
 */
function groupsOf(props: SectionProps & { inbox?: TaskRow[] }): RowGroup[] {
  const { title, section, rows, inbox = [], groupOf, grouping } = props;
  const groups: RowGroup[] = [];
  const add = (prefix: string, part: keyof BoardModel, list: TaskRow[], subTitle: string | null) => {
    chunksOf(list, groupOf).forEach((chunk, i) => {
      groups.push({
        label: chunk.group === null ? prefix : `${prefix} — ${chunk.group}`,
        sectionHeading: groups.length === 0,
        subTitle: i === 0 ? subTitle : null,
        groupTitle: chunk.group,
        fold: chunk.key === null ? null : foldKey(grouping, part, chunk.key),
        rows: chunk.rows,
      });
    });
  };
  add(title, section, rows, null);
  add(`${title} — Inbox`, "inbox", inbox, "Inbox");
  return groups;
}

/**
 * A group's name, which folds and unfolds its rows. A folded group shows how many tasks it hides. A search
 * shows every match, so nothing folds then.
 */
function GroupHeading(props: {
  id: string;
  label: string;
  title: string;
  count: number;
  folded: boolean;
  searching: boolean;
  onToggle: () => void;
}) {
  const { id, label, title, count, folded, searching, onToggle } = props;
  return (
    <h3 className="group-title" role="presentation">
      <button
        type="button"
        id={id}
        className={folded ? "group-fold is-folded" : "group-fold"}
        aria-label={`${label}, ${count} ${count === 1 ? "task" : "tasks"}`}
        aria-expanded={!folded}
        disabled={searching}
        onClick={onToggle}
      >
        {title}
        {folded && <span className="section-count">{count}</span>}
      </button>
    </h3>
  );
}

/** `inbox` rows follow `rows` in an "Inbox" group. The headings are visual; the groups carry the names. */
function Section(props: SectionProps & { inbox?: TaskRow[] }) {
  const { title, rows, inbox = [], cursorNumber, marks, markMode, focused, folded, searching, onPick, onFold } = props;
  if (rows.length + inbox.length === 0) return null;
  const isFolded = (group: RowGroup) => group.fold !== null && folded.includes(group.fold);
  return (
    <div className="section" role="presentation">
      {groupsOf(props).map((group, i) => (
        <div key={i} role="group" aria-label={group.label}>
          {group.sectionHeading && (
            <h2 className="section-title" aria-hidden="true">
              {title} <span className="section-count">{rows.length + inbox.length}</span>
            </h2>
          )}
          {group.subTitle && (
            <h3 className="sub-title" aria-hidden="true">
              {group.subTitle}
            </h3>
          )}
          {group.groupTitle && group.fold !== null && (
            <GroupHeading
              id={foldId(group.fold)}
              label={group.label}
              searching={searching}
              title={group.groupTitle}
              count={group.rows.length}
              folded={isFolded(group)}
              onToggle={() => group.fold !== null && onFold(group.fold)}
            />
          )}
          {(isFolded(group) ? [] : group.rows).map((row) => (
            <RowView
              key={row.number}
              row={row}
              isCursor={row.number === cursorNumber}
              isMarked={marks.includes(row.number)}
              markMode={markMode}
              focused={focused}
              onPick={() => onPick(row)}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

export function Board(props: { onNewTask: () => void }) {
  const { onNewTask } = props;
  const allListed = useDeck((s) => s.rows);
  const query = useDeck((s) => s.query);
  const searchIndex = useDeck((s) => s.searchIndex);
  const allRows = useDeck((s) => s.allRows);
  const archivedOpen = useDeck((s) => s.archivedOpen);
  const loaded = useDeck((s) => s.loaded);
  const cursor = useDeck((s) => s.cursor);
  const marks = useDeck((s) => s.marks);
  const markMode = useDeck((s) => s.markMode);
  const focus = useDeck((s) => s.focus);
  const modalOpen = useDeck((s) => s.modalOpen);
  const open = useDeck((s) => s.open);
  const setQuery = useDeck((s) => s.setQuery);
  const grouping = useDeck((s) => s.options.group);

  const rows = useMemo(() => filterRows(allListed, query, searchIndex), [allListed, query, searchIndex]);
  const board = useMemo(
    () => buildBoard(rows, openNumbersOf(allRows, archivedOpen), grouping),
    [rows, allRows, archivedOpen, grouping],
  );
  const kept = useDeck((s) => s.folded);
  const folded = useMemo(() => foldedNow({ folded: kept, query }), [kept, query]);
  const toggleFold = useDeck((s) => s.toggleFold);
  const order = useMemo(() => rowsInOrder(unfoldedRows(board, grouping, folded)), [board, grouping, folded]);
  const shownRows = useMemo(() => [...allRows, ...allListed], [allRows, allListed]);
  const projectNames = useProjectNames(shownRows);
  // tsk names a project group by its folder, so projects are grouped by path and headed by their label.
  const groupOf = useMemo((): GroupOf => {
    const labels = grouping === "project" ? projectLabelsOf(shownRows, projectNames) : new Map<string, string>();
    return (row) => {
      const key = groupKeyOf(row, grouping);
      return key === null ? null : { key, name: labels.get(key) ?? key };
    };
  }, [grouping, shownRows, projectNames]);
  const list = useRef<HTMLDivElement>(null);
  function pick(row: TaskRow) {
    void open(row.number);
  }

  // When the board takes the keyboard, DOM focus moves to the task list so screen readers follow the cursor.
  // A pane divider keeps focus while it has it, so its arrow keys keep resizing.
  useEffect(() => {
    const active = document.activeElement;
    const onDivider = active instanceof HTMLElement && active.getAttribute("role") === "separator";
    if (focus !== "board" || modalOpen || !list.current || list.current.contains(active) || isTextTarget(active) || onDivider)
      return;
    list.current.focus({ preventScroll: true });
  }, [focus, modalOpen]);

  const cursorListed = cursor !== null && order.some((r) => r.number === cursor);

  const headings = useMemo(() => {
    const sections = Object.entries(board) as [keyof BoardModel, TaskRow[]][];
    const keys = sections.flatMap(([section, list]) => list.map((row) => foldKeyOf(row, grouping, section)));
    return [...new Set(keys.filter((key) => key !== null))].map(foldId).join(" ");
  }, [board, grouping]);

  const shared = { cursorNumber: cursor, marks, markMode, focused: focus === "board", groupOf, grouping, folded, searching: query.trim() !== "", onPick: pick, onFold: toggleFold };

  return (
    <div className="board">
      <div className="board-scroll">
        {!loaded && <Loading />}
        {loaded && rows.length === 0 &&
          (query.trim() === "" ? (
            <div className="empty-state">
              <h2>No Tasks</h2>
              <p>Tasks you capture show up here.</p>
              <button type="button" onClick={onNewTask}>
                New Task
              </button>
            </div>
          ) : (
            <div className="empty-state">
              <h2>No Results</h2>
              <p>No tasks match “{query.trim()}”.</p>
              <button type="button" onClick={() => setQuery("")}>
                Clear Search
              </button>
            </div>
          ))}
        {/* A list box holds only options, so assistive technology finds the headings in a group of their own. */}
        {headings !== "" && <div role="group" aria-label="Groups" aria-owns={headings} />}
        <div
          ref={list}
          className="board-list"
          role="listbox"
          aria-label="Tasks"
          aria-multiselectable={markMode ? true : undefined}
          tabIndex={0}
          aria-activedescendant={cursor !== null && cursorListed ? rowId(cursor) : undefined}
          onFocus={(e) => {
            if (e.target === e.currentTarget && useDeck.getState().focus !== "board") useDeck.setState({ focus: "board" });
          }}
        >
          <Section title="Needs You" section="needsYou" rows={board.needsYou} {...shared} />
          <Section title="In Motion" section="inMotion" rows={board.inMotion} {...shared} />
          <Section title="On Deck" section="ready" rows={board.ready} inbox={board.inbox} {...shared} />
        </div>
      </div>
    </div>
  );
}
