//! Runs the real `tsk` against a throwaway store to pin the JSON shapes and
//! argument forms tskdeck depends on. Run with `-- --ignored`.

use std::ffi::OsString;
use std::path::Path;

use tskdeck_lib::tsk::args::*;
use tskdeck_lib::tsk::locate::{default_candidates, locate};
use tskdeck_lib::tsk::model::*;
use tskdeck_lib::tsk::outcome::parse_status_outcome;
use tskdeck_lib::tsk::runner::{Tsk, TskError};
use tskdeck_lib::tsk::version::installed_version;
use tskdeck_lib::tsk::write;

fn tsk_for(store: &Path) -> Tsk {
    let home = dirs::home_dir();
    let candidates = default_candidates(home.as_deref(), None);
    let path = std::env::var_os("PATH");
    let bin = locate(None, path.as_deref(), &candidates).expect("tsk is installed");
    Tsk {
        bin,
        env: vec![(
            OsString::from("TSK_STATE_DIR"),
            store.as_os_str().to_owned(),
        )],
    }
}

fn capture(title: &str) -> CaptureInput {
    CaptureInput {
        title: title.into(),
        ..Default::default()
    }
}

fn live() -> ListOptions {
    ListOptions {
        shelf: Shelf::Live,
        group: Group::None,
        sort: Sort::Recent,
    }
}

fn detail(tsk: &Tsk, number: u64) -> TaskDetail {
    // `tsk list T<n> --json` wraps the single task in an array.
    let mut details: Vec<TaskDetail> = tsk.json(&task_args(number)).expect("task detail parses");
    assert_eq!(details.len(), 1);
    details.remove(0)
}

#[test]
#[ignore]
fn contract_with_real_tsk() {
    let store = tempfile::tempdir().unwrap();
    let tsk = tsk_for(store.path());

    // 1. add with a dash-leading title
    let added: AddResult = tsk.json(&add_args(&capture("-5 degrees"), false)).unwrap();
    assert_eq!(added.outcome, "created");
    let n = added.number;
    assert_eq!(detail(&tsk, n).row.title, "-5 degrees");

    // 2. dash-leading step text
    tsk.run(&steps_args(
        n,
        &StepOp::Add {
            text: "--force".into(),
            place: None,
        },
    ))
    .unwrap();
    assert!(detail(&tsk, n).steps.iter().any(|s| s.text == "--force"));

    // 3. start, then block with a dash-leading option
    tsk.run(&status_args(
        n,
        &StatusChange::Start {
            dispatch: false,
            again: false,
            force: false,
        },
    ))
    .unwrap();
    tsk.run(&status_args(
        n,
        &StatusChange::Blocked {
            why: Some("which db?".into()),
            needs: None,
            options: vec!["postgres".into(), "-sqlite".into()],
            on: None,
            artifacts: vec![],
        },
    ))
    .unwrap();
    let block = detail(&tsk, n).row.block.expect("block present");
    assert_eq!(block.options, vec!["postgres", "-sqlite"]);
    assert_eq!(block.on, "you");

    // 4. list carries the block
    let rows: Vec<TaskRow> = tsk.json(&list_args(&Scope::All, &live())).unwrap();
    let row = rows.iter().find(|r| r.number == n).expect("row listed");
    assert!(row.block.is_some());

    // 5. reply, then ready: the answered block moves to past_blocks
    tsk.run(&reply_args(n, "-1")).unwrap();
    tsk.run(&status_args(n, &StatusChange::Ready)).unwrap();
    let d = detail(&tsk, n);
    assert_eq!(d.past_blocks[0].replies[0].text, "-1");

    // 6. review with checks
    tsk.run(&status_args(
        n,
        &StatusChange::Review {
            done: Some("done".into()),
            checks: vec!["a".into(), "b".into()],
            next: None,
            on: None,
            artifacts: vec![],
        },
    ))
    .unwrap();
    let review = detail(&tsk, n).row.review.expect("review present");
    assert_eq!(review.round, 1);
    assert_eq!(review.checks.len(), 2);
    assert!(review.checks.iter().all(|c| c.state == CheckState::Open));

    // 7. retarget the review at another task
    let second: AddResult = tsk.json(&add_args(&capture("second task"), false)).unwrap();
    tsk.run(&edit_args(
        n,
        &EditInput {
            title: None,
            notes: None,
            assignee: None,
            unassign: false,
            after: None,
            on: Some(format!("T{}", second.number)),
            ..Default::default()
        },
    ))
    .unwrap();
    let review = detail(&tsk, n).row.review.expect("review present");
    assert_eq!(review.on, format!("other:T{}", second.number));

    // Reviews store `on` as the given text (`other:...`); blocks resolve a task
    // to `task:<n>`.
    tsk.run(&status_args(
        second.number,
        &StatusChange::Blocked {
            why: Some("waiting on first".into()),
            needs: None,
            options: vec![],
            on: Some(format!("T{n}")),
            artifacts: vec![],
        },
    ))
    .unwrap();
    let block = detail(&tsk, second.number)
        .row
        .block
        .expect("block present");
    assert_eq!(block.on, format!("task:{n}"));

    // 8. archive
    tsk.run(&archive_args(n, true)).unwrap();
    let archived: Vec<TaskRow> = tsk
        .json(&list_args(
            &Scope::All,
            &ListOptions {
                shelf: Shelf::Archived,
                group: Group::None,
                sort: Sort::Recent,
            },
        ))
        .unwrap();
    let row = archived
        .iter()
        .find(|r| r.number == n)
        .expect("archived row");
    assert!(row.archived.is_some());
}

