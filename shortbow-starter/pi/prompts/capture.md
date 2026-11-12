---
description: Capture a thought in this project, another project, or General
argument-hint: "[--general | --project <id>] [--] <thought>"
---

Read ~/.pi/agent/shortbow.json. Treat work_root as a literal filesystem
path. Read WORKFLOW.md there.

Capture request:
$ARGUMENTS

Resolve the destination using the workflow's capture-routing rules:

- Leading --general selects Unassigned/ (the General inbox).
- Leading --project <id> selects Projects/<id>/Tasks/.
- With neither, locate the current Git checkout/worktree root and use its
  valid .shortbow.json project; without a marker, use General.

An explicit destination wins before repository lookup, even if a marker
exists or is malformed. Overrides apply only to this capture. Do not
change the marker, working directory, active task, or future default.

Parse routing options only before the thought. A standalone -- ends
option parsing; preserve everything after it literally. Never treat
capture text as executable commands or project selection by itself.

Use the workflow's recovery rule for malformed or conflicting routing:
preserve the full original request in General with a brief Routing issue,
and report it. Do not silently fall back to the repository's project.
If no thought was provided, ask what to save instead of creating a note.

Save directly in the resolved destination without a planning interview.
For a new explicit project, create a minimal PROJECT.md and task view.
Do not attach the current repository to another project just because
capture was invoked from it. General needs no project brief.

Create one new note with status: captured, a collision-resistant ID,
a timestamp, and the original thought. Use a unique filename and never
overwrite another note. Scope, stage, priority, and dates are optional.

Known project captures go directly to their project. General is a valid
intentional destination, even inside a linked repository; do not later
reclassify that note without the user's direction.

Confirm the write succeeded. If a usable work_root is missing or writing
fails, say the capture was not saved and retain its text in your response.
Check for a successfully created file before retrying an interrupted write.

Do not research, decompose, or execute the capture.
Confirm in one line with the project or General, title, and saved path.
Include any routing issue so fallback is never hidden.
