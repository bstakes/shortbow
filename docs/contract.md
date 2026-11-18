# Shortbow v1 contract

This is the approved implementation target. Current decisions here override the historical `shortbow-cli-handoff.md` and Pi starter. Shortbow uses TypeScript with Bun, flat task definitions, optional support folders, lowercase project paths, and application-owned configuration. Every project requires an explicit task-ID prefix. The base config selects an ordinary default project. Repo markers remain separate from machine configuration.

## Ownership and scope

Shortbow stores records. It does not reason about tasks, execute work, launch agents, commit code, watch folders, or synchronize trackers. Markdown is authoritative. No database or generated index is needed. The initial version assumes one writer per task. Hash checks reject edits based on a stale read; they do not promise distributed locking against iCloud or simultaneous external editors.

The starter and original handoff are historical inputs; keep their routing guidance consistent with this contract. New top-level documentation is authoritative for the CLI. Do not install anything into a real vault, Pi directory, or repository other than this checkout. Tests use isolated temporary folders.

## Storage and configuration

Use `$XDG_CONFIG_HOME/shortbow/config.json`, defaulting to `~/.config/shortbow/config.json`. This is one configuration location selected by the environment, not a fallback chain. Its `work_root` must be absolute. `default_project`, when present, is a canonical project ID, not a prefix or path. `config set --work-root <absolute-path>` updates storage; `config set --default-project <id>` independently selects an existing prefix-bearing project. Both preserve unrelated config keys and honor the mutation snapshot. `config show --json` exposes its exact path, work root, and `default_project`, null when unset. Do not read old Pi configuration or migrate vault data automatically.

`shortbow init [--work-root <absolute-path>]` creates configuration, defaulting the storage root to `~/shortbow`. It never overwrites an existing config. Storage directories are created on demand. Commands that need missing configuration fail with its path and instructions to run `shortbow init`.

Initial setup is `init`, `quest "Shortbow" --prefix SB`, then `config set --default-project shortbow`. Init creates no project and chooses no implicit default. Commands requiring a default fail with setup instructions when none is usable. Explicit projects, all-project listing, and global ID lookup do not require a default.

Paths relative to the configured work root:

- `projects/<project>/PROJECT.md`, the project brief.
- `projects/<project>/tasks.base`, optional Obsidian task views created by quest or healer.
- `projects/<project>/tasks/<capture-filename>.md`, the authoritative task definition.
- `projects/<project>/tasks/<capture-filename-stem>/`, optional support files matching the definition's filename stem.
- `projects/<project>/archive/`, completed definitions and their matching filename-stem support folders, with the same flat layout as `tasks/`.
- `.shortbow/prefixes/<PREFIX>`, a permanent prefix ownership claim containing its project ID.
- `.shortbow/task-ids/<id>`, a permanent task-ID reservation.

Project directories use lowercase IDs; support folders match task filename stems. Stable IDs and prefix claim filenames retain their exact case. Keep `PROJECT.md` as a filename. Capture, route, and repository linking require an existing prefix-bearing project and never invent a project brief. No empty support folders, template hierarchy, history, or Base file is required for task operations.

Compared with a directory per task, flat definitions allow ordinary mobile notes to remain where they were captured. Support can be added without relocating the definition. This existing capture requirement settles the layout choice without implementing two storage models.

Every project has a mandatory, unique, immutable `prefix` matching `^[A-Z]+$` in its `PROJECT.md` frontmatter. This is separate from its lowercase project ID. A project with prefix `SB` allocates `T-SB00001` through `T-SB99999`; each prefix has an independent monotonically increasing sequence. Capture uses its resolved project's prefix. ID-less adoption uses the containing project's prefix. A task routed to another project keeps its original ID and prefix. Preserve all older GUID and unprefixed numeric IDs. Legacy ID-based support remains readable until healer migrates it to filename-stem naming without changing identity.

