# Shortbow v1 contract

This document defines the CLI and its storage format. Shortbow uses TypeScript with Bun, flat task definitions, optional support folders, lowercase project paths, and application-owned configuration. Every project requires an explicit task-ID prefix. The base config selects an ordinary default project. Repo markers remain separate from machine configuration.

## Ownership and scope

Shortbow stores records. It does not reason about tasks, execute work, launch agents, commit code, watch folders, or synchronize trackers. Markdown is authoritative. No database or generated index is needed. The initial version assumes one writer per task. Hash checks reject edits based on a stale read; they do not promise distributed locking against iCloud or simultaneous external editors.

## Storage and configuration

Use `$XDG_CONFIG_HOME/shortbow/config.json`, default `~/.config/shortbow/config.json`. This is one machine configuration location, not a fallback chain. `work_root` is an optional absolute collection path, `projects.<id>.path` registers an exact absolute project directory, and `default_project` is a project ID. Config setters preserve unrelated keys and honor the mutation snapshot. `config show --json` reports the config location, work folder, default ID, and registry when configured. Do not read old Pi configuration or migrate vault data automatically.

`shortbow init [--work-root <absolute-path>]` creates configuration, defaulting the storage root to `~/shortbow`. It never overwrites an existing config. Storage directories are created on demand. Commands that need missing configuration fail with its path and instructions to run `shortbow init`.

Initial setup is `init`, `quest "Shortbow" --prefix SB`, then `config set --default-project shortbow`. Init creates no project and chooses no implicit default. Commands requiring a default fail with setup instructions when none is usable. Explicit projects, all-project listing, and global ID lookup do not require a default.

Paths for projects in a legacy collection, relative to its `work_root`:

- `projects/<project>/PROJECT.md`, the project brief.
- `projects/<project>/tasks.base`, optional Obsidian task views for opted-in projects.
- `projects/<project>/tasks/<capture-filename>.md`, the authoritative task definition.
- `projects/<project>/tasks/<capture-filename-stem>/`, optional support files matching the definition's filename stem.
- `projects/<project>/archive/`, completed definitions and their matching filename-stem support folders, with the same flat layout as `tasks/`.
- `.shortbow/prefixes/<PREFIX>`, a permanent prefix ownership claim containing its project ID.
- `.shortbow/task-ids/<id>`, a permanent task-ID reservation.

An independent project has this same brief, task and support layout directly under its own directory. Its `.shortbow/` contains local prefix and ID reservations and project-relative archive and reopen journals. The folder name need not match the ID. Stop writers before relocating the whole directory, including hidden files. For collection projects, `project export <id>` copies prefix-owned reservations under the legacy lock, refusing pending move journals and preserving the legacy ledger. Change a machine locator via `project register <path> --replace` after retiring the old path.

Project directories use lowercase IDs; support folders match task filename stems. Stable IDs and prefix claim filenames retain their exact case. Keep `PROJECT.md` as a filename. Capture, route, and repository linking require an existing prefix-bearing project and never invent a project brief. No empty support folders, template hierarchy, history, or Base file is required for task operations.

Compared with a directory per task, flat definitions allow ordinary mobile notes to remain where they were captured. Support can be added without relocating the definition. This existing capture requirement settles the layout choice without implementing two storage models.

Every project has a mandatory, unique, immutable `prefix` matching `^[A-Z]+$` in its `PROJECT.md` frontmatter. This is separate from its lowercase project ID. A project with prefix `SB` allocates `T-SB00001` through `T-SB99999`; each prefix has an independent monotonically increasing sequence. Capture uses its resolved project's prefix. ID-less adoption uses the containing project's prefix. A task routed to another project keeps its original ID and prefix. Preserve all older GUID and unprefixed numeric IDs. Legacy ID-based support remains readable until healer migrates it to filename-stem naming without changing identity.

Reconcile matching-prefix identities and occupied definition/support names across the work root, including routed and archived tasks, before allocation. Permanently claim prefix ownership using exclusive publication under `.shortbow/prefixes/`; collection projects cannot reuse a prefix claimed in their shared ledger. Independent projects check available known claims; separate checkouts without a common ledger cannot coordinate allocation. Reserve each ID exclusively under `.shortbow/task-ids/` before saving its definition. Failed saves may leave gaps. Deletion and restart do not recycle IDs. Preserve both directories in backups and moves; deleting them loses evidence of historical ownership and deleted tasks. Fail at `99999` for the exhausted prefix without wrapping or exhausting other projects. These local filesystem operations do not coordinate independent devices through file sync. Never overwrite an existing note.

## Project bootstrap

`quest "Project Name" [--prefix <PREFIX>] [--project <id>] [--link] [--outcome <text>] [--milestone <text>] [--json]` creates a project brief from the embedded template and ensures sibling `projects/<id>/tasks/` and `projects/<id>/archive/` directories exist. A new project or existing prefixless project requires a prefix. When omitted, prompt on an interactive stdin/stderr terminal; noninteractive and JSON callers must supply `--prefix`. Never guess or derive the prefix from the name. Reject invalid or cancelled input before persistence. A registered project's existing prefix needs no prompt on repeat calls. Preserve the trimmed display name in the heading. Derive the lowercase project ID from the name; an explicit `--project` overrides derivation. Reject blank or multiline/control-character names and invalid IDs. Names without an ASCII ID require `--project`.

