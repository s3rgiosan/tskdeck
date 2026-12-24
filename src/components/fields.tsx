import { useId } from "react";
import type { AfterLink, TaskRow } from "../api/types";
import { PullDown, usePullDownChoice } from "./PullDown";
import { SymbolIcon } from "./SymbolIcon";

interface FieldProps {
  label: string;
  /** The saved value; null shows an empty field. */
  value: string | null;
  /** Receives the new value on Return or when the field loses focus; an empty string clears it. */
  onCommit: (value: string) => void;
  /** The name of the button that clears the field. */
  clearLabel: string;
  inputRef?: React.Ref<HTMLInputElement>;
}

/** An input that saves on Return or blur, goes back to the saved value on Escape, and has a clear button. */
function SavingInput(props: FieldProps & Pick<React.ComponentProps<"input">, "type" | "list" | "placeholder">) {
  const { label, value, onCommit, clearLabel, inputRef, ...input } = props;
  const saved = value ?? "";

  /** Leaves a half-typed date alone, which reads as an empty value. */
  function commit(field: HTMLInputElement) {
    const next = field.value.trim();
    if (field.validity.badInput) field.value = saved;
    else if (next !== saved) onCommit(next);
  }

  return (
    <span className="saving-field">
      <input
        {...input}
        key={saved}
        ref={inputRef}
        aria-label={label}
        className={value === null ? undefined : "has-clear"}
        defaultValue={saved}
        onBlur={(e) => commit(e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit(e.currentTarget);
          else if (e.key === "Escape") {
            e.stopPropagation();
            e.currentTarget.value = saved;
            e.currentTarget.blur();
          }
        }}
      />
      {value !== null && (
        <button
          type="button"
          className="field-clear"
          aria-label={clearLabel}
          // The field keeps the focus, so text typed before the click is dropped and never saved.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onCommit("")}
        >
          <SymbolIcon name="xmark-circle-fill" />
        </button>
      )}
    </span>
  );
}

/** A saving text field that suggests `options`. */
export function ComboField(props: FieldProps & { options: string[]; placeholder?: string }) {
  const { options, ...field } = props;
  const listId = useId();
  return (
    <>
      <SavingInput {...field} list={listId} />
      <datalist id={listId}>
        {options.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
    </>
  );
}

/** Marks an empty date input as empty. Without it, WebKit shows the parts of today's date there. */
export function DateFrame(props: { empty: boolean; children: React.ReactNode }) {
  return <span className={props.empty ? "date-field is-empty" : "date-field"}>{props.children}</span>;
}

/** A saving field for a day. */
export function DateField(props: FieldProps) {
  return (
    <DateFrame empty={props.value === null}>
      <SavingInput {...props} type="date" />
    </DateFrame>
  );
}

/**
 * The tasks a task runs after, as chips that remove them, and a pull-down that adds one of `choices`.
 * `prefix` starts the ids of the menu items and is unique to this picker.
 */
export function DependencyPicker(props: {
  links: AfterLink[];
  choices: TaskRow[];
  prefix: `pane-${string}-`;
  onAdd: (number: number) => void;
  onRemove: (number: number) => void;
}) {
  const { links, choices, prefix, onAdd, onRemove } = props;
  const open = choices.filter((r) => !links.some((l) => l.task === r.number));

  usePullDownChoice((id) => {
    if (!id.startsWith(prefix)) return;
    const number = Number(id.slice(prefix.length));
    if (open.some((r) => r.number === number)) onAdd(number);
  });

  return (
    <div role="group" aria-label="Runs after" className="runs-after">
      {links.map((link) => (
        <button
          key={link.task}
          type="button"
          className={link.done ? "chip is-done" : "chip"}
          aria-label={`Remove T${link.task}`}
          onClick={() => onRemove(link.task)}
        >
          T{link.task} <SymbolIcon name="xmark" />
        </button>
      ))}
      <PullDown
        label={links.length === 0 ? "Add Runs After" : "Add Dependency…"}
        text={links.length === 0 ? "Add…" : undefined}
        symbol="plus-small"
        items={open.map((r) => ({ id: `${prefix}${r.number}`, title: `T${r.number} ${r.title}` }))}
      />
    </div>
  );
}

/** The distinct values of a field on the listed tasks. */
export function valuesOf(rows: TaskRow[], field: "assignee" | "thread" | "base"): string[] {
  return [...new Set(rows.map((r) => r[field]).filter((v): v is string => v !== null))];
}

/** Why tsk can't take `name` as a thread, or null. */
export function threadProblem(name: string): string | null {
  return name === "" || /^[\p{L}\p{N}.-]+$/u.test(name)
    ? null
    : "A thread name takes only letters, numbers, hyphens and dots.";
}