Reconcile matching-prefix identities and occupied definition/support names across the work root, including routed and archived tasks, before allocation. Permanently claim prefix ownership using exclusive publication under `.shortbow/prefixes/`; two projects cannot claim the same prefix, even concurrently or after project deletion. Reserve each ID exclusively under `.shortbow/task-ids/` before saving its definition. Failed saves may leave gaps. Deletion and restart do not recycle IDs. Preserve both directories in backups and moves; deleting them loses evidence of historical ownership and deleted tasks. Fail at `99999` for the exhausted prefix without wrapping or exhausting other projects. These local filesystem operations do not coordinate independent devices through file sync. Never overwrite an existing note.

## Project bootstrap

`quest "Project Name" [--prefix <PREFIX>] [--project <id>] [--link] [--outcome <text>] [--milestone <text>] [--json]` creates a project brief from the embedded template and ensures sibling `projects/<id>/tasks/` and `projects/<id>/archive/` directories exist. A new project or existing prefixless project requires a prefix. When omitted, prompt on an interactive stdin/stderr terminal; noninteractive and JSON callers must supply `--prefix`. Never guess or derive the prefix from the name. Reject invalid or cancelled input before persistence. A registered project's existing prefix needs no prompt on repeat calls. Preserve the trimmed display name in the heading. Derive the lowercase project ID from the name; an explicit `--project` overrides derivation. Reject blank or multiline/control-character names and invalid IDs. Names without an ASCII ID require `--project`.

The brief has `kind: project`, the canonical `project` ID, required `prefix`, and `status: active`. For a new quest with `--link`, populate `repositories` and the Repositories and context section with the canonical recognized local root, not a nested working directory or guessed remote URL. This must work for Jujutsu-only roots without Git. Without linking, the repositories list remains empty. Its sections are Outcome, Current milestone, Milestones, Constraints and accepted decisions, Repositories and context, and Completion condition. The milestone table contains editable examples, not required stages. Embed the template in the CLI; do not depend on historical inputs or a checkout at runtime.

A new interactive quest prompts for Outcome and Current milestone when the caller has not supplied them. `--outcome` and `--milestone` supply nonempty, single-line text with surrounding spaces trimmed and skip their corresponding prompts. Blank answers or control characters are errors. JSON and noninteractive callers never prompt; omitted fields keep the embedded defaults for compatibility. Validate inputs and handle cancellation before project or binding writes. Repeated quest calls preserve existing brief bytes and do not prompt to replace their content. Valid template options on repeat calls do not rewrite or backfill that brief.

Create only missing storage, including the embedded `tasks.base` beside the brief. Repeat calls with the existing prefix preserve brief bytes, tasks, and existing Base bytes. Preflight the Base destination before project writes; a directory or symlink is an error, not a file to replace. An explicit quest may add missing prefix metadata to a legacy brief, preserving its original metadata, comments, body, and line endings under a hash guard. Never change an existing prefix. Reject unsafe metadata, duplicate prefixes, unsafe paths, and non-file brief collisions before creating task storage. Install no example tasks or template hierarchy. Without `--link`, do not read or modify a repository marker. With it, validate the local project root and marker compatibility before project writes, then bind that root while preserving unrelated marker keys. Rebinding remains `project link <id> --replace`.

Return `name`, `project`, `prefix`, the brief `path`, `tasks_path`, `archive_path`, the brief byte `hash`, and `created`. Include `link_path` when linking. Human output prints the brief path.

## Obsidian task views

`tasks.base` embeds table views adapted from the historical starter. It resolves paths relative to its own folder and includes only immediate Markdown definitions in sibling `tasks/` and `archive/`, excluding nested support notes and explicit non-task kinds. Missing kind metadata is allowed for mobile captures. Completion must be absent or boolean; status metadata has no effect.

Open shows active-folder definitions with absent or false `done`. Done shows boolean `done: true` in either folder. All tasks shows both folders regardless of completion. Each table displays `file.name`, `note.id`, and `note.done`. Editing Done in Obsidian does not move files; the explicit archive sweep does. CLI done and reopen continue to move definitions and support folders normally.