fn step_ids(tsk: &Tsk, number: u64) -> Vec<String> {
    detail(tsk, number)
        .steps
        .iter()
        .map(|s| s.short_id.clone())
        .collect()
}

#[test]
#[ignore]
fn contract_steps_edit_status_and_scopes() {
    let store = tempfile::tempdir().unwrap();
    let project = tempfile::tempdir().unwrap();
    let project_path = project.path().to_string_lossy().into_owned();
    let tsk = tsk_for(store.path());

    let added: AddResult = tsk
        .json(&add_args(
            &CaptureInput {
                title: "scoped".into(),
                notes: None,
                project: Some(project_path.clone()),
                thread: Some("auth".into()),
                assignee: Some("zed".into()),
                ..Default::default()
            },
            false,
        ))
        .unwrap();
    let n = added.number;

    // steps: add three, then toggle, rename, move and remove by short id
    for text in ["one", "two", "three"] {
        let add = StepOp::Add {
            text: text.into(),
            place: None,
        };
        tsk.run(&steps_args(n, &add)).unwrap();
    }
    let ids = step_ids(&tsk, n);
    assert_eq!(ids.len(), 3);

    tsk.run(&steps_args(n, &StepOp::Toggle { id: ids[0].clone() }))
        .unwrap();
    assert!(detail(&tsk, n).steps[0].done);

    let rename = StepOp::Rename {
        id: ids[1].clone(),
        text: "--renamed".into(),
    };
    tsk.run(&steps_args(n, &rename)).unwrap();
    assert_eq!(detail(&tsk, n).steps[1].text, "--renamed");

    let to_front = StepOp::Move {
        id: ids[2].clone(),
        place: Place::First,
    };
    tsk.run(&steps_args(n, &to_front)).unwrap();
    assert_eq!(detail(&tsk, n).steps[0].short_id, ids[2]);

    let after = StepOp::Move {
        id: ids[2].clone(),
        place: Place::After { id: ids[1].clone() },
    };
    tsk.run(&steps_args(n, &after)).unwrap();
    let order = step_ids(&tsk, n);
    assert_eq!(order, vec![ids[0].clone(), ids[1].clone(), ids[2].clone()]);

    tsk.run(&steps_args(n, &StepOp::Remove { id: ids[1].clone() }))
        .unwrap();
    assert_eq!(detail(&tsk, n).steps.len(), 2);

    // edit --after, then --clear-after
    let second: AddResult = tsk.json(&add_args(&capture("second"), false)).unwrap();
    let link = EditInput {
        title: None,
        notes: None,
        assignee: None,
        unassign: false,
        after: Some(vec![second.number]),
        on: None,
        ..Default::default()
    };
    tsk.run(&edit_args(n, &link)).unwrap();
    let linked = detail(&tsk, n).row.after;
    assert_eq!(linked.len(), 1);
    assert_eq!(linked[0].task, second.number);

    let clear = EditInput {
        after: Some(vec![]),
        ..link
    };
    tsk.run(&edit_args(n, &clear)).unwrap();
    assert!(detail(&tsk, n).row.after.is_empty());

    // listing by project, thread and assignee scope
    let scopes = [
        Scope::Project {
            path: project_path.clone(),
        },
        Scope::Thread {
            name: "auth".into(),
        },
        Scope::Assignee { name: "zed".into() },
    ];
    for scope in scopes {
        let rows: Vec<TaskRow> = tsk.json(&list_args(&scope, &live())).unwrap();
        assert_eq!(rows.len(), 1, "{scope:?}");
        assert_eq!(rows[0].number, n);
    }
    let desk: Vec<TaskRow> = tsk.json(&list_args(&Scope::Desk, &live())).unwrap();
    assert_eq!(
        desk.iter().map(|r| r.number).collect::<Vec<_>>(),
        vec![second.number]
    );

    // a project group on a project or desk scope is not sent, so tsk accepts the list
    let grouped = ListOptions {
        shelf: Shelf::Live,
        group: Group::Project,
        sort: Sort::Project,
    };
    for scope in [Scope::Desk, Scope::Project { path: project_path }] {
        tsk.json::<Vec<TaskRow>>(&list_args(&scope, &grouped))
            .unwrap_or_else(|e| panic!("{scope:?}: {e}"));
    }

    // started --again, then done --clean, then archive and unarchive
    let start = StatusChange::Start {
        dispatch: false,
        again: false,
        force: false,
    };
    tsk.run(&status_args(n, &start)).unwrap();
    let again = StatusChange::Start {
        dispatch: false,
        again: true,
        force: false,
    };
    tsk.run(&status_args(n, &again)).unwrap();
    assert_eq!(detail(&tsk, n).row.status, Status::Started);

    tsk.run(&status_args(n, &StatusChange::Done { clean: true }))
        .unwrap();
    assert_eq!(detail(&tsk, n).row.status, Status::Done);

    let on_shelf = |shelf: Shelf| -> Vec<TaskRow> {
        let options = ListOptions {
            shelf,
            group: Group::None,
            sort: Sort::Recent,
        };
        tsk.json(&list_args(&Scope::All, &options)).unwrap()
    };
    tsk.run(&archive_args(n, true)).unwrap();
    let archived = on_shelf(Shelf::Archived);
    assert!(
        archived
            .iter()
            .any(|r| r.number == n && r.archived.is_some())
    );
    tsk.run(&archive_args(n, false)).unwrap();
    assert!(on_shelf(Shelf::Archived).is_empty());
    assert!(on_shelf(Shelf::Done).iter().any(|r| r.number == n));
}

