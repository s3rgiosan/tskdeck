import { create } from "zustand";
import { api, errorMessage, onBoardChanged } from "../api/client";
import type {
  CaptureInput,
  ListOptions,
  Scope,
  SetChange,
  Settings,
  StatusOutcome,
  Step,
  TaskDetail,
  TaskRow,
  TskError,
  TskInfo,
} from "../api/types";
import type { SearchDoc } from "../board/search";
import { matchesQuery } from "../board/search";
import { runBulk as runSequential } from "../board/bulk";
import { groupChoices, sortChoices } from "../board/choices";
import { hasFeature } from "../board/features";
import { applyOptimistic } from "../board/optimistic";
import type { BoardModel } from "../board/sections";
import { buildBoard, foldKeyOf, missingWaits, openNumbersOf, unfoldedRows } from "../board/sections";
import { onDesk, projectLabelsOf, projectNamesOf, sameScope, sortByProject } from "../board/sidebar";
import type { Change, Command, UndoEntry } from "../board/undo";
import { inverseOf, withOutcome } from "../board/undo";

export type Focus = "sidebar" | "board" | "task";

/** The last write tsk refused, kept so the open task can offer a way forward. */
export interface Refusal {
  code: string;
  cmd: Command;
  label: string;
}

/** Something tsk did not do although it wrote the change, such as a launch. */
export interface Notice {
  /** The task it is about; null when `text` names more than one. */
  task: number | null;
  text: string;
}

export interface DeckState {
  tsk: TskInfo | null;
  tskError: TskError | null;
  settings: Settings;
  /** True once `settings` holds what the settings file holds; saves read the file first while false. */
  settingsLoaded: boolean;
  scope: Scope;
  lastProject: Scope | null;
  options: ListOptions;
  allRows: TaskRow[];
  /** Archived tasks that are not done, read only when a listed task waits on a task `allRows` lacks. */
  archivedOpen: number[];
  rows: TaskRow[];
  /** The current scope's rows as the last listing returned them, before any optimistic change. */
  listedRows: TaskRow[];
  /** The folded groups, by `foldKey`. A search shows their rows. */
  folded: string[];
  /** True once the first listing has arrived. */
  loaded: boolean;
  /** Number of the task under the cursor. */
  cursor: number | null;
  /** A just-captured task the next completed refresh puts the cursor on, when it is listed. */
  pendingCursor: number | null;
  openTask: number | null;
  detail: TaskDetail | null;
  marks: number[];
  markMode: boolean;
  undo: UndoEntry[];
  query: string;
  searchIndex: Map<number, SearchDoc>;
  /** Label of the latest write that has no inverse; the next undo reports it. */
  irreversible: string | null;
  /** A card the open task should show as soon as it is on screen. */
  pendingCard: "block" | "review" | null;
  /** The latest failure's informative text; an alert or the place it belongs to shows it. */
  error: string | null;
  /** States the situation the failure left; the alert's title. */
  errorTitle: string | null;
  /** The task the failure belongs to; while that task is open, its pane shows the failure. */
  errorTask: number | null;
  refusal: Refusal | null;
  /** What the latest change left undone; the next change clears it. */
  notice: Notice | null;
  focus: Focus;
  /** True while a dialog (palette, settings, capture, assign) owns the keyboard. */
  modalOpen: boolean;

  init: () => Promise<void>;
  refresh: () => Promise<void>;
  selectScope: (scope: Scope) => Promise<void>;
  setOptions: (partial: Partial<ListOptions>) => Promise<void>;
  moveCursor: (delta: number) => void;
  open: (number: number) => Promise<void>;
  /**
   * Makes a row the task that task actions act on, as a right-click does. A marked row keeps the
   * marks; otherwise the marks clear and the cursor moves to the row, which an open task pane
   * then shows.
   */
  select: (number: number) => void;
  close: () => void;
  /** Resolves to true when tsk wrote the change, false when tsk refused it or the write failed. */
  run: (cmd: Command, change: Change, label: string) => Promise<boolean>;
  /** Resolves to true when tsk wrote every change, false when any of them was refused or failed. */
  runBulk: (cmds: Command[], changes: Change[], label: string) => Promise<boolean>;
  undoLast: () => Promise<void>;
  capture: (input: CaptureInput) => Promise<number | null>;
  setQuery: (query: string) => void;
  ensureSearchIndex: () => Promise<void>;
  /** Rows of the current scope that match `query`. */
  visibleRows: () => TaskRow[];
  toggleMark: (number: number) => void;
  setMarkMode: (on: boolean) => void;
  /** Marks the row under the cursor, moves by `delta` and marks that row too. */
  markStep: (delta: number) => void;
  clearMarks: () => void;
  /** Folds or unfolds a group; the cursor and the marks leave the rows it hides. */
  toggleFold: (key: string) => void;
  /** Folds the group of the row under the cursor; returns false when there is none. */
  foldCursorGroup: () => boolean;
  unfoldAll: () => void;
  saveSettings: (settings: Settings) => Promise<void>;
  /**
   * Names a project; a blank name brings back its folder name. tsk keeps the name as the project's
   * title. Resolves to tsk's refusal, or null.
   */
  renameProject: (path: string, name: string) => Promise<string | null>;
  /** Takes settings saved by another window; returns whether the tsk path changed. */
  applySettings: (settings: Settings) => boolean;
  /** Looks for tsk again, for example after the path setting changed. */
  recheckTsk: () => Promise<void>;
}

