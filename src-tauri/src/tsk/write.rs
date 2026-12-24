//! Changes that take more than one `tsk` command.

use serde::Serialize;

use super::args::{self, CaptureInput, Group, ListOptions, Scope, Shelf, Sort, StatusChange};
use super::model::{AddResult, TaskDetail, TaskRow};
use super::outcome::{StatusOutcome, parse_status_outcome};
use super::runner::{Tsk, TskError};
use super::version::{ADD_IN_FULL_TSK, installed_version};

/// A captured task. `left` says why `tsk` did not write a part of it.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Captured {
    pub number: u64,
    pub left: Option<String>,
}

/// Creates a task. An older `tsk` takes the steps, the task links and the status in commands of
/// their own, so a refusal there leaves a task without them.
pub fn capture(tsk: &Tsk, input: &CaptureInput) -> Result<Captured, TskError> {
    let rest = !input.steps.is_empty() || !input.after.is_empty() || input.ready;
    let at_once = rest && installed_version(tsk)? >= ADD_IN_FULL_TSK;
    let added: AddResult = tsk.json(&args::add_args(input, at_once))?;
    let number = added.number;
    let left = if rest && !at_once {
        add_rest(tsk, number, input)
    } else {
        Vec::new()
    };
    Ok(Captured {
        number,
        left: (!left.is_empty()).then(|| left.join("\n")),
    })
}

/// Writes what an older `tsk` does not take with the new task, and says what it refused. A task
/// whose links were refused does not become ready, because nothing would hold it back.
fn add_rest(tsk: &Tsk, number: u64, input: &CaptureInput) -> Vec<String> {
    let mut left = Vec::new();
    for text in &input.steps {
        if let Err(e) = tsk.run(&args::add_step_args(number, text)) {
            left.push(format!("step \u{201c}{text}\u{201d}: {}", reason(&e)));
        }
    }
    let mut linked = true;
    if !input.after.is_empty()
        && let Err(e) = tsk.run(&args::add_after_args(number, &input.after))
    {
        linked = false;
        left.push(reason(&e));
    }
    if input.ready && !linked {
        left.push("the task is not marked as ready".into());
    } else if input.ready
        && let Err(e) = tsk.run(&args::status_args(number, &StatusChange::Ready))
    {
        left.push(reason(&e));
    }
    left
}

/// Sets the status. A completion that also cleans up stays done when `tsk` refuses the cleanup, and
/// the outcome's note says why the worktree is still there.
pub fn set_status(
    tsk: &Tsk,
    number: u64,
    change: &StatusChange,
) -> Result<StatusOutcome, TskError> {
    if *change != (StatusChange::Done { clean: true }) {
        let stdout = tsk.run_slow(&args::status_args(number, change))?;
        return Ok(parse_status_outcome(&stdout));
    }
    let done = StatusChange::Done { clean: false };
    let stdout = tsk.run_slow(&args::status_args(number, &done))?;
    let mut outcome = parse_status_outcome(&stdout);
    match tsk.run_slow(&args::clean_args(number)) {
        Ok(stdout) => outcome.cleaned = stdout.starts_with("cleaned T"),
        Err(e) if nothing_to_clean(&e) => {}
        Err(e) => {
            let kept = format!("worktree not cleaned up: {}", reason(&e));
            outcome.note = Some(match outcome.note {
                Some(note) => format!("{note}. {kept}"),
                None => kept,
            });
        }
    }
    Ok(outcome)
}

/// Puts a deleted task back on the board. `tsk` lists a recent delete before it moves to the trash,
/// and restores from the trash only.
pub fn undelete(tsk: &Tsk, number: u64) -> Result<(), TskError> {
    let Err(refused) = tsk.run(&args::undelete_args(number)) else {
        return Ok(());
    };
    let TskError::Refused { code, message } = &refused else {
        return Err(refused);
    };
    if !message.contains("is not in trash") {
        return Err(refused);
    }
    let options = ListOptions {
        shelf: Shelf::Deleted,
        group: Group::None,
        sort: Sort::Recent,
    };
    let deleted: Vec<TaskRow> = tsk.json(&args::list_args(&Scope::All, &options))?;
    let message = if deleted.iter().any(|row| row.number == number) {
        format!(
            "T{number} was deleted a short time ago, and tsk can't restore it from here yet. \
             To bring it back now, undo the delete with Ctrl+U on the tsk board."
        )
    } else {
        format!("T{number} is no longer in the trash.")
    };
    Err(TskError::Refused {
        code: code.clone(),
        message,
    })
}

/// Attaches a link or a file to the task. `tsk` reads a target such as `--help` as an option.
pub fn add_artifact(
    tsk: &Tsk,
    number: u64,
    target: &str,
    label: Option<&str>,
) -> Result<(), TskError> {
    if target.starts_with('-') {
        return Err(TskError::Refused {
            code: "invalid-artifact".into(),
            message: format!("{target} is not a web link or a full file path."),
        });
    }
    tsk.run(&args::artifact_add_args(number, target, label))
        .map(drop)
}

/// The targets of the artifacts on the task, in the order of their positions.
fn artifact_targets(tsk: &Tsk, number: u64) -> Result<Vec<String>, TskError> {
    let details: Vec<TaskDetail> = tsk.json(&args::task_args(number))?;
    let artifacts = details.into_iter().next().map(|d| d.artifacts);
    Ok(artifacts
        .unwrap_or_default()
        .into_iter()
        .map(|a| a.target)
        .collect())
}

fn unknown_artifact(number: u64) -> TskError {
    TskError::Refused {
        code: "unknown-artifact".into(),
        message: format!("T{number} no longer has this artifact"),
    }
}

/// Fails when the task has no artifact with this `target`.
pub fn require_artifact(tsk: &Tsk, number: u64, target: &str) -> Result<(), TskError> {
    if artifact_targets(tsk, number)?.iter().any(|t| t == target) {
        Ok(())
    } else {
        Err(unknown_artifact(number))
    }
}

/// Removes the artifact with this `target`. `tsk` removes by position, so the position comes from a
/// fresh read of the task. Another process can move the positions between the read and the removal;
/// the text `tsk` prints then names another artifact, and the failure says which one is gone.
pub fn remove_artifact(tsk: &Tsk, number: u64, target: &str) -> Result<(), TskError> {
    let position = artifact_targets(tsk, number)?
        .iter()
        .position(|t| t == target)
        .ok_or_else(|| unknown_artifact(number))?;
    let stdout = tsk.run(&args::artifact_remove_args(number, position + 1))?;
    let removed = stdout.trim_end();
    if removed.ends_with(&format!(" {target}")) || require_artifact(tsk, number, target).is_err() {
        return Ok(());
    }
    let prefix = format!("removed {} ", position + 1);
    let other = removed.strip_prefix(&prefix).unwrap_or(removed);
    Err(TskError::Refused {
        code: "artifacts-moved".into(),
        message: format!(
            "The artifacts of T{number} changed at the same time, and tsk removed another one: \
             {other}. Add it again if you need it."
        ),
    })
}

/// Whether `tsk` refused the cleanup because the task has no worktree to remove.
fn nothing_to_clean(e: &TskError) -> bool {
    matches!(e, TskError::Refused { code, .. } if code == "not-dispatched" || code == "already-cleaned")
}

/// The text of a failure without the name of the command.
fn reason(e: &TskError) -> String {
    match e {
        TskError::Refused { message, .. } => message.clone(),
        other => other.to_string(),
    }
}