The CLI does not read this file for task operations or require Obsidian. Quest and healer publish only missing Bases, preserving every existing regular file byte-for-byte without parsing or upgrading it. The template ships inside the executable, with no runtime dependency on the starter. No plugin installation or configuration is performed.

## Project healing

`healer [--project <id> | --all-projects] [--json]` explicitly reconciles existing projects with the current project structure. Without a selector it resolves the current project using the repository binding, then the configured default. Only explicit `--all-projects` checks all entries under `projects/`; an absent projects directory is an empty result in that mode. It never invents projects.

For each valid prefix-bearing project, ensure sibling `tasks/` and `archive/` directories and `tasks.base` exist. Validate these destinations before creating any; never replace files or follow symlinks. Normalize immediate task definition filenames in both folders to the capture kebab-case policy, including pending mobile captures. Rename identified support folders to match the definition filename stem, including legacy ID folders and support for later-renamed task files. Store a hidden `.shortbow-task-id` ownership file in managed support to retain the association through later renames; exclude it from artifact output and reserve it against user writes. Preserve definition bytes, IDs, support documents and their contents, completion state, project briefs, repository links, and namespace reservations. Skip explicit non-task notes and nested support files. Task names share a project-wide namespace across `tasks/` and `archive/`, including occupied support names. Reject collisions without merging, overwriting, or choosing suffixes. The same name is allowed in different projects. Reject unnormalizable filenames and tasks owned by pending move journals. Converging names are all reported, not assigned a winner. This command does not archive completed tasks.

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
- 3: stale content, existing destination, conflicting binding, or ambiguous identity.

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

Project-scoped commands resolve explicit `--project` or supported `--all-projects`, then the nearest local project root's binding, then configured `default_project`. Explicit selectors bypass binding and default. A missing binding may fall back; a present invalid, unreadable, or broken binding fails, including a binding to a nonexistent project. Invalid IDs, repeated or conflicting selectors, and missing option values fail. Capture has no warning-based fallback. Overrides affect one invocation and never change config, marker, cwd, or active task.

Validate project existence uniformly for explicit, bound, and default selections. Keep prefix requirements separate from scope resolution: capture, route destinations, repository linking, and new-ID adoption require a registered prefix-bearing project; reads do not require a prefix. Healer reports prefix problems for manual resolution. Project creation belongs to `quest`.

Capture uses its resolved project's prefix and sequence. Treat literal arguments after `--` and flag-like words after the thought begins as text. Reject conflicting text input sources. Missing thought is a usage error; an unusable work root or failed save is operational failure. New captures store only thought and essential identity/completion metadata, without an empty planning form.

`quiver list` and `nock` never adopt or write, and reads never trigger archive processing. By default, listings discover open tasks in `tasks/` only, excluding completed tasks and `archive/`. `--all` includes completed tasks and archived definitions within the selected scope, including ID-less notes. It can be combined with `--all-projects`; task visibility and project scope are independent. Listing follows the project resolution rules above. `--all-projects` is supported by list, archive, and healer, bypasses binding and default, and covers only project-owned records. Reject combining it with `--project`. Discover only immediate `.md` definitions, not nested support. Task notes and plain mobile Markdown are discoverable; explicit non-tasks are excluded. Pending captures expose exact path/hash, `id: null`, and completion false when absent.

`adopt` supplies stable identity to an existing immediate mobile definition without moving it or altering its body. Its path must be within a project's `tasks/` or `archive/`, not inside a support folder. Preserve existing frontmatter and comments; add only missing task identity/completion fields. Unknown metadata, including `status`, is opaque. Only `done` controls completion; adoption supplies `done: false` when it is missing and preserves an existing boolean. Malformed identity or invalid declared `done` is an error. Repeating adoption of an already identified valid task is safe with its current hash.

ID-less adoption requires a containing registered prefix-bearing project. Do not guess a prefix or silently move the note.