#[test]
#[ignore]
fn contract_project_titles() {
    let store = tempfile::tempdir().unwrap();
    let project = tempfile::tempdir().unwrap();
    let tsk = tsk_for(store.path());
    let added: AddResult = tsk
        .json(&add_args(
            &CaptureInput {
                project: Some(project.path().to_string_lossy().into_owned()),
                ..capture("titled")
            },
            false,
        ))
        .unwrap();
    // tsk stores the project's canonical path; tskdeck names a project by the path on its rows.
    let path = detail(&tsk, added.number).row.project.expect("project row");

    // tsk trims the title and joins inner whitespace
    tsk.run(&project_title_args(&path, Some("  Site   A ")))
        .unwrap();
    assert_eq!(
        detail(&tsk, added.number).row.project_title.as_deref(),
        Some("Site A")
    );
    let rows: Vec<TaskRow> = tsk.json(&list_args(&Scope::All, &live())).unwrap();
    assert_eq!(rows[0].project_title.as_deref(), Some("Site A"));

    // refusals carry a code; a title in use elsewhere is taken whatever its case
    let other = tempfile::tempdir().unwrap();
    let second: AddResult = tsk
        .json(&add_args(
            &CaptureInput {
                project: Some(other.path().to_string_lossy().into_owned()),
                ..capture("other")
            },
            false,
        ))
        .unwrap();
    let other_path = detail(&tsk, second.number)
        .row
        .project
        .expect("project row");
    for (target, title, code) in [
        (&path, "a/b", "invalid-title"),
        (&path, "desk", "invalid-title"),
        (&other_path, "site a", "title-taken"),
    ] {
        match tsk.run(&project_title_args(target, Some(title))) {
            Err(TskError::Refused { code: got, .. }) => assert_eq!(got, code),
            other => panic!("expected {code} for {title}, got {other:?}"),
        }
    }

    // --clear removes the title, and tsk then omits the field
    tsk.run(&project_title_args(&path, None)).unwrap();
    assert_eq!(detail(&tsk, added.number).row.project_title, None);
}