The brief has `kind: project`, the canonical `project` ID, required `prefix`, and `status: active`. For a new collection quest with `--link`, populate `repositories` and the Repositories and context section with the canonical recognized local root, not a nested working directory or guessed remote URL. This must work for Jujutsu-only roots without Git. Without linking, the repositories list remains empty. Its sections are Outcome, Current milestone, Milestones, Constraints and accepted decisions, Repositories and context, and Completion condition. The milestone table contains editable examples, not required stages. Embed the template in the CLI; do not depend on historical inputs or a checkout at runtime.

A new interactive quest prompts for Outcome and Current milestone when the caller has not supplied them. `--outcome` and `--milestone` supply nonempty, single-line text with surrounding spaces trimmed and skip their corresponding prompts. Blank answers or control characters are errors. JSON and noninteractive callers never prompt; omitted fields keep the embedded defaults for compatibility. Validate inputs and handle cancellation before project or binding writes. Repeated quest calls preserve existing brief bytes and do not prompt to replace their content. Valid template options on repeat calls do not rewrite or backfill that brief.

Create only missing plain storage by default. `quest --project-dir <path>` selects independent storage. Register its path unless `--link` selects repository-local discovery. Repeat calls with the existing prefix preserve brief bytes, tasks, and existing Base bytes. Preflight the Base destination before project writes; a directory or symlink is an error, not a file to replace. An explicit quest may add missing prefix metadata to a legacy brief, preserving its original metadata, comments, body, and line endings under a hash guard. Never change an existing prefix. Reject unsafe metadata, duplicate prefixes, unsafe paths, and non-file brief collisions before creating task storage. Install no example tasks or template hierarchy. Without `--link`, do not modify a repository marker. With it, validate the local project root and marker compatibility before project writes, then bind that root while preserving unrelated marker keys. Rebinding remains `project link <id> --replace`.

Return `name`, `project`, `prefix`, the brief `path`, `tasks_path`, `archive_path`, the brief byte `hash`, and `created`. Include `link_path` when linking. Human output prints the brief path.

## Obsidian task views

`tasks.base` resolves paths relative to its own folder and includes only immediate Markdown definitions in sibling `tasks/` and `archive/`, excluding nested support notes and explicit non-task kinds. Missing kind metadata is allowed for mobile captures. Completion must be absent or boolean; status metadata has no effect.

Open shows active-folder definitions with absent or false `done`. Done shows boolean `done: true` in either folder. All tasks shows both folders regardless of completion. Each table displays `file.name`, `note.id`, and `note.done`. Editing Done in Obsidian does not move files; the explicit archive sweep does. CLI done and reopen continue to move definitions and support folders normally.

Enable Bases explicitly with `project bases --enable` in a project below a real vault root. Per-project opt-in is machine-local. Enable and healer can publish a missing opted-in Base, preserving every existing regular file byte-for-byte. Disable clears the preference without deleting the file. The CLI does not need Obsidian or a Base to operate on tasks.

## Project healing

`healer [--project <id> | --all-projects] [--json]` explicitly reconciles existing projects with the current project structure. Without a selector it resolves the current project using the repository binding, then the configured default. Only explicit `--all-projects` checks all entries under `projects/`; an absent projects directory is an empty result in that mode. It never invents projects.

For each valid prefix-bearing project, ensure sibling `tasks/` and `archive/` directories exist. Recreate a missing Base only for an opted-in project in a valid vault. Validate these destinations before creating any; never replace files or follow symlinks. Normalize immediate task definition filenames in both folders to the capture kebab-case policy, including pending mobile captures. Rename identified support folders to match the definition filename stem, including legacy ID folders and support for later-renamed task files. Store a hidden `.shortbow-task-id` ownership file in managed support to retain the association through later renames; exclude it from artifact output and reserve it against user writes. Preserve definition bytes, IDs, support documents and their contents, completion state, project briefs, repository links, and namespace reservations. Skip explicit non-task notes and nested support files. Task names share a project-wide namespace across `tasks/` and `archive/`, including occupied support names. Reject collisions without merging, overwriting, or choosing suffixes. The same name is allowed in different projects. Reject unnormalizable filenames and tasks owned by pending move journals. Converging names are all reported, not assigned a winner. This command does not archive completed tasks.

Report missing or malformed briefs, missing prefixes, noncanonical project IDs, duplicate prefixes, conflicting permanent prefix claims, and unsafe paths for manual resolution rather than guessing. Inspect all project briefs and permanent prefix claims for conflicts even when repairing only the current or an explicitly selected project. Global safety checks do not authorize repairs outside the selected scope. Project validation issues block that project's repairs; individual filename issues leave those files unchanged while other filenames can be repaired. Existing prefix claims and ID reservations are never rebuilt or deleted. Historical uppercase project layouts and lifecycle statuses are not automatically converted. There is no project schema-version field.

JSON returns an array of `{ project, path, created, renamed, issues }`, with created directory or Base file paths, renamed `{ from, to }` paths, and diagnostic strings. Human output reports renames and distinguishes repaired, up-to-date, and needs-attention projects. Exit 0 means all selected projects are up to date after repair; exit 1 means unresolved issues and still emits the report. Invalid invocation uses exit 2. Configuration or top-level storage failures follow ordinary failure behavior. Repairs are idempotent, not transactional. Filename publication never overwrites a destination; interruption between publication and source removal can leave both names and requires manual collision resolution. Rerun after resolving reported issues. Healer does not rewrite Markdown links to renamed notes.

## Local project identity

