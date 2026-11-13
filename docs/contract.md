# Shortbow v1 contract

This is the approved implementation target. `shortbow-cli-handoff.md` supplies the requirements. The handoff overrides the historical Pi starter. The user approved TypeScript with Bun, flat task definitions, optional support folders, lowercase directories, and application-owned configuration on 2026-11-12. Repo markers remain separate from machine configuration.

## Ownership and scope

Shortbow stores records. It does not reason about tasks, execute work, launch agents, commit code, watch folders, or synchronize trackers. Markdown is authoritative. No database or generated index is needed. The initial version assumes one writer per task. Hash checks reject edits based on a stale read; they do not promise distributed locking against iCloud or simultaneous external editors.

Keep `shortbow-starter/` and the original handoff unchanged as historical inputs. New top-level documentation is authoritative for the CLI. Do not install anything into a real vault, Pi directory, or repository other than this checkout. Tests use isolated temporary folders.

## Storage and configuration

Use `$XDG_CONFIG_HOME/shortbow/config.json`, defaulting to `~/.config/shortbow/config.json`. This is one configuration location selected by the environment, not a fallback chain. Its `work_root` must be absolute. `shortbow config set --work-root <absolute-path>` creates it deliberately and preserves unrelated configuration keys. `config show --json` exposes its exact path and work root. Do not read old Pi configuration or migrate existing vault data automatically.

Paths relative to the configured work root:

- `projects/<project>/PROJECT.md`, the project brief.
- `projects/<project>/tasks/<capture-filename>.md`, the authoritative task definition.
- `projects/<project>/tasks/<id>/`, optional support files keyed by stable ID.
- `unassigned/<capture-filename>.md`, General captures.
- `unassigned/<id>/`, their optional support files.

All directories created by Shortbow use lowercase names. Keep `PROJECT.md` as a filename, not a directory. Capture creates only the necessary destination and definition. A minimal project brief may be created without inventing a repository association. No empty support folders, template hierarchy, history, or Base file is mandatory.

Compared with a directory per task, flat definitions allow ordinary mobile notes to remain where they were captured. Support can be added without relocating the definition. This existing capture requirement settles the layout choice without implementing two storage models.

Use locally collision-resistant IDs, such as `T-<uuid>`. File creation must not overwrite an existing note. Titles can change without changing filenames or IDs.

## Repository identity

At the actual Git checkout or linked-worktree root, `.shortbow.json` contains `{ "version": 1, "project": "foobar" }`. The project ID matches `^[a-z0-9][a-z0-9_-]*$`. It is not a path. Use read-only Git root discovery, including from nested directories; do not search arbitrary parents for markers. Several repos can share a project ID.

`project link <project>` writes only that root's marker and necessary project storage. Preserve unknown marker keys. Repeating the same link is safe. Refuse a different existing binding unless the user explicitly passes `--replace`. Invalid existing markers fail rather than being silently discarded. No commits or remote operations occur.

The user config selects the local work folder. The repo marker selects the project within it. Do not maintain a second global registry of repo paths.

## CLI and output

Entrypoint is `bun run src/cli.ts`. Package scripts provide `bun run shortbow -- ...`, `bun test`, and `bun run typecheck`. Document optional executable compilation with Bun.

Each data command accepts `--json`, which writes one JSON value to stdout. Diagnostics go to stderr. Human output is brief and includes saved paths for writes.

Exit codes:

- 0: completed, including a capture saved in General with a routing warning.
- 1: filesystem, configuration, parsing, or other operational failure. Never claim a failed save succeeded.
- 2: invalid invocation or missing input.
- 3: stale content, existing destination, conflicting binding, or ambiguous identity.

JSON errors may go to stderr, but stdout must not contain a success value on failure. Capture success exposes `id`, `path`, `project` as a project ID or null for General, `hash`, and `warning` as a string or null. List returns an array. Show returns a task object. Write results expose their actual saved `path` and `hash`.

## Capture and discovery

Commands:

- `capture [--general | --project <id>] [--json] <text>`
- `capture [destination] [--json] --stdin`
- `capture [destination] [--json] --file <path>`
- `list [--general | --project <id>] [--json]`
- `show <id> [destination] [--json]`
- `adopt <definition-path> --if-match <hash> [--json]`

Capture routing is explicit destination, then current repo marker, then General. Explicit destination resolves before consulting any marker. It affects one invocation and never changes the marker, cwd, or active task. Treat content as data, including literal arguments after `--`. Argument parsing must not reinterpret flag-like words after the thought begins. Reject conflicting text input sources rather than silently losing one.

If a malformed marker, missing routing value, invalid project ID, or contradictory destination would prevent capture, preserve usable capture text once in General with a warning. Return exit 0 and the actual saved destination. Missing thought is a usage error; an unusable work root or failed write is an operational error. Other commands must reject invalid scopes rather than silently using General. A fresh capture stores only its thought and essential identity/completion metadata, with no empty current-brief form.

