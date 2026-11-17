# Install or update Shortbow

Make additive changes in the Obsidian vault and code repositories the user
identifies. Preserve existing notes, Pi instructions, and unrelated files.

## 1. Resolve paths once

Determine Pi's active agent directory. The default is `~/.pi/agent`;
honor a configured alternative.

Unless the user explicitly requests another location, reuse an existing valid
`work_root` in `shortbow.json`. If Shortbow is not configured yet, inspect an
earlier `workboard.json` in that same agent directory as a migration source.
Preserve its `work_root` and other custom configuration when creating
`shortbow.json`; retain the old file. Do not blindly replace a configuration
or silently redirect an existing installation to another vault.

For a new installation, use the absolute vault path supplied in the request
and select `<vault>/Work` unless another location was requested. Ask for one
vault path only if neither the request nor existing valid configuration
supplies a location. Do not guess among vaults or move existing notes merely
to match the example.

## 2. Install work files

Copy this package's `vault/Work/` contents into the work folder.

On an update, preserve project and task notes. Update the supplied workflow
and templates carefully; retain local customizations or save a copy before
reconciling them. Do not copy the examples into the live work folder.

No sync-service changes are needed.

## 3. Configure Pi

Create or preserve `shortbow.json` in Pi's active agent directory. The package
includes `pi/shortbow.example.json`; its minimal configuration is:

```json
{
  "work_root": "/actual/absolute/path/to/the/vault/Work"
}
```

This is custom configuration read by the supplied prompts, not a built-in
Pi setting.

On migration from `workboard.json`, carry forward its existing custom fields
as well as `work_root`, then make only the changes needed for Shortbow. Keep
`workboard.json` intact. If both configuration files exist, preserve the
existing valid Shortbow configuration and report conflicting roots or custom
values before changing them. Never overwrite it with the example wholesale.

Install the three Markdown files from `pi/prompts/` in the agent directory's
`prompts/` folder. They refer to `~/.pi/agent/shortbow.json` by default;
replace that literal path in the installed copies when the agent directory
differs.

The capture prompt accepts:

```text
/capture [--project <id>] [--] <thought>
```

Explicit `--project <id>` bypasses repository lookup for one invocation.
Otherwise use the current Git root's binding, then configured `default_project`.
Missing bindings may fall back; present invalid or broken bindings fail.
Invalid, repeated, or conflicting options fail without saving elsewhere.
Validate project existence uniformly. Capture requires a registered
prefix-bearing project and never creates a project implicitly. Configure an
ordinary existing default project if capture should work without a binding.
`--` terminates option parsing; everything after the thought starts is data.

An override leaves the marker, working directory, and active task unchanged.
Known task IDs resolve globally across active and archived project-owned
records unless an explicit project restricts lookup. Route requires a project
destination and keeps global source lookup. Duplicate IDs fail. Only list,
archive, and healer support `--all-projects`; list's visibility `--all` is
separate. Healer repairs the current project unless broad repair is explicitly
requested with `--all-projects`, retaining global prefix safety checks.

Preserve unrelated commands. If an existing command has user modifications,
merge compatible changes or install the new template under a clear available
name and report its actual command.

The user can run `/reload` after resources or instructions change.

## 4. Enable ordinary-language discovery

The prompts explicitly load the workflow. To let ordinary project-task
requests in Pi use the same routing, add the section in
`pi/AGENTS-snippet.md` to the effective user-level Pi context file.

Preserve all existing instructions. If this workflow's section already exists,
update that section in place rather than adding a second, conflicting copy.
If an existing AGENTS.override.md takes precedence, use
the effective file rather than creating an ignored AGENTS.md. Substitute
the actual configuration path when the agent directory is customized.

A deliberate request such as "capture this for bar" selects that project.
Merely mentioning a project in the content does not reroute a capture.

If the user requests commands-only operation, omit this step.

## 5. Link a code repository

Only modify a repository explicitly identified by the user. Find its actual
Git checkout/worktree root with `git rev-parse --show-toplevel`.

At that root, create or preserve `.shortbow.json`:

```json
{
  "version": 1,
  "project": "the-project-id"
}
```

Use a project ID matching `^[a-z0-9][a-z0-9_-]*$`. The ID is a folder key,
not a display title or local path.

If the marker already names the same project, reuse it. Preserve unrelated
metadata. If it names a different project, explain the existing binding
before changing it; do not silently reassign the repository.

An earlier `.work-project.json` is a migration source only. If no
`.shortbow.json` exists, reuse the legacy marker's valid project ID when
creating the new marker. If the requested project conflicts with that binding,
resolve the discrepancy before changing it. If both markers exist and disagree,
preserve them and report the difference; do not silently switch the binding.
Do not delete the legacy marker. Runtime project lookup uses `.shortbow.json`,
not the legacy file.

Create `Projects/<id>/Tasks/`, a minimal PROJECT.md from the template, and
Tasks.base if they are absent. Record known repository identity and its
local path in the project brief. Do not overwrite an existing project.

Multiple repositories can intentionally share one project ID. This is
useful for a project spanning a frontend and backend.

Do not automatically commit or push the marker. The user may include it in
their normal version-control workflow.

If no code repository was named during installation, leave this step for
later and show the marker example. Installation of the shared workflow
does not require scanning the user's repositories.

## 6. Mobile destinations

For frequently used projects, tell the user the exact folder to select in
Obsidian Quick Capture: `Work/Projects/<id>/Tasks`.

Create new notes there, optionally using Mobile-capture.md. Use a generated
note name. Mobile captures go directly to the selected project location;
there is no repo-marker lookup on mobile.

## 7. Verify the installed paths

Check that the configured work folder exists, installed prompts point to
the intended configuration, the effective global snippet uses that same
configuration, and any repo marker resolves to the intended project.

Use this capture-only manual smoke check in a linked repository, with a second
existing project available for the explicit-project check:

| Invocation | Expected destination or behavior |
| --- | --- |
| `/capture A harmless repo sample` | Current repo's project Tasks folder |
| `/capture --project <other-id> A harmless other-project sample` | The specified project's Tasks folder |
| `/capture Another harmless repo sample` | Original repo's project Tasks folder again |
| `/work` | Original repo's project; captures elsewhere have not changed its default |

Confirm the repo marker and working directory are unchanged. If a task was
already active, it remains the target of `/checkpoint`. Do not implement the
sample tasks or add real work without direction.

These checks must run in the user's actual Pi installation and vault to verify
that environment. Package validation alone does not establish that they have
passed on the laptop.

Report the work path, command names, and any repository-to-project bindings
created. This setup is complete without a background service or tracker
connection.
