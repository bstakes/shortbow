# Shortbow CLI

A standalone TypeScript/Bun CLI for local Markdown task records. Shortbow saves records; it does not execute tasks, run agents, commit code, or synchronize trackers.

**This README documents the new CLI.** `shortbow-starter/` is the unchanged historical Pi starter. Its lifecycle statuses, uppercase layout, templates, and Pi configuration are not requirements or configuration sources for this CLI. Nothing is migrated automatically.

## Install

From this checkout, with Bun installed:

```sh
bun install
bun run install:cli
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
bun run src/cli.ts config set --work-root /absolute/path/to/vault/work
bun run shortbow -- config show --json
bun run shortbow -- capture --json "Add a preview before importing"
bun test
bun run typecheck
bun run build                     # build only, to dist/shortbow
```

Unit tests live beside the modules they test in `src/`, using names such as `notes.test.ts` and `notes.boundaries.test.ts`. Integration tests live in `tests/integration/`; acceptance, installation, smoke, and end-to-end tests stay under `tests/`. Run `bun test src` for unit tests, `bun test tests` for integration and end-to-end checks, or `bun test` for everything.

The sole runtime package is pinned `yaml@2.9.1` (ISC). Bun bundles it into the standalone executable. Notes are parsed structurally and edited by source range, never reserialized.

## Configuration and repository linking

There is exactly one application configuration: `$XDG_CONFIG_HOME/shortbow/config.json`, or `~/.config/shortbow/config.json` when XDG_CONFIG_HOME is unset. `config set --work-root <absolute-path>` deliberately creates/updates this file, preserving unrelated keys. `config show --json` reports its exact path and absolute `work_root`. Old `~/.pi/agent/shortbow.json` files are never consulted.

From a Git checkout (including a linked worktree or a nested directory):

```sh
bun run shortbow -- project link foobar --json
bun run shortbow -- project link other --replace --json
```

This writes only the actual Git root's `.shortbow.json` plus necessary project storage. The marker is `{ "version": 1, "project": "foobar" }`; unrelated keys survive. A different binding requires `--replace`; invalid existing markers fail. Project IDs match `^[a-z0-9][a-z0-9_-]*$`. Several repos may use the same ID. No global repository registry, commit, or remote operation is involved.

## Storage

Relative to `work_root`:

```text
projects/foobar/PROJECT.md
projects/foobar/tasks/T-<uuid>.md    # authoritative definition
projects/foobar/tasks/T-<uuid>/     # optional, stable-ID support folder
  resume.md                        # current checkpoint only
  research.md                      # example artifact
unassigned/T-<uuid>.md              # General
unassigned/T-<uuid>/                # optional General support
```

Base directories are lowercase; stable-ID support folders use the ID exactly. Capture creates a definition and, for a new project, a minimal `PROJECT.md`, but no empty current-brief form, brief ownership metadata, support folder, or template hierarchy. Flat definitions let mobile notes stay in place; a directory-per-task model would require relocating ordinary mobile captures. Titles can change independently of IDs and filenames.

## Commands

Each data command supports `--json`: one JSON value on stdout, diagnostics on stderr. Human writes print their saved path. Options precede capture text; **everything after the first capture text argument is data**, including apparent flags. Use `--` for text that starts with a flag.

```sh
bun run shortbow -- capture [--general | --project foo] --json "A thought"
bun run shortbow -- capture [--general | --project foo] --stdin --json < thought.md
bun run shortbow -- capture [--general | --project foo] --file thought.md --json
bun run shortbow -- capture --json -- --literal-flag text
bun run shortbow -- list [--general | --project foo] --json
bun run shortbow -- show T-ID [--general | --project foo] --json
bun run shortbow -- adopt /absolute/path/to/work/unassigned/mobile.md --if-match HASH --json
bun run shortbow -- update T-ID --file brief.md --if-match HASH [--general | --project foo] --json
bun run shortbow -- done T-ID [--if-match HASH] [--general | --project foo] --json
bun run shortbow -- reopen T-ID [--if-match HASH] [--general | --project foo] --json
bun run shortbow -- checkpoint T-ID --stdin [--if-match HASH] [--general | --project foo] --json < handoff.md
bun run shortbow -- checkpoint T-ID --file handoff.md [--if-match HASH] --json
bun run shortbow -- artifact add T-ID --file sample.bin [--name sample.bin] [--general | --project foo] --json
bun run shortbow -- artifact add T-ID --stdin --name research.md --json < research.md
bun run shortbow -- artifact list T-ID [--general | --project foo] --json
bun run shortbow -- artifact replace T-ID research.md --file revised.md --if-match HASH [--general | --project foo] --json
bun run shortbow -- artifact replace T-ID research.md --stdin --if-match HASH --json < revised.md
bun run shortbow -- route T-ID (--project foo | --general) --if-match HASH --json
```

Square brackets and parentheses above describe alternatives; do not type them literally.

Capture routing is **explicit destination → current repo marker → General**. Overrides affect only one invocation. Invalid/contradictory routing, a missing `--project` value with usable literal/stdin/file input, or a malformed marker saves usable text once in General with a `warning`, exit 0, and the actual saved path. Explicit valid destinations bypass the marker entirely. Other commands reject invalid scopes. Capture never plans or executes the thought.