fn start() -> StatusChange {
    StatusChange::Start {
        dispatch: true,
        again: false,
        force: false,
    }
}

#[test]
#[ignore]
fn contract_checks_and_cleared_cards() {
    let store = tempfile::tempdir().unwrap();
    let tsk = tsk_for(store.path());
    let added: AddResult = tsk.json(&add_args(&capture("reviewed"), false)).unwrap();
    let n = added.number;

    let block = |why: &str, options: Vec<String>| StatusChange::Blocked {
        why: Some(why.into()),
        needs: None,
        options,
        on: None,
        artifacts: vec![],
    };
    tsk.run(&status_args(n, &block("why", vec!["a".into()])))
        .unwrap();
    tsk.run(&status_args(n, &block("", vec![String::new()])))
        .unwrap();
    let cleared = detail(&tsk, n).row.block.expect("block present");
    assert_eq!(cleared.why, None);
    assert!(cleared.options.is_empty());

    let review = |done: &str, checks: Vec<String>| StatusChange::Review {
        done: Some(done.into()),
        checks,
        next: None,
        on: None,
        artifacts: vec![],
    };
    tsk.run(&status_args(
        n,
        &review("done", vec!["a".into(), "b".into()]),
    ))
    .unwrap();
    tsk.run(&checks_args(n, 2, CheckMark::Failed)).unwrap();
    let checks = detail(&tsk, n).row.review.expect("review present").checks;
    assert_eq!(checks[0].state, CheckState::Open);
    assert_eq!(checks[1].state, CheckState::Failed);
    tsk.run(&status_args(n, &review("", vec![String::new()])))
        .unwrap();
    let cleared = detail(&tsk, n).row.review.expect("review present");
    assert_eq!(cleared.done, None);
    assert!(cleared.checks.is_empty());
}

#[test]
#[ignore]
fn contract_status_outcomes() {
    let store = tempfile::tempdir().unwrap();
    let project = tempfile::tempdir().unwrap();
    std::fs::write(
        store.path().join("config.toml"),
        "[agent.bot]\ncommand = [\"true\"]\n",
    )
    .unwrap();
    let mut tsk = tsk_for(store.path());
    for host in ["HERDR_ENV", "REX_BLOCK", "REX_SESSION"] {
        tsk.env.push((host.into(), OsString::new()));
    }

    let first: AddResult = tsk.json(&add_args(&capture("first"), false)).unwrap();
    let second: AddResult = tsk.json(&add_args(&capture("second"), false)).unwrap();
    let agents: AddResult = tsk
        .json(&add_args(
            &CaptureInput {
                project: Some(project.path().to_string_lossy().into_owned()),
                assignee: Some("bot".into()),
                ..capture("for an agent")
            },
            false,
        ))
        .unwrap();
    assert_eq!(
        detail(&tsk, agents.number).row.assignee_kind.as_deref(),
        Some("agent")
    );

    // outside Herdr and Rex an agent's task starts without a launch, and tsk says so
    let stdout = tsk.run(&status_args(agents.number, &start())).unwrap();
    let outcome = parse_status_outcome(&stdout);
    assert!(!outcome.launched);
    assert!(outcome.note.expect("a note").contains("no agent launched"));

    // a completion names the ready tasks it starts
    tsk.run(&status_args(second.number, &StatusChange::Ready))
        .unwrap();
    let after = EditInput {
        title: None,
        notes: None,
        assignee: None,
        unassign: false,
        after: Some(vec![first.number]),
        on: None,
        ..Default::default()
    };
    tsk.run(&edit_args(second.number, &after)).unwrap();
    let stdout = tsk
        .run(&status_args(
            first.number,
            &StatusChange::Done { clean: false },
        ))
        .unwrap();
    let released = parse_status_outcome(&stdout).released;
    assert_eq!(released.len(), 1);
    assert_eq!(released[0].number, second.number);
    assert!(!released[0].launched);
}

