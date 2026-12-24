//! Changes that take more than one `tsk` command.

use serde::Serialize;

use super::args::{self, CaptureInput, StatusChange};
use super::model::{AddResult, TaskDetail};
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
    let mut left = Vec::new();
    if rest && !at_once {
        for command in args::add_rest_args(number, input) {
            if let Err(e) = tsk.run(&command) {
                left.push(reason(&e));
            }
        }
    }
    Ok(Captured {
        number,
        left: (!left.is_empty()).then(|| left.join("\n")),
    })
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
    let cleaned = tsk.run_slow(&args::clean_args(number)).map(drop);
    if let Err(e) = cleaned.or_else(nothing_to_clean) {
        let kept = format!("worktree not cleaned up: {}", reason(&e));
        outcome.note = Some(match outcome.note {
            Some(note) => format!("{note}. {kept}"),
            None => kept,
        });
    }
    Ok(outcome)
}

/// Puts a deleted task back on the board. `tsk` lists a recent delete before it moves to the trash,
/// and restores from the trash only.
pub fn undelete(tsk: &Tsk, number: u64) -> Result<(), TskError> {
    match tsk.run(&args::undelete_args(number)) {
        Err(TskError::Refused { code, message }) if message.contains("is not in trash") => {
            Err(TskError::Refused {
                code,
                message: format!(
                    "T{number} was deleted a short time ago, and tsk can't restore it from here yet. \
                     To bring it back now, undo the delete with Ctrl+U on the tsk board."
                ),
            })
        }
        other => other.map(drop),
    }
}

/// Removes the artifact with this `target`. `tsk` removes by position, so the position comes from a
/// fresh read of the task.
pub fn remove_artifact(tsk: &Tsk, number: u64, target: &str) -> Result<(), TskError> {
    let details: Vec<TaskDetail> = tsk.json(&args::task_args(number))?;
    let position = details
        .first()
        .and_then(|d| d.artifacts.iter().position(|a| a.target == target))
        .ok_or_else(|| TskError::Refused {
            code: "unknown-artifact".into(),
            message: format!("T{number} no longer has this artifact"),
        })?;
    tsk.run(&args::artifact_remove_args(number, position + 1))
        .map(drop)
}

/// Turns the refusal of a task that has no worktree to remove into a success.
fn nothing_to_clean(e: TskError) -> Result<(), TskError> {
    match &e {
        TskError::Refused { code, .. } if code == "not-dispatched" || code == "already-cleaned" => {
            Ok(())
        }
        _ => Err(e),
    }
}

/// The text of a failure without the name of the command.
fn reason(e: &TskError) -> String {
    match e {
        TskError::Refused { message, .. } => message.clone(),
        other => other.to_string(),
    }
}
