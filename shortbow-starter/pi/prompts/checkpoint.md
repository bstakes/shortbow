---
description: Save the active task's handoff and pause work
argument-hint: "[--project <id>] [task ID]"
---

Read ~/.pi/agent/shortbow.json and WORKFLOW.md under work_root.

Optional selector:
$ARGUMENTS

With no selector, use the task actually active in this session, retaining
its recorded project and path even if the working directory changed.
With an explicit selector, resolve that task under the workflow's project
selection rules. If the task remains ambiguous, ask which one to pause.
Capture overrides never change which task is active. --general applies
only to capture and must not redirect a checkpoint into the General inbox.

Re-read its current brief and relevant newly received changes.
For a pause, save any revision mismatch immediately: retain the revision
the work actually used and make reconciliation the next action. Do not
continue implementation merely to produce a checkpoint, and do not
advance the working revision just because the brief's revision is higher.

Replace Current checkpoint with:
- Working specification revision.
- Completed work and what remains.
- The exact next action.
- Repository/worktree paths, branch, and commit or PR if present.
- Uncommitted changes a resumed agent must preserve.
- Verification actually performed and its result.
- Any blocker or decision needed.

Preserve Original capture and the current accepted task definition.
Record consequential accepted changes briefly, with history links when
needed. Do not append a transcript or claim old work meets new criteria.

Pause the task and clear this run's owner. Use ready when it can resume,
needs-input for a genuine blocker, or review for a result awaiting
evaluation. Saving a checkpoint alone does not make a task done.

Confirm the selected project/task and next action in one short paragraph.
