# Changelog

All notable changes to tskdeck will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.4.0] - 2026-12-24

### Added

- When tsk starts a task but launches no agent, or can't deliver an answer or feedback to the agent, tskdeck shows the reason in the open task, or at the foot of the board.
- When Mark Done releases another task but tsk can't start that task or launch its agent, tskdeck shows the reason.
- When the agent of an answered or sent-back task is gone, the task pane offers Relaunch and Start Without Agent. Outside Herdr and Rex, where no agent can launch, it offers Start Without Agent only.
- Board rows show how many steps are done, the due day, and one line of what a blocked task or a review says.
- The task pane edits the due day, the thread and the base branch of a task. Editing the thread needs tsk 0.14.1 or later.
- The board can be sorted by due date.
- The task pane lists the artifacts of a task, and opens, adds and removes them. tskdeck asks before it opens a file. The Block and Request Review cards can attach artifacts. Artifacts need tsk 0.15.0 or later.
- Mark Done and Clean Up Worktree, in the task pane's menu, finishes an agent's task and removes its worktree. When tsk can't remove the worktree, tskdeck shows the reason.
- New Task has More Options: a thread, an assignee, a due day, the tasks it runs after, steps, and the ready status.
- A project can be archived from its context menu in the sidebar. Undo brings it back.
- The Done drawer lists deleted tasks and restores them.
- Groups on the board can be folded with a click or with `z`, and `Shift+Z` unfolds all of them. tskdeck remembers the folded groups.
- Archived tasks whose project is archived have a Restore Project button in the Done drawer. Before, Restore did nothing for them.

### Changed

- tskdeck needs tsk 0.14.0 or later. Project names are always the titles that tsk keeps.
- With tsk 0.15.0 or later, a bulk change is saved as one change: every task changes, or none does.
- Send Back is available without text when a check of the review is marked Failed.
- Activity entries for edits, checks, base branches, artifacts, cleanups, deletions and changed replies read as sentences.

### Fixed

- A review sent back tells the running agent which checks failed. Before, the agent got only the typed feedback.
- A task assigned to a person goes to Ready after its block is answered. Before, it went to Started.
- A task blocked on an archived task that isn't done stays in In Motion. Before, it showed in Needs You.
- Undo reverses a start that launched no agent.
- Undo of Mark Done also makes the tasks that it started ready again. It isn't offered when one of them launched its agent.
- Undo of a removed step that was checked brings it back checked.
- Undo isn't offered after a finished dependency is removed, because tsk refuses to add it again.
- Fields emptied in the Block and Request Review cards are cleared in tsk. Before, tsk kept their old values.
- With grouping on, each group shows one time in a section. Before, Needs You could repeat a group's heading.
- Show More shows only when text is hidden. Before, it also showed below empty notes.
- On Windows, the board keeps updating after the tsk store folder is deleted and created again. Before, tskdeck sometimes kept watching the deleted folder.

## [1.3.0] - 2026-12-14

### Added

- Each check of the open review round has a pop-up button in the task pane that marks it Open, Passed or Failed, as `tsk checks set` does. Checks of earlier rounds stay read-only. Undo puts a check back to the state it had.

### Fixed

- When the sidebar scrolls, its rows stay below the toolbar row and fade out at its edge. Before, they scrolled up behind the window controls and the sidebar button.

## [1.2.3] - 2026-11-23

### Fixed

- While tsk waits on its store lock, tskdeck runs one board read at a time and at most 8 tsk commands at once. Before, each store change and window focus started more tsk runs, until the app ran out of open files and showed "Too many open files (os error 24)".

## [1.2.2] - 2026-11-20

### Fixed

- At launch, a kept project name that starts with "-" leaves the settings after one alert, because tsk can't take it as a title. Before, tskdeck tried again and showed the same alert at each launch.

## [1.2.1] - 2026-11-20

### Fixed

- At launch, a kept project name whose title another project has in tsk leaves the settings after one alert. Before, tskdeck tried again and showed the same alert at each launch.

## [1.2.0] - 2026-11-18

### Changed

