---
description: Review or execute tasks for the current repository's project
argument-hint: "[--project <id>] [next | task ID | task title]"
---

Read ~/.pi/agent/shortbow.json. Treat work_root as a literal filesystem
path. Read WORKFLOW.md there and follow it for this session.

Work request:
$ARGUMENTS

For project-scoped work, resolve explicit --project <id>, then the current
Git root's binding, then configured default_project. Explicit selection
bypasses binding and default. Missing bindings may fall back; present invalid
or broken bindings fail. The selected project must exist. Known task IDs use
global project-owned lookup unless explicit --project restricts it.
Do not infer the project from old conversation context or search above
the current Git checkout/worktree root.

Read the selected project's PROJECT.md and relevant notes in Tasks/.
Refine captured tasks in place. Do not move them through a global inbox
or ask the user to classify the project again. Elaborate near-term work,
not the entire future backlog.

If no task selector remains, report the selected project, current
milestone, and at most three useful next tasks. Do not implement yet.

If "next" was requested, select and execute an eligible ready task within
the project's agreed goals. If an ID or title was requested, resolve and
execute that task. A clear new work request can create a new task after
checking for duplicates. If a selector is ambiguous, ask rather than
inventing a new task.

Check every dependency even for an explicitly selected task. Honor the
target task's owner field before changing its current brief or executing.
Claim it for this run only when conflicting ownership is resolved.

Read the current brief, checkpoint, relevant changes, and necessary linked
context. Verify the actual repository and worktree before changing code.
A project override is not permission to edit an unrelated checkout.
An explicit project restricts task-ID lookup. Without one, use the task's
owning project, regardless of the local binding or configured default.
Duplicate IDs fail rather than selecting one.

Reconcile changed requirements with older checkpoints and preserve
existing uncommitted work. Record the active task's ID, project, and file
path in this session.

Keep a useful current checkpoint. Re-read the task before review or
completion, save the handoff, and clear this run's owner when returning
control. Use ready, needs-input, review, or done to match the actual state.
