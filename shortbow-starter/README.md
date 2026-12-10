# Historical Shortbow starter

These examples are for the original Pi and Obsidian workflow. They are not needed for the [current Shortbow CLI](../README.md), which uses a different task layout and configuration.

This kit is designed for Pi and Obsidian on the same laptop, with the existing
vault synchronized to mobile through iCloud. Updates are picked up when work
starts; no live monitoring is required.

## Add one small file to a repository

At the repository root, add `.shortbow.json`:

```json
{
  "version": 1,
  "project": "foobar"
}
```

The sample file is included under `repo/`. Change `foobar` to the stable
identifier of your project.

The marker selects `Work/Projects/foobar/` in your configured vault.
It contains no personal filesystem path. Several repositories can name
the same project. You can commit the marker so it travels with the repo.

Your laptop's vault path is configured once in `~/.pi/agent/shortbow.json`,
or the equivalent location in your configured Pi agent directory. The example
is `pi/shortbow.example.json`. The existing `Work` folder does not need to be
renamed.

## Daily use: the repo supplies the project

| Command | Behavior |
| --- | --- |
| `/capture Add a preview before importing` | Save a rough task in the current repo's project |
| `/work` | Review that project's captures and show up to three next tasks |
| `/work next` | Execute an eligible task in the current project |
| `/work T-123` | Resume a specific task in the current project |
| `/checkpoint` | Save the active task's handoff and pause |
| `/capture --project other-project Some thought` | Save directly in the specified project |
| `/capture -- --literal text` | Capture literal text beginning with an option-like word |

These are custom Pi prompt templates supplied by this kit. Capture routing is
interpreted by the workflow, not by Pi's own CLI:

```text
/capture [--project <id>] [--] <thought>
```

Explicit `--project` bypasses repository lookup for one capture. Otherwise,
use the current Git checkout/worktree root's binding, then configured
`default_project`. A missing binding may fall back; a present invalid or
broken binding fails. Invalid, repeated, or conflicting options fail too.
Capture never saves elsewhere with a warning. Every selected project must
exist; capture requires a registered prefix-bearing project.

An override changes neither the marker nor the working directory or active
task. The next plain capture resolves the current project again. Put options
before text; `--` makes the remaining text literal. A project mentioned in
the thought does not select it. Ask when a requested destination is ambiguous.

Known task-ID commands search active and archived project-owned records
globally unless an explicit project restricts lookup. Route requires an
explicit project destination and looks up its source globally. Duplicate IDs
fail. List, archive, and healer support `--all-projects` for project-owned
records only. List's `--all` separately includes done and archived tasks.
Healer defaults to the current project; broad repair needs explicit
`--all-projects`, while prefix safety checks remain global.

## Mobile capture: project locations

Configure one Obsidian Quick Capture location for each frequently used project:

- Name: the project name.
- Behavior: create a new note.
- Folder: `Work/Projects/<project>/Tasks`.
- Optional template: `Work/Templates/Mobile-capture.md`.
- Name: automatic, or your preferred unique generated name.

Pin the most-used project to a widget; other projects remain in the location
picker. An ordinary note created in the same Tasks folder is also valid.
The project is already known, so there is no later project-sorting step.

Mobile routing follows the project location you choose; it does not inspect
a repository marker.

Quick Capture is available in Obsidian 1.14+ on iOS 26+. Native voice capture
is available in the public Obsidian 1.15 release on iOS 26. Ordinary notes
and keyboard dictation are suitable alternatives.

## Files in each project

| Location relative to `Work/Projects/<project>/` | Purpose |
| --- | --- |
| `PROJECT.md` | Outcome, constraints, milestones, and repository links |
| `Tasks/` | Current task notes, from rough captures through done |
| `Tasks.base` | Optional Obsidian views over those same notes |
| `History/` | Created when a consequential older brief needs preserving |

A capture is the first version of a task note. Pi expands it in place while
preserving your original text. It maintains acceptance criteria, dependencies,
specification revisions, and a concise checkpoint. Work stays in the code
repository; the current task remains outside it.

## Install or update on your laptop

1. Unzip the package.
2. Start Pi in the unzipped folder.
3. Give Pi your vault's absolute path and ask it to follow `SETUP.md`.

Suggested request:

> Read SETUP.md and install or update Shortbow in my existing
> Obsidian vault at [vault path]. Preserve my existing task notes and Pi
> instructions. Enable repository-based project selection.

To link a particular code repository, also supply its path and project ID,
or add the included marker there yourself. The fictional foobar examples
stay in this package and are not installed as real tasks.

## Sharing

A shared project ID establishes identity. Collaborators still need access to
the intended shared task records, or to a deliberate tracker projection;
separate personal vaults do not automatically contain the same tasks.
This package does not include Jira or Linear synchronization.

## Verification and scope

This package contains Markdown instructions and templates, JSON examples,
and an optional Obsidian Base. It installs no runtime service or scheduler.

Its JSON, YAML frontmatter, and Base structure have been checked. Git root
discovery has been checked from a nested directory and a linked worktree.
The workflow has not been executed inside your Pi installation or vault.

After installation, check a normal repo capture and a
`--project <other-id>` capture. Then make another normal capture and confirm
it still goes to the original repo's project. The capture-only checklist in
`SETUP.md` covers these routes; it does not implement the sample tasks.

## Primary documentation

- [Pi prompt templates](https://pi.dev/docs/latest/prompt-templates)
- [Pi configuration and context discovery](https://pi.dev/docs/latest/configuration)
- [Obsidian iOS capture](https://obsidian.md/help/ios)
- [Obsidian 1.15 public mobile release](https://obsidian.md/changelog/2026-11-02-mobile-v1.15.0/)
- [Obsidian iCloud setup](https://obsidian.md/help/sync-notes)
- [Obsidian Bases](https://obsidian.md/help/bases)
- [Bases syntax](https://obsidian.md/help/bases/syntax)