At a local project root, `.shortbow.json` contains `{ "version": 1, "project": "foobar" }`. The project ID matches `^[a-z0-9][a-z0-9_-]*$`. It is not a path. Recognize `.jj` directories and `.shortbow.json` files alongside Git checkout and linked-worktree roots, including from nested directories. The nearest recognized root is the scope boundary. Never inherit an enclosing root's binding across a nearer root, even when the nearer root is unbound. Malformed or unsafe local markers fail closed rather than allowing a search past them. Git discovery remains read-only; Jujutsu-only and marker-only roots do not require Git. Several local roots can share a project ID.

Root markers must not be symlinks, including dangling links. `.jj` must be a directory; its contents are not inspected. `.shortbow.json` must be a regular file containing a valid UTF-8 binding. `.git` must identify a valid checkout or linked worktree through read-only Git discovery. Validate all markers at the nearest boundary. Plain unmarked directories cannot be linked.

`project link <project>` requires a registered prefix-bearing project and a recognized local root. It writes that root's marker plus any missing task directory. Preserve unknown marker keys. Repeating the same link is safe. Refuse a different binding without `--replace`. Invalid existing markers fail rather than being discarded. No commits or remote operations occur.

The user config selects the local work folder. The repo marker selects the project within it. Do not maintain a second global registry of repo paths.

## CLI and output

Entrypoint is `bun run src/cli.ts`. Package scripts provide `bun run shortbow -- ...`, `bun test`, and `bun run typecheck`. Document optional executable compilation with Bun.

Each data command accepts `--json`, which writes one JSON value to stdout. Diagnostics go to stderr. Human output is brief and includes saved paths for writes. Successful `quiver add` and `capture` commands print `<id> <path>` on one line, including with a custom filename.

Exit codes:

- 0: completed.
- 1: filesystem, configuration, parsing, or other operational failure. Never claim a failed save succeeded.
- 2: invalid invocation or missing input.
- 3: stale content, existing destination, conflicting binding, ambiguous identity, or a busy task lock.

JSON errors may go to stderr, but stdout must contain no success value on failure. Healer's exit-1 per-project report is an explicit exception, not a claim that all repairs succeeded. Capture success exposes `id`, `path`, its resolved `project` ID, and `hash`. `quiver list` returns an array; `nock` returns a task with loaded context. Write results expose their actual saved `path` and `hash`.

## Capture and discovery

Commands:

- `quiver add [--project <id>] [--json] <text>`
- `quiver add [--project <id>] [--json] --stdin`
- `quiver add [--project <id>] [--json] --file <path>`
- `quiver list [--project <id> | --all-projects] [--all] [--json]`
- `nock <id> [--project <id>] [--json]`
- `adopt <definition-path> --if-match <hash> [--json]`

Retain `capture` as an alias for `quiver add`, `list` for `quiver list`, and `show` for `nock`. Aliases share parsing, validation, and output with their canonical commands.

All capture input forms accept `--filename <name>` before the text begins. Normalize the filename stem to kebab-case and append `.md`. Split camel-case boundaries, decompose Unicode and strip combining marks, lowercase letters, replace runs of non-letter/non-number characters with a hyphen, and trim boundary hyphens. Retain non-Latin letters and numbers. Reject blank names, leading dots, path separators, control characters, non-`.md` extensions, and stems with no letters or numbers with exit 2 before allocation or storage writes. Omission uses the lowercase task ID, such as `t-sb00001.md`. The stem is the default Obsidian title; do not rewrite task prose or add separate title metadata. Never overwrite any existing destination, including a directory or symlink; collisions exit 3. Support folders use the same stem. Names must be unique across active and archived definitions and support within a project. Capture, support writes, adoption, route, completion, reopening, and healer check applicable collisions. Occupied lowercase ID-based filenames still reserve the corresponding ID namespace.

Project-scoped commands select `--project ID`, `--project-dir PATH`, or supported `--all-projects` explicitly. Otherwise resolve the nearest root's binding, then the configured default when unbound. A v1 binding names an ID resolved by machine config. A v2 binding names the ID and a relative path within the same root, with no symlinks, traversal, or nested root crossing. A fresh checkout with v2 does not require machine configuration. If a selected locator is invalid or broken, refuse rather than falling through. A valid matching v2 binding participates in exact-ID lookup; distinct paths for one ID are ambiguous. An explicit directory scope disambiguates without using the default.

Validate project existence uniformly for explicit, bound, and default selections. Keep prefix requirements separate from scope resolution: capture, route destinations, repository linking, and new-ID adoption require a registered prefix-bearing project; reads do not require a prefix. Healer reports prefix problems for manual resolution. Project creation belongs to `quest`.

Capture uses its resolved project's prefix and sequence. Treat literal arguments after `--` and flag-like words after the thought begins as text. Reject conflicting text input sources. Missing thought is a usage error; an unusable work root or failed save is operational failure. New captures store only thought and essential identity/completion metadata, without an empty planning form.

`quiver list` and `nock` never adopt or write, and reads never trigger archive processing. By default, listings discover open tasks in `tasks/` only, excluding completed tasks and `archive/`. `--all` includes completed tasks and archived definitions within the selected scope, including ID-less notes. It can be combined with `--all-projects`; task visibility and project scope are independent. Listing follows the project resolution rules above. `--all-projects` is supported by list, archive, and healer, includes machine-known projects and any visible v2-bound project without using the default. Reject combining it with either narrower selector. Discover only immediate `.md` definitions, not nested support. Task notes and plain mobile Markdown are discoverable; explicit non-tasks are excluded. Pending captures expose exact path/hash, `id: null`, and completion false when absent.