const LIVE: ListOptions = { shelf: "live", group: "none", sort: "recent" };

/** The state a failure leaves: its alert title, its text and, when it belongs to one, the task. */
export function failure(title: string, message: string, task: number | null = null) {
  return { error: message, errorTitle: title, errorTask: task };
}

/** Drops a failure that belongs to a task, which leaves the screen with that task's pane. */
function taskErrorCleared(state: DeckState) {
  return state.errorTask === null ? {} : { error: null, errorTitle: null, errorTask: null };
}

const INDEX_CONCURRENCY = 4;

/** Rows whose search document (the index entry, else the listing fields) matches `query`. */
export function filterRows(rows: TaskRow[], query: string, index: Map<number, SearchDoc>): TaskRow[] {
  if (query.trim() === "") return rows;
  return rows.filter((r) => matchesQuery(index.get(r.number) ?? r, query));
}

/**
 * Listed rows in board order. tsk sorts projects by folder name, so Sort By Project is redone here by
 * project label, which keeps projects that share a folder name apart and follows the names given to them.
 */
function listedOrder(rows: TaskRow[], options: ListOptions, allRows: TaskRow[]): TaskRow[] {
  if (options.sort !== "project") return rows;
  const shown = [...allRows, ...rows];
  return sortByProject(rows, projectLabelsOf(shown, projectNamesOf(shown)));
}

/** Why tsk can't take `title` as a project title, or null. tsk reads a leading "-" as an option. */
function titleProblem(title: string): string | null {
  return title.startsWith("-") ? "A project name can't start with “-”." : null;
}

/** The settings without the project names kept for `paths`. */
function withoutNames(settings: Settings, paths: string[]): Settings {
  const projectNames = { ...settings.projectNames };
  for (const path of paths) delete projectNames[path];
  return { ...settings, projectNames };
}

/** The paths of the projects that tsk titles, from live, done and archived tasks; null when tsk can't list them. */
async function titledPaths(): Promise<Set<string> | null> {
  try {
    const shelves = await Promise.all(SHELVES.map((shelf) => api.listScope({ kind: "all" }, { ...LIVE, shelf })));
    return new Set(Object.keys(projectNamesOf(shelves.flat())));
  } catch {
    return null;
  }
}

const SHELVES = ["live", "done", "archived"] as const;

let movingNames = false;

/** The running move of project names into tsk; a rename waits for it. */
let namesMoved: Promise<void> = Promise.resolve();

/**
 * Moves the project names kept in settings into tsk as project titles, one time. A project that has a
 * title already keeps it. A name that tsk can never take leaves settings, because each try fails the
 * same way: its title starts with "-", or another project has it. A name tsk refuses for another reason
 * stays in settings for the next try. One alert lists each refusal. When tsk can't list the titled
 * projects, the names wait for the next launch.
 */
async function moveNamesToTsk(set: Set_, get: Get_): Promise<void> {
  const { settings } = get();
  const entries = Object.entries(settings.projectNames);
  if (movingNames || entries.length === 0) return;
  movingNames = true;
  try {
    const titled = await titledPaths();
    if (titled === null) return;
    const done: string[] = [];
    const dropped: string[] = [];
    const refused: string[] = [];
    let titledNow = false;
    for (const [path, name] of entries) {
      const title = name.trim();
      if (titled.has(path) || title === "") {
        done.push(path);
        continue;
      }
      const problem = titleProblem(title);
      if (problem !== null) {
        done.push(path);
        dropped.push(`${title} (${path}): ${problem}`);
        continue;
      }
      try {
        await api.setProjectTitle(path, title);
        done.push(path);
        titledNow = true;
      } catch (e) {
        const line = `${title} (${path}): ${messageOf(e)}`;
        if (refusalCodeOf(e) === "title-taken") {
          done.push(path);
          dropped.push(line);
        } else {
          refused.push(line);
        }
      }
    }
    if (done.length > 0) await queueSave(set, get, (current) => withoutNames(current, done));
    if (titledNow) await get().refresh();
    const groups: string[] = [];
    if (dropped.length > 0) {
      groups.push(
        [
          ...dropped,
          "tsk can't take these names, so tskdeck dropped them. Rename these projects to give them a new name.",
        ].join("\n"),
      );
    }
    if (refused.length > 0) {
      groups.push([...refused, "tskdeck keeps these names and tries again at the next launch."].join("\n"));
    }
    if (groups.length > 0) set(failure("Some project names couldn't be moved to tsk", groups.join("\n\n")));
  } finally {
    movingNames = false;
  }
}