#[test]
#[ignore]
fn contract_project_unarchive() {
    let store = tempfile::tempdir().unwrap();
    let project = tempfile::tempdir().unwrap();
    let tsk = tsk_for(store.path());
    let added: AddResult = tsk
        .json(&add_args(
            &CaptureInput {
                project: Some(project.path().to_string_lossy().into_owned()),
                ..capture("shelved")
            },
            false,
        ))
        .unwrap();
    let path = detail(&tsk, added.number).row.project.expect("project row");
    tsk.run(&["project".into(), "archive".into(), path.clone()])
        .unwrap();
    let shelf = ListOptions {
        shelf: Shelf::Archived,
        ..live()
    };
    let rows: Vec<TaskRow> = tsk.json(&list_args(&Scope::All, &shelf)).unwrap();
    assert_eq!(rows[0].archived.as_deref(), Some("project archived"));

    tsk.run(&project_archive_args(&path, false)).unwrap();
    let rows: Vec<TaskRow> = tsk.json(&list_args(&Scope::All, &live())).unwrap();
    assert_eq!(rows[0].number, added.number);
}

fn rows(tsk: &Tsk, scope: &Scope, options: &ListOptions) -> Vec<TaskRow> {
    tsk.json(&list_args(scope, options)).unwrap()
}

#[test]
#[ignore]
fn contract_capture_in_full() {
    let store = tempfile::tempdir().unwrap();
    let tsk = tsk_for(store.path());
    let first = write::capture(&tsk, &capture("first")).unwrap().number;
    let full = CaptureInput {
        due: Some("2030-01-02".into()),
        steps: vec!["-one".into(), "two".into()],
        after: vec![first],
        ready: true,
        thread: Some("t".into()),
        ..capture("-full")
    };
    let captured = write::capture(&tsk, &full).unwrap();
    assert_eq!(captured.left, None);
    let d = detail(&tsk, captured.number);
    assert_eq!(d.row.status, Status::Ready);
    assert_eq!(d.row.due.as_deref(), Some("2030-01-02"));
    assert_eq!((d.row.steps_done, d.row.steps_total), (0, 2));
    assert_eq!(d.row.after[0].task, first);
    assert_eq!(d.steps[0].text, "-one");
}

#[test]
#[ignore]
fn contract_edits_thread_due_and_base() {
    let store = tempfile::tempdir().unwrap();
    let project = tempfile::tempdir().unwrap();
    for args in [
        vec!["init", "-q", "-b", "main"],
        vec![
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@example.test",
            "commit",
            "-q",
            "--allow-empty",
            "-m",
            "first",
        ],
    ] {
        let git = std::process::Command::new("git")
            .arg("-C")
            .arg(project.path())
            .args(args)
            .status();
        assert!(git.unwrap().success());
    }
    let tsk = tsk_for(store.path());
    let input = CaptureInput {
        project: Some(project.path().to_string_lossy().into_owned()),
        ..capture("edited")
    };
    let n = write::capture(&tsk, &input).unwrap().number;
    let edit = |thread: &str, due: &str, base: &str| {
        let input = EditInput {
            thread: Some(thread.into()),
            due: Some(due.into()),
            base: Some(base.into()),
            ..Default::default()
        };
        tsk.run(&edit_args(n, &input)).unwrap();
        let row = detail(&tsk, n).row;
        (row.thread, row.due, row.base)
    };
    assert_eq!(
        edit("a.b", "2030-01-02", "main"),
        (
            Some("a.b".into()),
            Some("2030-01-02".into()),
            Some("main".into())
        )
    );
    assert_eq!(edit("", "", ""), (None, None, None));

    let by_due = ListOptions {
        sort: Sort::Due,
        ..live()
    };
    assert_eq!(rows(&tsk, &Scope::All, &by_due).len(), 1);
}