`adopt` supplies stable identity to an existing immediate mobile definition without moving it or altering its body. Its path must be within a project's `tasks/` or `archive/`, not inside a support folder. Preserve existing frontmatter and comments; add only missing task identity/completion fields. Unknown metadata, including `status`, is opaque. Only `done` controls completion; adoption supplies `done: false` when it is missing and preserves an existing boolean. Malformed identity or invalid declared `done` is an error. Repeating adoption of an already identified valid task is safe with its current hash.

ID-less adoption requires a containing registered prefix-bearing project. Do not guess a prefix or silently move the note.

Known task-ID operations, including `nock`, search active and archived project-owned tasks by exact stable ID, in the known set without using the configured default. A supported explicit selector constrains lookup to that project's active and archived tasks. Route is the exception: `--project` is its required destination, not a source restriction, and its source lookup stays global. Duplicate detection includes archives; duplicate IDs fail without picking one. No fuzzy title lookup. `nock` loads the task for work. It exposes `id`, `done`, `project`, `path`, `hash`, definition `content`, `project_path` when applicable, `checkpoint_path` or null, and `artifacts` as an array of exact supporting-file paths. It also reads the project brief into `project_content` and the current `resume.md` into `checkpoint_content`. Missing context is null; unsafe, unreadable, or invalid UTF-8 context is diagnosed and returned as null without hiding the task. Human output includes the loaded text and artifact list. Do not load artifact contents automatically.

## Project view

`project view [--project <id> | --project-dir <path>] [--audience human|agent] [--json]` reads one project's open tasks and notes without IDs. It does not adopt, archive or update records. It accepts the same `--priority`, `--overdue`, `--due-after`, `--due-before` and `--sort priority|due` options as `quiver list`. Filters apply before grouping, including to notes without IDs. An explicit sort uses list order for ties and replaces the audience's default task ordering.

JSON returns `project`, `audience`, `tasks`, `unregistered`, and `warnings`. Task rows contain `id`, `title`, `path`, optional `priority` and `due`, `overdue`, and `actions`. Each action has an `audience`, a `kind`, and a source `path`. Question actions include question `text` and a `ref`: `answer_question` points to `group/question`; `review_reply` points to `group/question/entry` for the latest user reply in the current open round. Resolved questions produce neither action. `plan` points to the raw capture and `continue` points to the checkpoint or task brief. The actions describe available work, not authorization. Open questions do not remove unrelated agent actions. Pending result approvals are not inferred without a result-review record type. Unregistered notes have `kind: register_note` and a `path`.

The default audience is `human`. Tasks with an action for that audience come first. Within each group, overdue tasks come first, followed by ascending priority and earliest due date. Unset values go last for each key, and ties preserve list order. Terminal text uses the same ordering and source references as JSON.
## Shell completion

`completion bash` and `completion zsh` emit sourceable shell integration without reading configuration. The integration requests candidates dynamically using `completion candidates <cursor> -- <words...>`, where cursor is a zero-based word index including the executable. An omitted empty word at the end may be represented by cursor equal to the word count. Valid requests return zero or more `token<TAB>description<NEWLINE>` rows, with no headers. A token is a command, subcommand, flag, or task ID. Only task IDs have descriptions, which are task titles; command and flag descriptions are empty. Invalid protocol envelopes exit 2; unavailable configuration or invalid scope produces no task candidates.

Suggest public top-level commands, command groups, aliases, valid subcommands, and completion shell modes in their respective command positions. Derive names from shared CLI validation metadata. Filter by the current token prefix. Command suggestions must work without initialization or task storage and must not leak into operand, file, text, or option-value positions. Double-tab listing and token-only insertion must work in actual Bash and zsh sessions.

When the current token starts with `-`, suggest flags supported by the current command or alias, plus `--help`. Also offer flags at empty arguments once required operands are satisfied and free text has not begun. Use the CLI's shared operand counts; keep task-ID suggestions in the first task-operand slot. Before a command or group subcommand, only `--help` is valid. Omit already supplied nonrepeatable flags, retain repeatable flags, and omit a project selector conflicting with an existing `--project` or `--all-projects`. Respect option-value positions, the literal `--` boundary, and the parser's capture/discussion text boundaries. Flags work without configuration or task reads. Do not add unsupported flags to commands for completion.

Complete only the first task-ID operand of supported commands and aliases, never file paths, option values, discussion group IDs, or free text. Resolve task suggestion scope from supported command-line `--project`, nearest local binding, then default project. Route's destination `--project` is not a source selector. Unlike exact-ID lookup, task suggestions are project-scoped and show only open identified tasks by default. No task-ID command currently supports `--all` or `--all-projects`; completion must not invent support. Where a command supports scope or visibility flags, parse them dynamically rather than configuring them at shell-integration load time. Commands without a task-ID operand receive no task-ID candidates regardless of flags. Do not restore removed unassigned storage or selectors.

Interpret static shell quotes and backslash escapes retained in completion words without evaluating variables or command substitutions. Selectors must resolve to literal project IDs; never use eval to normalize completion input.

Filter task candidates by the typed ID prefix. Omit duplicate IDs within the task candidate set. Use the filename stem as the title, matching Obsidian; for ID-named files use the first meaningful body line, skipping the managed Original capture and Current brief headings, with filename fallback. Remove protocol separators and terminal controls from display data. Treat titles as data, never code. Display commands and flags as bare names without generic labels. Zsh shows task titles beside ID matches; Bash prints a separate ID/title legend only for tasks and leaves native matches as bare tokens. Selection inserts only the token or ID. Completion does not prompt, mutate records, initialize storage, or edit shell configuration.