/** The rows of `board` from top to bottom. */
export function rowsInOrder(board: BoardModel): TaskRow[] {
  return [...board.needsYou, ...board.inMotion, ...board.ready, ...board.inbox];
}

/** `rows` in the order the board shows them, without the rows of folded groups. */
export function boardOrder(
  state: Pick<DeckState, "allRows" | "archivedOpen" | "options" | "folded" | "query">,
  rows: TaskRow[],
): TaskRow[] {
  const { group } = state.options;
  const board = buildBoard(rows, openNumbersOf(state.allRows, state.archivedOpen), group);
  return rowsInOrder(unfoldedRows(board, group, foldedNow(state)));
}

/** The folds in effect: none during a search, so each match shows. */
export function foldedNow(state: Pick<DeckState, "folded" | "query">): string[] {
  return state.query.trim() === "" ? state.folded : [];
}

const SECTIONS = ["needsYou", "inMotion", "ready", "inbox"] as const;

const FOLDED_KEY = "tskdeck.foldedGroups";

function readFolded(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter((k): k is string => typeof k === "string") : [];
  } catch {
    return [];
  }
}

function storeFolded(folded: string[]): void {
  try {
    localStorage.setItem(FOLDED_KEY, JSON.stringify(folded));
  } catch {
    // Without storage the groups open unfolded next time.
  }
}

/** The folds without those that would hide `row`, so a task that was just added shows on the board. */
function unfoldedFor(row: TaskRow, folded: string[], grouping: ListOptions["group"]): string[] {
  const hiding = SECTIONS.map((section) => foldKeyOf(row, grouping, section));
  if (!folded.some((key) => hiding.includes(key))) return folded;
  const next = folded.filter((key) => !hiding.includes(key));
  storeFolded(next);
  return next;
}

/** The one change that `cmds` make to different tasks, or null when they differ or tsk takes no set for them. */
function setChangeOf(cmds: Command[]): SetChange | null {
  const changes = cmds.map((cmd): SetChange | null => {
    switch (cmd.kind) {
      case "status":
        return { kind: "status", change: cmd.change };
      case "edit":
        return { kind: "edit", input: cmd.input };
      case "archive":
        return { kind: "archive", archived: cmd.archived };
      default:
        return null;
    }
  });
  const [first] = changes;
  const wanted = JSON.stringify(first);
  return changes.length > 1 && changes.every((c) => JSON.stringify(c) === wanted) ? first : null;
}

/** Position of the cursor task in `order`, or -1. */
function indexOf(order: TaskRow[], cursor: number | null): number {
  return cursor === null ? -1 : order.findIndex((r) => r.number === cursor);
}

/** The cursor after a listing change: the same task while it is listed, else the task now in its place. */
function keepCursor(cursor: number | null, before: TaskRow[], after: TaskRow[]): number | null {
  if (cursor === null || after.length === 0) return null;
  if (after.some((r) => r.number === cursor)) return cursor;
  const was = indexOf(before, cursor);
  return after[Math.min(Math.max(was, 0), after.length - 1)].number;
}

/**
 * The current scope's rows. The desk is the `--all` listing narrowed by the rule the desk count uses;
 * with the default grouping and sorting it reuses the live `--all` listing in `all`.
 */
async function listBoard(scope: Scope, options: ListOptions, all: Promise<TaskRow[]>): Promise<TaskRow[]> {
  if (scope.kind !== "desk") return api.listScope(scope, options);
  const plain = options.shelf === LIVE.shelf && options.group === LIVE.group && options.sort === LIVE.sort;
  const rows = plain ? await all : await api.listScope({ kind: "all" }, options);
  return rows.filter(onDesk);
}

/** The archived tasks that are not done, when a row of `allRows` waits on a task the listing lacks. */
async function listArchivedOpen(allRows: TaskRow[]): Promise<number[]> {
  if (missingWaits(allRows).length === 0) return [];
  const archived = await api.listScope({ kind: "all" }, { ...LIVE, shelf: "archived" });
  return archived.filter((r) => r.status !== "done").map((r) => r.number);
}

function messageOf(e: unknown): string {
  return errorMessage(e as TskError | string);
}

function kindOf(e: unknown): string | null {
  return typeof e === "object" && e !== null && "kind" in e ? String((e as { kind: unknown }).kind) : null;
}

/** The code of a tsk refusal, or null when `e` is not a refusal. */
function refusalCodeOf(e: unknown): string | null {
  if (kindOf(e) !== "refused") return null;
  return "code" in (e as object) ? String((e as { code: unknown }).code) : null;
}

/** A failed write's text: tsk's message, followed by a note that the board was re-read when tsk could not save. */
function writeFailureText(e: unknown): string {
  const kind = kindOf(e);
  const message = messageOf(e);
  return kind === "store" ? `${message}; the board was re-read` : message;
}

/** The index without the entries of `numbers`, so those tasks are read again before a search matches them. */
function withoutEntries(index: Map<number, SearchDoc>, numbers: number[]): Map<number, SearchDoc> {
  if (!numbers.some((n) => index.has(n))) return index;
  const next = new Map(index);
  for (const n of numbers) next.delete(n);
  return next;
}

