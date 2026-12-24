//! What `tsk status` reports besides the new status.

use serde::Serialize;

/// A task that started because the last task it ran after was done.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Released {
    pub number: u64,
    /// Whether tsk launched the task's agent.
    pub launched: bool,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct StatusOutcome {
    /// Whether tsk launched the task's agent.
    pub launched: bool,
    /// What tsk did not do, such as a launch or a delivery, and why.
    pub note: Option<String>,
    pub released: Vec<Released>,
}

/// Reads the text `tsk status` prints. A line for each task repeats its status and its title;
/// each other line reports a launch, a delivery or the tasks a completion started.
pub fn parse_status_outcome(stdout: &str) -> StatusOutcome {
    let mut outcome = StatusOutcome::default();
    if stdout.starts_with("dispatched T") {
        outcome.launched = true;
    }
    for line in stdout.lines().skip(1) {
        if line.starts_with("status T") {
            continue;
        }
        if line.starts_with("dispatched T") {
            outcome.launched = true;
        } else if let Some(reason) = line.strip_prefix("no launch: ") {
            outcome.note = Some(format!("no agent launched: {reason}"));
        } else if let Some(delivery) = line
            .strip_prefix("started · ")
            .or_else(|| line.strip_prefix("ready · "))
        {
            if !delivery.contains(" sent to @") {
                outcome.note = Some(delivery.to_string());
            }
        } else {
            let released = parse_released(line);
            let incomplete = line.contains("no launch: ") || line.contains(" gone, not relaunched");
            if !released.is_empty() && incomplete {
                outcome.note = Some(line.to_string());
            }
            outcome.released.extend(released);
        }
    }
    outcome
}

/// The started tasks in a line such as `T2 started · T3 dispatched to @bot · T1 done`.
fn parse_released(line: &str) -> Vec<Released> {
    line.split(" · ")
        .filter_map(|part| {
            let (task, rest) = part.split_once(' ')?;
            let number = task.strip_prefix('T')?.parse().ok()?;
            match rest {
                "started" => Some(Released {
                    number,
                    launched: false,
                }),
                _ if rest.starts_with("dispatched to @") => Some(Released {
                    number,
                    launched: true,
                }),
                _ => None,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_plain_status_change_reports_nothing() {
        assert_eq!(
            parse_status_outcome("status T1 ready no launch: a title\n"),
            StatusOutcome::default()
        );
    }

    #[test]
    fn a_start_without_a_host_says_why_no_agent_launched() {
        let outcome =
            parse_status_outcome("status T2 started b\nno launch: outside Herdr or Rex\n");
        assert!(!outcome.launched);
        assert_eq!(
            outcome.note.as_deref(),
            Some("no agent launched: outside Herdr or Rex")
        );
    }

    #[test]
    fn a_dispatch_counts_as_launched() {
        let one = parse_status_outcome("dispatched T2 to @bot in /tmp/w\n");
        let two = parse_status_outcome("status T2 started b\ndispatched T2 to @bot in /tmp/w\n");
        assert!(one.launched && two.launched);
        assert_eq!(two.note, None);
    }

    #[test]
    fn only_a_failed_delivery_is_noted() {
        let sent = parse_status_outcome("status T1 started a\nstarted · feedback sent to @bot\n");
        assert_eq!(sent.note, None);
        let kept = parse_status_outcome(
            "status T1 started a\nstarted · could not reach @bot; feedback kept on the task\n",
        );
        assert_eq!(
            kept.note.as_deref(),
            Some("could not reach @bot; feedback kept on the task")
        );
    }

    #[test]
    fn the_titles_of_a_set_are_not_read_as_reports() {
        let outcome = parse_status_outcome(
            "status T1 done a\nstatus T2 done b · T9 started\nT4 started · T2 done\n",
        );
        let released: Vec<_> = outcome.released.iter().map(|r| r.number).collect();
        assert_eq!(released, vec![4]);
    }

    #[test]
    fn a_completion_lists_the_tasks_it_started() {
        let outcome = parse_status_outcome(
            "status T1 done a\nT2 started · T3 dispatched to @bot · T4 started · no launch: outside Herdr or Rex · T1 done\n",
        );
        let released: Vec<_> = outcome
            .released
            .iter()
            .map(|r| (r.number, r.launched))
            .collect();
        assert_eq!(released, vec![(2, false), (3, true), (4, false)]);
        assert!(outcome.note.unwrap().contains("no launch"));
    }
}
