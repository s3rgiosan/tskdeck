---
name: tsk-parity
description: Use when a new tsk version is released, or when asked to check tsk updates, compare tsk features with tskdeck, review tskdeck's tsk compatibility or minimum version, or decide what tskdeck should update, add or remove for a tsk release.
---

# tsk parity

Compare a tsk release with tskdeck and report what to update, add and remove. The result is an assessment: change no app code unless asked.

A passing contract test and an unchanged JSON shape do not prove parity. Bugs hide where tskdeck repeats tsk's rules in its own code, where it ignores output with exit 0, and on the minimum version.

## 1. Set the range

- **To:** the version asked for, else the latest from `gh release list -R smarzban/tsk`.
- **From:** the newest report in `docs/tsk-parity/` (ignored by Git, so absent from a fresh clone or worktree), else the version pinned in `.github/workflows/ci.yml`.
- **Minimum:** `MIN_TSK` in `src-tauri/src/tsk/version.rs`.

Read the previous report's Add table too. Its open items carry over.

## 2. Collect the evidence

Run both comparisons in one tool call, each with its own output folder:

```sh
bash .claude/skills/tsk-parity/scripts/tsk-delta.sh <from> <to> <scratch>/delta &
bash .claude/skills/tsk-parity/scripts/tsk-delta.sh <minimum> <to> <scratch>/delta-min &
wait
```

The script downloads and verifies the releases and runs them on throwaway stores. In each output folder:

- `changelog.md`: the releases in the range. Read all of it.
- `help.diff`, `shape.diff`: commands and JSON keys that changed.
- `old-on-new-store.txt`: what an older tsk does with a store that the new one saved. It is the store format risk for a machine with two tsk installs.
- `contract-<version>.txt`: tskdeck's contract test. A `FAILED` line in the script's output (exit 10) means that one failed; `contract_project_titles` fails before 0.14.0, which has no titles. Any other non-zero exit is a failed download or build.
- `docs/`, `source/`: tsk's documentation and code at the new version. `changelog-latest.md` has `## Unreleased`.

Use `<scratch>/delta/<version>/bin/tsk` for every experiment, on a new store each time: `export TSK_STATE_DIR=$(mktemp -d)`, and unset `HERDR_ENV`, `REX_BLOCK`, `REX_SESSION` and `TSK_AGENT`. Never upgrade the installed tsk or point a newer one at the real store: an older version cannot open the store afterwards.

To test replies, send-back and a gone agent without Herdr, use a stub:

```sh
bash .claude/skills/tsk-parity/scripts/fake-dispatch.sh <scratch>/delta/<version>/bin/tsk <new dir>
source <new dir>/env   # T1 is in review on @bot; $FAKE_LOG shows what the agent received
```

## 3. Compare behaviour

Work through every row. Each one compares a tsk rule with the tskdeck code that repeats or depends on it. Rust paths are under `src-tauri/src/`; the `.md` files are in `<scratch>/delta/docs/`.

| Check | tskdeck | tsk |
|---|---|---|
| Every command and flag tskdeck sends exists on the minimum version, or has a version gate | `tsk/args.rs`, `tsk/version.rs` | help files of both versions |
| New JSON fields and values are parsed or knowingly ignored | `tsk/model.rs`, `src/api/types.ts` | `shape.diff` |
| Every activity kind has a sentence | `src/board/activity.ts` | the `kind` row in `cli.md` |
| Sections match, including waits on done, deleted and archived tasks | `src/board/sections.ts` | `tsk list --all --needs-you` and `--in-motion` |
| Answer and send-back deliver all that tsk delivers | `src/board/flows.ts` | Send back in `dispatch.md`, Blocked in `task-page.md`; `fake-dispatch.sh`. Try an agent, a person, nobody, a gone agent |
| Exit 0 output that says something did not happen reaches the user | `commands.rs` (`.map(drop)`) | `no launch:`, `not sent:`. An app opened from the Finder is always outside Herdr and Rex |
| Undo is offered exactly when the change can be reversed | `src/board/undo.ts` | `board.md`. Try a done that starts waiting tasks, a done prerequisite, a checked step, a start that launched nothing |
| Emptying a field in a form clears it in tsk | `BlockCard.tsx`, `ReviewCard.tsx`, `status_args` | an omitted flag against `--flag=` |
| Group headings are right when a section joins several statuses | `src/components/Board.tsx` | `tsk list --all --group thread --json` |
| Each action works on every row that offers it, such as Restore on a task of an archived project | `src/components/` | run the command, then list again |
| Group, sort and filter choices match | `src/board/choices.ts`, `menu.rs` | `tsk help list` |
| New default keys are free or adopted | `src/keys/keymap.ts` | `keys.md` |
| Long commands fit the time limit | `RUN_TIMEOUT` in `tsk/runner.rs` | `_TIMEOUT` constants in `source/` |
| README, the CI version pin and the contract test are current | `README.md`, `ci.yml`, `tests/contract.rs` | |

Then go through each page in `docs/` and mark every user-facing feature, not only the new ones: in tskdeck, partly, missing, or only in the terminal board. `tsk help <command>` decides whether the CLI has it. tskdeck can offer only what the CLI has.

## 4. Confirm and log

Reproduce each suspected bug with a downloaded binary, and find the tskdeck line that causes it. Then add one task per bug with `tsk add -p tskdeck`, using the installed tsk. Check `tsk list -p tskdeck --json` first for an existing task. State in the notes what was not seen in the running app. Suspected bugs, missing features and upkeep such as the CI pin go in the report only. Pure modules such as `sections.ts` can be run directly; the app itself is not needed.

## 5. Report

Write `docs/tsk-parity/<to>.md` (the folder is ignored by Git) with these sections, in this order:

1. **Verdict:** whether the current tskdeck works with the new tsk, the store format risk, and the range reviewed.
2. **Update:** what, why, where (file), task number.
3. **Add:** each feature marked partly or missing, with the tsk version that has it, tskdeck today, and priority.
4. **Remove:** dead code, and what goes when the minimum version rises. Write "Nothing" when nothing does.
5. **Not for tskdeck:** feature and reason.
6. **Blocked by tsk:** what only the terminal board can do.
7. **Not verified:** suspected bugs too.

Each claim needs a source you opened or ran. In chat, give the verdict, the bugs with task numbers, the top additions and the decisions that need the owner, with a link to the report.

## When implementing later

A feature from a newer tsk needs its own version constant and a flag on `TskInfo`, as `PROJECT_TITLES_TSK` and `projectTitles` do. Add the command to `tests/contract.rs`, the fields to `src/dev/mockTauri.ts`, and move the version pin in `ci.yml`.
