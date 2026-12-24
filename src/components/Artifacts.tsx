import { useRef, useState } from "react";
import { api, askToOpen, errorMessage } from "../api/client";
import type { Artifact, TaskDetail } from "../api/types";
import { failure, useDeck } from "../state/store";
import { lines } from "./lines";
import { SymbolIcon } from "./SymbolIcon";

/** The artifacts listed in `text`, one per line, that the task does not have. */
export function newTargets(task: TaskDetail, text: string): string[] {
  const had = task.artifacts?.map((a) => a.target) ?? [];
  return lines(text).filter((target) => !had.includes(target));
}

function isLink(target: string): boolean {
  return /^https?:\/\//i.test(target);
}

/** The links and files attached to a task. A file opens only after a question, because it can be a program. */
export function Artifacts(props: { task: TaskDetail }) {
  const { task } = props;
  const run = useDeck((s) => s.run);
  const [target, setTarget] = useState("");
  const [label, setLabel] = useState("");
  const adding = useRef(false);
  const artifacts = task.artifacts ?? [];

  async function open(artifact: Artifact) {
    try {
      const allowed =
        isLink(artifact.target) ||
        (await askToOpen(
          "Open this file?",
          `${artifact.by} attached ${artifact.target}. A file can run programs on your computer. Open it only if you trust it.`,
        ));
      if (allowed) await api.openArtifact(task.number, artifact.target);
    } catch (e) {
      useDeck.setState(failure("The artifact couldn't be opened", errorMessage(e as string), task.number));
    }
  }

  async function add() {
    const op = { kind: "add" as const, target: target.trim(), label: label.trim() || null };
    if (op.target === "" || adding.current) return;
    const before = artifacts.find((a) => a.target === op.target) ?? null;
    const unchanged = before !== null && (op.label === null || op.label === before.label);
    adding.current = true;
    const written = unchanged || (await run(
      { kind: "artifact", number: task.number, op },
      { kind: "artifact", number: task.number, op, before },
      "Add Artifact",
    ));
    adding.current = false;
    if (!written) return;
    setTarget("");
    setLabel("");
  }

  function remove(artifact: Artifact) {
    const op = { kind: "remove" as const, target: artifact.target };
    void run(
      { kind: "artifact", number: task.number, op },
      { kind: "artifact", number: task.number, op, before: artifact },
      "Remove Artifact",
    );
  }

  /** Return in either field adds the artifact; Escape leaves the field. */
  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") void add();
    else if (e.key === "Escape") {
      e.stopPropagation();
      e.currentTarget.blur();
    }
  }

  return (
    <section className="artifacts" aria-label="Artifacts">
      <h3 className="pane-section-title">Artifacts</h3>
      <ul>
        {artifacts.map((a) => (
          <li key={a.target}>
            <span className="artifact-text">
              <button type="button" className="link-button" title={a.target} onClick={() => void open(a)}>
                {a.label ?? a.target}
              </button>
              <span className="artifact-meta" title={a.target}>
                Added by {a.by}
                {a.label !== null && ` · ${a.target}`}
              </span>
            </span>
            <button
              type="button"
              className="icon-button step-remove"
              aria-label={`Remove artifact ${a.label ?? a.target}`}
              onClick={() => remove(a)}
            >
              <SymbolIcon name="xmark" />
            </button>
          </li>
        ))}
      </ul>
      <input
        aria-label="New artifact"
        placeholder="Add a web link or a full file path"
        value={target}
        onChange={(e) => setTarget(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {target.trim() !== "" && (
        <input
          aria-label="Artifact label"
          placeholder="Label (optional)"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onKeyDown={onKeyDown}
        />
      )}
    </section>
  );
}
