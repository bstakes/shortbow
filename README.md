# Shortbow CLI

A standalone TypeScript/Bun CLI for local Markdown task records. Shortbow saves records; it does not execute tasks, run agents, commit code, or synchronize trackers.

**This README documents the new CLI.** `shortbow-starter/` is the unchanged historical Pi starter. Its lifecycle statuses, uppercase layout, templates, and Pi configuration are not requirements or configuration sources for this CLI. Nothing is migrated automatically.

## Install

From this checkout, with Bun installed:

```sh
bun install
bun run install:cli
shortbow init
shortbow quest "Shortbow" --prefix SB
shortbow config set --default-project shortbow
shortbow config show --json
```

This compiles a standalone executable to `~/.local/bin/shortbow`. Once installed, it needs neither Bun nor this checkout and works from any directory. Re-run `bun run install:cli` after updating the source to replace the installed executable.

If `~/.local/bin` is not on your PATH, add this to your shell startup file, such as `~/.zshrc`, then open a new terminal:

```sh
export PATH="$HOME/.local/bin:$PATH"
```

To choose a different installation prefix:

```sh
bun run install:cli --prefix /your/prefix  # installs /your/prefix/bin/shortbow
```

The prefix must be writable, and its `bin` directory must be on PATH. To uninstall, remove the installed `shortbow` executable. Configuration and task files are left untouched.

## Development

```sh
bun run src/cli.ts init --work-root /absolute/path/to/vault/work
bun run shortbow -- quest "Shortbow" --prefix SB --json
bun run shortbow -- config set --default-project shortbow
bun run shortbow -- config show --json
bun run shortbow -- quiver add --json "Add a preview before importing"
bun test
bun run typecheck
bun run build                     # build only, to dist/shortbow
```

Unit tests live beside the modules they test in `src/`, using names such as `notes.test.ts` and `notes.boundaries.test.ts`. Integration tests live in `tests/integration/`; acceptance, installation, smoke, and end-to-end tests stay under `tests/`. Run `bun test src` for unit tests, `bun test tests` for integration and end-to-end checks, or `bun test` for everything.

The sole runtime package is pinned `yaml@2.9.1` (ISC). Bun bundles it into the standalone executable. Notes are parsed structurally and edited by source range, never reserialized.

## Agent skill

[`skills/shortbow/SKILL.md`](skills/shortbow/SKILL.md) contains one portable skill for using the CLI. It requires an installed, configured `shortbow` executable. The skill is maintained here; Pi is an initial consumer, not a dependency. Trellis garden publishing is deferred.

To use it from Pi, run this from the repository root:

```sh
mkdir -p "$HOME/.pi/agent/skills"
ln -s "$PWD/skills/shortbow" "$HOME/.pi/agent/skills/shortbow"
```

Pi's default user skills directory is `~/.pi/agent/skills`. If your setup loads `~/.pi/skills` instead, use that destination. Do not overwrite an existing skill. Reload skills or restart the agent after linking. Edits in this repository are available through the link; moving the checkout requires updating it.

For another Agent Skills consumer, link or copy the entire `skills/shortbow` directory into its skill location. The package has no Pi-specific instructions or external supporting files.

## Configuration and repository linking

Run `shortbow init` before your first command. It creates configuration with `~/shortbow` as the storage root. To use another location, run `shortbow init --work-root /absolute/path/to/vault/work`. Storage directories are created as needed when you add tasks or projects. Init refuses to overwrite an existing config.

The application config is `$XDG_CONFIG_HOME/shortbow/config.json`, or `~/.config/shortbow/config.json` when XDG_CONFIG_HOME is unset. It contains absolute `work_root` and optional `default_project`. Create a project, then select it with `config set --default-project shortbow`. There is no built-in General project. `config set --work-root <absolute-path>` changes storage; either setter preserves unrelated keys. `config show --json` reports its exact path, work root, and selected default, null when unset. Old Pi configs are never consulted. Capturing or listing without an explicit project or repository marker requires a usable configured default.

From a Git checkout (including a linked worktree or a nested directory):

