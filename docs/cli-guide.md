# Using the CLI

Shortbow stores Markdown task records. It does not execute a task when you capture, prepare, or complete one. Install and configure it using the [README](../README.md#install) first.

## Find command help

```sh
shortbow --help
shortbow quiver --help
shortbow quiver add --help
shortbow draw --help
shortbow question resolve --help
shortbow completion --help
```

Global help lists all commands. Command help shows the selected command and its options; group help lists that group's subcommands and their options. Data commands, aliases, and command groups accept `--help` without configuration, required operands, or file writes. For shell completion help, use `completion --help`, not `completion bash --help` or `completion zsh --help`.

Put `--help` before free text. In `shortbow quiver add "A thought" --help`, the apparent flag is part of the saved thought. A literal `--` also ends option parsing. The same rule applies to `hone` and question-writing commands after their required operands and first text argument.

Options vary by command. Use command-specific help to check which options it accepts. In particular, only list, archive, and healer support `--all-projects`. See the [README command reference](../README.md#commands) for scope and write rules, or the [contract](contract.md) for record formats.

## Capture a task

These examples assume the configured default or local binding selects the project you want. Check that selection before saving:

```sh
shortbow config show --json
shortbow quiver list --json
shortbow quiver add --filename "Import preview" --due tomorrow --json "Show a preview before importing CSV"
```

A local binding takes precedence over the configured default. To choose a project for this call, put `--project your-project-id` before the capture text. The project must already exist.

Capture returns an `id`, `path`, `project`, and definition `hash`. Use the returned ID in later calls. The examples below use `T-SB00001`; replace it with yours. Do not assume a particular sequence number.

Choose exactly one content source. These are alternatives, not three steps to run for one task:

```sh
shortbow quiver add --filename "Import preview" --json "Show a preview before importing CSV"
printf '%s\n' 'Show a preview before importing CSV' | shortbow quiver add --stdin --json
shortbow quiver add --file thought.md --json
```

`--file` reads content from an existing UTF-8 file. It does not choose the task filename. Use `--filename` for that. To capture text starting with a flag:

```sh
shortbow quiver add --json -- --literal-flag text
```

## See what needs attention

```sh
shortbow project view
shortbow project view --audience agent --json
shortbow project view --overdue --sort due
```

The human view puts tasks waiting for an answer or a reply review first. The agent view puts tasks with an available action first. Raw captures show as **Can help plan**; tasks with a saved brief or checkpoint show as **Can continue**. Those labels do not authorize implementation. A task can have an agent action and still need a human answer. Notes without task IDs appear separately.

Within each default group, overdue comes first, then priority, then due date. Explicit `--sort priority` or `--sort due` replaces that ordering. The project view accepts the same priority and date filters as `quiver list`. Use `--project` or `--project-dir` to select a different project. Either audience can use terminal text or `--json`.

Shortbow does not yet store result approvals, so this view does not guess which results are ready for review.
## Prepare, work, and resume

Load the task before editing it:

```sh
shortbow nock T-SB00001 --json
```

Read its definition, project context, checkpoint, question state, and artifact paths. `nock` does not load artifact contents. Write the brief in a temporary file outside managed task storage:

```sh
cat > brief.md <<'EOF'
## Outcome
Show CSV rows before importing them.

## Done criteria
The preview shows the parsed rows and cancelling leaves stored data unchanged.

## Approach
Inspect the importer and its tests, add the preview, then run the relevant tests.
EOF
```

Copy the definition `hash` from the latest `nock` result into `definition_hash`:

```sh
definition_hash='paste-the-definition-hash-here'
shortbow draw T-SB00001 --file brief.md --if-match "$definition_hash" --json
```

`draw` saves the brief. It does not start work. If the hash is stale, reload and reconcile the changes before retrying. Do not substitute a fresh hash without reading the new content.

After doing some work, save a handoff when you need to stop:

```sh
printf '%s\n' 'Preview added. Next: test cancellation and malformed CSV.' > handoff.md
shortbow checkpoint T-SB00001 --file handoff.md --json
shortbow artifact list T-SB00001 --json
```

That checkpoint command creates the first checkpoint. Replacing one requires `--if-match` with the SHA-256 of the existing checkpoint file, not the definition hash. Its path and current contents are available through `nock`. For example, `shasum -a 256 /path/to/resume.md` prints the hash on macOS. Read the file before replacing it.

For a blocking requirement question, use the [questions and decisions workflow](../README.md#durable-questions-and-decisions), rather than treating a checkpoint as an accepted decision.

## Complete or reopen

Check the actual result against the brief and project completion conditions. Run the required verification yourself. Reload with `nock`, review any question state, and copy the latest definition hash before completing:

```sh
shortbow nock T-SB00001 --json
definition_hash='paste-the-latest-definition-hash-here'
shortbow done T-SB00001 --if-match "$definition_hash" --json
shortbow quiver list --all --json
```

`done` marks the task complete and moves its definition and support folder into the project's archive. Open questions or unverifiable question state block completion. `--all` includes completed and archived tasks in the current scope; it does not select other projects.

To restore the task, load it again and use the hash returned after completion:

```sh
shortbow nock T-SB00001 --json
definition_hash='paste-the-archived-definition-hash-here'
shortbow reopen T-SB00001 --if-match "$definition_hash" --json
```

Known task IDs are searched across projects unless `--project` restricts lookup. You do not need to change the default project to reopen an archived task.
