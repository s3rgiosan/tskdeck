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
    /// Whether tsk removed the worktree of the task's agent.
    pub cleaned: bool,
}

/// Reads the text `tsk status` prints. A line for each task repeats its status and its title;
/// each other line reports a launch, a delivery or the tasks a completion started. In the text
/// for a set, a launch or delivery line is about the task on the line before it.
pub fn parse_status_outcome(stdout: &str) -> StatusOutcome {
    let mut outcome = StatusOutcome::default();
    let is_set = stdout.lines().filter(|l| l.starts_with("status T")).count() > 1;
    let mut task = "";
    let mut notes: Vec<String> = Vec::new();
    let about = |task: &str, text: String| {
        if is_set {
            format!("{task}: {text}")
        } else {
            text
        }
    };
    for (i, line) in stdout.lines().enumerate() {
        if let Some(rest) = line.strip_prefix("status ")
            && (i == 0 || line.starts_with("status T"))
        {
            task = rest.split(' ').next().unwrap_or_default();
        } else if line.starts_with("dispatched T") {
            outcome.launched = true;
        } else if i == 0 {
            continue;
        } else if let Some(reason) = line.strip_prefix("no launch: ") {
            notes.push(about(task, format!("no agent launched: {reason}")));
        } else if let Some(delivery) = line
            .strip_prefix("started · ")
            .or_else(|| line.strip_prefix("ready · "))
        {
            if !delivery.contains(" sent to @") {
                notes.push(about(task, delivery.to_string()));
            }
        } else {
            if UNFINISHED_RELEASES.iter().any(|text| line.contains(text)) {
                notes.push(line.to_string());
            }
            outcome.released.extend(parse_released(line));
        }
    }
    outcome.note = (!notes.is_empty()).then(|| notes.join(". "));
    outcome
}

/// What tsk says of a task that a completion released, when its start or its launch was not completed.
const UNFINISHED_RELEASES: [&str; 8] = [
    "no launch: ",
    " gone, not relaunched",
    " back to ready: ",
    " stays ready: ",
    " waits: ",
    " not launched: ",
    " is started but no agent launched",
    " is running but its record did not save",
];

/// The started tasks in a line such as `T2 started · T3 dispatched to @bot · T1 done`. A part such as
/// `@bot is running but its record did not save` is about the task before it.
fn parse_released(line: &str) -> Vec<Released> {
    let mut released: Vec<Released> = Vec::new();
    for part in line.split(" · ") {
        if part.starts_with('@') && part.contains(" is running but ") {
            if let Some(last) = released.last_mut() {
                last.launched = true;
            }
            continue;
        }
        let Some((task, rest)) = part.split_once(' ') else {
            continue;
        };
        let Some(number) = task.strip_prefix('T').and_then(|n| n.parse().ok()) else {
            continue;
        };
        let launched = rest.starts_with("dispatched to @");
        if launched || rest == "started" || rest.starts_with("is started but no agent launched") {
            released.push(Released { number, launched });
        }
    }
    released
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

    #[test]
    fn a_released_task_that_could_not_launch_is_reported() {
        for line in [
            "T5 back to ready: unknown-base: no branch x · T1 done",
            "T5 stays ready: a reason · T1 done",
        ] {
            let outcome = parse_status_outcome(&format!("status T1 done a\n{line}\n"));
            assert_eq!(outcome.note.as_deref(), Some(line));
            assert_eq!(outcome.released, []);
        }
    }

    #[test]
    fn a_released_task_left_started_without_an_agent_is_reported() {
        let line =
            "T5 is started but no agent launched; couldn't save it back to ready: full · T1 done";
        let outcome = parse_status_outcome(&format!("status T1 done a\n{line}\n"));
        assert_eq!(outcome.note.as_deref(), Some(line));
        assert_eq!(
            outcome.released,
            [Released {
                number: 5,
                launched: false
            }]
        );
    }

    #[test]
    fn an_agent_whose_record_did_not_save_counts_as_launched() {
        let line = "T4 started · T5 started · @bot is running but its record did not save · worktree /tmp/w · T1 done";
        let outcome = parse_status_outcome(&format!("status T1 done a\n{line}\n"));
        assert_eq!(outcome.note.as_deref(), Some(line));
        let launched: Vec<_> = outcome
            .released
            .iter()
            .map(|r| (r.number, r.launched))
            .collect();
        assert_eq!(launched, [(4, false), (5, true)]);
    }

    #[test]
    fn a_set_reports_each_task_that_missed_a_launch_or_a_delivery() {
        let outcome = parse_status_outcome(
            "status T1 started a\nstarted · reply not sent: outside Herdr or Rex\n\
             status T2 started b\nno launch: outside Herdr or Rex\nstatus T3 started c\n",
        );
        assert_eq!(
            outcome.note.as_deref(),
            Some(
                "T1: reply not sent: outside Herdr or Rex. \
                 T2: no agent launched: outside Herdr or Rex"
            )
        );
    }
}