## Task priority

Task frontmatter may contain `priority`, a positive safe integer starting at 1. Lower numbers mean higher priority. Omission means unset, without a default or migration. Users may edit this metadata directly in Obsidian. Reject invalid declared values rather than coercing strings, fractions, zero, negatives, or null. Include priority in JSON task results when set.

`task <id> (--priority <number> | --clear-priority) [--if-match <definition-hash>] [--project <id>] [--json]` sets, changes, or removes only priority metadata. Preserve unrelated source bytes. Resolve IDs globally unless explicitly project-scoped, honor supplied hashes, reread before atomic replacement, and refuse pending move recovery and unsafe notes as with other definition writes.

`quiver list` and its `list` alias accept `--sort priority` and `--priority <number>`. Leave default ordering unchanged. Explicit priority sorting is numeric ascending with unset tasks last and existing order preserved for ties. Filtering matches exact numeric priority, excludes unset values, and does not implicitly sort. Both flags combine with existing visibility and project-scope flags and with each other.

## Task due dates

Task frontmatter may contain `due`, a valid YYYY-MM-DD calendar date in years 0001 through 9999. Omission means unset. Validate declared values during discovery, adoption, and mutation; do not coerce relative expressions, timestamps, null, or non-string values. Existing past dates remain valid. Preserve source layout and reject unsafe or duplicate due fields as with priority.

Capture accepts optional `--due <date>`. `task <id> --due <date>` sets or changes the date; `--clear-due` removes it. Task metadata commands accept exactly one of priority set/clear or due set/clear. Due writes use the existing task lock, global ID lookup unless project-scoped, optional definition hash, pending-route guard, internal reread and atomic replacement. Validate capture date input before preparing storage or allocating an ID. Include due in JSON task results and plain-text list rows when set.

Use @js-temporal/polyfill date-only arithmetic behind a shared strict parser. Accept explicit dates; today/tomorrow/yesterday; signed whole-number day/week/month/year offsets using d/day/days, w/week/weeks, mo/mos/month/months, y/yr/yrs/year/years; unsigned offsets prefixed with in or suffixed with ago; and next/last plus a full weekday name. Parsing is case-insensitive and consumes the entire trimmed input. Reject ambiguous m, compound or fractional offsets, time-of-day inputs, and out-of-range dates. Use one local today per operation; store resolved absolute dates. Next/last weekday is strictly after/before today. Month/year offsets clamp to the target month's last day. Setting permits today and rejects past dates, without preventing existing dates from becoming overdue.

Keep default listing order unchanged. --sort due means earliest first, undated last, stable ties. --overdue means strictly before local today. --due-after and --due-before are inclusive, composable date bounds; equal bounds select one day and reversed bounds fail. Filters use the same parser but allow past dates and past-relative expressions. Date filters exclude undated tasks, intersect with other filters, and combine with existing project and completion visibility selectors. Priority sorting remains available as a separate sort mode.

## Deliberate mutations

- `draw <id> --file <path> [--if-match <definition-hash>] [--danger-mode] [--project <id>] [--json]`
- `checkpoint <id> (--stdin | --file <path>) [--if-match <checkpoint-hash>] [--project <id>] [--json]`
- `fletch <id> (--file <path> [--name <name>] | --stdin --name <name>) [--project <id>] [--json]`
- `artifact list <id> [--project <id>] [--json]`
- `artifact replace <id> <name> (--file <path> | --stdin) --if-match <artifact-hash> [--project <id>] [--json]`
- `done <id> [--if-match <definition-hash>] [--project <id>] [--json]`
- `reopen <id> [--if-match <definition-hash>] [--project <id>] [--json]`
- `archive [--project <id> | --all-projects] [--json]`
- `route <id> --project <id> --if-match <definition-hash> [--json]`

Retain `update` as an alias for `draw`, and `artifact add` as an alias for `fletch`. Checkpoint and artifact list/replace remain separate commands.

All hashes are SHA-256 of the exact bytes read. Re-read before consequential mutations. Use adjacent temporary files and atomic replacement for existing files. Guard checks occur immediately before replacement, not only at initial lookup. Cleanup must not mask the original error. Do not follow symlinks out of owned destinations or overwrite an unrelated existing file.

`draw` prepares a task by saving a brief that clarifies the intended outcome, defines what done means, and sketches an approach where needed. It accepts caller-authored Markdown, does not generate a plan, and imposes no fixed template. It consumes replacement brief text, not a whole replacement record. Preserve the stable ID, original capture, done value, unknown frontmatter, and unrelated body content. On the first draw, append a clearly owned current-brief section without changing the existing body. This must work for adopted mobile notes without manual delimiter editing. On later draws, replace only that section. The implementation must make ownership explicit and detect ambiguous or damaged boundaries rather than guessing. Never mistake marker-like captured text for a CLI-owned brief, or interpret replacement frontmatter as permission to change completion or identity.

Draw and its update alias require `--if-match` by default. Explicit `--danger-mode` permits saving without a caller-supplied hash and risks overwriting a brief changed since the caller last read it. A supplied hash is always checked, including with the override. The override does not disable the internal reread and atomic replacement guard, route recovery checks, or note ownership and filesystem protections. Other commands reject this flag.

