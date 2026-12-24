import { useId, useMemo, useState } from "react";
import type { CaptureInput, Scope } from "../api/types";
import { scopeTitle, sidebarModel } from "../board/sidebar";
import { useDeck } from "../state/store";
import { useProjectNames } from "../state/projectNames";
import { DateFrame, DependencyPicker, threadProblem, valuesOf } from "./fields";
import { Modal } from "./Modal";

/** Where a task captured from `scope` lands: a project scope names the project, a thread scope the thread, an assignee scope the assignee; the rest is the desk. */
export function captureTarget(scope: Scope): Required<Pick<CaptureInput, "project" | "thread" | "assignee">> {
  const target = { project: null, thread: null, assignee: null };
  switch (scope.kind) {
    case "project":
      return { ...target, project: scope.path };
    case "thread":
      return { ...target, thread: scope.name };
    case "assignee":
      return { ...target, assignee: scope.name };
    default:
      return target;
  }
}

/** Where the task lands, in words: the project or the desk, then the thread and the assignee it has. */
function describeTarget(place: string, thread: string, assignee: string): string {
  return [place, ...(thread ? [`${thread} thread`] : []), ...(assignee ? [`assigned to ${assignee}`] : [])].join(", ");
}

export function CaptureDialog(props: { onClose: () => void }) {
  const { onClose } = props;
  const scope = useDeck((s) => s.scope);
  const capture = useDeck((s) => s.capture);
  const allRows = useDeck((s) => s.allRows);
  const listedRows = useDeck((s) => s.listedRows);
  // The listed rows are included so a project with no live rows gets its name on the done or archived shelf.
  const shownRows = useMemo(() => [...allRows, ...listedRows], [allRows, listedRows]);
  const projectNames = useProjectNames(shownRows);
  const projectLabel = useMemo(
    () => scopeTitle(scope, sidebarModel(allRows, projectNames), projectNames),
    [scope, allRows, projectNames],
  );
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const target = useMemo(() => captureTarget(scope), [scope]);
  const [thread, setThread] = useState(target.thread ?? "");
  const [assignee, setAssignee] = useState(target.assignee ?? "");
  const [due, setDue] = useState("");
  const [steps, setSteps] = useState("");
  const [after, setAfter] = useState<number[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const listId = useId();
  const problem = threadProblem(thread.trim());

  async function submit() {
    const trimmed = title.trim();
    if (trimmed === "" || busy || problem !== null) return;
    setBusy(true);
    const trimmedNotes = notes.trim();
    const number = await capture({
      title: trimmed,
      notes: trimmedNotes === "" ? null : trimmedNotes,
      project: target.project,
      thread: thread.trim() || null,
      assignee: assignee.trim() || null,
      due: due || null,
      steps: steps.split("\n").map((l) => l.trim()).filter((l) => l !== ""),
      after,
      ready,
    });
    setBusy(false);
    if (number !== null) onClose();
  }

  return (
    <Modal title="New Task" onClose={onClose}>
      <form
        className="sheet-form"
        aria-label="New Task"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="form-grid is-compact">
          <span className="form-label">Into</span>
          <span className="form-value">{describeTarget(target.project === null ? "Desk" : projectLabel, thread.trim(), assignee.trim())}</span>
          <label className="form-label" htmlFor="capture-title">
            Title
          </label>
          <input id="capture-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          <label className="form-label" htmlFor="capture-notes">
            Notes
          </label>
          <textarea id="capture-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        <details className="more-options">
          <summary>More Options</summary>
          <div className="form-grid is-compact">
            <label className="form-label" htmlFor="capture-thread">
              Thread
            </label>
            <input
              id="capture-thread"
              list={`${listId}-threads`}
              value={thread}
              aria-invalid={problem !== null}
              aria-describedby={problem === null ? undefined : `${listId}-problem`}
              onChange={(e) => setThread(e.target.value)}
            />
            {problem !== null && (
              <p id={`${listId}-problem`} role="alert" className="flow-error form-note">
                {problem}
              </p>
            )}
            <label className="form-label" htmlFor="capture-assignee">
              Assignee
            </label>
            <input
              id="capture-assignee"
              list={`${listId}-assignees`}
              value={assignee}
              onChange={(e) => setAssignee(e.target.value)}
            />
            <label className="form-label" htmlFor="capture-due">
              Due
            </label>
            <DateFrame empty={due === ""}>
              <input id="capture-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
            </DateFrame>
            <span className="form-label">Runs after</span>
            <DependencyPicker
              links={after.map((task) => ({ task, done: false }))}
              choices={allRows}
              prefix="pane-capture-after-"
              onAdd={(n) => setAfter([...after, n])}
              onRemove={(n) => setAfter(after.filter((a) => a !== n))}
            />
            <label className="form-label" htmlFor="capture-steps">
              Steps
            </label>
            <textarea
              id="capture-steps"
              rows={2}
              placeholder="One per line"
              value={steps}
              onChange={(e) => setSteps(e.target.value)}
            />
            <label className="form-note form-check">
              <input type="checkbox" checked={ready} onChange={(e) => setReady(e.target.checked)} />
              Mark as ready
            </label>
          </div>
          <datalist id={`${listId}-threads`}>
            {valuesOf(allRows, "thread").map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
          <datalist id={`${listId}-assignees`}>
            {[...new Set(["me", ...valuesOf(allRows, "assignee")])].map((a) => (
              <option key={a} value={a} />
            ))}
          </datalist>
        </details>
        <div className="sheet-actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={busy || title.trim() === "" || problem !== null}>
            Capture
          </button>
        </div>
      </form>
    </Modal>
  );
}