```sh
bun run shortbow -- project link foobar --json
bun run shortbow -- project link other --replace --json
```

The selected project must already exist and have a prefix. Linking writes the actual Git root's `.shortbow.json` plus any missing task directory, not a new project brief. The marker is `{ "version": 1, "project": "foobar" }`; unrelated keys survive. A different binding requires `--replace`; invalid markers fail. Project IDs match `^[a-z0-9][a-z0-9_-]*$`. Several repos may use the same project. No global repository registry, commit, or remote operation is involved.

## Project bootstrap

```sh
shortbow quest "Shortbow"                      # prompts for the required prefix
shortbow quest "Shortbow" --prefix SB --link
shortbow quest "Project Name" --project custom-id --prefix PN --json
```

This creates `projects/shortbow/PROJECT.md` and empty sibling `tasks/` and `archive/` directories under `work_root`. Every project requires a unique uppercase-letter prefix, such as `SB`, stored as `prefix: SB` in the brief's frontmatter. Prefixes are entered explicitly, never guessed. Missing prefixes prompt only in an interactive terminal; JSON and noninteractive callers must pass `--prefix`. A registered project's prefix is reused on repeat calls. The lowercase project ID remains separate from its task prefix; `--project` supplies a custom ID. The embedded brief includes outcome, milestones, constraints, repository context, and completion criteria.

Prefixes are immutable and remain reserved after project deletion. Repeated quest calls preserve existing briefs and tasks byte-for-byte. For an old prefixless brief, an explicit `quest ... --prefix SB` adds only missing metadata while preserving its original content. No tasks are renamed or migrated. Capture, route, and repository linking do not create projects implicitly. Add `--link` to bind the current Git root, including from nested directories. Without it, quest leaves repository bindings alone. Conflicting bindings require `project link <id> --replace`; invalid markers and missing repositories fail before project creation.

JSON output includes `name`, `project`, `prefix`, `path`, `tasks_path`, `archive_path`, `hash`, and `created`, plus `link_path` when linking. The hash belongs to `PROJECT.md`; `created` indicates whether that brief was newly created. Human output prints its path.

### Repair existing projects

```sh
shortbow healer                         # check and repair all projects
shortbow healer --project shortbow --json
```

Healer brings existing projects up to the current directory structure by creating missing `tasks/` and `archive/` folders. It preserves briefs and task contents, and repeating it is safe. It does not move completed tasks, rewrite briefs to match a template, convert historical uppercase layouts, or rebuild prefix/ID reservations.

Missing or ambiguous metadata, duplicate prefixes, conflicting prefix claims, and unsafe paths are reported for manual resolution without changing that project. Other projects can still be repaired. Use `quest ... --prefix <PREFIX>` to explicitly assign a missing prefix. Healer defaults to all projects, independent of repository markers and the configured default; `--all-projects` is also accepted. Legacy unassigned storage is excluded.

JSON output is an array of `{ project, path, created, issues }`. Exit 1 means issues remain, with the report still returned; exit 0 means all selected projects are up to date after repair. An empty array means no projects were found. Earlier repairs remain if a later operation fails.

## Storage

Relative to `work_root`:

```text
projects/shortbow/PROJECT.md
projects/shortbow/tasks/T-SB00001.md  # authoritative definition
projects/shortbow/tasks/T-SB00001/   # optional support folder
  resume.md                          # current checkpoint only
  research.md                        # example artifact
projects/shortbow/archive/          # completed definitions and their support folders
.shortbow/prefixes/SB               # permanent project prefix ownership
.shortbow/task-ids/T-SB00001         # permanent ID reservation
unassigned/                        # legacy records only, never new captures
```

Project directories use lowercase IDs; support folders use the exact task ID. Capture creates only the definition and its ID reservation, without an empty planning form or support folder. Flat definitions let mobile notes stay in place. Titles can change independently of IDs and filenames.