Known task-ID operations, including `nock`, search active and archived project-owned tasks by exact stable ID, ignoring repository bindings and the configured default. An explicit `--project` constrains lookup to that project's active and archived tasks. Route is the exception: `--project` is its required destination, not a source restriction, and its source lookup stays global. Duplicate detection includes archives; duplicate IDs fail without picking one. No fuzzy title lookup. `nock` loads the task for work. It exposes `id`, `done`, `project`, `path`, `hash`, definition `content`, `project_path` when applicable, `checkpoint_path` or null, and `artifacts` as an array of exact supporting-file paths. It also reads the project brief into `project_content` and the current `resume.md` into `checkpoint_content`. Missing context is null; unsafe, unreadable, or invalid UTF-8 context is diagnosed and returned as null without hiding the task. Human output includes the loaded text and artifact list. Do not load artifact contents automatically.

## Task priority

Task frontmatter may contain `priority`, a positive safe integer starting at 1. Lower numbers mean higher priority. Omission means unset, without a default or migration. Users may edit this metadata directly in Obsidian. Reject invalid declared values rather than coercing strings, fractions, zero, negatives, or null. Include priority in JSON task results when set.

`task <id> (--priority <number> | --clear-priority) [--if-match <definition-hash>] [--project <id>] [--json]` sets, changes, or removes only priority metadata. Preserve unrelated source bytes. Resolve IDs globally unless explicitly project-scoped, honor supplied hashes, reread before atomic replacement, and refuse pending move recovery and unsafe notes as with other definition writes.

`quiver list` and its `list` alias accept `--sort priority` and `--priority <number>`. Leave default ordering unchanged. Explicit priority sorting is numeric ascending with unset tasks last and existing order preserved for ties. Filtering matches exact numeric priority, excludes unset values, and does not implicitly sort. Both flags combine with existing visibility and project-scope flags and with each other.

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

Done sets `done: true` and moves a project definition and its optional `<task-filename-stem>/` support folder from `tasks/` into the sibling `archive/`. Reopen restores both to `tasks/` and sets `done: false`. Preserve the filename and all definition content other than the completion field, and preserve support contents. Repeating the desired completion state is safe. Honor a supplied hash and re-read even when no hash was supplied. Never change the definition's request or checkpoint as a side effect.

Route requires an existing prefix-bearing destination project and preserves ID, prefix, filename, definition bytes, and support bytes. A task's prefix identifies its allocating project, not necessarily its current folder. Archived tasks route into the destination project's `archive/`, retaining their archived location. Validate project-owned journal paths during recovery. Never edit the repo marker. Preflight collisions, preserve retries, and retain enough evidence to recover interruptions without losing the only copy. This is a local filesystem operation, not a synchronization service.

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

## Verification and delivery

The parent owns `tests/acceptance.test.ts` and this contract. Implementation delegates cannot change these files or the original inputs. A writer may add unit tests beside the source files they support and integration, smoke, or end-to-end tests under `tests/`, and make source, package, README, and example changes in its declared scope.

Run a focused failing capture acceptance check before source exists. Implement and verify in dependency order: configuration/routing/capture/discovery, then definition/completion/adoption, then supporting files and routing moves. Each increment must pass its focused tests before depending on it. Record failures and reruns.

Final checks are `bun test`, `bun run typecheck`, a compiled CLI smoke test against an isolated work folder, direct inspection of generated Markdown/support bytes, and inspection of the actual diff with Jujutsu. Tests must cover repo roots and linked-worktree roots using isolated fixtures. Do not use mutating Git commands to prepare fixtures; build their metadata with filesystem APIs or use an approved Jujutsu operation. Never touch a real vault.

Both required read-only QA roles receive the same immutable prompt and cannot edit code. Reconcile all findings before any QA repair. Any accepted repair packet requires content-bound human approval. Stop before merge or deployment. No commit or publication is needed to demonstrate the local utility.
