# Shortbow CLI

A standalone TypeScript/Bun CLI for local Markdown task records. Shortbow saves records; it does not execute tasks, run agents, commit code, or synchronize trackers.

## Install

Shortbow is installed from source. Clone or download this repository, install [Bun](https://bun.sh/), then run these commands from the repository root:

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

## First task and command help

Follow the [CLI walkthrough](docs/cli-guide.md) to capture a task, save a brief, checkpoint work, and complete or reopen it. It explains which hashes each write needs.

```sh
shortbow --help
shortbow quiver --help
shortbow quiver add --help
shortbow question resolve --help
shortbow completion --help
```

Command help shows the selected command and its options. Group help lists its subcommands and their options. They work before configuration and do not write files. Put `--help` before free text, otherwise capture and discussion commands save it as content. Use `completion --help` for shell integration help.

## Shell completion

Enable command, subcommand, flag, and task-ID completion in your shell startup file after installing Shortbow.

For zsh, initialize its completion system first:

```sh
autoload -Uz compinit
compinit
source <(shortbow completion zsh)
```

For Bash:

```sh
source <(shortbow completion bash)
```

Double-tab after `shortbow ` to list commands and aliases, or after a group such as `shortbow quiver ` to list its subcommands. Prefixes work too, such as `shortbow qui<Tab>` and `shortbow quiver l<Tab>`. Type `-` or `--` and press Tab for flags supported by the current command, such as `shortbow quiver list --al<Tab>`. Bash may use the first Tab to extend a common prefix before listing matches. Commands and flags display as plain names without placeholder labels, and work without configuration or task storage.

Flags are also offered at an empty argument once required operands are present, such as after `shortbow quiver list ` or `shortbow nock T-SB00001 `. Flag completion omits nonrepeatable flags already supplied and the conflicting `--project`/`--all-projects` selector. It does not complete flags inside option values, after a literal `--`, or after capture/discussion free text begins.

Re-run `bun run install:cli` after upgrading the source, then source the shell integration again or open a new shell to load display updates.

Task suggestions use the current project, resolved from a supported `--project` option, local binding, or configured default. Scope and visibility are read dynamically from the command line. `--all-projects` and `--all` affect task suggestions only where the command supports them. Task-ID commands currently do not support those two flags, so completion does not add them or expand their scope. Removed unassigned selectors are not supported.

Static quotes and backslash escapes in selectors are supported, such as `--project "alpha"`. Completion does not evaluate variable or command substitutions in selectors; use a literal project ID.

Commands and subcommands complete only in command positions. Task IDs complete only in task-ID argument positions, including aliases. Task titles are display data; selecting a match inserts only its token or ID. Zsh shows task titles beside IDs in its completion menu. Bash prints an ID/title legend only for tasks because Readline does not support per-match descriptions. Neither setup command edits shell configuration. Completion never prompts or writes task data; unavailable configuration or invalid scope yields no task suggestions.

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

Runtime packages are pinned in `package.json`, including `yaml@2.9.1` for Markdown frontmatter and `@js-temporal/polyfill@0.5.1` for calendar-date arithmetic. Bun bundles them into the standalone executable. Notes are parsed structurally and edited by source range, never reserialized.

## Agent skill

[`skills/shortbow/SKILL.md`](skills/shortbow/SKILL.md) requires an installed, configured `shortbow` executable. Pi can load the skill, but neither the skill nor the CLI depends on Pi.

To use it from Pi, run this from the repository root:

```sh
mkdir -p "$HOME/.pi/agent/skills"
ln -s "$PWD/skills/shortbow" "$HOME/.pi/agent/skills/shortbow"
```

Pi's default user skills directory is `~/.pi/agent/skills`. If your setup loads `~/.pi/skills` instead, use that destination. Do not overwrite an existing skill. Reload skills or restart the agent after linking. Edits in this repository are available through the link; moving the checkout requires updating it.

For another Agent Skills consumer, link or copy the entire `skills/shortbow` directory into its skill location. The package has no Pi-specific instructions or external supporting files.

## Configuration and local project linking

Run `shortbow init` if you want a work folder for projects. It defaults to `~/shortbow`; `shortbow init --work-root /absolute/path` chooses another location. A repository-local project can work without `init` or a vault.

Machine configuration lives at `$XDG_CONFIG_HOME/shortbow/config.json`, default `~/.config/shortbow/config.json`. It can hold an absolute `work_root`, exact project paths under `projects`, and a `default_project` ID. `config set --default-project shortbow` selects an existing prefix-bearing project. Config writes preserve unrelated keys. Old Pi configs are never consulted.

From a local project root or any directory beneath it:

```sh
shortbow project link foobar --json
shortbow project link other --replace --json
```

A local root has a Git checkout marker `.git`, a `.jj` directory, or a `.shortbow.json` binding file. Discovery walks upward and stops at the nearest root, including Git linked worktrees. It never reads an enclosing root's binding across that boundary. An unbound root uses the configured default. Shortbow uses Git to validate Git checkout markers. Jujutsu-only and binding-only roots do not need Git.

`project link` links an existing prefix-bearing project. A v1 marker, `{ "version": 1, "project": "foobar" }`, locates the project by ID using machine configuration. A v2 marker, `{ "version": 2, "project": "trellis", "path": "planning/shortbow" }`, locates it relative to this checkout. Linking preserves unrelated marker keys. A different binding requires `--replace`. Plain unmarked directories cannot be linked; you can still select a project in one with `--project-dir`.

This repository ignores `.shortbow.json` so each checkout can use its own binding. Without one, Shortbow uses your configured default project.

Root markers and components inside a v2 path must not be symlinks. Invalid markers or configured directories fail instead of searching an enclosing root or falling back to the default. `--project-dir` selects one checked directory. `--project ID` can use a matching v2 binding or machine configuration; if both point at distinct copies, use `--project-dir` to disambiguate. Global task-ID lookup and `--all-projects` include the visible repo-local project and machine-known projects.

## Project bootstrap

```sh
shortbow quest "Shortbow"                      # prompts for prefix, outcome and current milestone
shortbow quest "Shortbow" --prefix SB --link
shortbow quest "Project Name" --project custom-id --prefix PN --outcome "Ship the tool" --milestone "Alpha" --json
shortbow quest Garden --prefix GD --project-dir /mnt/task-data/garden
shortbow quest Trellis --prefix TR --project-dir planning/shortbow --link  # run inside the checkout
```

Without `--project-dir`, this creates the project under `<work_root>/projects/`. With `--project-dir`, Shortbow uses the selected directory and registers it in machine configuration, or writes a relative v2 binding with `--link`. Commit a v2 marker and its records for fresh-checkout discovery; first remove the repository's marker ignore rule if present. Older CLIs cannot follow v2 bindings. New projects have plain files by default. Every project requires a unique uppercase-letter prefix, such as `SB`, stored as `prefix: SB` in the brief's frontmatter. Prefixes are entered explicitly, never guessed. Missing prefixes prompt only in an interactive terminal; JSON and noninteractive callers must pass `--prefix`. A registered project's prefix is reused on repeat calls. The lowercase project ID remains separate from its task prefix; `--project` supplies a custom ID. For a new brief, interactive terminals also prompt for Outcome and Current milestone. Pass `--outcome <text>` and `--milestone <text>` to supply them explicitly. Both accept nonempty, single-line text and trim surrounding spaces. JSON and noninteractive calls never prompt; omitted text retains the template guidance for compatibility. All answers are collected and validated before project or binding writes; cancellation saves nothing. The embedded brief also includes milestones, constraints, repository context, and completion criteria.

Prefixes are immutable. The legacy collection keeps its prefix claims after project deletion; independent projects keep their claims and reservations with their own records. Repeated quest calls preserve existing briefs and tasks byte-for-byte. For an old prefixless brief, an explicit `quest ... --prefix SB` adds only missing metadata while preserving its original content. No tasks are renamed or migrated. Capture, route, and repository linking do not create projects implicitly. Add `--link` to bind the nearest local root, including from nested directories. For a newly created work-folder brief, `--link` also fills the `repositories` frontmatter list and Repositories and context section with the canonical absolute local root path, not the nested working directory or a remote URL. This works for Git, `.jj`, and binding-only roots; native roots need no Git executable. Without `--link`, quest leaves repository context and local bindings alone. Existing briefs are never backfilled or rewritten by these text options or linking. Conflicting bindings require `project link <id> --replace`; invalid markers and missing local roots fail before project creation.

Before sharing generated project briefs, task notes, or local configuration, check them for private content and absolute paths.

JSON output includes `name`, `project`, `prefix`, `path`, `tasks_path`, `archive_path`, `hash`, and `created`, plus `link_path` when linking. The hash belongs to `PROJECT.md`; `created` indicates whether that brief was newly created. Human output prints its path.

### Obsidian task views

For a project in a vault, run `shortbow project bases --enable --project <id>` or select its directory with `--project-dir`. Open its `tasks.base` with Obsidian's Bases core plugin enabled. It contains three views:

- Open shows incomplete definitions directly in `tasks/`, including mobile notes without completion metadata.
- Done shows `done: true` definitions in `tasks/` or `archive/`.
- All tasks shows definitions in either folder, including archived notes regardless of completion.

The tables show the filename, ID, and editable Done property. Only boolean `done` controls completion; historical `status` values do not. Explicit non-task notes, invalid completion values, and nested support files are excluded. The Base uses its own folder to find tasks, so projects can move without rewriting paths. It is a view, not a task index or CLI dependency.

Check Done in Obsidian, then run `shortbow archive` to move completed notes and their support folders. CLI `done` archives immediately; `reopen` restores the task to Open. New mobile notes need no ID to appear.

The opt-in is local to your CLI configuration. Healer can recreate a missing opted-in Base in a vault. Shortbow never rewrites an existing Base, and `project bases --disable` leaves it in place. No records are copied and no Obsidian plugin is installed or configured.

### Repair existing projects

```sh
shortbow healer                         # repair the current project
shortbow healer --project shortbow --json
shortbow healer --all-projects --json    # explicitly repair every project
```

Healer creates missing `tasks/` and `archive/` folders, then conforms task filenames to kebab-case and support folders to the matching filename stems. It migrates existing ID-based support folders in both directories and repairs support names after later task-file renames. It includes pending mobile captures but skips explicit non-task notes and nested support files. Definition bytes, IDs, checkpoints, and artifacts are preserved. Names share one namespace across `tasks/` and `archive/` within a project. Collisions are reported without overwriting, merging, or adding suffixes. Other noncolliding tasks can still be repaired. Pending move journals block repairs to their tasks until recovery. Healer does not archive completed tasks, rewrite briefs, convert uppercase project layouts, or rebuild prefix/ID reservations.

Missing or ambiguous metadata, duplicate prefixes, conflicting prefix claims, and unsafe paths are reported for manual resolution without changing that project. Other selected projects can still be repaired. Use `quest ... --prefix <PREFIX>` to explicitly assign a missing prefix. Healer resolves the current project like other project-scoped commands; only `--all-projects` requests broad repair. It still checks all project briefs and permanent prefix claims for conflicts, even when repairing one project.

JSON output is an array of `{ project, path, created, renamed, issues }`; `renamed` lists `{ from, to }` paths. Exit 1 means issues remain, with the report still returned; exit 0 means all selected projects are up to date after repair. An empty array in all-project mode means no projects were found. Earlier repairs remain if a later operation fails. An interrupted filename repair can leave both names; resolve the reported collision manually. Markdown links are not rewritten.

## Storage

Relative to `work_root`:

```text
projects/shortbow/PROJECT.md
projects/shortbow/tasks.base         # Obsidian task tables, safe to customize
projects/shortbow/tasks/t-sb00001.md  # authoritative definition
projects/shortbow/tasks/t-sb00001/   # optional support folder, matching the note stem
  resume.md                          # current checkpoint only
  research.md                        # example artifact
projects/shortbow/archive/          # completed definitions and their support folders
.shortbow/prefixes/SB               # permanent project prefix ownership
.shortbow/task-ids/T-SB00001         # permanent ID reservation
```

Project directories use lowercase IDs; support folders match the task filename stem, such as `import-preview.md` and `import-preview/`. Capture creates only the definition and its ID reservation, without an empty planning form or support folder. The stem is also the default Obsidian title. Renaming it does not change the task ID or task text. Run healer after renaming a task file to align its support folder. A hidden `.shortbow-task-id` ownership file lets healer identify support after a rename; do not remove or edit it. It is not listed as an artifact. Legacy ID-based support remains readable until healer migrates it.

Each project allocates its own sequence, such as `T-SB00001` through `T-SB99999`. Other prefixes start independently at `00001`. Capture uses the resolved project's properties; adoption uses its containing project. Existing GUID and numeric IDs remain valid. Routing preserves the ID and original prefix even when the task changes projects. Matching-prefix task IDs, occupied paths, and permanent reservations prevent reuse, including archived tasks and after deletion or restart. Keep `.shortbow/prefixes/` and `.shortbow/task-ids/` when backing up or moving storage. Failed saves can leave gaps. Exhaustion fails for that prefix without wrapping. Exclusive claims and reservations coordinate local CLI processes, not independent syncing devices.

### Move a project

Stop all writers and finish pending task moves. For a work-folder project, run `shortbow project export <id>` first to copy its permanent reservations into the project directory; no task files move in this step. Move the whole directory, including hidden `.shortbow/` data, and verify the destination before making it active. Across filesystems, stage and verify the copy before retiring the source. Do not keep two registered copies. Run `shortbow project register <new-path> --replace` for a machine registration, or update the v2 binding if the project moved within its checkout. Moving the whole checkout needs no binding change if its relative path stays the same. These are offline moves; Shortbow does not synchronize copies.

## Commands

Run `shortbow --help` for usage, commands, and options. Command and group forms such as `shortbow draw --help` and `shortbow quiver --help` show the relevant commands and options without reading configuration or changing files.

Each data command supports `--json`: one JSON value on stdout, diagnostics on stderr. Human writes print their saved path. `quiver add` and `capture` print `<id> <path>` so the task ID stays visible even with a custom filename. Options precede capture text; **everything after the first capture text argument is data**, including apparent flags. Use `--` for text that starts with a flag.

- `quiver list` shows open tasks using an explicit project, the repository marker, or configured default, in that order. Add `--all` to include completed tasks and archived definitions within that scope. `--all-projects` expands the scope to every project, but still shows only open tasks unless combined with `--all`.
- `archive` sweeps completed notes from project `tasks/` into sibling `archive/` directories.
- `quest "Project Name"` bootstraps a project from the project brief template.
- `healer` repairs missing project storage, task filenames, and matching support-folder names, and reports problems requiring a decision.
- `quiver add` captures a thought without planning it.
- `nock` loads a task's definition, project context, latest checkpoint, and artifact list for work.
- `draw` saves a preparation brief that clarifies the intended outcome, defines what done means, and sketches an approach where needed.
- `fletch` adds supporting material such as research, examples, screenshots, or evidence.

Existing names remain aliases: `list` for `quiver list`, `capture` for `quiver add`, `show` for `nock`, `update` for `draw`, and `artifact add` for `fletch`. Other commands are unchanged.

Use `quiver add --filename "Import preview.md" "Add a preview before importing"` to save `import-preview.md`, with the matching default Obsidian title `import-preview`. The `.md` extension is optional. Names become lowercase kebab-case, with camel-case boundaries split, accents removed, and punctuation or whitespace replaced by hyphens. Non-Latin letters and numbers remain. Without the flag, the filename uses the lowercase task ID, such as `t-sb00001.md`. Supply a single visible filename, not a path; blank names, leading dots, control characters, names without letters or numbers, and extensions other than `.md` are rejected. Task names must be unique across both `tasks/` and `archive/` within a project, including occupied support names. The same name is allowed in different projects. Collisions fail without overwriting or automatic suffixes. IDs and task text stay unchanged. The flag also works with `--stdin`, `--file`, and the `capture` alias.

### Durable questions and decisions

This section describes the agreed workflow. Check `shortbow --help` for availability in your installed version. See the [contract](docs/contract.md#durable-questions-and-decisions) for the full syntax and record format. Capture, task IDs, project discovery, and the `tasks/` and `archive/` layout are unchanged. Shortbow saves and validates records; the agent conducts the conversation and writes summaries.

Next to `tasks/import-preview.md`, Shortbow creates support files only as needed under `tasks/import-preview/`: `questions-001.md` is the discussion history, `sealed-001.md` summarizes its accepted answers, and `decision-digest.md` synthesizes all published seals for the task. Keep requirements in the task definition (`draw`) and execution status and next steps in `resume.md` (`checkpoint`). These are managed files, not generic artifacts: do not write them via `fletch`, `artifact add/replace`, or `adopt`.

#### Ask and resolve

Start or resume with `shortbow nock T-SB00001 --json`. Read the brief, checkpoint, question state, and digest coverage; check the actual worktree before relying on an old checkpoint. `nock` warns and exposes invalid question or decision records without blocking task load. Inspect open questions, new replies, and accepted but unsealed answers before relying on a digest. Open questions do not prevent unrelated work.

Use `hone` to start a group or add to an existing unsealed group with `--group <nnn> --if-match <question-file-hash>`. A plain Markdown input is one question. For several independent questions, save a payload like `{"questions":[{"text":"Which formats should we support?"},{"text":"Should invalid rows stop import?"}]}` to `questions.json` and use `shortbow hone T-SB00001 --title "Import behavior" --batch --file questions.json --json`. A batch creates or appends all questions atomically and returns each ID and one final file hash. Options go before positional text; use exactly one of text, `--stdin`, or `--file`, and use only stdin or file with `--batch`.

For a single-question example, assume the first command creates group `001` and question `q1`. Substitute hashes actually returned by each command for `H1`, `H2`, and `H3`:

```sh
shortbow hone T-SB00001 --title "Import behavior" --speaker agent --json "Which formats should we support?"
shortbow question reply T-SB00001 001 q1 --if-match H1 --speaker user --json "CSV only for the first release."
shortbow question resolve T-SB00001 001 q1 --if-match H2 --from e002 --speaker agent --json "Support CSV only in the first release."
shortbow question show T-SB00001 001 --json
```

Use `question list <task>` for group status and `question show <task> <group> [<question>]` for exchanges, reply IDs, and the whole group-file hash. A reply does not resolve a question. Record the user’s answer faithfully, then record the accepted outcome explicitly. To discuss a resolved question again in an unsealed group, use `question reopen <task> <group> <question> --if-match <hash>` with an explanation. If pausing, put what is awaited and the next useful action in the checkpoint, not a copy of the discussion.

New discussion notes group each question under a level-2 heading such as `## q1: Short question title`. Replies, resolutions, and reopenings stay beneath their question in chronological order. Entry IDs remain a group-wide sequence even though related entries appear together.

Heading titles come from the first nonempty question line, with a leading Markdown heading marker removed, whitespace collapsed, and long titles shortened to 80 characters. The full question text is unchanged. `question show` returns entries in document order, grouped by question for new notes. Existing flat notes remain readable and keep their layout on subsequent writes; there is no migration.

#### Reply in Obsidian (including mobile)

Each ask includes its own fenced template with the question ID prefilled. While the question is open and the group unsealed, copy the three lines (not the fence) beneath that question's latest discussion entry in `questions-nnn.md`, before the next question heading:

```markdown
<!-- shortbow:reply question=q1 -->
Answer:
<!-- /shortbow:reply -->
```

Fill in the answer inline after `Answer:` or on lines beneath it, inside the markers. Keep both marker lines intact. Marker-like lines inside backtick or tilde fenced code are literal; the closing marker outside fences ends the reply. Append another copy for each further reply. Empty answers are ignored. No ID, timestamp, YAML change, or mobile CLI is needed. Shortbow derives a stable `m-<SHA256>-<occurrence>` ID for each reply (even identical replies get different IDs) and leaves authored time unknown.

Leave the question open while waiting for a reply. After sync, re-read with `question show` or `nock`, use the refreshed file hash and existing reply ID with `question resolve --from`, and do not record a second copy with `question reply`.

#### Seal, synthesize, and finish

Read the complete resolved group and write a temporary summary body to `seal-summary.md`, citing the final resolution references (e.g. `001/q1/e003`) and preserving constraints and exceptions. `H3` is the full question-file hash of the version summarized; the seal leaves those source bytes unchanged.

```sh
shortbow decision seal T-SB00001 001 --file seal-summary.md --source-hash H3
shortbow decision sources T-SB00001 --json > decision-sources.json
# Read the entire snapshot and write the synthesized Markdown body to digest.md.
shortbow decision digest T-SB00001 --file digest.md --sources-file decision-sources.json
```

Keep candidate files outside managed task storage. Rebuild the digest from all published seals, not just the newest seal and previous digest. For replacement, add `--if-match` with the digest hash from the snapshot. Read the digest with `decision show <task>`, or a seal with `decision show <task> <group>`. A failed digest write leaves any previous digest and the new seal intact; re-read and reconcile before retrying. Current coverage means the digest covers published seals, not that all questions are settled.

If a sealed summary misstates the unchanged discussion, use `decision correct <task> <group> --file <path> --source-hash <question-hash> --if-match <seal-hash>` and rebuild the digest. To change an accepted decision, start a new group with `hone <task> --reconsiders <decision-ref>` and explicitly replace the old decision with `question resolve <task> <group> <question> --supersedes <decision-ref>` alongside the usual text and guard options. Reconsideration alone does not replace a decision. Preserve unaffected conclusions; clarify conflicts rather than picking the newest answer. Sealed groups cannot be reopened, even by reopening the task.

Update the definition with `draw` when answers change scope or completion criteria. Verify the result against the brief and accepted answers before `done`: open questions or unverifiable question state block completion; seals and a current digest are **not** required. Archiving, routing and reopening preserve question history and seals.

#### Local coordination and recovery

Shortbow uses a transient advisory lock at `<work_root>/.shortbow-task-lock` for collection projects or `<project-dir>/.shortbow-task-lock` for independent projects, for task updates, moves, and reads that need a consistent snapshot. A busy lock returns exit code 3. After a crash, remove a leftover lock only after verifying that no Shortbow process is active. Leave move journals intact.

The lock does not coordinate iCloud clients. If a delayed mobile reply lands after sealing, Shortbow reports the source-hash mismatch and preserves the reply text; there is no direct automated recovery. Keep both the history and the late reply for manual reconciliation. Do not discard the reply, unseal the group, or replace a recorded source hash to silence the error.

### Task priority

Priority is optional numeric frontmatter, such as `priority: 1`. Use positive safe integers, starting at 1. Lower numbers mean higher priority. Edit the property directly in Obsidian or use the CLI:

```sh
shortbow task T-ID --priority 2
shortbow task T-ID --clear-priority
shortbow quiver list --sort priority
shortbow quiver list --priority 2
```

`task --priority` changes only priority and preserves other metadata and body text. Add `--if-match HASH` to reject a stale definition, and `--project <id>` to restrict task lookup. Priority is included in JSON task output when set. Invalid declared priority is diagnosed rather than coerced.

Default list ordering is unchanged. `--sort priority` sorts numerically ascending, places unset tasks last, and keeps the existing order for ties. `--priority <number>` filters by exact priority without changing ordering. Both flags work with the `list` alias, project selectors, `--all-projects`, and `--all`, and may be combined.

### Task due dates

Due dates are optional `due: YYYY-MM-DD` frontmatter values. They are calendar dates, not timestamps. Edit a stored date directly in Obsidian or use the CLI:

```sh
shortbow capture --due 5d --json "Review the proposal"
shortbow task T-ID --due "in 3 months" --if-match HASH
shortbow task T-ID --clear-due --if-match HASH
shortbow list --sort due
shortbow list --overdue
shortbow list --due-after today --due-before 2mo --sort due
shortbow list --due-after "2 weeks ago" --due-before yesterday
```

Put capture options before task text. `task` accepts exactly one metadata operation per call, preserving unrelated metadata and body bytes. Due dates appear in JSON task results and plain-text lists when set. Definition hashes and project-scoped lookup work as for priority.

Date inputs are case-insensitive and resolve once against the machine's local calendar date:

- Explicit dates use `YYYY-MM-DD`, with years 0001 through 9999. Invalid dates are rejected rather than rolled forward.
- Day words are `today`, `tomorrow`, and `yesterday`.
- Integer offsets accept `d`, `day`, `days`; `w`, `week`, `weeks`; `mo`, `mos`, `month`, `months`; and `y`, `yr`, `yrs`, `year`, `years`. Examples include `5d`, `1w`, `2mo`, `1y`, and `3 months`. A space before the unit is optional. Use `mo` for months; ambiguous `m` is rejected.
- Use `in 3 months`, `2 weeks ago`, or signed offsets such as `+5d` and `-1w`. Do not combine a sign with `in` or `ago`. Zero offsets mean today.
- `next Friday` and `last Friday` accept full weekday names. They mean the first matching weekday strictly after or before today, so next Friday on a Friday is seven days away.

Quote inputs containing spaces. Compound offsets, fractional amounts, times, and arbitrary natural-language text are not supported. Relative values are stored as resolved `YYYY-MM-DD` dates, not expressions. Calendar arithmetic uses `@js-temporal/polyfill` and clamps month/year offsets to the target month's last valid day. January 31 plus one month becomes February 28 or 29; two months becomes March 31.

Capture and `task --due` allow today but reject past dates. Existing dates may become overdue without making the task invalid. Direct frontmatter edits must contain valid absolute dates; relative expressions are CLI input only.

Default list ordering is unchanged. `--sort due` sorts earliest first, undated tasks last, preserving existing order for ties. `--overdue` means strictly before local today. `--due-after` and `--due-before` are inclusive and may be combined, including equal bounds for one day. Reversed bounds are errors. Filters accept the same input grammar, including past dates and past-relative expressions, and exclude undated tasks. All filters intersect, including priority and overdue. Sorting and filters work with `list`, `quiver list`, project selectors, `--all-projects`, and `--all`. Choose one sort mode, `priority` or `due`.

```sh
bun run shortbow -- quest "Project Name" --prefix PN [--project custom-id] --json
bun run shortbow -- config set --default-project custom-id --json
bun run shortbow -- quiver add [--project foo] --json "A thought"
bun run shortbow -- quiver add [--project foo] --stdin --json < thought.md
bun run shortbow -- quiver add [--project foo] --file thought.md --json
bun run shortbow -- quiver add --json -- --literal-flag text
bun run shortbow -- quiver list [--project foo | --all-projects] [--all] --json
bun run shortbow -- nock T-ID [--project foo] --json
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

Project-scoped commands resolve explicit `--project` or supported `--all-projects` first, then the nearest local root's binding, then configured `default_project`. Explicit selectors bypass binding and default for that invocation. A missing binding may fall back to the default; a present malformed, unreadable, or broken binding fails. Invalid or repeated selectors and missing option values fail too. Capture never saves elsewhere with a routing warning and never plans or executes the thought.

Every selected project must exist, whether selected explicitly, by binding, or by default. Prefix requirements are operation-specific: capture, route destinations, and repository linking require a registered prefix-bearing project; reads do not require a prefix. No command creates a project implicitly except `quest`.

`--all-projects` is supported by list, archive, and healer, covers only project-owned records, and cannot be combined with `--project`. It does not change task visibility; list needs `--all` to include completed and archived tasks. Known task-ID commands, including `nock`, search active and archived tasks across projects, ignoring the local binding and default unless `--project` restricts lookup. Route is different: its required `--project` is the destination, while source lookup stays global. Duplicate IDs fail rather than choosing one.

Listing and `nock` do not write or adopt. `nock` returns definition content, exact hash, project brief path and `project_content`, optional checkpoint path and `checkpoint_content`, and artifact paths without loading artifact contents. Missing context is null; unsafe or unreadable context is diagnosed and returned as null. Human output shows the loaded text and artifact paths.

Artifact list returns `{ name, path, hash }` entries; human rows show artifact names and paths. Malformed discovery entries are skipped with path-specific stderr diagnostics, without hiding valid tasks. An entry that may carry the requested ID still blocks that ID operation; duplicate IDs remain errors.

### Mobile adoption and deliberate writes

Ordinary immediate `.md` notes in `projects/<id>/tasks/` appear as pending captures (`id: null`, exact `path` and `hash`; completion defaults to false when absent). An existing boolean `done` is authoritative even before adoption; invalid declared completion is diagnosed, not coerced. Explicit non-tasks and nested support Markdown are not tasks. Run `adopt PATH --if-match HASH` to add only missing `kind: task`, stable `id`, and boolean `done` fields. It preserves the filename, existing raw metadata/comments, and body. Repeating adoption with the current hash is safe. Unknown metadata, including `status`, is opaque. Only `done` controls completion. Adoption supplies `done: false` when missing, preserves an existing boolean, and rejects invalid declared `done`.

A new ID requires a containing registered prefix-bearing project.

Capture records store the thought and essential identity/completion metadata without an empty planning form. Prepare Markdown with the intended outcome, observable done criteria, and an approach if useful, then save it with `draw`. The command consumes brief text, not replacement frontmatter; it does not generate a plan or enforce a template. The first nonempty draw automatically appends an owned Current brief section, including for adopted mobile notes; every original body byte stays intact. No manual delimiter editing is needed.

`draw` and its `update` alias require `--if-match HASH` by default. To save without a caller hash, explicitly use `draw T-ID --file brief.md --danger-mode`. This risks overwriting a brief changed since your last read. A supplied `--if-match` is still checked with `--danger-mode`; stale hashes fail. The override skips only the caller-hash requirement, not the internal reread and atomic replacement guard, route recovery checks, or note and filesystem safety checks. Other commands reject `--danger-mode`.

Only once useful brief content exists, Shortbow adds a `shortbow_brief` ownership token in frontmatter and matching whole-line boundary comments. Later updates replace only the content inside that token's boundaries. Originally captured delimiter-looking text is not treated as owned content. Original capture, ID, done state, unknown metadata, and unrelated body content remain untouched. Missing, repeated, damaged, inline, reversed, or injected owned boundaries are rejected, not guessed. Keep the ownership field and boundary comments intact. Bare ownership tokens in brief text are ordinary data. Blank briefs and replacement text containing managed marker syntax are rejected before saving. This includes loose, inline, or damaged Shortbow comments containing the current ownership token. Loose comments with other tokens remain ordinary data. A rejected update leaves the last valid note and its hash unchanged. Duplicate/unsafe identity metadata layouts and lossy UTF-8 rewrites are rejected; BOM-prefixed frontmatter requires manual cleanup.

`done` sets `done: true` and moves a project definition and its optional `<task-filename-stem>/` support folder into that project's `archive/`. `reopen` restores both to `tasks/` and sets `done: false`. Both preserve the filename and all definition bytes other than the completion field, preserve support contents, and are idempotent. Checkpoints and artifacts use support beside the actual definition, including in archives. Checkpoint replaces only `resume.md`; replacing an existing checkpoint requires its hash. Artifacts copy exact binary bytes or stdin text and leave the source untouched. Add refuses collisions; replace requires a hash. Artifact names are single filenames, not paths; `resume.md` and `.shortbow-task-id` are reserved. Support writes never alter the definition or completion. Missing support is normal; non-directory, symlinked, unreadable or otherwise unavailable support is diagnosed without hiding the definition or blocking definition-only edits. Support writes and route preflight reject unsafe/unavailable containers without following links or preparing destination project storage.

### Recurring archive sweep

Set the boolean `done` property using Obsidian's property checkbox, then run:

```sh
shortbow archive                       # repository project, otherwise configured default
shortbow archive --project shortbow --json
shortbow archive --all-projects --json
```

`archive [--project <id> | --all-projects] [--json]` scans active project `tasks/` for `done: true`, including ID-less phone/mobile notes. It moves definitions and any identified support folders into the same project's `archive/` without adopting notes or rewriting their contents. Only the boolean `done` property controls completion, not body checkboxes or `status`. `--all-projects` sweeps every project.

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
| 0 | Saved/completed |
| 1 | Filesystem, configuration, parsing, or operational failure |
| 2 | Invalid invocation or missing input |
| 3 | Stale content, collision, conflicting binding, or ambiguous identity |

Failures normally emit no success JSON value on stdout. Healer is an exception: exit 1 can accompany its structured report of unresolved project issues. No real vault or configuration is touched by the test suite; tests use isolated temporary fixtures, including Git roots and linked worktrees.

## License

Shortbow is available under the [MIT License](LICENSE).