Checkpoint and artifact operations resolve support beside the actual definition, whether in `tasks/` or `archive/`. Checkpoint replaces only `resume.md`, lazily creating support storage. Initial creation needs no prior hash. Replacing an existing checkpoint requires its hash through `--if-match`, so agent callers can reject stale handoffs. Definition and completion stay byte-for-byte unchanged. Completed tasks need no checkpoint, but checkpoint operations do not implicitly reopen them.

`fletch` adds supporting material such as research, examples, screenshots, or evidence. It copies bytes without moving the source and fails on an existing destination. Replacement remains explicit and hash-guarded through `artifact replace`. Support binary data and stdin text. Use safe single filenames, rejecting absolute paths, traversal, nested paths, and symlink escapes. Reserve `resume.md` exclusively for checkpoint commands and `.shortbow-task-id` for internal support ownership. Artifact listing returns an array of `{ name, path, hash }`; checkpoint remains discoverable via `nock`.

Done sets `done: true` and moves a project definition and its optional `<task-filename-stem>/` support folder from `tasks/` into the sibling `archive/`. Reopen restores both to `tasks/` and sets `done: false`. Preserve the filename and all definition content other than the completion field, and preserve support contents. Repeating the desired completion state is safe. Before completing, `done` must verify the task’s question state as specified below. Honor a supplied hash and re-read even when no hash was supplied. Never change the definition's request or checkpoint as a side effect.

Route requires an existing prefix-bearing destination project in the same storage owner and preserves ID, prefix, filename, definition bytes, and support bytes. A task's prefix identifies its allocating project, not necessarily its current folder. Archived tasks route into the destination project's `archive/`, retaining their archived location. Validate project-owned journal paths during recovery. Never edit the repo marker. Preflight collisions, preserve retries, and retain enough evidence to recover interruptions without losing the only copy. This is a local filesystem operation, not a synchronization service.

## Durable questions and decisions

This section is the implementation target for the Q&A extension. The CLI records and validates; the agent asks, records attributed answers, decides what to clarify, and authors summaries. The task still has only boolean `done`. Commands use existing explicit task-ID lookup, project scope and `--json`; there is no global active task.

### Task-local records

Create files lazily inside the existing filename-stem support folder (e.g. `tasks/import-preview/` beside `tasks/import-preview.md`). There is no per-group subdirectory.

| File | Role |
| --- | --- |
| `questions-nnn.md` | Question-grouped discussion history, chronological within each question; derived YAML metadata |
| `sealed-nnn.md` | Published agent summary of the matching group, with CLI-managed provenance |
| `decision-digest.md` | Agent synthesis of all published seals, with CLI-managed source manifest |
| `resume.md` | Existing execution checkpoint, not a decision record |
| Task definition (outside support) | Requested outcome, scope, constraints, and completion criteria; update via `draw` |

Allocate the next unused group number under the task lock, never reusing a number. IDs have at least three digits (`001`, `002`, …, `1000`); numbering conveys no decision precedence. Questions use stable group-local IDs such as `q1`, `q2`. New discussion notes use level-2 headings such as `## q1: Short question title`, with replies, resolutions, and reopenings under the corresponding question in chronological order. CLI entries use a separate group-wide chronological sequence `e001`, `e002`, …, independent of their grouped display positions. Use relative, same-task references and keep source bytes independent of current paths and project names. No migration or bulk regrouping of existing notes is required.

The body, not frontmatter, is authoritative. Each CLI entry has a hidden `<!-- shortbow:entry {…} -->` marker on its own line containing JSON metadata (`id`, `question`, `type`, `speaker`, UTC `timestamp`, applicable references, and `length` in UTF-16 code units). After a blank line, the exact Markdown runs for that many code units. Neither the separator nor the newline after the payload is part of the text. The CLI uses the length to read the payload without treating any headings or marker-like text as new entries. Guarded writes insert new entries at the end of their question's discussion, preserve existing entry and reply bytes, and refresh derived frontmatter. Reads retain discussion order within each question. Reads do not rewrite the file. `healer` validates records and reports issues.

Each `ask` starts an open question. A `reply` adds evidence but does not resolve it. `resolve` requires accepted-answer text and can cite prior entries from the same question via `--from`. `reopen` requires an explanation, clears the current resolution and its supersession claims, and keeps all history. Reject redundant resolve and reopen events. `--speaker user|agent|unknown` defaults to `unknown` and records attribution, not an authenticated identity. An agent records the user's answer faithfully and writes its own concise resolution separately.

A nonempty group is resolved iff all questions are resolved. Project question status, current resolution pointers and group status into YAML (`kind: shortbow-questions`, schema version, group, optional title, status and question map). Stale derived metadata does not invalidate a valid body. An unsealed resolved group still accepts new questions or reopening; reopen a resolved question before recording another reply. A published seal blocks all discussion changes, even if the seal is malformed or its source no longer matches. There is no unseal; task reopening preserves seals. Discuss changes to sealed decisions in a new group.

### Obsidian replies

With every ask the CLI supplies an inert fenced, prefilled template for that question. While the question is open and the note unsealed, the user can fill in the sample and remove its enclosing code fences in place. No replacement empty template is required. Alternatively, copy the three lines without the enclosing fence beneath that question's latest discussion entry, before the next question heading:

```markdown
<!-- shortbow:reply question=q1 -->
Answer:
<!-- /shortbow:reply -->
```