/** The marks whose task is among `visible`. */
function marksIn(marks: number[], visible: TaskRow[]): number[] {
  const shown = new Set(visible.map((r) => r.number));
  const kept = marks.filter((n) => shown.has(n));
  return kept.length === marks.length ? marks : kept;
}

/** `current` with the fields `edited` changes relative to `base`, the settings `edited` was made from. */
function changedOnto(base: Settings, edited: Settings, current: Settings): Settings {
  const changed = Object.fromEntries(
    Object.entries(edited).filter(([key, value]) => value !== base[key as keyof Settings]),
  ) as Partial<Settings>;
  return { ...current, ...changed };
}

const NOTHING_ELSE: StatusOutcome = { launched: false, note: null, released: [] };

/** Runs `cmd`; a status change resolves to what tsk reported besides the new status. */
async function execute(cmd: Command): Promise<StatusOutcome> {
  switch (cmd.kind) {
    case "status":
      return api.setStatus(cmd.number, cmd.change);
    case "edit":
      await api.editTask(cmd.number, cmd.input);
      break;
    case "step":
      await api.step(cmd.number, cmd.op);
      break;
    case "check":
      await api.setCheck(cmd.number, cmd.n, cmd.mark);
      break;
    case "archive":
      await api.setArchived(cmd.number, cmd.archived);
      break;
    case "project":
      await api.setProjectArchived(cmd.path, cmd.archived);
      break;
    case "undelete":
      await api.undeleteTask(cmd.number);
      break;
    case "artifact":
      if (cmd.op.kind === "add") await api.addArtifact(cmd.number, cmd.op.target, cmd.op.label);
      else await api.removeArtifact(cmd.number, cmd.op.target);
      break;
    default:
      break;
  }
  return NOTHING_ELSE;
}

/** The notice for what tsk left undone in the changes to `tasks`, or null when it did everything. */
export function noticeOf(tasks: { number: number; note: string | null }[]): Notice | null {
  const noted = tasks.filter((t): t is { number: number; note: string } => t.note !== null);
  if (noted.length === 0) return null;
  if (noted.length > 1) return { task: null, text: noted.map((t) => `T${t.number}: ${t.note}`).join(". ") };
  const [{ number, note }] = noted;
  return { task: number, text: note.charAt(0).toUpperCase() + note.slice(1) };
}

/** Whether `cmd` marks the open task done, which takes it off the board, so the task view closes. */
function finishesOpenTask(cmd: Command, openTask: number | null): boolean {
  return cmd.kind === "status" && cmd.change.kind === "done" && cmd.number === openTask;
}

/** Keeps a slow listing from overwriting a newer one. */
let refreshSeq = 0;
/**
 * The board read in flight, and the one read queued behind it. A refresh during a read
 * joins the queued read, so a slow tsk never has more than two board reads waiting.
 */
let boardRead: Promise<void> | null = null;
let queuedRead: Promise<void> | null = null;
let subscribing = false;
/** True while an undo runs; a second undo meanwhile is ignored. */
let undoing = false;
/** Serialises settings saves so each one starts from the settings the previous one saved. */
let settingsSaving: Promise<unknown> = Promise.resolve();
let unlisten: (() => void) | null = null;
/** Re-reads the board when the window regains focus, which also lets tskdeck watch a store folder created meanwhile. */
let onWindowFocus: (() => void) | null = null;

/** Forgets the board reads in flight and queued, so a read left hanging by one test cannot hold up the next. */
export function resetBoardReads(): void {
  boardRead = null;
  queuedRead = null;
}

/** Drops the board-changed subscription and the window focus listener so the next `init()` can add them again. */
export function resetBoardSubscription(): void {
  unlisten?.();
  unlisten = null;
  subscribing = false;
  if (onWindowFocus !== null) window.removeEventListener("focus", onWindowFocus);
  onWindowFocus = null;
}

type Set_ = (partial: Partial<DeckState>) => void;
type Get_ = () => DeckState;

/** Pushes one undo entry when every change can be reversed; otherwise remembers the label for the next undo. */
function record(set: Set_, get: Get_, label: string, changes: Change[]): void {
  if (changes.every((c) => inverseOf(c) !== null)) {
    set({ undo: [...get().undo, { label, changes }], irreversible: null });
  } else {
    set({ irreversible: label });
  }
}

/** The task as tsk has it right after a step add, read directly so a concurrent refresh cannot hide the new step. */
async function stepsAfterAdd(change: Change, cmd: Command): Promise<TaskDetail | null> {
  if (change.kind !== "step" || cmd.kind !== "step" || cmd.op.kind !== "add") return null;
  try {
    return await api.getTask(cmd.number);
  } catch {
    return null;
  }
}

/** The id of the only step that `after` has and `before` lacks, when its text is `text`; else null. */
function addedStepId(before: Step[], after: Step[], text: string): string | null {
  const known = new Set(before.map((s) => s.short_id));
  const added = after.filter((s) => !known.has(s.short_id));
  return added.length === 1 && added[0].text === text ? added[0].short_id : null;
}