List uses the explicit destination or current repository default. Unscoped ID operations search all known destinations; a supplied scope constrains lookup. Duplicate IDs fail rather than choosing one. List/show do not write or adopt. Show returns definition content, exact hash, project brief path, optional checkpoint path, and artifact paths without loading artifact contents. Artifact list returns `{ name, path, hash }` entries; human rows show artifact names and paths. Malformed discovery entries are skipped with path-specific stderr diagnostics, without hiding valid tasks. An entry that may carry the requested ID still blocks that ID operation; duplicate IDs remain errors.

### Mobile adoption and deliberate writes

Ordinary immediate `.md` notes in `unassigned/` or `projects/<id>/tasks/` appear as pending captures (`id: null`, exact `path` and `hash`; completion defaults to false when absent). An existing boolean `done` is authoritative even before adoption; invalid declared completion is diagnosed, not coerced. Explicit non-tasks and nested support Markdown are not tasks. Run `adopt PATH --if-match HASH` to add only missing `kind: task`, stable `id`, and boolean `done` fields. It preserves the filename, existing raw metadata/comments, and body. Repeating adoption with the current hash is safe. Unknown metadata, including `status`, is opaque. Only `done` controls completion. Adoption supplies `done: false` when missing, preserves an existing boolean, and rejects invalid declared `done`.

Capture records store the thought and essential identity/completion metadata without an empty planning form. `update` consumes **brief text**, not replacement frontmatter. The first nonempty update automatically appends an owned Current brief section, including for adopted mobile notes; every original body byte stays intact. No manual delimiter editing is needed.

Only once useful brief content exists, Shortbow adds a `shortbow_brief` ownership token in frontmatter and matching whole-line boundary comments. Later updates replace only the content inside that token's boundaries. Originally captured delimiter-looking text is not treated as owned content. Original capture, ID, done state, unknown metadata, and unrelated body content remain untouched. Missing, repeated, damaged, inline, reversed, or injected owned boundaries are rejected, not guessed. Keep the ownership field and boundary comments intact. Bare ownership tokens in brief text are ordinary data. Blank briefs and replacement text containing managed marker syntax are rejected before saving. This includes loose, inline, or damaged Shortbow comments containing the current ownership token. Loose comments with other tokens remain ordinary data. A rejected update leaves the last valid note and its hash unchanged. Duplicate/unsafe identity metadata layouts and lossy UTF-8 rewrites are rejected; BOM-prefixed frontmatter requires manual cleanup.

`done`/`reopen` edit only the boolean completion field and are idempotent. Checkpoint replaces only `resume.md`; replacing an existing checkpoint requires its hash. Artifacts copy exact binary bytes or stdin text and leave the source untouched. Add refuses collisions; replace requires a hash. Artifact names are single filenames, not paths; `resume.md` is reserved. Support writes never alter the definition or completion. Missing support is normal; non-directory, symlinked, unreadable or otherwise unavailable support is diagnosed without hiding the definition or blocking definition-only edits. Support writes and route preflight reject unsafe/unavailable containers without following links or preparing destination project storage.

### Hashes, routing recovery, and limitations

Hashes are SHA-256 of exact saved bytes (for example, `sha256sum PATH`). Always use the relevant file's hash: definition for update/done/reopen/adopt/route, checkpoint for checkpoint replacement, artifact for artifact replacement. Re-read after a stale error and reconcile changes before retrying. Do not blindly substitute a new hash.

Existing-file writes use adjacent temporary files, recheck current bytes immediately before atomic replacement, and clean temporary files on failure. New files are published with an exclusive local hard-link so existing files cannot be overwritten. Symlinks at/below the configured root are rejected; the configured root's parent ancestry is trusted machine configuration.

Route preserves the ID, filename, definition bytes, and support bytes; it does not edit a repo marker. It preflights collisions, then records one narrow operation journal under `work_root/.shortbow/routes/` before moving anything. After interruption, retry **the same route command and definition hash**: completed moves are verified and unfinished moves resume. Journals are removed after success. Conflicting destinations, changed content, and unexpected files fail closed. Do not delete journals to force a retry: a partially moved task may have its definition and support in different locations. Inspect/reconcile unexpected external changes before retrying. This is local recovery, not a database or sync service.

Assume **one writer per task**. Hash checks and atomic replacement are not distributed locking; iCloud may expose old or simultaneous edits. Wait for sync and avoid editing the same task from two devices/agents at once. No watcher, server, filesystem-wide transaction, power-loss durability guarantee, or automatic conflict resolution is provided. Local hard-links and same-filesystem renames are required; an unsupported/cross-filesystem move fails safely and leaves its journal for diagnosis/retry. An interrupted route can temporarily expose support at the destination while its definition remains at the source.

Exit codes:

| Code | Meaning |
| --- | --- |
| 0 | Saved/completed, including General fallback with warning |
| 1 | Filesystem, configuration, parsing, or operational failure |
| 2 | Invalid invocation or missing input |
| 3 | Stale content, collision, conflicting binding, or ambiguous identity |

Failures never emit a success JSON value on stdout. No real vault or configuration is touched by the test suite; tests use isolated temporary fixtures, including Git roots and linked worktrees.