Keep the markers on their own lines and fill in only the answer, inline after `Answer:` or beneath it, inside the markers. Marker-like lines inside backtick or tilde fenced code are literal; the reserved closing marker outside fences is structural. Fenced templates and empty answers are not recorded replies. Append a fresh copy for further answers; do not edit earlier entries. The block implies user attribution and needs no YAML edits, ID, timestamp, or mobile CLI.

During ordinary reads, derive `m-<SHA256>-<occurrence>` IDs. Hash the UTF-8 encoding of the question ID, a NUL separator, and the recorded answer text; count occurrences of that hash in body order, starting at 1 within each group. Repeated identical replies have distinct IDs; repeated reads, later appends, and moves preserve existing IDs. Authored time is unknown; never substitute template, filesystem, or sync time. Preserve chronological order within each question. `question show` and `nock` discover valid synced replies without import, expose their IDs and the updated whole-file hash, and `question resolve --from` accepts those IDs. The agent re-reads after sync and uses the existing reply rather than recording a duplicate. Diagnose malformed or duplicate-ID records without discarding user text.

### Command syntax

```text
hone <task> [--group <nnn>] [--title <text>]
     [--reconsiders <decision-ref>]...
     [--if-match <hash>] [--speaker <speaker>]
     (<text> | --stdin | --file <path>)

hone <task> [--group <nnn>] [--title <text>]
     [--if-match <hash>] [--speaker <speaker>]
     --batch (--stdin | --file <path>)

question list <task>
question show <task> <group> [<question>]

question reply <task> <group> <question>
         --if-match <hash> [--speaker <speaker>]
         (<text> | --stdin | --file <path>)

question resolve <task> <group> <question>
         --if-match <hash> [--from <entry-id>]...
         [--supersedes <decision-ref>]... [--speaker <speaker>]
         (<text> | --stdin | --file <path>)

question reopen <task> <group> <question>
         --if-match <hash> [--speaker <speaker>]
         (<text> | --stdin | --file <path>)

decision seal <task> <group>
         (--stdin | --file <path>) --source-hash <hash>

decision correct <task> <group>
         (--stdin | --file <path>) --source-hash <hash> --if-match <hash>

decision sources <task>

decision digest <task>
         (--stdin | --file <path>) --sources-file <path> [--if-match <hash>]

decision show <task> [<group>]
```

Require exactly one nonempty content source where applicable. Multiline content is data. Options precede positional text; everything after the first text argument is content. `hone` creates one group unless `--group` selects an existing unsealed group, which requires its current whole-file hash. `--title` applies only to creation. Plain-text input always creates one question, regardless of formatting. In batch mode `--stdin` or `--file` carries a JSON object such as:

```json
{"questions":[{"text":"Which formats should we support?"},{"text":"Should invalid rows stop the import?","reconsiders":["001/q2/e006"]}]}
```

Require a nonempty `questions` array, each with nonempty Markdown `text` and optional `reconsiders` decision-reference array. Reject unknown fields, caller-supplied IDs/statuses, malformed items, invalid references, positional text and command-level `--reconsiders`. `--json` affects output, not the input mode. Apply `--speaker` to all items. Validate all items and the group snapshot as one transaction, assign question and entry IDs in input order and publish exactly one file update. Any failure leaves no partial group or additions.

`question list` reports groups, counts, resolution status and sealing state. `question show` returns recorded exchanges and IDs and the entire group file’s hash even when showing one question. Mutations return group ID/status, question ID/status, appended entry ID, saved path and new whole-file hash. Batch returns the common group/path/hash and an ordered `questions` array with each `question_id`, `entry_id` and status, even for one item; human output lists all assigned questions.

### Guarded publications and references

A hash always covers exact full-file SHA-256 bytes. New groups and seals are exclusive creates. Existing-group mutations check `--if-match` against `questions-nnn.md`; there is no danger-mode bypass. A supplied target hash never authorizes creation when the target is absent. After a conflict, re-read and reconcile; never attach fresh hashes to prose prepared from older inputs.

- `decision seal`: check `--source-hash` against the question file the agent actually read, validate the record and require a nonempty fully resolved group with no existing seal. Publish the summary atomically and leave the source question file byte-for-byte unchanged. The CLI owns frontmatter: group, relative source filename and exact hash, UTC sealing time and final resolution references with supersessions generated from the source history. The agent summarizes every accepted answer with relevant constraints, exceptions, rationale and stable citations; tentative replies are not decisions.
- `decision correct`: require the unchanged original question source hash and `--if-match` for the current seal. Replace only the derived summary; preserve group/source identity, original sealing time and resolution references. A correction timestamp may change. The changed seal hash stales the digest. For changes to an accepted answer or corrections to the discussion itself, use a new question group instead.
- References such as `001/q1/e004` identify the final accepted resolution of a valid already-sealed group within the same task, not a transient resolution reopened before sealing. `--reconsiders` records a topic being revisited and does not change the prior decision. `--supersedes` explicitly replaces the referenced decision, not its whole group; omit it when retaining that answer. Do not infer precedence from dates, numbers or reconsideration. Review accepted but unsealed resolutions and pending supersessions before using an older digest. Report unresolved semantic conflicts and ask for clarification when needed rather than choosing the latest source. The CLI checks structure, references and provenance, not semantic accuracy.

### Digest snapshots and reads