/** A step add becomes reversible once exactly one new step with the added text appears in the refreshed detail. */
function recordStepId(change: Change, cmd: Command, before: Step[] | null, after: TaskDetail | null): Change {
  if (change.kind !== "step" || cmd.kind !== "step" || cmd.op.kind !== "add" || change.before.newId) return change;
  if (before === null || after === null || after.number !== cmd.number) return change;
  const newId = addedStepId(before, after.steps, cmd.op.text);
  return newId === null ? change : { ...change, before: { ...change.before, newId } };
}

/** An undo that wrote a part of its change; `left` is the part a second undo has to write, if any. */
class PartialUndo extends Error {
  constructor(
    readonly left: Change | null,
    readonly reason: unknown,
  ) {
    super(messageOf(reason));
  }
}

/** Reverses `change`. A checked step comes back unchecked and with a new id, so it is checked in a second write. */
async function reverse(change: Change): Promise<void> {
  const inverse = inverseOf(change);
  if (inverse === null) return;
  if (change.kind !== "step" || !change.before.done || inverse.kind !== "step" || inverse.op.kind !== "add") {
    await execute(inverse);
    return;
  }
  const { number } = change;
  const before = await api.getTask(number);
  await execute(inverse);
  let left: Change | null = null;
  try {
    const after = await api.getTask(number);
    const id = addedStepId(before.steps, after.steps, inverse.op.text);
    if (id === null) throw "The step is back, but tskdeck couldn't check it.";
    left = { kind: "step", number, op: { kind: "toggle", id }, before: {} };
    await api.step(number, { kind: "toggle", id });
  } catch (e) {
    throw new PartialUndo(left, e);
  }
}

/**
 * Makes sure `settings` holds the file's settings: when the first read failed, reads the file again.
 * Returns false, with the failure set, when the file still cannot be read.
 */
async function ensureSettings(set: Set_, get: Get_): Promise<boolean> {
  if (get().settingsLoaded) return true;
  try {
    const settings = await api.getSettings();
    set({ settings, settingsLoaded: true });
    return true;
  } catch (e) {
    set(failure("Settings couldn't be saved", messageOf(e)));
    return false;
  }
}

/** Saves the settings `build` makes from the current ones, once every earlier save has finished. */
function queueSave(set: Set_, get: Get_, build: (current: Settings) => Settings): Promise<void> {
  const saving = settingsSaving.then(async () => {
    const ready = await ensureSettings(set, get);
    if (!ready) return;
    const next = build(get().settings);
    try {
      await api.saveSettings(next);
      set({ settings: next });
    } catch (e) {
      set(failure("Settings couldn't be saved", messageOf(e)));
    }
  });
  settingsSaving = saving;
  return saving;
}

/** Reads the open task again after a listing; a failure belongs to that task. */
async function rereadOpenTask(set: Set_, get: Get_, seq: number, number: number): Promise<void> {
  try {
    const detail = await api.getTask(number);
    const current = get().openTask;
    if (seq === refreshSeq && current === number) set({ detail });
  } catch (e) {
    const current = get().openTask;
    if (seq === refreshSeq && current === number) set(failure(`T${number} couldn't be opened`, messageOf(e), number));
  }
}

/** Serialises index fills so overlapping calls never fetch the same task twice. A cleared index drops fetches still in flight. */
let indexing: Promise<void> = Promise.resolve();
async function fillIndex(set: Set_, get: Get_): Promise<void> {
  const start = get().searchIndex;
  const missing = get()
    .rows.map((r) => r.number)
    .filter((n) => !start.has(n));
  const found = new Map<number, SearchDoc>();
  let next = 0;
  async function worker() {
    while (next < missing.length) {
      const number = missing[next++];
      try {
        const task = await api.getTask(number);
        found.set(number, {
          number,
          title: task.title,
          thread: task.thread,
          assignee: task.assignee,
          notes: task.notes,
          steps: task.steps.map((s) => s.text),
        });
      } catch {
        // A task that cannot be read stays searchable by its listing fields.
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(INDEX_CONCURRENCY, missing.length) }, worker));
  const current = get().searchIndex;
  if (current !== start || found.size === 0) return;
  set({ searchIndex: new Map([...current, ...found]) });
}

