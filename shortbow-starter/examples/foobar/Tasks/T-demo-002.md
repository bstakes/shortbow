---
kind: task
id: T-demo-002
status: ready
milestone: Build
spec_revision: 2
depends_on:
  - T-demo-001
incorporated_from: []
external_links: []
---

# Repeat an import without losing manual edits

Illustrative example only. No implementation has been performed.

## Original capture

Foobar should handle uploading the same CSV again.

## Current brief

### Outcome and scope

Match records by source_id, insert new records, and update matching
records while preserving fields a user has edited manually.

### Done when

- [ ] Repeating an unchanged import creates no duplicate records.
- [ ] Changed imported values update fields that were not manually edited.
- [ ] Manually edited values are preserved.
- [ ] The result reports inserted and updated counts.

### Context

See the project brief and T-demo-001's example identity decision.

## Current checkpoint

Working revision: 2.
Completed: the brief incorporates the manual-edit requirement.
Remaining: implementation and verification.
Next action: inspect how the actual application records manual edits.
Work location: select the real repository before any implementation.
Uncommitted work: none created in this example.
Verification: not run.
Blocker: none assumed; investigate the data model first.

## Accepted changes

Revision 2: preserve fields edited manually by a user.
The initial brief only specified safe repeat imports. The current brief
contains the new requirement; a resumed agent should work from it.