#[test]
#[ignore]
fn contract_deleted_tasks() {
    let store = tempfile::tempdir().unwrap();
    let tsk = tsk_for(store.path());
    let n = write::capture(&tsk, &capture("deleted")).unwrap().number;
    // The CLI deletes no task, so the store file gets the mark that the terminal board writes.
    let file = store.path().join("tsk.json");
    let text = std::fs::read_to_string(&file).unwrap();
    let mut json: serde_json::Value = serde_json::from_str(&text).unwrap();
    json["tasks"][0]["soft_deleted"] = true.into();
    std::fs::write(&file, json.to_string()).unwrap();

    let deleted = ListOptions {
        shelf: Shelf::Deleted,
        ..live()
    };
    assert!(rows(&tsk, &Scope::All, &live()).is_empty());
    assert_eq!(rows(&tsk, &Scope::Desk, &deleted)[0].number, n);
    // tsk lists the task at once, and moves it to the trash with the next save.
    let recent = write::undelete(&tsk, n).unwrap_err().to_string();
    assert!(recent.contains("Ctrl+U"), "{recent}");
    write::capture(&tsk, &capture("another")).unwrap();
    write::undelete(&tsk, n).unwrap();
    let listed = rows(&tsk, &Scope::All, &live());
    assert!(listed.iter().any(|r| r.number == n));
    let live = write::undelete(&tsk, n).unwrap_err().to_string();
    assert!(live.contains("no longer in the trash"), "{live}");
}

/// Before tsk 0.15.0 the task is there without the refused link, and must not be ready.
#[test]
#[ignore]
fn contract_a_refused_link_keeps_the_task_from_ready() {
    let store = tempfile::tempdir().unwrap();
    let tsk = tsk_for(store.path());
    let first = write::capture(&tsk, &capture("first")).unwrap().number;
    tsk.run(&status_args(first, &StatusChange::Done { clean: false }))
        .unwrap();
    let input = CaptureInput {
        steps: vec!["bad\tstep".into()],
        after: vec![first],
        ready: true,
        ..capture("second")
    };
    let captured = write::capture(&tsk, &input);
    if installed_version(&tsk).unwrap() >= (0, 15, 0) {
        assert!(captured.is_err());
        return;
    }
    let captured = captured.unwrap();
    assert_eq!(detail(&tsk, captured.number).row.status, Status::Open);
    let left = captured.left.unwrap();
    assert!(left.contains("bad\tstep"), "{left}");
    assert!(left.contains("not marked as ready"), "{left}");
}

#[test]
#[ignore]
fn contract_archives_a_project() {
    let store = tempfile::tempdir().unwrap();
    let project = tempfile::tempdir().unwrap();
    let tsk = tsk_for(store.path());
    let path = project.path().to_string_lossy().into_owned();
    let input = CaptureInput {
        project: Some(path.clone()),
        ..capture("shelved")
    };
    write::capture(&tsk, &input).unwrap();
    let path = rows(&tsk, &Scope::All, &live())[0].project.clone().unwrap();
    tsk.run(&project_archive_args(&path, true)).unwrap();
    assert!(rows(&tsk, &Scope::All, &live()).is_empty());
    tsk.run(&project_archive_args(&path, false)).unwrap();
    assert_eq!(rows(&tsk, &Scope::All, &live()).len(), 1);
}

#[test]
#[ignore]
fn contract_done_with_nothing_to_clean() {
    let store = tempfile::tempdir().unwrap();
    let tsk = tsk_for(store.path());
    let n = write::capture(&tsk, &capture("done")).unwrap().number;
    let outcome = write::set_status(&tsk, n, &StatusChange::Done { clean: true }).unwrap();
    assert_eq!(outcome.note, None);
    assert!(!outcome.cleaned);
    assert_eq!(detail(&tsk, n).row.status, Status::Done);
}