/** Lists the board and re-reads the open task. */
async function readBoard(set: Set_, get: Get_): Promise<void> {
  const seq = ++refreshSeq;
  const { scope, options } = get();
  try {
    const all = api.listScope({ kind: "all" }, LIVE);
    const [allRows, listed] = await Promise.all([all, listBoard(scope, options, all)]);
    const archivedOpen = await listArchivedOpen(allRows);
    if (seq !== refreshSeq) return;
    const rows = listedOrder(listed, options, allRows);
    const { cursor, pendingCursor, openTask, query, searchIndex, marks } = get();
    const pending = rows.find((r) => r.number === pendingCursor);
    // The board as last listed: an optimistic write may already have taken the cursor task off `rows`.
    const before = boardOrder(get(), filterRows(get().listedRows, query, searchIndex));
    const visible = filterRows(rows, query, searchIndex);
    const folded = pending ? unfoldedFor(pending, get().folded, options.group) : get().folded;
    const after = boardOrder({ allRows, archivedOpen, options, folded, query }, visible);
    const captured = pendingCursor !== null && after.some((r) => r.number === pendingCursor);
    set({
      allRows,
      archivedOpen,
      rows,
      listedRows: rows,
      folded,
      loaded: true,
      cursor: captured ? pendingCursor : keepCursor(cursor, before, after),
      pendingCursor: null,
      marks: marksIn(marks, after),
    });
    const searching = get().query.trim();
    if (searching !== "") void get().ensureSearchIndex();
    if (openTask !== null) await rereadOpenTask(set, get, seq, openTask);
  } catch (e) {
    if (seq !== refreshSeq) return;
    const kind = kindOf(e);
    if (kind === "notFound") set({ tskError: e as TskError });
    set({ ...failure("The board couldn't be loaded", messageOf(e)), loaded: true });
  }
}

function startBoardRead(set: Set_, get: Get_): Promise<void> {
  boardRead = readBoard(set, get).finally(() => {
    boardRead = null;
  });
  return boardRead;
}

/** Writes one change to a set of tasks. tsk changes every task of the set or none of them. */
async function writeSet(
  set: Set_,
  get: Get_,
  numbers: number[],
  change: SetChange,
  changes: Change[],
  label: string,
): Promise<boolean> {
  let written = true;
  try {
    const outcome = await api.writeSet(numbers, change);
    const released = outcome.released.map(
      ({ number, launched }): Change => ({ kind: "status", number, from: "ready", to: "started", launched }),
    );
    set({ searchIndex: withoutEntries(get().searchIndex, numbers) });
    record(set, get, label, [...released, ...changes]);
    const { openTask } = get();
    if (change.kind === "status" && change.change.kind === "done" && openTask !== null && numbers.includes(openTask)) {
      get().close();
    }
    const notice = noticeOf([{ number: numbers[0], note: outcome.note }]);
    // tsk's note names the tasks it is about.
    set({ notice: notice === null ? null : { ...notice, task: null } });
  } catch (e) {
    written = false;
    set(failure(`${label} couldn't be completed`, `${writeFailureText(e)}\nNone of the ${numbers.length} tasks changed.`));
  }
  await get().refresh();
  return written;
}