- With tsk 0.14.0 or later, Rename… sets the tsk project title, and tskdeck shows the titles that tsk keeps, including ones set from the terminal board or by an agent. A refused name stays in the Rename Project sheet with tsk's reason. At launch, tskdeck moves the names it kept in its settings into tsk; a name that tsk refuses stays in the settings, and an alert lists it. With older tsk, tskdeck keeps the names in its settings as before.

## [1.1.1] - 2026-11-06

### Fixed

- The macOS app has a valid ad-hoc signature on the whole app bundle. Before, only the binary had a signature, so `codesign --verify` rejected the app.

## [1.1.0] - 2026-11-06

### Added

- Update checks: tskdeck looks for a newer release one minute after launch and then once a day, and a card at the foot of the sidebar installs it and relaunches the app, or hides it with Later until the app quits.
- Check for Updates… in the app menu on macOS and in the command palette, and an Updates setting with Check Now in Settings → General.
- Signed update files and a `latest.json` manifest on each GitHub release.

## [1.0.1] - 2026-11-05

### Changed

- Selecting another view, project, thread or assignee closes the task view.

## [1.0.0] - 2026-11-03

### Added

- A sidebar listing Views, Projects, Threads and Assignees with live task counts.
- A board with the NEEDS YOU, IN MOTION and ON DECK sections, plus group and sort controls.
- A task view, beside the board or as an overlay, for editing title, notes, status, assignee, "runs after" and steps, with an activity trail and Done, Reply and Archive actions. Marking the open task done or archiving it closes the task view.
- Block and review cards with options, replies, approve, send back and a changeable "waits on", with review checks shown read-only.
- Quick capture of new tasks inside the app window.
- Search, multi-select with bulk actions, and undo for changes made in tskdeck.
- A done drawer with archived tasks and unarchive.
- A command palette and a rebindable keymap that defaults to the terminal board's keys.
- Settings for the open-task mode, the keymap and the path to the `tsk` binary.
- Live refresh when the store changes, so the board follows the terminal board, the CLI and agents.
- A screen for when `tsk` is missing or older than 0.13.0, with the install guide, a way to choose the `tsk` path and a check-again button.
- Project names: Rename… in a project's context menu in the sidebar opens a sheet that shows the project's full path and gives the project a name that tskdeck shows in the sidebar, the window title, the task pane, the New Task sheet and the Group By Project headers, and Sort By Project orders projects by that name.
- The tskdeck app icon, built in Icon Composer so macOS 26 and later show it with Liquid Glass and its Dark, Clear and Tinted variants.
- Zoom In, Zoom Out and Actual Size (Ctrl+=, Ctrl+- and Ctrl+0) on Linux and Windows, where the app has no menu bar, and a tsk Documentation action in the command palette.
- A 60-second limit on each `tsk` command, after which tskdeck stops it and reports that it didn't finish.
- A release workflow that builds installers for macOS (ARM64 and x86-64), Linux and Windows when a plain semver tag is pushed.

### Security

- A content security policy for the app's windows, and an absolute path required for the `tsk` binary in Settings.

[Unreleased]: https://github.com/s3rgiosan/tskdeck/compare/1.4.0...HEAD
[1.4.0]: https://github.com/s3rgiosan/tskdeck/compare/1.3.0...1.4.0
[1.3.0]: https://github.com/s3rgiosan/tskdeck/compare/1.2.3...1.3.0
[1.2.3]: https://github.com/s3rgiosan/tskdeck/compare/1.2.2...1.2.3
[1.2.2]: https://github.com/s3rgiosan/tskdeck/compare/1.2.1...1.2.2
[1.2.1]: https://github.com/s3rgiosan/tskdeck/compare/1.2.0...1.2.1
[1.2.0]: https://github.com/s3rgiosan/tskdeck/compare/1.1.1...1.2.0
[1.1.1]: https://github.com/s3rgiosan/tskdeck/compare/1.1.0...1.1.1
[1.1.0]: https://github.com/s3rgiosan/tskdeck/compare/1.0.1...1.1.0
[1.0.1]: https://github.com/s3rgiosan/tskdeck/compare/1.0.0...1.0.1
[1.0.0]: https://github.com/s3rgiosan/tskdeck/releases/tag/1.0.0