Each project allocates its own sequence, such as `T-SB00001` through `T-SB99999`. Other prefixes start independently at `00001`. Capture uses the resolved project's properties; adoption uses its containing project. Existing GUID and numeric IDs remain valid. Routing preserves the ID and original prefix even when the task changes projects. Matching-prefix task IDs, occupied paths, and permanent reservations prevent reuse, including archived tasks and after deletion or restart. Keep `.shortbow/prefixes/` and `.shortbow/task-ids/` when backing up or moving storage. Failed saves can leave gaps. Exhaustion fails for that prefix without wrapping. Exclusive claims and reservations coordinate local CLI processes, not independent syncing devices.

## Commands

Run `shortbow --help` for usage, commands, and options. Command and group forms such as `shortbow draw --help` and `shortbow quiver --help` show the same reference without reading configuration or changing files.

Each data command supports `--json`: one JSON value on stdout, diagnostics on stderr. Human writes print their saved path. `quiver add` and `capture` print `<id> <path>` so the task ID stays visible even with a custom filename. Options precede capture text; **everything after the first capture text argument is data**, including apparent flags. Use `--` for text that starts with a flag.

- `quiver list` shows open tasks using an explicit project, the repository marker, or configured default, in that order. Add `--all` to include completed tasks and archived definitions within that scope. `--all-projects` expands the scope to every project and legacy unassigned records, but still shows only open tasks unless combined with `--all`.
- `archive` sweeps completed notes from project `tasks/` into sibling `archive/` directories.
- `quest "Project Name"` bootstraps a project from the project brief template.
- `healer` repairs missing project directories and reports problems requiring a decision.
- `quiver add` captures a thought without planning it.
- `nock` loads a task's definition, project context, latest checkpoint, and artifact list for work.
- `draw` saves a preparation brief that clarifies the intended outcome, defines what done means, and sketches an approach where needed.
- `fletch` adds supporting material such as research, examples, screenshots, or evidence.

Existing names remain aliases: `list` for `quiver list`, `capture` for `quiver add`, `show` for `nock`, `update` for `draw`, and `artifact add` for `fletch`. Other commands are unchanged.

Use `quiver add --filename "Import preview.md" "Add a preview before importing"` to give a task a readable filename in Obsidian. The `.md` extension is optional. Without the flag, the filename remains `<id>.md`. Supply a single visible filename, not a path; blank names, control characters, and extensions other than `.md` are rejected. Existing files are never overwritten. IDs and support folders stay unchanged, and all task commands still use the stable ID. The flag also works with `--stdin`, `--file`, and the `capture` alias.

```sh
bun run shortbow -- quest "Project Name" --prefix PN [--project custom-id] --json
bun run shortbow -- config set --default-project custom-id --json
bun run shortbow -- quiver add [--project foo] --json "A thought"
bun run shortbow -- quiver add [--project foo] --stdin --json < thought.md
bun run shortbow -- quiver add [--project foo] --file thought.md --json
bun run shortbow -- quiver add --json -- --literal-flag text
bun run shortbow -- quiver list [--unassigned | --project foo | --all-projects] [--all] --json
bun run shortbow -- nock T-ID [--unassigned | --project foo] --json
bun run shortbow -- adopt /absolute/path/to/work/projects/foo/tasks/mobile.md --if-match HASH --json
bun run shortbow -- draw T-ID --file brief.md --if-match HASH [--project foo] --json
bun run shortbow -- done T-ID [--if-match HASH] [--project foo] --json
bun run shortbow -- reopen T-ID [--if-match HASH] [--project foo] --json
bun run shortbow -- archive [--project foo | --all-projects] --json
bun run shortbow -- checkpoint T-ID --stdin [--if-match HASH] --json < handoff.md
bun run shortbow -- fletch T-ID --file sample.bin [--name sample.bin] --json
bun run shortbow -- artifact list T-ID [--project foo] --json
bun run shortbow -- artifact replace T-ID research.md --file revised.md --if-match HASH --json
bun run shortbow -- route T-ID --project foo --if-match HASH --json
```

Square brackets and parentheses above describe alternatives; do not type them literally.