export const useDeck = create<DeckState>()((set, get) => ({
  tsk: null,
  tskError: null,
  settings: { openMode: "beside", keymap: {}, tskPath: null, sidebarHidden: false, projectNames: {}, checkForUpdates: true },
  settingsLoaded: false,
  scope: { kind: "desk" },
  lastProject: null,
  options: LIVE,
  allRows: [],
  archivedOpen: [],
  rows: [],
  listedRows: [],
  folded: readFolded(),
  loaded: false,
  cursor: null,
  pendingCursor: null,
  openTask: null,
  detail: null,
  marks: [],
  markMode: false,
  undo: [],
  query: "",
  searchIndex: new Map(),
  irreversible: null,
  pendingCard: null,
  error: null,
  errorTitle: null,
  errorTask: null,
  refusal: null,
  notice: null,
  focus: "board",
  modalOpen: false,

  async init() {
    try {
      const [tsk, settings] = await Promise.all([
        api.tskInfo().catch((e: TskError) => {
          set({ tskError: e });
          return null;
        }),
        api.getSettings().catch((e: string) => {
          set(failure("Settings couldn't be loaded", messageOf(e)));
          return null;
        }),
      ]);
      if (settings) set({ settings, settingsLoaded: true });
      if (tsk) set({ tsk });
      if (!tsk || !tsk.supported) return;
      await get().refresh();
      namesMoved = moveNamesToTsk(set, get);
      await namesMoved;
      if (onWindowFocus === null) {
        onWindowFocus = () => void get().refresh();
        window.addEventListener("focus", onWindowFocus);
      }
      if (!subscribing) {
        subscribing = true;
        try {
          unlisten = await onBoardChanged(() => {
            set({ searchIndex: new Map() });
            void get().refresh();
          });
        } catch (e) {
          // The next init() or recheckTsk() subscribes again.
          subscribing = false;
          throw e;
        }
      }
    } catch (e) {
      set(failure("The board couldn't be loaded", messageOf(e)));
    }
  },

  refresh() {
    if (queuedRead !== null) return queuedRead;
    if (boardRead === null) return startBoardRead(set, get);
    // The read in flight can miss the newest change, so the queued read replaces its result.
    refreshSeq++;
    queuedRead = boardRead.then(() => {
      queuedRead = null;
      return startBoardRead(set, get);
    });
    return queuedRead;
  },

  async selectScope(scope) {
    // The open task's pane belongs to the board it was opened from.
    if (!sameScope(scope, get().scope)) get().close();
    const current = get().options;
    const group = groupChoices(scope).includes(current.group) ? current.group : "none";
    const sort = sortChoices(scope).includes(current.sort) ? current.sort : "recent";
    set({
      scope,
      lastProject: scope.kind === "project" ? scope : get().lastProject,
      options: { ...current, group, sort },
      cursor: null,
      marks: [],
      markMode: false,
      focus: "board",
    });
    await get().refresh();
  },

  async setOptions(partial) {
    set({ options: { ...get().options, ...partial } });
    await get().refresh();
  },

  moveCursor(delta) {
    const { cursor, openTask } = get();
    const order = boardOrder(get(), get().visibleRows());
    if (order.length === 0) {
      set({ cursor: null });
      return;
    }
    const at = indexOf(order, cursor);
    const start = at !== -1 ? at : delta > 0 ? -1 : order.length;
    const next = order[Math.max(0, Math.min(order.length - 1, start + delta))].number;
    set({ cursor: next });
    if (openTask !== null) {
      void get().open(next);
    }
  },

  async open(number) {
    const listed = get().visibleRows().some((r) => r.number === number);
    const shown = get().detail?.number;
    set({
      openTask: number,
      refusal: null,
      ...(get().notice?.task === number ? {} : { notice: null }),
      cursor: listed ? number : get().cursor,
      focus: "task",
      ...(shown === number ? {} : { detail: null }),
      ...taskErrorCleared(get()),
    });
    try {
      const detail = await api.getTask(number);
      const current = get().openTask;
      if (current === number) set({ detail });
    } catch (e) {
      const current = get().openTask;
      if (current === number) set(failure(`T${number} couldn't be opened`, messageOf(e), number));
    }
  },

  select(number) {
    const { marks, openTask } = get();
    if (marks.includes(number)) return;
    set({ marks: [], markMode: false, cursor: number, focus: "board" });
    if (openTask !== null && openTask !== number) void get().open(number);
  },

  close() {
    set({ openTask: null, detail: null, refusal: null, notice: null, focus: "board", ...taskErrorCleared(get()) });
  },

  async run(cmd, change, label) {
    const before = { rows: get().rows, detail: get().detail };
    const stepsBefore = before.detail?.number === cmd.number ? before.detail.steps : null;
    set({ ...applyOptimistic(before.rows, before.detail, cmd), refusal: null, notice: null, ...taskErrorCleared(get()) });
    let outcome: StatusOutcome;
    try {
      outcome = await execute(cmd);
    } catch (e) {
      const refused = kindOf(e) === "refused";
      set({
        ...before,
        ...failure(`${label} couldn't be completed`, writeFailureText(e), cmd.number),
        refusal: refused ? { code: (e as { code: string }).code, cmd, label } : null,
      });
      await get().refresh();
      return false;
    }
    set({ searchIndex: withoutEntries(get().searchIndex, [cmd.number]) });
    const written = await stepsAfterAdd(change, cmd);
    if (finishesOpenTask(cmd, get().openTask)) get().close();
    await get().refresh();
    record(set, get, label, withOutcome(recordStepId(change, cmd, stepsBefore, written), outcome));
    set({ notice: noticeOf([{ number: cmd.number, note: outcome.note }]) });
    return true;
  },

  async runBulk(cmds, changes, label) {
    let { rows, detail } = get();
    for (const cmd of cmds) {
      ({ rows, detail } = applyOptimistic(rows, detail, cmd));
    }
    set({ rows, detail, notice: null });
    const setChange = hasFeature(get().tsk, "sets") ? setChangeOf(cmds) : null;
    if (setChange !== null) return writeSet(set, get, cmds.map((c) => c.number), setChange, changes, label);
    const outcomes = new Map<number, StatusOutcome>();
    const result = await runSequential(
      cmds.map((_, i) => i),
      async (i) => {
        outcomes.set(i, await execute(cmds[i]));
      },
    );
    const done = result.ok.flatMap((i) => withOutcome(changes[i], outcomes.get(i) ?? NOTHING_ELSE));
    set({ searchIndex: withoutEntries(get().searchIndex, result.ok.map((i) => cmds[i].number)) });
    if (done.length > 0) record(set, get, label, done);
    if (result.ok.some((i) => finishesOpenTask(cmds[i], get().openTask))) get().close();
    set({ notice: noticeOf(result.ok.map((i) => ({ number: cmds[i].number, note: outcomes.get(i)?.note ?? null }))) });
    const failed = result.failed.length > 0;
    if (failed) {
      const lines = result.failed.map((f) => `T${cmds[f.number].number}: ${writeFailureText(f.error)}`);
      set(failure(`${label} couldn't be completed for every task`, lines.join("\n")));
    }
    await get().refresh();
    return !failed;
  },

  async undoLast() {
    if (undoing) return;
    const stack = get().undo;
    const { irreversible } = get();
    if (irreversible !== null) {
      set({ irreversible: null, ...failure("Undo isn't available", `Can't undo ${irreversible}`) });
      return;
    }
    const entry = stack[stack.length - 1];
    if (!entry) return;
    undoing = true;
    try {
      set({ undo: stack.slice(0, -1), notice: null });
      for (let i = entry.changes.length - 1; i >= 0; i--) {
        const change = entry.changes[i];
        try {
          await reverse(change);
        } catch (e) {
          const left = e instanceof PartialUndo ? e.left : change;
          const changes = [...entry.changes.slice(0, i), ...(left === null ? [] : [left])];
          const reason = e instanceof PartialUndo ? e.reason : e;
          set({
            undo: changes.length === 0 ? get().undo : [...get().undo, { label: entry.label, changes }],
            ...failure(
              `${entry.label} couldn't be undone`,
              change.kind === "project" ? writeFailureText(reason) : `T${change.number}: ${writeFailureText(reason)}`,
              change.number,
            ),
          });
          break;
        }
      }
      await get().refresh();
    } finally {
      undoing = false;
    }
  },

  async capture(input) {
    try {
      const { number, left } = await api.capture(input);
      set({ irreversible: "capture", searchIndex: new Map(), pendingCursor: number });
      await get().refresh();
      if (left !== null) set({ notice: { task: number, text: `Added, but not in full: ${left.split("\n").join("; ")}` } });
      return number;
    } catch (e) {
      set(failure("The task couldn't be captured", messageOf(e)));
      return null;
    }
  },

  setQuery(query) {
    const { rows, searchIndex, marks } = get();
    const shown = boardOrder({ ...get(), query }, filterRows(rows, query, searchIndex));
    set({ query, cursor: null, marks: marksIn(marks, shown) });
    const searching = query.trim();
    if (searching !== "") void get().ensureSearchIndex();
  },

  ensureSearchIndex() {
    indexing = indexing.then(() => fillIndex(set, get));
    return indexing;
  },

  visibleRows() {
    const { rows, query, searchIndex } = get();
    return filterRows(rows, query, searchIndex);
  },

  toggleMark(number) {
    const { marks } = get();
    set({ marks: marks.includes(number) ? marks.filter((n) => n !== number) : [...marks, number] });
  },

  setMarkMode(on) {
    set(on ? { markMode: true } : { markMode: false, marks: [] });
  },

  markStep(delta) {
    const { cursor, marks } = get();
    const order = boardOrder(get(), get().visibleRows());
    if (order.length === 0) return;
    const at = indexOf(order, cursor);
    const from = at !== -1 ? at : delta > 0 ? 0 : order.length - 1;
    const to = Math.max(0, Math.min(order.length - 1, from + delta));
    const added = [order[from].number, order[to].number].filter((n) => !marks.includes(n));
    set({ marks: [...marks, ...new Set(added)], markMode: true, cursor: order[to].number });
  },

  clearMarks() {
    set({ marks: [], markMode: false });
  },

  toggleFold(key) {
    const { folded, cursor, marks, query } = get();
    if (query.trim() !== "") return;
    const before = boardOrder(get(), get().visibleRows());
    const next = folded.includes(key) ? folded.filter((k) => k !== key) : [...folded, key];
    storeFolded(next);
    const after = boardOrder({ ...get(), folded: next }, get().visibleRows());
    set({ folded: next, cursor: keepCursor(cursor, before, after), marks: marksIn(marks, after) });
  },

  foldCursorGroup() {
    const { cursor, options, allRows, archivedOpen, query } = get();
    if (cursor === null || query.trim() !== "") return false;
    const board = buildBoard(get().visibleRows(), openNumbersOf(allRows, archivedOpen), options.group);
    for (const section of SECTIONS) {
      const row = board[section].find((r) => r.number === cursor);
      const key = row ? foldKeyOf(row, options.group, section) : null;
      if (key === null || get().folded.includes(key)) continue;
      get().toggleFold(key);
      return true;
    }
    return false;
  },

  unfoldAll() {
    storeFolded([]);
    set({ folded: [] });
  },

  async recheckTsk() {
    set({ tsk: null, tskError: null });
    await api.relocateTsk().catch((e: string) => set(failure("tsk couldn't be located", messageOf(e))));
    await get().init();
  },

  applySettings(settings) {
    const pathChanged = settings.tskPath !== get().settings.tskPath;
    set({ settings, settingsLoaded: true });
    return pathChanged;
  },

  saveSettings(settings) {
    const base = get().settings;
    return queueSave(set, get, (current) => changedOnto(base, settings, current));
  },

  async renameProject(path, name) {
    const trimmed = name.trim();
    const problem = trimmed === "" ? null : titleProblem(trimmed);
    if (problem !== null) return problem;
    await namesMoved;
    try {
      await api.setProjectTitle(path, trimmed === "" ? null : trimmed);
    } catch (e) {
      return messageOf(e);
    }
    const before = get().error;
    // A name tskdeck still keeps for the project gives way to the title tsk has now.
    const kept = get().settings.projectNames;
    if (path in kept) await queueSave(set, get, (current) => withoutNames(current, [path]));
    await get().refresh();
    // The dialog clears the store's failure when it closes, so a failure after the title was set stays in it.
    const after = get().error;
    if (after !== null && after !== before) {
      set({ error: null, errorTitle: null, errorTask: null });
      return after;
    }
    return null;
  },
}));
