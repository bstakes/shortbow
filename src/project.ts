import { isMap, isScalar } from 'yaml';
import { editable, parseNote } from './notes.ts';
import { fail } from './storage.ts';

export function validPrefix(prefix: string): boolean {
  return typeof prefix === 'string' && prefix.length > 0 && !/[^A-Z]/.test(prefix);
}

function projectNote(raw: string, project: string) {
  const note = parseNote(raw);
  editable(note);
  // These project identity fields need the same unambiguous, single-line
  // layout as the task identity fields checked by editable.
  if (isMap(note.document?.contents)) for (const pair of note.document.contents.items) {
    if (!isScalar(pair.key) || !['project', 'prefix'].includes(String(pair.key.value))) continue;
    const key = String(pair.key.value), value = pair.value;
    const offset = pair.key.range![0];
    if ((offset > 0 && note.front![offset - 1] !== '\n') ||
        pair.key.type !== 'PLAIN' || pair.key.source !== key ||
        pair.srcToken?.start.some(t => t.type === 'explicit-key-ind') ||
        note.front!.slice(pair.key.range![1], pair.key.range![1] + 1) !== ':') fail(`Unsafe ${key} field layout`);
    if (!isScalar(value) || !value.range || value.type === 'BLOCK_LITERAL' || value.type === 'BLOCK_FOLDED' ||
        /[\r\n]/.test(note.front!.slice(value.range[0], value.range[1]))) fail(`Unsafe ${key} field`);
  }
  const m = note.metadata;
  if (m.kind !== undefined && m.kind !== 'project') fail('Invalid project kind');
  if (m.project !== undefined && m.project !== project) fail('Invalid project identity');
  if (m.prefix !== undefined && (typeof m.prefix !== 'string' || !validPrefix(m.prefix))) fail('Invalid stored project prefix');
  return note;
}

export function readProjectPrefix(raw: string, project: string): string | null {
  return (projectNote(raw, project).metadata.prefix as string | undefined) ?? null;
}

export function projectPrefixText(raw: string, project: string, prefix: string, portable = false): string {
  if (!validPrefix(prefix)) fail('Invalid project prefix');
  const note = projectNote(raw, project);
  if (note.metadata.prefix !== undefined) {
    if (note.metadata.prefix !== prefix) fail('Project prefix is immutable');
    if (!portable || note.metadata.project !== undefined) return raw;
  }
  const additions: string[] = [];
  if (note.metadata.kind === undefined) additions.push('kind: project');
  if (note.metadata.project === undefined) additions.push(`project: ${JSON.stringify(project)}`);
  if (note.metadata.prefix === undefined) additions.push(`prefix: ${prefix}`);
  const n = note.newline;
  if (note.front === null) return `---${n}${additions.join(n)}${n}---${n}${raw}`;
  const start = raw.indexOf('\n') + 1;
  return raw.slice(0, start) + additions.join(n) + n + raw.slice(start);
}

export interface ProjectTemplate { outcome?: string; milestone?: string }

export function validateProjectTemplate(input: ProjectTemplate): ProjectTemplate {
  const result: ProjectTemplate = {};
  for (const key of ['outcome', 'milestone'] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value !== 'string' || !value.trim() || /[\x00-\x1f\x7f\u0085\u2028\u2029]/.test(value)) fail(`Project ${key} must be nonempty, single-line text`, 2);
    result[key] = value.trim();
  }
  return result;
}

export function projectBrief(name: string, project: string, prefix: string, input: ProjectTemplate = {}, repository?: string) {
  if (!validPrefix(prefix)) fail('Invalid project prefix');
  const { outcome, milestone } = validateProjectTemplate(input);
  return `---
kind: project
project: ${JSON.stringify(project)}
prefix: ${prefix}
status: active
repositories: ${JSON.stringify(repository === undefined ? [] : [repository])}
---

# ${name}

## Outcome

${outcome ?? 'What useful result this project should produce.'}

## Current milestone

${milestone ?? 'The current stage or next demonstrable result.'}

## Milestones

| Milestone | Exit condition |
| --- | --- |
| Explore | Major uncertainty resolved and approach chosen |
| Build | Core workflow demonstrated |
| Validate | Required behavior and important edge cases verified |
| Release | Intended audience can use the result |

Adapt or remove these example stages. Do not impose them on every project.

## Constraints and accepted decisions

Only current constraints and decisions that affect multiple tasks.

## Repositories and context

${repository === undefined ? 'Repository identity and local path when known; important documents or designs.\nA project may exist before a repository does.' : `Local repository root: ${JSON.stringify(repository)}`}

## Completion condition

What counts as done for tasks here: for example accepted review and merge,
or a verified deliverable for research work.
`;
}