/// Sets and artifacts need tsk 0.15.0.
#[test]
#[ignore]
fn contract_sets_and_artifacts() {
    let store = tempfile::tempdir().unwrap();
    let tsk = tsk_for(store.path());
    if installed_version(&tsk).unwrap() < (0, 15, 0) {
        eprintln!("skipped: this tsk has no sets and no artifacts");
        return;
    }
    let a = write::capture(&tsk, &capture("a")).unwrap().number;
    let b = write::capture(&tsk, &capture("b · T9 started"))
        .unwrap()
        .number;
    let done = SetChange::Status {
        change: StatusChange::Done { clean: false },
    };
    assert!(tsk.run(&set_args(&[a, 99], &done)).is_err());
    assert_eq!(detail(&tsk, a).row.status, Status::Open);
    let stdout = tsk.run(&set_args(&[a, b], &done)).unwrap();
    assert!(parse_status_outcome(&stdout).released.is_empty());
    assert_eq!(detail(&tsk, b).row.status, Status::Done);
    let assign = SetChange::Edit {
        input: EditInput {
            assignee: Some("me".into()),
            ..Default::default()
        },
    };
    tsk.run(&set_args(&[a, b], &assign)).unwrap();
    assert!(detail(&tsk, b).row.assignee.is_some());
    tsk.run(&set_args(&[a, b], &SetChange::Archive { archived: true }))
        .unwrap();
    let archived = ListOptions {
        shelf: Shelf::Archived,
        ..live()
    };
    assert_eq!(rows(&tsk, &Scope::All, &archived).len(), 2);

    let link = "https://example.test/1";
    tsk.run(&artifact_add_args(a, link, Some("-label")))
        .unwrap();
    tsk.run(&artifact_add_args(a, "/tmp/example.txt", None))
        .unwrap();
    assert_eq!(
        detail(&tsk, a).artifacts[0].label.as_deref(),
        Some("-label")
    );
    assert!(write::add_artifact(&tsk, a, "--help", None).is_err());
    write::require_artifact(&tsk, a, link).unwrap();
    assert!(write::require_artifact(&tsk, a, "/etc/hosts").is_err());
    write::remove_artifact(&tsk, a, link).unwrap();
    assert!(write::remove_artifact(&tsk, a, link).is_err());
    let left: Vec<_> = detail(&tsk, a)
        .artifacts
        .into_iter()
        .map(|x| x.target)
        .collect();
    assert_eq!(left, vec!["/tmp/example.txt"]);

    let block = StatusChange::Blocked {
        why: Some("w".into()),
        needs: None,
        options: vec![],
        on: None,
        artifacts: vec![link.into()],
    };
    tsk.run(&status_args(a, &block)).unwrap();
    assert_eq!(detail(&tsk, a).artifacts.len(), 2);
}

/// The script stands in for another process that removes the first artifact between the read of the
/// positions and the removal.
#[cfg(unix)]
#[test]
#[ignore]
fn contract_a_removal_that_hits_another_artifact_says_so() {
    use std::os::unix::fs::PermissionsExt;

    let store = tempfile::tempdir().unwrap();
    let tsk = tsk_for(store.path());
    if installed_version(&tsk).unwrap() < (0, 15, 0) {
        eprintln!("skipped: this tsk has no artifacts");
        return;
    }
    let n = write::capture(&tsk, &capture("first")).unwrap().number;
    for target in ["/tmp/a", "/tmp/b", "/tmp/c"] {
        write::add_artifact(&tsk, n, target, None).unwrap();
    }
    let script = store.path().join("racing-tsk");
    let real = tsk.bin.display();
    let text = format!(
        "#!/bin/sh\ncase \"$*\" in artifacts*remove*) '{real}' artifacts T{n} remove 1 >/dev/null;; esac\n\
         exec '{real}' \"$@\"\n"
    );
    std::fs::write(&script, text).unwrap();
    std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
    let racing = Tsk {
        bin: script,
        env: tsk.env.clone(),
    };
    let error = write::remove_artifact(&racing, n, "/tmp/b")
        .unwrap_err()
        .to_string();
    assert!(error.contains("/tmp/c"), "{error}");
    write::require_artifact(&tsk, n, "/tmp/b").unwrap();
}
