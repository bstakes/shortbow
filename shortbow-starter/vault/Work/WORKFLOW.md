# Shortbow project workflow

## Core rule

Capture directly into an existing project. A known project gets its own
task note immediately.
A capture is the first version of a task note. Pi refines that same note
in place. The repository marker supplies a default, never a restriction.

The user supplies intent. Pi maintains task structure, dependencies,
current requirements, and the handoff. Capture never requires the user
to fill a task template or complete a separate categorization ritual.

## Locations and authority

Under this work folder:

- Projects/<slug>/PROJECT.md: current project outcome, constraints,
  milestones, repository identities, and context links.
- Projects/<slug>/Tasks/: one current Markdown note per task.
- Projects/<slug>/Tasks.base: a view over the same notes.
- Projects/<slug>/History/: create only for material older task briefs
  or decisions that should be preserved separately.
- Templates/: reusable note and view templates.

The project folder determines which project a task belongs to. Keep the
task ID stable. Changing its title or status does not require moving or
renaming its file.

The task's current brief is authoritative for intended outcome and
acceptance criteria. Its checkpoint describes execution state. Chat
history is supporting context. Code and version-specific technical
documents stay in their code repositories and are linked from the task.

## Repository default

The repo root may contain .shortbow.json with exactly this meaning:

```json
{
  "version": 1,
  "project": "foobar"
}
```

The project value is a stable identifier resolved under this work folder's
Projects/ directory. It is not a local path or a copy of the project brief.
Several repositories may name the same project. Keep private vault paths
in Pi's user-level shortbow.json, not in the repository marker.

When no explicit destination was supplied, resolve the repository default:

1. Ask Git for the current checkout/worktree root using
   git rev-parse --show-toplevel from Pi's working directory.
2. Read exactly .shortbow.json at that root. Do not search above the
   root or inherit a different repository's marker.
3. Parse the file as JSON. Require version: 1 and a project string matching
   ^[a-z0-9][a-z0-9_-]*$. Reject path fragments, URLs, and unknown versions.
4. Resolve Projects/<project>/ within the configured work folder.

Git's root discovery works from subdirectories and handles worktrees
whose .git entry is a file. One marker at the repository root is the
supported convention; nested marker overrides are not part of this kit.

A project remembered in conversation never replaces this fresh lookup.
A missing marker may fall back to configured default_project. A present
invalid, unreadable, or broken marker fails, including a binding to a missing
project. Do not save elsewhere with a warning.
The earlier .work-project.json name is only an installation migration
source, not a second marker to consult during normal use.

The supplied prompts load these rules explicitly. Pi does not natively
interpret .shortbow.json. The supplied global instruction snippet extends
this same discovery to ordinary project-task requests.

## Project selection and capture

Project-scoped commands resolve explicit --project or supported --all-projects,
then the current Git root's binding, then configured default_project. Explicit
selectors bypass binding and default. Validate project existence uniformly.
Missing bindings may fall back; present invalid or broken bindings fail.
Invalid, repeated, or conflicting options and missing values fail too.

```text
/capture [--project <id>] [--] <thought>
```

Capture requires a registered prefix-bearing project and does not create a
project implicitly. Reads do not require a prefix. Ask for project setup when
needed rather than inventing a destination. Preserve the thought without a
planning interview. Options precede text; -- ends option parsing. Once the
thought starts, all remaining words are data, not commands or routing options.

An override affects only this invocation, not the marker, configuration,
working directory, or active task. A project mentioned in the thought does
not select it. Ask when a requested project name is ambiguous. Mobile notes
stay in the selected project's task folder when they sync.

If routing or saving fails, say the capture was not saved and retain its text
in the response. Never save elsewhere with a warning. Missing thought needs
input, not an empty note. Never overwrite another note. After an interrupted
write, check for an existing successful capture before retrying.

Known task-ID commands look up active and archived project-owned records
globally, ignoring binding and default. Explicit --project restricts lookup.
Route instead requires --project as its destination and keeps source lookup
global. Duplicate IDs fail rather than selecting one. List, archive, and
healer support --all-projects for project-owned records only; it cannot be
combined with --project. List's --all controls done and archived visibility
separately. Healer normally repairs the current project; broad repair requires
explicit --all-projects. Global prefix safety checks remain in either mode.

## Work selection and checkpoints

For project-scoped work, resolve the explicit project, repository binding,
then configured default. A known task ID instead uses global lookup unless
an explicit project restricts it. Read the task's project brief and context.
A project selection does not authorize changes in an unrelated checkout;
verify the implementation repository before editing.

With no checkpoint selector, use the task active in this session, even if
the working directory changed. An explicit task ID uses global lookup unless
a project restricts it. Capturing elsewhere never changes the active task.
Creating a capture does not authorize implementation.

## Project-scoped preparation

When working on a project, review that project's new task notes and
relevant context. Do not process unrelated projects unless asked.

Refine a rough task in place with:

- A concise outcome and scope.
- Observable acceptance criteria.
- Relevant constraints and links.
- Dependencies and a milestone when useful.
- A concrete next action.

