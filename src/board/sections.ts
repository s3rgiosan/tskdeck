import type { Group, TaskRow } from "../api/types";

export type SectionId = "needsYou" | "inMotion" | "onDeck" | "done";

export interface BoardModel {
  needsYou: TaskRow[];
  inMotion: TaskRow[];
  ready: TaskRow[];
  inbox: TaskRow[];
}

export function sectionOf(row: TaskRow, openNumbers: ReadonlySet<number>): SectionId {
  switch (row.status) {
    case "blocked":
    case "review":
      return waitSection((row.block ?? row.review)?.on, openNumbers);
    case "started":
      return "inMotion";
    case "ready":
    case "open":
    case "unknown":
      return "onDeck";
    case "done":
      return "done";
    default:
      return "onDeck";
  }
}

/** The key that tells a row's group apart. tsk names a project group by its folder, so projects go by path. */
export function groupKeyOf(row: TaskRow, grouping: Group): string | null {
  return (grouping === "project" ? row.project : null) ?? row.group ?? null;
}

/** The rows with each group's rows together, in the order in which the groups first appear. */
function gathered(rows: TaskRow[], grouping: Group): TaskRow[] {
  const groups = new Map<string | null, TaskRow[]>();
  for (const row of rows) {
    const key = groupKeyOf(row, grouping);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.values()].flat();
}

/**
 * The rows by board section. `openNumbers` holds the tasks that are not done, and `grouping` is the
 * grouping the rows were listed with. tsk groups the rows of each status, and a section can join two
 * statuses, so each section's groups are gathered here.
 */
export function buildBoard(rows: TaskRow[], openNumbers: ReadonlySet<number>, grouping: Group = "none"): BoardModel {
  const board: BoardModel = { needsYou: [], inMotion: [], ready: [], inbox: [] };
  for (const row of rows) {
    const section = sectionOf(row, openNumbers);
    switch (section) {
      case "needsYou":
        board.needsYou.push(row);
        break;
      case "inMotion":
        board.inMotion.push(row);
        break;
      case "onDeck":
        if (row.status === "ready") {
          board.ready.push(row);
        } else {
          board.inbox.push(row);
        }
        break;
      default:
        break;
    }
  }
  return {
    needsYou: gathered(board.needsYou, grouping),
    inMotion: gathered(board.inMotion, grouping),
    ready: gathered(board.ready, grouping),
    inbox: gathered(board.inbox, grouping),
  };
}

/** The name a folded group is kept under: the grouping, the board section and the group. */
export function foldKey(grouping: Group, section: keyof BoardModel, group: string): string {
  return [grouping, section, group].join("/");
}

/** The key that folds the group of `row` in `section`, or null for a row outside a group. */
export function foldKeyOf(row: TaskRow, grouping: Group, section: keyof BoardModel): string | null {
  const group = groupKeyOf(row, grouping);
  return grouping === "none" || group === null ? null : foldKey(grouping, section, group);
}

/** The board without the rows of the groups in `folded`. */
export function unfoldedRows(board: BoardModel, grouping: Group, folded: string[]): BoardModel {
  if (folded.length === 0) return board;
  const shown = (section: keyof BoardModel) =>
    board[section].filter((row) => {
      const key = foldKeyOf(row, grouping, section);
      return key === null || !folded.includes(key);
    });
  return { needsYou: shown("needsYou"), inMotion: shown("inMotion"), ready: shown("ready"), inbox: shown("inbox") };
}

/** The number of the task that a stored `on` waits on, or null. */
function awaitedTask(on: string | undefined): number | null {
  const match = /^task:(\d+)$/.exec(on ?? "");
  return match ? Number(match[1]) : null;
}

/** Numbers of the tasks that are not done: those in the live `--all` listing, and the archived ones in `archivedOpen`. */
export function openNumbersOf(allRows: TaskRow[], archivedOpen: number[]): Set<number> {
  return new Set([...allRows.filter((r) => r.status !== "done").map((r) => r.number), ...archivedOpen]);
}

/** The tasks that rows of the live `--all` listing wait on and that the listing lacks: archived, done or deleted ones. */
export function missingWaits(allRows: TaskRow[]): number[] {
  const listed = new Set(allRows.map((r) => r.number));
  const awaited = allRows.map((r) => awaitedTask((r.block ?? r.review)?.on));
  return [...new Set(awaited.filter((n): n is number => n !== null && !listed.has(n)))];
}

/** A wait on a task needs you once that task is done or deleted; an archived task can still finish. */
function waitSection(on: string | undefined, openNumbers: ReadonlySet<number>): SectionId {
  if (on === undefined || on === "you") return "needsYou";
  const task = awaitedTask(on);
  return task === null || openNumbers.has(task) ? "inMotion" : "needsYou";
}