`decision sources <task> --json` returns a consistent snapshot directly usable by `--sources-file`: `version`, `task`, `digest_hash` (null if absent), and a `sources` array with `group`, relative `file`, full-file `sha256` and exact full `content` (including frontmatter). The agent reads this snapshot and synthesizes all current sealed summaries, preserving still-applicable decisions and applying explicit supersessions. Consult the original discussions when uncertain. Do not merely concatenate summaries or append to the old digest.

Under the task lock, `decision digest` validates snapshot schema and task, a nonempty exact set of unique current sealed groups and permitted filenames, snapshot contents against their stated hashes, current file hashes, and seal provenance against question sources. This catches changed summaries and newly published or removed seals. Initial publication requires no digest present; replacement requires `--if-match` for the current digest. Atomically publish the body with CLI-managed source group/filename/hash manifest and timestamp (not embedded source contents). Seal and digest publication are separate: a successful seal flags that the digest needs updating; a digest failure preserves all seals and the previous digest.

`decision show <task>` reads the digest, or reads the named seal with a group argument. `nock`, `decision sources` and decision reads validate seal provenance against the question files before reporting current coverage. Compute coverage on demand against the complete valid source set, distinguishing missing, current, stale and invalid. Report missing/new/changed sources when stale. Current coverage is not proof of semantic accuracy or that all questions are settled.

`nock` retains definition, project context, checkpoint and artifact behavior. Expose digest content or path/hash and coverage; group IDs, titles, paths, full hashes, question status, current resolution references and sealing state; latest replies for open questions (IDs and text); and accepted answers in resolved-but-unsealed discussion, including relevant reconsideration and supersession references. If omitting exchange or accepted text in a compact view, mark the record as required follow-up reading. Make full history and summaries discoverable without loading every conversation. Invalid records produce path-specific warnings and visible invalid state, not a blocking Q&A error for `nock` or a silently empty result.

`done` blocks when a question is open or question state cannot be verified, including unreadable or inconsistent records that prevent verification. Tasks without Q&A, and tasks whose question state is verifiably resolved, need neither seals nor a current digest to complete. Digest freshness alone never gates completion. This check applies to CLI `done`; `archive` remains a move sweep for definitions already marked done. Reopen, routing, archive and support-folder repair preserve decision history, source bytes and relative references.

### Managed writes, local consistency, and recovery

Reserve `questions-nnn.md`, `sealed-nnn.md`, `decision-digest.md` and their managed document kinds against `fletch`, `artifact add/replace`, `adopt` and other generic writers. Artifact listing may expose them as managed. Preserve existing checkpoint and path-containment protections. Agents write only through CLI commands; the direct Obsidian reply block is a supported human exception, not a generic write interface. CLI restrictions cannot prevent unrelated processes from editing files.

Use an advisory task lock per storage owner: `<work_root>/.shortbow-task-lock` for collection projects and `<project-dir>/.shortbow-task-lock` for independent projects. A missing configured project directory cannot bypass the lock. Hold it across local task writes and moves (including route, archive, reopen and support repair), and for reads requiring a consistent task snapshot. Keep hash checks, state and source-set checks, allocation and atomic publication inside the lock. Busy returns a conflict (exit 3); the lock is transient and normally released when the command exits. After a crash, stale-lock cleanup is manual only: verify that no Shortbow process is active before removing the leftover lock and retrying. Do not confuse the lock with move journals or remove journals to clear a lock.

The lock coordinates local CLI processes, not external editors or iCloud. Keep one writer per task across devices, leave questions open while answers are expected, wait for sync, and re-read before resolving or sealing. If a delayed mobile edit lands in a sealed source, report the source-hash failure, preserve the text and block discussion writes. There is no direct automated recovery: inspect and preserve both the sealed history and late reply for manual reconciliation. Never silently merge, discard, unseal, or bless a mismatched hash. `healer` reports affected paths and recovery guidance without rewriting sealed questions or discarding seals. Use meaningful nonzero errors for missing inputs or records, invalid state, sealed writes, stale hashes or source sets, and integrity failures; failed publication preserves prior usable files.

## Recurring archive sweep and recovery

`shortbow archive [--project <id> | --all-projects] [--json]` scans active project `tasks/` for notes with boolean `done: true`. Without an explicit scope, resolve the repository project, then the configured default. `--all-projects` sweeps all projects. Reject combining project and all-project scopes.

Include ID-less phone/mobile notes. Move definitions and any identified support folders into that project's `archive/` without adopting notes, allocating IDs, or rewriting their contents. The boolean `done` property, exposed as an Obsidian property checkbox, is authoritative. Body checkboxes and opaque `status` metadata do not control completion. Do not coerce invalid declared completion values.

Examples:

```sh
shortbow archive
shortbow archive --project shortbow --json
shortbow archive --all-projects --json
shortbow done T-SB00001
shortbow nock T-SB00001 --json
shortbow reopen T-SB00001
```

The sweep is recurring, repeatable, and idempotent, not a one-time migration. It is not a watcher or sync service, and reads do not process completed notes automatically. Refuse destination overwrites and stale source content. Reuse move journals for identified multi-file archive/reopen moves. After interruption, retry the same command, retaining any supplied definition hash; verify completed moves and resume unfinished moves rather than overwriting or losing the only copy. An all-project sweep retries archive journals and does not repeat previously finished moves. Preserve journals on recovery failure rather than bypassing collision or stale checks.

## Verification

Run `bun test` and `bun run typecheck`. To verify the standalone build, run `bun run build` and try `dist/shortbow` against a temporary work folder. Use isolated fixtures to test checkout and linked-worktree discovery.
