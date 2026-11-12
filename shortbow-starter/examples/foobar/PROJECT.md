---
kind: project
project: foobar
status: active
repositories: []
---

# Foobar — illustrative project

This is a fictional example, not a live project or a claim about existing code.

## Outcome

A pilot customer can import a CSV and repeat the import safely.

## Current milestone

Build a usable import.

## Milestones

| Milestone | Exit condition |
| --- | --- |
| Explore | Identify how records are matched |
| Build | Import new records and update existing records |
| Validate | Verify repeat imports and manual-edit preservation |

## Constraints and accepted decisions

- Match records by an explicit source ID.
- Preserve fields a user has edited manually.
- Do not change authentication as part of import work.

## Repositories and context

No repository is configured in this example.

## Completion condition

Review the result against the task's current acceptance criteria; merge
implementation work when the real project's review process requires it.
