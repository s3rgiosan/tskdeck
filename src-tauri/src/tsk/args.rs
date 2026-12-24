//! Pure builders that turn typed inputs into `tsk` argv.
//!
//! Every option value uses the `--flag=value` form so values that start with
//! `-` stay values. Positional free text follows `--` after all flags.

use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Scope {
    Desk,
    All,
    Project { path: String },
    Thread { name: String },
    Assignee { name: String },
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Shelf {
    Live,
    Done,
    Archived,
    Deleted,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Group {
    None,
    Project,
    Thread,
    Assignee,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Sort {
    Recent,
    Project,
    Thread,
    Title,
    Assignee,
    Due,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ListOptions {
    pub shelf: Shelf,
    pub group: Group,
    pub sort: Sort,
}

/// `project: None` captures to the desk. `due` is a day such as `2030-01-02`.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CaptureInput {
    pub title: String,
    pub notes: Option<String>,
    pub project: Option<String>,
    pub thread: Option<String>,
    pub assignee: Option<String>,
    #[serde(default)]
    pub due: Option<String>,
    #[serde(default)]
    pub steps: Vec<String>,
    #[serde(default)]
    pub after: Vec<u64>,
    /// The task starts as ready; otherwise it starts as open.
    #[serde(default)]
    pub ready: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum StatusChange {
    Open,
    Ready,
    Start {
        dispatch: bool,
        again: bool,
        force: bool,
    },
    Done {
        clean: bool,
    },
    Blocked {
        why: Option<String>,
        needs: Option<String>,
        options: Vec<String>,
        on: Option<String>,
        #[serde(default)]
        artifacts: Vec<String>,
    },
    Review {
        done: Option<String>,
        checks: Vec<String>,
        next: Option<String>,
        on: Option<String>,
        #[serde(default)]
        artifacts: Vec<String>,
    },
}

/// An empty `notes`, `thread`, `due` or `base` clears that field, `unassign` clears the
/// assignee and `after: Some(vec![])` clears the task links. `unassign` is a separate flag
/// because serde cannot tell a missing `assignee` from `null`.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EditInput {
    pub title: Option<String>,
    pub notes: Option<String>,
    pub assignee: Option<String>,
    #[serde(default)]
    pub unassign: bool,
    pub after: Option<Vec<u64>>,
    pub on: Option<String>,
    #[serde(default)]
    pub thread: Option<String>,
    #[serde(default)]
    pub due: Option<String>,
    #[serde(default)]
    pub base: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Place {
    Before { id: String },
    After { id: String },
    First,
    Last,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum StepOp {
    Add { text: String, place: Option<Place> },
    Toggle { id: String },
    Rename { id: String, text: String },
    Move { id: String, place: Place },
    Remove { id: String },
}

pub fn list_args(scope: &Scope, options: &ListOptions) -> Vec<String> {
    let mut args = vec!["list".to_string()];
    match scope {
        Scope::Desk => args.push("--desk".into()),
        Scope::All => args.push("--all".into()),
        Scope::Project { path } => args.push(format!("--project={path}")),
        Scope::Thread { name } => {
            args.push("--all".into());
            args.push(format!("--thread={name}"));
        }
        Scope::Assignee { name } => {
            args.push("--all".into());
            args.push(format!("--assignee={name}"));
        }
    }
    match options.shelf {
        Shelf::Live => {}
        Shelf::Done => args.push("--done".into()),
        Shelf::Archived => args.push("--archived".into()),
        Shelf::Deleted => args.push("--deleted".into()),
    }
    // tsk refuses --group and --sort on the done and archived shelves.
    if options.shelf == Shelf::Live {
        // tsk accepts a project group or sort only together with --all.
        let spans_projects = !matches!(scope, Scope::Desk | Scope::Project { .. });
        push_group_and_sort(&mut args, options, spans_projects);
    }
    args.push("--json".into());
    args
}

fn push_group_and_sort(args: &mut Vec<String>, options: &ListOptions, spans_projects: bool) {
    match options.group {
        Group::None => {}
        Group::Project if !spans_projects => {}
        Group::Project => args.push("--group=project".into()),
        Group::Thread => args.push("--group=thread".into()),
        Group::Assignee => args.push("--group=assignee".into()),
    }
    match options.sort {
        Sort::Recent => {}
        Sort::Project if !spans_projects => {}
        Sort::Project => args.push("--sort=project".into()),
        Sort::Thread => args.push("--sort=thread".into()),
        Sort::Title => args.push("--sort=title".into()),
        Sort::Assignee => args.push("--sort=assignee".into()),
        Sort::Due => args.push("--sort=due".into()),
    }
}

pub fn task_args(number: u64) -> Vec<String> {
    vec!["list".into(), task(number), "--json".into()]
}

/// Creates the task. `at_once` also passes the steps, the task links and the status, which
/// `tsk add` accepts from `ADD_IN_FULL_TSK`; without it `add_rest_args` sets them.
pub fn add_args(input: &CaptureInput, at_once: bool) -> Vec<String> {
    let mut args = vec!["add".to_string(), format!("--title={}", input.title)];
    if let Some(notes) = &input.notes {
        args.push(format!("--notes={notes}"));
    }
    match &input.project {
        Some(path) => args.push(format!("--project={path}")),
        None => args.push("--desk".into()),
    }
    if let Some(thread) = &input.thread {
        args.push(format!("--thread={thread}"));
    }
    if let Some(assignee) = &input.assignee {
        args.push(format!("--assignee={assignee}"));
    }
    push_opt(&mut args, "due", &input.due);
    if at_once {
        for step in &input.steps {
            args.push(format!("--step={step}"));
        }
        for n in &input.after {
            args.push(format!("--after={}", task(*n)));
        }
        if input.ready {
            args.push("--status=ready".into());
        }
    }
    args.push("--json".into());
    args
}

/// The commands that give task `number` the steps, the task links and the status of `input`.
pub fn add_rest_args(number: u64, input: &CaptureInput) -> Vec<Vec<String>> {
    let mut commands: Vec<Vec<String>> = input
        .steps
        .iter()
        .map(|text| {
            let text = text.clone();
            steps_args(number, &StepOp::Add { text, place: None })
        })
        .collect();
    if !input.after.is_empty() {
        let after = Some(input.after.clone());
        commands.push(edit_args(
            number,
            &EditInput {
                after,
                ..EditInput::default()
            },
        ));
    }
    if input.ready {
        commands.push(status_args(number, &StatusChange::Ready));
    }
    commands
}

pub fn status_args(number: u64, change: &StatusChange) -> Vec<String> {
    let mut args = vec!["status".to_string(), task(number)];
    match change {
        StatusChange::Open => args.push("open".into()),
        StatusChange::Ready => args.push("ready".into()),
        StatusChange::Start {
            dispatch,
            again,
            force,
        } => {
            args.push("started".into());
            if *again {
                args.push("--again".into());
            } else if !*dispatch {
                args.push("--no-dispatch".into());
            }
            if *force {
                args.push("--force".into());
            }
        }
        StatusChange::Done { clean } => {
            args.push("done".into());
            if *clean {
                args.push("--clean".into());
            }
        }
        StatusChange::Blocked {
            why,
            needs,
            options,
            on,
            artifacts,
        } => {
            args.push("blocked".into());
            push_opt(&mut args, "why", why);
            push_opt(&mut args, "needs", needs);
            for option in options {
                args.push(format!("--option={option}"));
            }
            push_opt(&mut args, "on", on);
            push_artifacts(&mut args, artifacts);
        }
        StatusChange::Review {
            done,
            checks,
            next,
            on,
            artifacts,
        } => {
            args.push("review".into());
            push_opt(&mut args, "done", done);
            for check in checks {
                args.push(format!("--check={check}"));
            }
            push_opt(&mut args, "next", next);
            push_opt(&mut args, "on", on);
            push_artifacts(&mut args, artifacts);
        }
    }
    args
}

pub fn edit_args(number: u64, input: &EditInput) -> Vec<String> {
    let mut args = vec!["edit".to_string(), task(number)];
    push_opt(&mut args, "title", &input.title);
    push_opt(&mut args, "notes", &input.notes);
    if input.unassign {
        args.push("--unassign".into());
    } else {
        push_opt(&mut args, "assignee", &input.assignee);
    }
    if let Some(after) = &input.after {
        if after.is_empty() {
            args.push("--clear-after".into());
        }
        for n in after {
            args.push(format!("--after={}", task(*n)));
        }
    }
    push_opt(&mut args, "on", &input.on);
    push_or_clear(&mut args, "thread", &input.thread);
    push_or_clear(&mut args, "due", &input.due);
    push_or_clear(&mut args, "base", &input.base);
    args
}

fn push_artifacts(args: &mut Vec<String>, artifacts: &[String]) {
    for artifact in artifacts {
        args.push(format!("--artifact={artifact}"));
    }
}

/// `--name=value`, or `--clear-name` for an empty value.
fn push_or_clear(args: &mut Vec<String>, name: &str, value: &Option<String>) {
    match value.as_deref() {
        None => {}
        Some("") => args.push(format!("--clear-{name}")),
        Some(value) => args.push(format!("--{name}={value}")),
    }
}

/// One change that `tsk` writes to a set of tasks in one save.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SetChange {
    Status { change: StatusChange },
    Edit { input: EditInput },
    Archive { archived: bool },
}

/// The command for `change` with every task of `numbers` in the place of its one task.
pub fn set_args(numbers: &[u64], change: &SetChange) -> Vec<String> {
    let mut args = match change {
        SetChange::Status { change } => status_args(0, change),
        SetChange::Edit { input } => edit_args(0, input),
        SetChange::Archive { archived } => archive_args(0, *archived),
    };
    args.splice(1..2, numbers.iter().map(|n| task(*n)));
    args
}

/// Removes the worktree of a dispatched task.
pub fn clean_args(number: u64) -> Vec<String> {
    vec!["clean".into(), task(number)]
}

/// Puts a deleted task back on the board.
pub fn undelete_args(number: u64) -> Vec<String> {
    vec!["trash".into(), "restore".into(), task(number)]
}

pub fn artifact_add_args(number: u64, target: &str, label: Option<&str>) -> Vec<String> {
    let mut args = vec!["artifacts".into(), task(number), "add".into()];
    if let Some(label) = label {
        args.push(format!("--label={label}"));
    }
    args.push(target.to_string());
    args
}

/// Removes the artifact at position `n`, from 1.
pub fn artifact_remove_args(number: u64, n: usize) -> Vec<String> {
    vec![
        "artifacts".into(),
        task(number),
        "remove".into(),
        n.to_string(),
    ]
}

pub fn steps_args(number: u64, op: &StepOp) -> Vec<String> {
    let mut args = vec!["steps".to_string(), task(number)];
    match op {
        StepOp::Add { text, place } => {
            args.push("add".into());
            if let Some(place) = place {
                args.push(place_flag(place));
            }
            args.push("--".into());
            args.push(text.clone());
        }
        StepOp::Toggle { id } => {
            args.push("toggle".into());
            args.push(id.clone());
        }
        StepOp::Rename { id, text } => {
            args.push("rename".into());
            args.push(id.clone());
            args.push("--".into());
            args.push(text.clone());
        }
        StepOp::Move { id, place } => {
            args.push("move".into());
            args.push(id.clone());
            args.push(place_flag(place));
        }
        StepOp::Remove { id } => {
            args.push("remove".into());
            args.push(id.clone());
        }
    }
    args
}

pub fn reply_args(number: u64, text: &str) -> Vec<String> {
    vec!["reply".into(), task(number), "--".into(), text.to_string()]
}

/// A state `tsk checks set` accepts.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum CheckMark {
    Open,
    Passed,
    Failed,
}

/// Sets check `n` (from 1, in `tsk list --json` order) of the open review round.
pub fn checks_args(number: u64, n: u64, mark: CheckMark) -> Vec<String> {
    let state = match mark {
        CheckMark::Open => "open",
        CheckMark::Passed => "passed",
        CheckMark::Failed => "failed",
    };
    vec![
        "checks".into(),
        task(number),
        "set".into(),
        n.to_string(),
        state.into(),
    ]
}

pub fn archive_args(number: u64, archived: bool) -> Vec<String> {
    let command = if archived { "archive" } else { "unarchive" };
    vec![command.into(), task(number)]
}

/// Sets the title of the project at `path`, or removes it when `title` is `None`.
pub fn project_title_args(path: &str, title: Option<&str>) -> Vec<String> {
    let mut args = vec!["project".to_string(), "title".into(), path.to_string()];
    match title {
        Some(title) => args.push(title.to_string()),
        None => args.push("--clear".into()),
    }
    args
}

/// Archives the project at `path` with its tasks, or brings it back.
pub fn project_archive_args(path: &str, archived: bool) -> Vec<String> {
    let action = if archived { "archive" } else { "unarchive" };
    vec!["project".into(), action.into(), path.to_string()]
}

fn task(number: u64) -> String {
    format!("T{number}")
}

fn push_opt(args: &mut Vec<String>, flag: &str, value: &Option<String>) {
    if let Some(value) = value {
        args.push(format!("--{flag}={value}"));
    }
}

fn place_flag(place: &Place) -> String {
    match place {
        Place::Before { id } => format!("--before={id}"),
        Place::After { id } => format!("--after={id}"),
        Place::First => "--first".into(),
        Place::Last => "--last".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    fn live() -> ListOptions {
        ListOptions {
            shelf: Shelf::Live,
            group: Group::None,
            sort: Sort::Recent,
        }
    }

    #[test]
    fn desk_scope() {
        assert_eq!(
            list_args(&Scope::Desk, &live()),
            s(&["list", "--desk", "--json"])
        );
    }

    #[test]
    fn project_scope_passes_full_path() {
        assert_eq!(
            list_args(
                &Scope::Project {
                    path: "/home/test/client/site".into()
                },
                &live()
            ),
            s(&["list", "--project=/home/test/client/site", "--json"])
        );
    }

    #[test]
    fn thread_scope_spans_all() {
        assert_eq!(
            list_args(
                &Scope::Thread {
                    name: "release".into()
                },
                &live()
            ),
            s(&["list", "--all", "--thread=release", "--json"])
        );
    }

    #[test]
    fn assignee_scope_spans_all() {
        assert_eq!(
            list_args(&Scope::Assignee { name: "me".into() }, &live()),
            s(&["list", "--all", "--assignee=me", "--json"])
        );
    }

    #[test]
    fn done_shelf_with_group_and_sort() {
        let o = ListOptions {
            shelf: Shelf::Done,
            group: Group::Thread,
            sort: Sort::Title,
        };
        assert_eq!(
            list_args(&Scope::All, &o),
            s(&["list", "--all", "--done", "--json"])
        );
    }

    #[test]
    fn project_group_and_sort_need_the_all_scope() {
        let o = ListOptions {
            shelf: Shelf::Live,
            group: Group::Project,
            sort: Sort::Project,
        };
        assert_eq!(
            list_args(&Scope::Desk, &o),
            s(&["list", "--desk", "--json"])
        );
        assert_eq!(
            list_args(
                &Scope::Project {
                    path: "/home/test/site".into()
                },
                &o
            ),
            s(&["list", "--project=/home/test/site", "--json"])
        );
        assert_eq!(
            list_args(&Scope::All, &o),
            s(&[
                "list",
                "--all",
                "--group=project",
                "--sort=project",
                "--json"
            ])
        );
        assert_eq!(
            list_args(
                &Scope::Thread {
                    name: "auth".into()
                },
                &o
            ),
            s(&[
                "list",
                "--all",
                "--thread=auth",
                "--group=project",
                "--sort=project",
                "--json"
            ])
        );
    }

    #[test]
    fn other_group_and_sort_stay_on_a_single_project_scope() {
        let o = ListOptions {
            shelf: Shelf::Live,
            group: Group::Thread,
            sort: Sort::Title,
        };
        assert_eq!(
            list_args(&Scope::Desk, &o),
            s(&["list", "--desk", "--group=thread", "--sort=title", "--json"])
        );
    }

    #[test]
    fn archived_shelf_drops_group_and_sort() {
        let o = ListOptions {
            shelf: Shelf::Archived,
            group: Group::Project,
            sort: Sort::Assignee,
        };
        assert_eq!(
            list_args(&Scope::Desk, &o),
            s(&["list", "--desk", "--archived", "--json"])
        );
    }

    #[test]
    fn task_detail() {
        assert_eq!(task_args(12), s(&["list", "T12", "--json"]));
    }

    #[test]
    fn add_with_all_fields() {
        let c = CaptureInput {
            title: "Fix it".into(),
            notes: Some("details".into()),
            project: Some("/home/test/site".into()),
            thread: Some("auth".into()),
            assignee: Some("me".into()),
            ..Default::default()
        };
        assert_eq!(
            add_args(&c, false),
            s(&[
                "add",
                "--title=Fix it",
                "--notes=details",
                "--project=/home/test/site",
                "--thread=auth",
                "--assignee=me",
                "--json"
            ])
        );
    }

    #[test]
    fn dash_values_use_equals_form() {
        let c = CaptureInput {
            title: "-5 degrees".into(),
            notes: None,
            project: None,
            thread: None,
            assignee: None,
            ..Default::default()
        };
        assert_eq!(
            add_args(&c, false),
            s(&["add", "--title=-5 degrees", "--desk", "--json"])
        );
    }

    #[test]
    fn dash_positional_text_follows_double_dash() {
        assert_eq!(
            steps_args(
                3,
                &StepOp::Add {
                    text: "--force".into(),
                    place: Some(Place::First)
                }
            ),
            s(&["steps", "T3", "add", "--first", "--", "--force"])
        );
        assert_eq!(reply_args(3, "-1"), s(&["reply", "T3", "--", "-1"]));
    }

    #[test]
    fn step_ops() {
        assert_eq!(
            steps_args(3, &StepOp::Toggle { id: "a3".into() }),
            s(&["steps", "T3", "toggle", "a3"])
        );
        assert_eq!(
            steps_args(
                3,
                &StepOp::Rename {
                    id: "a3".into(),
                    text: "New".into()
                }
            ),
            s(&["steps", "T3", "rename", "a3", "--", "New"])
        );
        assert_eq!(
            steps_args(
                3,
                &StepOp::Move {
                    id: "a3".into(),
                    place: Place::Before { id: "b1".into() }
                }
            ),
            s(&["steps", "T3", "move", "a3", "--before=b1"])
        );
        assert_eq!(
            steps_args(
                3,
                &StepOp::Add {
                    text: "Do".into(),
                    place: None
                }
            ),
            s(&["steps", "T3", "add", "--", "Do"])
        );
        assert_eq!(
            steps_args(3, &StepOp::Remove { id: "a3".into() }),
            s(&["steps", "T3", "remove", "a3"])
        );
    }

    #[test]
    fn start_without_dispatch() {
        assert_eq!(
            status_args(
                4,
                &StatusChange::Start {
                    dispatch: false,
                    again: false,
                    force: false
                }
            ),
            s(&["status", "T4", "started", "--no-dispatch"])
        );
    }

    #[test]
    fn start_again_with_force() {
        assert_eq!(
            status_args(
                4,
                &StatusChange::Start {
                    dispatch: true,
                    again: true,
                    force: true
                }
            ),
            s(&["status", "T4", "started", "--again", "--force"])
        );
    }

    #[test]
    fn done_clean() {
        assert_eq!(
            status_args(4, &StatusChange::Done { clean: true }),
            s(&["status", "T4", "done", "--clean"])
        );
    }

    #[test]
    fn blocked_card() {
        let c = StatusChange::Blocked {
            why: Some("which db?".into()),
            needs: None,
            options: vec!["postgres".into(), "sqlite".into()],
            on: None,
            artifacts: vec![],
        };
        assert_eq!(
            status_args(5, &c),
            s(&[
                "status",
                "T5",
                "blocked",
                "--why=which db?",
                "--option=postgres",
                "--option=sqlite"
            ])
        );
    }

    #[test]
    fn review_card() {
        let c = StatusChange::Review {
            done: Some("built".into()),
            checks: vec!["a".into(), "b".into()],
            next: Some("ship".into()),
            on: Some("T9".into()),
            artifacts: vec![],
        };
        assert_eq!(
            status_args(5, &c),
            s(&[
                "status",
                "T5",
                "review",
                "--done=built",
                "--check=a",
                "--check=b",
                "--next=ship",
                "--on=T9"
            ])
        );
    }

    #[test]
    fn edit_unassign_and_clear_after() {
        let e = EditInput {
            title: None,
            notes: Some(String::new()),
            assignee: None,
            unassign: true,
            after: Some(vec![]),
            on: None,
            ..Default::default()
        };
        assert_eq!(
            edit_args(6, &e),
            s(&["edit", "T6", "--notes=", "--unassign", "--clear-after"])
        );
    }

    #[test]
    fn edit_after_list() {
        let e = EditInput {
            title: Some("New".into()),
            notes: None,
            assignee: Some("me".into()),
            unassign: false,
            after: Some(vec![2, 8]),
            on: None,
            ..Default::default()
        };
        assert_eq!(
            edit_args(6, &e),
            s(&[
                "edit",
                "T6",
                "--title=New",
                "--assignee=me",
                "--after=T2",
                "--after=T8"
            ])
        );
    }

    #[test]
    fn check_marks() {
        assert_eq!(
            checks_args(5, 2, CheckMark::Passed),
            s(&["checks", "T5", "set", "2", "passed"])
        );
        assert_eq!(
            checks_args(5, 1, CheckMark::Failed),
            s(&["checks", "T5", "set", "1", "failed"])
        );
        assert_eq!(
            checks_args(5, 3, CheckMark::Open),
            s(&["checks", "T5", "set", "3", "open"])
        );
    }

    #[test]
    fn check_mark_uses_plain_strings() {
        let mark: CheckMark = serde_json::from_str(r#""failed""#).unwrap();
        assert_eq!(mark, CheckMark::Failed);
        assert!(serde_json::from_str::<CheckMark>(r#""unknown""#).is_err());
    }

    #[test]
    fn archive_and_restore() {
        assert_eq!(archive_args(7, true), s(&["archive", "T7"]));
        assert_eq!(archive_args(7, false), s(&["unarchive", "T7"]));
    }

    #[test]
    fn project_unarchive() {
        assert_eq!(
            project_archive_args("/home/test/a", false),
            s(&["project", "unarchive", "/home/test/a"])
        );
    }

    #[test]
    fn emptied_card_fields_are_cleared() {
        let c = StatusChange::Blocked {
            why: Some(String::new()),
            needs: Some(String::new()),
            options: vec![String::new()],
            on: None,
            artifacts: vec![],
        };
        assert_eq!(
            status_args(5, &c),
            s(&["status", "T5", "blocked", "--why=", "--needs=", "--option="])
        );
    }

    #[test]
    fn project_title_sets_and_clears() {
        assert_eq!(
            project_title_args("/home/test/a", Some("Site A")),
            s(&["project", "title", "/home/test/a", "Site A"])
        );
        assert_eq!(
            project_title_args("/home/test/a", None),
            s(&["project", "title", "/home/test/a", "--clear"])
        );
    }

    #[test]
    fn list_options_use_plain_strings() {
        let o: ListOptions = serde_json::from_value(
            serde_json::json!({"shelf":"live","group":"none","sort":"recent"}),
        )
        .unwrap();
        assert_eq!(o, live());
        let archived = ListOptions {
            shelf: Shelf::Archived,
            ..live()
        };
        let v = serde_json::to_value(&archived).unwrap();
        assert_eq!(v["shelf"], "archived");
    }

    #[test]
    fn serde_shapes() {
        let scope: Scope = serde_json::from_str(r#"{"kind":"project","path":"/x"}"#).unwrap();
        assert_eq!(scope, Scope::Project { path: "/x".into() });
        let e: EditInput = serde_json::from_str(
            r#"{"title":null,"notes":null,"assignee":null,"after":null,"on":null}"#,
        )
        .unwrap();
        assert!(!e.unassign);
    }

    #[test]
    fn a_capture_in_full() {
        let input = CaptureInput {
            title: "t".into(),
            due: Some("2030-01-02".into()),
            steps: vec!["-a".into()],
            after: vec![4],
            ready: true,
            ..Default::default()
        };
        assert_eq!(
            add_args(&input, true),
            [
                "add",
                "--title=t",
                "--desk",
                "--due=2030-01-02",
                "--step=-a",
                "--after=T4",
                "--status=ready",
                "--json"
            ]
        );
        assert_eq!(
            add_args(&input, false),
            ["add", "--title=t", "--desk", "--due=2030-01-02", "--json"]
        );
        assert_eq!(
            add_rest_args(9, &input),
            [
                vec!["steps", "T9", "add", "--", "-a"],
                vec!["edit", "T9", "--after=T4"],
                vec!["status", "T9", "ready"]
            ]
        );
    }

    #[test]
    fn an_empty_field_is_cleared() {
        let set = EditInput {
            thread: Some("a".into()),
            due: Some(String::new()),
            base: Some(String::new()),
            ..Default::default()
        };
        assert_eq!(
            edit_args(1, &set),
            ["edit", "T1", "--thread=a", "--clear-due", "--clear-base"]
        );
    }

    #[test]
    fn a_set_names_every_task() {
        let ready = SetChange::Status {
            change: StatusChange::Ready,
        };
        assert_eq!(set_args(&[1, 2], &ready), ["status", "T1", "T2", "ready"]);
        let archive = SetChange::Archive { archived: true };
        assert_eq!(set_args(&[1, 2], &archive), ["archive", "T1", "T2"]);
    }
}