List and show never adopt files or otherwise write. Discover only immediate `.md` definitions in the selected tasks folder or General. A note with `kind: task` is a task; a plain mobile Markdown note without task metadata is a pending capture. Explicitly non-task notes are excluded. Nested support Markdown is never a task. Discovery exposes pending captures by exact path and hash with `id: null` and `done: false`.

`adopt` supplies stable identity to an existing immediate mobile definition without moving it or altering its body. Its path must be within a supported destination, not inside a support folder. Preserve existing frontmatter and comments; add only missing task identity/completion fields. Unknown metadata, including `status`, is opaque. Only `done` controls completion; adoption supplies `done: false` when it is missing and preserves an existing boolean. Malformed identity or invalid declared `done` is an error. Repeating adoption of an already identified valid task is safe with its current hash.

Unscoped ID operations search known destinations by exact stable ID. A supplied destination constrains lookup. Duplicate IDs fail without picking one. No fuzzy title lookup. Show exposes `id`, `done`, `project`, `path`, `hash`, definition content, `project_path` when applicable, `checkpoint_path` or null, and `artifacts` as an array of exact supporting-file paths. Do not load artifact contents automatically.

## Deliberate mutations

- `update <id> --file <path> --if-match <definition-hash> [destination] [--json]`
- `checkpoint <id> (--stdin | --file <path>) [--if-match <checkpoint-hash>] [destination] [--json]`
- `artifact add <id> (--file <path> [--name <name>] | --stdin --name <name>) [destination] [--json]`
- `artifact list <id> [destination] [--json]`
- `artifact replace <id> <name> (--file <path> | --stdin) --if-match <artifact-hash> [destination] [--json]`
- `done <id> [--if-match <definition-hash>] [destination] [--json]`
- `reopen <id> [--if-match <definition-hash>] [destination] [--json]`
- `route <id> (--project <id> | --general) --if-match <definition-hash> [--json]`

All hashes are SHA-256 of the exact bytes read. Re-read before consequential mutations. Use adjacent temporary files and atomic replacement for existing files. Guard checks occur immediately before replacement, not only at initial lookup. Cleanup must not mask the original error. Do not follow symlinks out of owned destinations or overwrite an unrelated existing file.

`update` consumes replacement brief text, not a whole replacement record. Preserve the stable ID, original capture, done value, unknown frontmatter, and unrelated body content. On the first update, append a clearly owned current-brief section without changing the existing body. This must work for adopted mobile notes without manual delimiter editing. On later updates, replace only that section. The implementation must make ownership explicit and detect ambiguous or damaged boundaries rather than guessing. Never mistake marker-like captured text for a CLI-owned brief, or interpret replacement frontmatter as permission to change completion or identity.

Checkpoint replaces only `resume.md`, lazily creating support storage. Initial creation needs no prior hash. Replacing an existing checkpoint requires its hash through `--if-match`, so agent callers can reject stale handoffs. Definition and completion stay byte-for-byte unchanged. Completed tasks need no checkpoint, but checkpoint operations do not implicitly reopen them.

Artifact add copies bytes without moving the source. It fails on an existing destination. Replacement is explicit and hash-guarded. Support binary data and stdin text. Use safe single filenames, rejecting absolute paths, traversal, nested paths, and symlink escapes. Reserve `resume.md` exclusively for checkpoint commands. Artifact listing returns an array of `{ name, path, hash }`; checkpoint remains discoverable via show.

Done and reopen change only the completion field. Repeating the desired completion state is safe. Honor a supplied hash and re-read even when no hash was supplied. Never change the definition's request or checkpoint as a side effect.

Route changes a task's destination while preserving ID, filename, definition bytes, and support bytes. It never edits the repo marker. Preflight collisions without overwriting. Repeating a completed route is safe when the supplied hash still matches. Handle filesystem failures and partial moves without losing the only copy; retain enough information to retry an interrupted move. This is a local filesystem operation, not a synchronization service.

## Verification and delivery

The parent owns `tests/acceptance.test.ts` and this contract. Implementation delegates cannot change these files or the original inputs. A writer may add unit tests beside the source files they support and integration, smoke, or end-to-end tests under `tests/`, and make source, package, README, and example changes in its declared scope.

Run a focused failing capture acceptance check before source exists. Implement and verify in dependency order: configuration/routing/capture/discovery, then definition/completion/adoption, then supporting files and routing moves. Each increment must pass its focused tests before depending on it. Record failures and reruns.

Final checks are `bun test`, `bun run typecheck`, a compiled CLI smoke test against an isolated work folder, direct inspection of generated Markdown/support bytes, and inspection of the actual diff with Jujutsu. Tests must cover repo roots and linked-worktree roots using isolated fixtures. Do not use mutating Git commands to prepare fixtures; build their metadata with filesystem APIs or use an approved Jujutsu operation. Never touch a real vault.

Both required read-only QA roles receive the same immutable prompt and cannot edit code. Reconcile all findings before any QA repair. Any accepted repair packet requires content-bound human approval. Stop before merge or deployment. No commit or publication is needed to demonstrate the local utility.