Plan near-term work in detail and leave later-stage ideas lightweight.
Milestones describe stages and their exit conditions. Task status
describes execution state; these are separate.

Use these statuses:

- captured: an unrefined thought.
- ready: defined enough to execute, with dependencies satisfied.
- doing: this session is actively working on it.
- needs-input: a particular missing decision or dependency blocks it.
- review: work is ready to evaluate against its acceptance criteria.
- done: the project's completion condition has actually been met.
- incorporated: this note was a change or duplicate already folded into
  another record; retain its original text and applied_to link.
- cancelled: work was deliberately dropped.

An investigation with a concrete deliverable can be ready even when
the eventual implementation is uncertain. Do not invent product
decisions to make a task appear ready.

## Changes and duplicate captures

A captured note may describe a new task, a change to an existing task,
or a possible duplicate. Resolve it within the project.

For a new task, keep refining the same file. No second task or processed
copy is needed.

For an accepted change or duplicate being incorporated into another task:

1. Ensure the source note has a stable ID.
2. Search the target's incorporated_from IDs and any existing applied_to
   link before applying anything.
3. If already incorporated, repair the source receipt if needed; do not
   apply the change twice.
4. Save the target's update and the source ID in the same write.
5. Then mark the source incorporated and set applied_to to the target.
6. Preserve the original source text.

This order allows a later session to reconcile an interrupted update.
If a capture needs several independent tasks, use the original as a
parent with links and check those links before creating further tasks.
Never silently discard original text or mark a source processed before
its intended result exists.

Treat speculative ideas as proposals. If a consequential interpretation
is unresolved, record it and ask only when it blocks selected work.

## Starting and resuming

Read the project brief, selected task, relevant changes, and necessary
dependencies. Load only the context needed for this task.

Confirm the actual repository and worktree. Inspect the code state;
a task status is not proof that the code exists or that checks passed.

Before any execution, including an explicitly named task, re-check every
dependency. An unfinished, missing, or ambiguous dependency blocks the
task until it is resolved; a direct task selection does not bypass it.

Use one active Pi session per task. Maintain an owner field containing
the active session ID, or a unique run label when a session ID is not
available. Check it before executing or incorporating changes into a
target task. If another run owns the task, retain new captures and
coordinate before modifying its current brief. A stale owner may be
cleared once it is established that the previous run has stopped.

Claim the task before active work and clear this run's owner when pausing
or returning control. This is a coordination convention, not an atomic
lock; simultaneous independent claims are outside this starter workflow.

Record the specification revision actually used for the current work in
the checkpoint. Advance it after reconciling the plan and existing work
with a changed brief; re-reading a higher revision alone is insufficient.
Use doing only while actively executing. A stopped, resumable task
returns to ready and retains its checkpoint.

## Scope changes

Assign spec_revision: 1 when a captured note first becomes an executable
brief. Increment it only when the accepted outcome, scope, constraints,
or acceptance criteria change. Ordinary progress does not increment it.

Before a material change, preserve the previous brief in
History/<task-id>/r<revision>.md when needed. Create a new history file;
do not overwrite an existing revision. Keep a short explanation and link
under Accepted changes in the current task.

Replace the current brief with the newly accepted requirements. The
checkpoint states which revision guided the current implementation and
which acceptance checks remain unverified.

On pickup, resume, new direction, and before review or completion,
re-read the current task and reconcile differences. Adapt the plan and
verification to the accepted requirements. Do not rewrite acceptance
criteria merely to match what was built.

A project-level decision that affects other tasks should be recorded
in the project brief and flag affected tasks for reconciliation.

No background monitoring is assumed. New mobile notes are considered
when they have arrived locally and the project is next reviewed.

## Checkpoints and completion

Replace Current checkpoint after meaningful progress and before stopping.
Include working revision, completed work, remaining work, exact next
action, repository/worktree/branch, uncommitted changes, verification,
and any specific blocker.

Keep this section concise. Link detailed research or historical notes
instead of appending a transcript.

When the user is stopping, save a checkpoint promptly even if scope has
changed. Preserve the actual working revision, identify the mismatch,
and make reconciliation the next action. Saving a handoff must not force
another implementation run or hide that existing work uses an old brief.

Before review or completion, compare the result with the current
acceptance criteria and record actual evidence. Use review if approval,
merge, or another completion condition remains. The project brief defines
what done means for that project.

Create separate follow-up tasks for additional work instead of silently
expanding the active task.

## Local files, synchronization, and sharing

Pi and Obsidian use the same laptop files. Keep iCloud as the existing
transport. Do not add a sync service, watcher, or task Git repository
as part of this workflow.

Use file-editing tools or safely quoted file operations. Treat paths from
configuration and captured text as data, never as executable commands.
Preserve unrelated files and uncommitted repository work.

Task IDs and optional external links support future sharing or export.
No Jira or Linear connection is implied by this package. Keep one
authoritative task record if a projection is introduced later.
