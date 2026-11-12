# Shortbow

Capture a thought where it belongs. Let Pi prepare and execute the work.
Keep one current task record across code branches and agent sessions.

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
| `/capture --general Some thought` | Save in the General inbox, even inside a linked repo |
| `/capture --project other-project Some thought` | Save directly in the specified project |
| `/capture -- --general should be a supported flag` | Capture literal text beginning with an option-like word |

These are custom Pi prompt templates supplied by this kit. Capture routing is
interpreted by the workflow, not by Pi's own CLI:

```text
/capture [--general | --project <id>] [--] <thought>
```

An explicit `--general` or `--project` bypasses repository lookup and applies
only to that capture. It does not change your working directory, repo marker,
or active task. The next ordinary capture still uses the repo's project.
`/work` continues to use its normal project-selection rules; `/checkpoint`
continues the active task, including after a capture sent elsewhere.

With no override, capture reads `.shortbow.json` at the current Git
checkout/worktree root. If there is no valid marker, it preserves the thought
in the General inbox at `Work/Unassigned/`. A malformed marker is reported
alongside that capture. An old conversation never overrides the current repo.

Missing option values, contradictory routing options, or invalid project IDs
also preserve the full raw capture in General with a routing issue, rather
than silently using the repo's project. `--` ends option parsing, so the text
after it is treated literally.

The optional global instruction snippet applies the same rules to deliberate
requests such as “capture this in general” or “capture this for bar.” Merely
mentioning another project in the thought does not change its destination.

## Mobile capture: project locations and General

Configure one Obsidian Quick Capture location for each frequently used project:

- Name: the project name.
- Behavior: create a new note.
- Folder: `Work/Projects/<project>/Tasks`.
- Optional template: `Work/Templates/Mobile-capture.md`.
- Name: automatic, or your preferred unique generated name.

Pin the most-used project to a widget; other projects remain in the location
picker. An ordinary note created in the same Tasks folder is also valid.
The project is already known, so there is no later project-sorting step.

Optionally add a location named **General** that creates new notes in
`Work/Unassigned/`. Choose it for thoughts that do not belong to the project
you are currently working on, or whose project you have not decided yet.
Mobile routing follows the location you choose; it does not inspect a repo
marker.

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

The **General inbox** uses the existing `Work/Unassigned/` folder, so existing
notes do not need to move. It receives intentional General captures and
captures without a valid project route. Known projects receive their captures
directly unless General was explicitly selected.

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

After installation, check a normal repo capture, a `--general` capture, and a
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