Capture routing is explicit project, then current repository marker, then configured `default_project`. Overrides affect only one invocation. Invalid/repeated project routing, missing `--project` values with usable input, or malformed markers can save once in a valid configured default with a warning. Without a usable default, the command fails without inventing a destination. Unknown or prefixless projects require setup, not implicit creation. Explicit valid projects bypass marker and default. Other commands reject invalid scopes. Capture never plans or executes the thought.

`--all-projects` bypasses both marker and default and cannot be combined with narrower scopes. `--unassigned` selects legacy `unassigned/` records; `--general` remains a deprecated alias for this legacy selector, not a default project. Neither is a capture or route destination. Global ID operations, including `nock`, search active tasks, project archives, and legacy records. Explicit scopes constrain lookup; duplicate IDs fail rather than choosing one.

Listing and `nock` do not write or adopt. `nock` returns definition content, exact hash, project brief path and `project_content`, optional checkpoint path and `checkpoint_content`, and artifact paths without loading artifact contents. Missing context is null; unsafe or unreadable context is diagnosed and returned as null. Human output shows the loaded text and artifact paths.

Artifact list returns `{ name, path, hash }` entries; human rows show artifact names and paths. Malformed discovery entries are skipped with path-specific stderr diagnostics, without hiding valid tasks. An entry that may carry the requested ID still blocks that ID operation; duplicate IDs remain errors.

### Mobile adoption and deliberate writes

Ordinary immediate `.md` notes in `unassigned/` or `projects/<id>/tasks/` appear as pending captures (`id: null`, exact `path` and `hash`; completion defaults to false when absent). An existing boolean `done` is authoritative even before adoption; invalid declared completion is diagnosed, not coerced. Explicit non-tasks and nested support Markdown are not tasks. Run `adopt PATH --if-match HASH` to add only missing `kind: task`, stable `id`, and boolean `done` fields. It preserves the filename, existing raw metadata/comments, and body. Repeating adoption with the current hash is safe. Unknown metadata, including `status`, is opaque. Only `done` controls completion. Adoption supplies `done: false` when missing, preserves an existing boolean, and rejects invalid declared `done`.

A new ID requires a containing prefix-bearing project. Move a pending legacy unassigned note into a project before adoption. Already identified legacy records can still be read, updated, completed, and routed into a registered project without changing their ID.

Capture records store the thought and essential identity/completion metadata without an empty planning form. Prepare Markdown with the intended outcome, observable done criteria, and an approach if useful, then save it with `draw`. The command consumes brief text, not replacement frontmatter; it does not generate a plan or enforce a template. The first nonempty draw automatically appends an owned Current brief section, including for adopted mobile notes; every original body byte stays intact. No manual delimiter editing is needed.

Only once useful brief content exists, Shortbow adds a `shortbow_brief` ownership token in frontmatter and matching whole-line boundary comments. Later updates replace only the content inside that token's boundaries. Originally captured delimiter-looking text is not treated as owned content. Original capture, ID, done state, unknown metadata, and unrelated body content remain untouched. Missing, repeated, damaged, inline, reversed, or injected owned boundaries are rejected, not guessed. Keep the ownership field and boundary comments intact. Bare ownership tokens in brief text are ordinary data. Blank briefs and replacement text containing managed marker syntax are rejected before saving. This includes loose, inline, or damaged Shortbow comments containing the current ownership token. Loose comments with other tokens remain ordinary data. A rejected update leaves the last valid note and its hash unchanged. Duplicate/unsafe identity metadata layouts and lossy UTF-8 rewrites are rejected; BOM-prefixed frontmatter requires manual cleanup.

`done` sets `done: true` and moves a project definition and its optional `<id>/` support folder into that project's `archive/`. `reopen` restores both to `tasks/` and sets `done: false`. Both preserve the filename and all definition bytes other than the completion field, preserve support contents, and are idempotent. Legacy unassigned records stay in place when completed or reopened; there is no unassigned archive. Checkpoints and artifacts use support beside the actual definition, including in archives. Checkpoint replaces only `resume.md`; replacing an existing checkpoint requires its hash. Artifacts copy exact binary bytes or stdin text and leave the source untouched. Add refuses collisions; replace requires a hash. Artifact names are single filenames, not paths; `resume.md` is reserved. Support writes never alter the definition or completion. Missing support is normal; non-directory, symlinked, unreadable or otherwise unavailable support is diagnosed without hiding the definition or blocking definition-only edits. Support writes and route preflight reject unsafe/unavailable containers without following links or preparing destination project storage.

### Recurring archive sweep

Set the boolean `done` property using Obsidian's property checkbox, then run:

```sh
shortbow archive                       # repository project, otherwise configured default
shortbow archive --project shortbow --json
shortbow archive --all-projects --json
```

`archive [--project <id> | --all-projects] [--json]` scans active project `tasks/` for `done: true`, including ID-less phone/mobile notes. It moves definitions and any identified support folders into the same project's `archive/` without adopting notes or rewriting their contents. Only the boolean `done` property controls completion, not body checkboxes or `status`. `--all-projects` sweeps every project and excludes legacy unassigned records. Neither `--unassigned` nor `--general` is accepted.

The sweep is repeatable and idempotent, not a migration. It checks for stale content and refuses to overwrite destinations. It is an explicit command, not a watcher or sync service; reads never trigger archive processing.

JSON output is an array of moved tasks, empty when there is nothing to archive. Human output lists moved IDs and paths, or reports that no completed tasks remain. A move failure stops the sweep; earlier successful moves stay archived. Resolve the error and rerun the command.

### Hashes, routing recovery, and limitations

Hashes are SHA-256 of exact saved bytes, for example from `sha256sum PATH`. Always use the relevant file's hash: definition for draw/update/done/reopen/adopt/route, checkpoint for checkpoint replacement, artifact for artifact replacement. Re-read after a stale error and reconcile changes before retrying. Do not blindly substitute a new hash.

Existing-file writes use adjacent temporary files, recheck current bytes immediately before atomic replacement, and clean temporary files on failure. New files are published with an exclusive local hard-link so existing files cannot be overwritten. Symlinks at/below the configured root are rejected; the configured root's parent ancestry is trusted machine configuration.

Route preserves the ID, filename, definition bytes, and support bytes; it does not edit a repo marker. Archived tasks route into the destination project's `archive/`, retaining their archived location. It preflights collisions, then records one narrow operation journal under `work_root/.shortbow/routes/` before moving anything. After interruption, retry **the same route command and definition hash**: completed moves are verified and unfinished moves resume. Journals are removed after success. Conflicting destinations, changed content, and unexpected files fail closed. Do not delete journals to force a retry: a partially moved task may have its definition and support in different locations. Inspect/reconcile unexpected external changes before retrying. This is local recovery, not a database or sync service.

Identified multi-file archive and reopen moves reuse the move journals and collision/stale checks. After interruption, retry the same command, retaining any supplied definition hash. An all-project archive sweep retries archive journals without repeating previously finished moves. Do not delete journals to bypass recovery checks.

Assume **one writer per task**. Hash checks and atomic replacement are not distributed locking; iCloud may expose old or simultaneous edits. Wait for sync and avoid editing the same task from two devices/agents at once. No watcher, server, filesystem-wide transaction, power-loss durability guarantee, or automatic conflict resolution is provided. Local hard-links and same-filesystem renames are required; an unsupported/cross-filesystem move fails safely and leaves its journal for diagnosis/retry. An interrupted route can temporarily expose support at the destination while its definition remains at the source.

Exit codes:

| Code | Meaning |
| --- | --- |
| 0 | Saved/completed, including configured-default fallback with warning |
| 1 | Filesystem, configuration, parsing, or operational failure |
| 2 | Invalid invocation or missing input |
| 3 | Stale content, collision, conflicting binding, or ambiguous identity |

Failures normally emit no success JSON value on stdout. Healer is an exception: exit 1 can accompany its structured report of unresolved project issues. No real vault or configuration is touched by the test suite; tests use isolated temporary fixtures, including Git roots and linked worktrees.
