#!/usr/bin/env bun
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { configInit, configSet, configShow, Shortbow, type Scope } from './shortbow.ts';
import { Failure, fail } from './storage.ts';
import { decodeText } from './notes.ts';
import type { Discussion } from './discussion.ts';
import { resolveProjectPrefix, resolveProjectTemplate } from './prefix-prompt.ts';

const usage = `Usage: shortbow <command> [options]

Commands:
  init [--work-root <absolute-path>]      Create configuration, default ~/shortbow
  config show                           Show configuration
  config set [--work-root <path>] [--default-project <id>]
                                        Set storage or default project
  project link <project> [--replace]     Link the nearest local project root
  quest <name> [--prefix <PREFIX>] [--project <id>] [--link]
        [--outcome <text>] [--milestone <text>]
                                        Create a project; prompt for prefix, outcome and milestone
  healer [--project <id> | --all-projects]
                                        Repair the current project, or all with --all-projects
  quiver add [--filename <name>] [--due <date>] [<text> | --stdin | --file <path>]
                                        Capture a task
  quiver list [--all] [--all-projects]   List open tasks, or all with --all
  nock <id>                             Load a task, its context and decisions
  task <id> (--priority <number> | --clear-priority | --due <date> | --clear-due)
            [--if-match <hash>]          Set or clear task metadata
  adopt <path> --if-match <hash>         Adopt a Markdown task
  draw <id> --file <path> [--if-match <hash>] [--danger-mode]
                                        Save a brief; hash required unless danger mode
  done <id> [--if-match <hash>]          Complete and archive a task
  reopen <id> [--if-match <hash>]        Restore a task to active storage
  archive [--project <id> | --all-projects]
                                        Archive tasks already marked done
  checkpoint <id> (--stdin | --file <path>) [--if-match <hash>]
                                        Save a checkpoint
  fletch <id> (--stdin --name <name> | --file <path> [--name <name>])
                                        Add an artifact
  artifact list <id>                    List artifacts
  artifact replace <id> <name> (--stdin | --file <path>) --if-match <hash>
                                        Replace an artifact
  route <id> --project <id> --if-match <hash>
                                        Move a task

Questions and decisions:
  hone <task> [--group <nnn> --if-match <hash> | --title <text>]
       [--speaker <speaker>] [--reconsiders <ref>]... (<text> | --stdin | --file <path>)
                                        Ask one Markdown question
  hone <task> [--group <nnn> --if-match <hash> | --title <text>]
       [--speaker <speaker>] --batch (--stdin | --file <path>)
                                        Ask several questions from a JSON file or stdin
  question list <task>                  List question groups and their state
  question show <task> <group> [<question>]
                                        Read exchanges and the full group hash
  question reply <task> <group> <question> --if-match <hash> [--speaker <speaker>]
                 (<text> | --stdin | --file <path>)
                                        Record a reply to an open question
  question resolve <task> <group> <question> --if-match <hash> [--speaker <speaker>]
                   [--from <entry-id>]... [--supersedes <ref>]... (<text> | --stdin | --file <path>)
                                        Record the accepted answer
  question reopen <task> <group> <question> --if-match <hash> [--speaker <speaker>]
                  (<text> | --stdin | --file <path>)
                                        Reopen an unsealed question with an explanation
  decision seal <task> <group> --source-hash <hash> (--stdin | --file <path>)
                                        Seal a resolved group with a summary
  decision correct <task> <group> --source-hash <hash> --if-match <hash>
                   (--stdin | --file <path>)
                                        Correct a seal without changing its discussion
  decision sources <task>               Read sealed sources; --json exports a snapshot
  decision digest <task> --sources-file <path> [--if-match <hash>] (--stdin | --file <path>)
                                        Publish a digest from the full snapshot
  decision show <task> [<group>]        Read the digest or a group's sealed summary

Options:
  --help                  Show this usage information
  --json                  Print results as JSON
  --project <id>          Select a project
  --prefix <PREFIX>       Required project ID prefix, uppercase letters only
  --outcome <text>        Set a new project outcome, single-line text
  --milestone <text>      Set its current milestone, single-line text
  --default-project <id> Set the configured default project
  --all-projects          Select all projects instead of the current project
  --all                   Include done and archived tasks when listing
  --priority <number>     Set priority or filter by exact priority, positive integers only
  --clear-priority        Remove task priority
  --sort priority|due     Sort ascending, unset last; preserve ties
  --due <date>            Set a due date, YYYY-MM-DD or relative, e.g. 5d, 1w, 2mo
  --clear-due             Remove the due date
  --overdue               List tasks due strictly before local today
  --due-before <date>     List tasks due on or before this date
  --due-after <date>      List tasks due on or after this date
  --stdin                 Read input from stdin
  --file <path>           Read input from a file
  --filename <name>       Set a kebab-case task filename, optional .md
  --name <name>           Set an artifact filename
  --if-match <hash>       Require the current file's SHA-256 hash
  --danger-mode           Allow draw/update without a caller hash; supplied hashes still checked
  --replace               Replace an existing local binding
  --link                  Link the local root when creating a project
  --work-root <path>      Set an absolute storage root
  --                      Treat remaining arguments as text

Options vary by command. Put options, including --json, before the first text
argument; everything after it is content, including flags. For hone and question
writes, positional text follows the required operands. With --batch, supply
{"questions":[{"text":"…","reconsiders":["001/q1/e004"]}]} (reconsiders is optional).
--speaker is user, agent, or unknown (default). --from cites evidence in the same
question; --reconsiders and --supersedes use refs like 001/q1/e004. To replace a
digest, pass its current hash as --if-match. --source-hash is the full group hash.
Project scope uses --project or --all-projects, then a local binding, then the
configured default. The nearest .git checkout, .jj directory, or .shortbow.json
file is the local root. Never inherit bindings across nearer roots. Unbound roots
use the default; unsafe markers and broken bindings fail. Explicit selectors bypass
discovery. Roots without .git need no Git. Linking requires an existing local root.
Known task IDs are looked up across projects unless --project restricts lookup.
Route requires an explicit destination.
Support folders match task filename stems. Names must be unique across a project's
tasks/ and archive/ directories. Healer repairs existing support folder names.

Aliases: capture = quiver add, list = quiver list, show = nock,
         update = draw, artifact add = fletch`;

export interface Options extends Scope {
  json?: boolean; help?: boolean; stdin?: boolean; file?: string; filename?: string; 'if-match'?: string; 'danger-mode'?: boolean; name?: string; replace?: boolean; link?: boolean; prefix?: string; outcome?: string; milestone?: string; 'default-project'?: string; 'work-root'?: string; 'all-projects'?: boolean; all?: boolean; priority?: string; 'clear-priority'?: boolean; sort?: string;
  group?: string; title?: string; speaker?: string; batch?: boolean; reconsiders?: string[]; from?: string[]; supersedes?: string[]; 'source-hash'?: string; 'sources-file'?: string;
  due?: string; 'clear-due'?: boolean; overdue?: boolean; 'due-before'?: string; 'due-after'?: string;
}
function parse(args: string[], textAfter?: number) {
  const options: Options = {}, positional: string[] = [];
  const flags = new Set(['json', 'help', 'stdin', 'replace', 'link', 'all-projects', 'all', 'danger-mode', 'clear-priority', 'clear-due', 'overdue', 'batch']);
  const valued = new Set(['project', 'prefix', 'outcome', 'milestone', 'default-project', 'file', 'filename', 'if-match', 'name', 'work-root', 'priority', 'sort', 'due', 'due-before', 'due-after', 'group', 'title', 'speaker', 'source-hash', 'sources-file']);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--') { positional.push(...args.slice(i + 1)); break; }
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const repeatable = key === 'reconsiders' || key === 'from' || key === 'supersedes';
      if (!repeatable && !flags.has(key) && !valued.has(key)) fail(`Unknown option: ${arg}`, 2);
      if (!repeatable && Object.hasOwn(options, key)) fail(`Repeated option: ${arg}`, 2);
      if (flags.has(key)) Object.assign(options, { [key]: true });
      else {
        const value = args[i + 1];
        if (value === undefined || value.startsWith('--')) fail(`Missing value for ${arg}`, 2);
        i++;
        if (repeatable) (options[key] ??= []).push(value);
        else Object.assign(options, { [key]: value });
      }
    } else {
      positional.push(arg);
      if (textAfter !== undefined && positional.length > textAfter) { positional.push(...args.slice(i + 1)); break; }
    }
  }
  return { options, positional };
}
export function input(options: Options, positional: string[] = [], binary = false): string | Buffer {
  const count = Number(!!options.stdin) + Number(options.file !== undefined) + Number(positional.length > 0);
  if (count !== 1) fail('Supply exactly one text input source', 2);
  const bytes = options.stdin ? readFileSync(0) : options.file !== undefined ? readFileSync(options.file) : Buffer.from(positional.join(' '));
  return binary ? bytes : decodeText(bytes);
}
const scoped = ['json', 'project'];
const discussionInput = ['stdin', 'file'];
const questionWriteOptions = [...scoped, ...discussionInput, 'if-match', 'speaker'];
const sealOptions = [...scoped, ...discussionInput, 'source-hash'];
const discussions: Record<string, { operands: number; optionalOperand?: boolean; content?: 'text' | 'stream'; options: string[] }> = {
  hone: { operands: 1, content: 'text', options: [...questionWriteOptions, 'group', 'title', 'batch', 'reconsiders'] },
  'question list': { operands: 1, options: scoped },
  'question show': { operands: 2, optionalOperand: true, options: scoped },
  'question reply': { operands: 3, content: 'text', options: questionWriteOptions },
  'question resolve': { operands: 3, content: 'text', options: [...questionWriteOptions, 'from', 'supersedes'] },
  'question reopen': { operands: 3, content: 'text', options: questionWriteOptions },
  'decision seal': { operands: 2, content: 'stream', options: sealOptions },
  'decision correct': { operands: 2, content: 'stream', options: [...sealOptions, 'if-match'] },
  'decision sources': { operands: 1, options: scoped },
  'decision digest': { operands: 1, content: 'stream', options: [...scoped, ...discussionInput, 'if-match', 'sources-file'] },
  'decision show': { operands: 1, optionalOperand: true, options: scoped },
};

function discussionCommand(app: Shortbow, key: string, p: string[], o: Options, text: string, snapshot: string | undefined) {
  const [task, group, question] = p;
  const expected = o['if-match'];
  const { speaker } = o;
  switch (key) {
    case 'hone':
      return app.discussion(task!, o, store => store.hone(text, { group: o.group, title: o.title, expected, speaker, reconsiders: o.reconsiders, batch: o.batch }), { write: true });
    case 'question list':
      return app.discussion(task!, o, store => store.questionList(), { write: false });
    case 'question show':
      return app.discussion(task!, o, store => store.questionShow(group!, question), { write: false });
    case 'question reply':
    case 'question resolve':
    case 'question reopen': {
      const type = key === 'question reply' ? 'reply' : key === 'question resolve' ? 'resolve' : 'reopen';
      return app.discussion(task!, o, store => store.questionWrite(type, group!, question!, text, { expected, speaker, from: o.from, supersedes: o.supersedes }), { write: true });
    }
    case 'decision seal':
    case 'decision correct':
      return app.discussion(task!, o, store => store.seal(group!, text, o['source-hash'], expected, key === 'decision correct'), { write: true });
    case 'decision sources':
      return app.discussion(task!, o, store => store.sources(), { write: false });
    case 'decision digest':
      return app.discussion(task!, o, store => store.digest(text, snapshot!, expected), { write: true });
    case 'decision show':
      return app.discussion(task!, o, store => store.decisionShow(group), { write: false });
    default:
      fail('Unknown discussion command', 2);
  }
}

type DiscussionView = ReturnType<Discussion['overview']>;
type GroupRow = DiscussionView['groups'][number];
type GroupState = Pick<GroupRow, 'group' | 'title' | 'status' | 'sealing'>;

// Show Markdown as text, without letting a synced note issue terminal escapes.
function terminalText(text: string) {
  return text.replace(/\r\n/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
}
function printText(text: string) { console.log(terminalText(text)); }
function fileLabel(file: { path: string; hash?: string }) { return `${file.path}${file.hash ? `\nSHA-256 ${file.hash}` : ''}`; }
function groupLabel(group: GroupState) {
  return `${group.group}${group.title ? ` — ${group.title}` : ''} — ${group.status} — ${group.sealing}`;
}
function countLabel(group: Pick<GroupRow, 'resolved_count' | 'question_count'>) { return `${group.resolved_count}/${group.question_count} resolved`; }
function refs(label: string, values?: string[]) { return values?.length ? `\n${label}: ${values.join(', ')}` : ''; }
function printCoverage(coverage: DiscussionView['coverage']) {
  printText(`Digest coverage: ${coverage.status}${refs('Missing', coverage.missing)}${refs('New', coverage.new)}${refs('Changed', coverage.changed)}`);
}
function printDiscussion(discussion: DiscussionView, taskId: string) {
  printText('\n## Decisions and questions');
  printCoverage(discussion.coverage);
  if (discussion.digest) printText(`\n${fileLabel(discussion.digest)}\n\n${discussion.digest.content}`);
  if (discussion.coverage.status === 'missing' || discussion.coverage.status === 'stale') {
    if (discussion.groups.some(group => group.sealing === 'sealed')) printText(`Read the current sealed summaries with shortbow decision sources ${taskId}.`);
  }
  for (const group of discussion.groups) {
    const awaitingSeal = group.status === 'resolved' && group.sealing === 'unsealed';
    printText(`\nGroup ${groupLabel(group)} — ${countLabel(group)}${awaitingSeal ? ' (awaiting seal)' : ''}\n${fileLabel(group)}`);
    for (const question of group.questions) {
      printText(`\n${question.id} — ${question.status}\n${question.text}${refs('Reconsiders', question.reconsiders)}`);
      if (question.status === 'open') {
        if (question.latest_reply) printText(`Latest reply ${question.latest_reply.id} (${question.latest_reply.speaker}):\n${question.latest_reply.text}`);
        else printText(`No reply shown; see shortbow question show ${taskId} ${group.group} ${question.id} for the discussion.`);
      }
      if (question.resolution) {
        const resolution = question.resolution;
        printText(`Accepted ${group.group}/${question.id}/${resolution.id}${group.sealing === 'unsealed' ? ' (pending seal)' : ''}${refs('Supersedes', resolution.supersedes)}`);
        if (group.sealing !== 'sealed') printText(resolution.text);
      }
    }
  }
  printInvalid(discussion.invalid);
}
function printInvalid(records: DiscussionView['invalid']) {
  for (const invalid of records) printText(`\nInvalid discussion file: ${fileLabel(invalid)}${invalid.content === undefined ? '' : `\n\n${invalid.content}`}`);
}
function printWarnings(result: unknown) {
  const warn = (warning: string) => console.error(terminalText(`Warning: ${warning}`));
  const rows = Array.isArray(result) ? result : [result];
  for (const row of rows as { discussion?: DiscussionView; warnings?: string[]; warning?: string }[]) {
    for (const warning of row.discussion?.warnings ?? row.warnings ?? []) warn(warning);
    if (row.warning) warn(row.warning);
  }
}
function printDiscussionResult(key: string, result: unknown) {
  if (key === 'question list') {
    const groups = result as ReturnType<Discussion['questionList']>;
    if (!groups.length) printText('No question groups.');
    for (const group of groups) printText(`${groupLabel(group)} — ${countLabel(group)}\n${fileLabel(group)}`);
  } else if (key === 'question show') {
    const view = result as ReturnType<Discussion['questionShow']>;
    printText(`Group ${groupLabel(view)}\n${fileLabel(view)}`);
    for (const question of view.questions) {
      printText(`\n${question.id} — ${question.status}`);
      for (const entry of view.entries) {
        if (entry.question !== question.id) continue;
        const action = entry.type === 'resolve' ? 'resolve (accepted answer)' : entry.type;
        printText(`\n${entry.id} — ${action} (${entry.speaker})${entry.timestamp ? ` — ${entry.timestamp}` : ''}${refs('Reconsiders', entry.reconsiders)}${refs('From', entry.from)}${refs('Supersedes', entry.supersedes)}\n${entry.text}`);
      }
    }
  } else if (key === 'hone' || key.startsWith('question ')) {
    const view = result as ReturnType<Discussion['hone']> | ReturnType<Discussion['questionWrite']>;
    printText(`Group ${groupLabel(view)}`);
    if ('questions' in view) {
      for (const row of view.questions) printText(`${row.question_id} — ${row.entry_id} — ${row.status}`);
    } else printText(`${view.question_id} — ${view.entry_id} — ${view.question_status}`);
    printText(fileLabel(view));
    if (view.status === 'resolved') printText('Review the accepted answers, then publish a summary with decision seal.');
  } else if (key === 'decision sources') {
    const snapshot = result as ReturnType<Discussion['sources']>;
    printText(`Decision sources for ${snapshot.task}\nDecision digest: ${snapshot.digest_hash ? `SHA-256 ${snapshot.digest_hash}` : 'not published'}`);
    if (!snapshot.sources.length) printText('No sealed summaries.');
    for (const source of snapshot.sources) printText(`\nGroup ${source.group} — ${source.file}\nSHA-256 ${source.sha256}\n\n${source.content}`);
  } else if (key === 'decision show') {
    const view = result as ReturnType<Discussion['decisionShow']>;
    printText(fileLabel(view));
    if ('coverage' in view) printCoverage(view.coverage);
    printText(`\n${view.content}`);
    if ('invalid' in view) printInvalid(view.invalid);
  } else if (key === 'decision digest') {
    printText(`Published decision digest.\n${fileLabel(result as ReturnType<Discussion['digest']>)}`);
  } else {
    const view = result as ReturnType<Discussion['seal']>;
    printText(`${view.warning}\n${fileLabel(view)}`);
  }
}

async function main() {
  const args = process.argv.slice(2), command = args.shift();
  if (!command) fail('Usage: shortbow <command> [options]', 2);
  if (command === '--help') { console.log(usage); return; }
  const commandGroups = ['config', 'project', 'artifact', 'quiver', 'question', 'decision'];
  const sub = commandGroups.includes(command) && args[0] !== '--help' ? args.shift() : undefined;
  const aliases: Record<string, string> = { capture: 'quiver add', list: 'quiver list', show: 'nock', update: 'draw', 'artifact add': 'fletch' };
  const requested = sub === undefined ? command : `${command} ${sub}`;
  const key = Object.hasOwn(aliases, requested) ? aliases[requested]! : requested;
  const discussion = Object.hasOwn(discussions, key) ? discussions[key] : undefined;
  const textAfter = key === 'quiver add' ? 0 : discussion?.content === 'text' ? discussion.operands : undefined;
  const { options: o, positional: p } = parse(args, textAfter);
  if (o.help && commandGroups.includes(key)) { console.log(usage); return; }
  const allowed: Record<string, string[]> = {
    init: ['json', 'work-root'],
    'config show': ['json'], 'config set': ['json', 'work-root', 'default-project'],
    'project link': ['json', 'replace'],
    quest: ['json', 'project', 'prefix', 'link', 'outcome', 'milestone'],
    'quiver add': ['json', 'project', 'stdin', 'file', 'filename', 'due'], 'quiver list': [...scoped, 'all-projects', 'all', 'sort', 'priority', 'overdue', 'due-before', 'due-after'], nock: scoped,
    task: [...scoped, 'priority', 'clear-priority', 'due', 'clear-due', 'if-match'],
    adopt: ['json', 'if-match'], draw: [...scoped, 'file', 'if-match', 'danger-mode'],
    checkpoint: [...scoped, 'stdin', 'file', 'if-match'],
    fletch: [...scoped, 'stdin', 'file', 'name'], 'artifact list': scoped,
    'artifact replace': [...scoped, 'stdin', 'file', 'if-match'],
    done: [...scoped, 'if-match'], reopen: [...scoped, 'if-match'], route: ['json', 'project', 'if-match'],
    archive: ['json', 'project', 'all-projects'],
    healer: ['json', 'project', 'all-projects'],
  };
  const commandOptions = discussion?.options ?? (Object.hasOwn(allowed, key) ? allowed[key] : undefined);
  if (!commandOptions) fail('Unknown command', 2);
  if (o.help) { console.log(usage); return; }
  for (const option of Object.keys(o)) if (!commandOptions.includes(option)) fail(`Option --${option} is not valid for ${key}`, 2);
  const arity = key === 'quiver add' ? undefined : key === 'init' || key === 'quiver list' || key === 'archive' || key === 'healer' || key.startsWith('config ') ? 0 : key === 'artifact replace' ? 2 : 1;
  if (discussion) {
    if (p.length < discussion.operands || (discussion.content !== 'text' && p.length > discussion.operands + Number(!!discussion.optionalOperand))) fail(`Invalid arguments for ${key}`, 2);
  } else if (arity !== undefined && p.length !== arity) fail(`Invalid arguments for ${key}`, 2);
  if (['adopt', 'draw', 'route', 'artifact replace'].includes(key) && !o['if-match'] && !(key === 'draw' && o['danger-mode'] && o['if-match'] === undefined)) fail('--if-match is required', 2);
  if (key === 'draw' && !o.file) fail('Draw requires --file', 2);
  if (['checkpoint', 'fletch', 'artifact replace'].includes(key) && Number(!!o.stdin) + Number(o.file !== undefined) !== 1) fail('Supply exactly one input source', 2);
  if (key === 'fletch' && o.stdin && !o.name) fail('Fletch stdin requires --name', 2);
  if (key === 'task' && Number(o.priority !== undefined) + Number(!!o['clear-priority']) + Number(o.due !== undefined) + Number(!!o['clear-due']) !== 1) fail('Supply exactly one of --priority, --clear-priority, --due or --clear-due', 2);
  if (o.sort !== undefined && !['priority', 'due'].includes(o.sort)) fail('--sort must be priority or due', 2);
  let priority: number | undefined;
  if (o.priority !== undefined) {
    if (!/^[1-9][0-9]*$/.test(o.priority) || !Number.isSafeInteger(Number(o.priority))) fail('Priority must be a positive safe integer', 2);
    priority = Number(o.priority);
  }
  let result: unknown;
  if (key === 'init') result = configInit(o['work-root']);
  else if (command === 'config') {
    if (p.length) fail('Unexpected arguments', 2);
    if (sub === 'show') result = configShow();
    else if (sub === 'set') result = configSet(o['work-root'], undefined, o['default-project']);
    else fail('Usage: config show | config set [--work-root <absolute-path>] [--default-project <id>]', 2);
  } else {
    // Validate input before configuration or source reads where possible.
    let text: string | undefined, snapshot: string | undefined;
    if (key === 'quiver add') text = input(o, p) as string;
    if (discussion?.content) {
      if (o.speaker !== undefined && !['user', 'agent', 'unknown'].includes(o.speaker)) fail('--speaker must be user, agent, or unknown', 2);
      if (key === 'hone') {
        if (o.group !== undefined && o.title !== undefined) fail('--title is only valid for a new group', 2);
        if (o.group === undefined && o['if-match'] !== undefined) fail('--if-match requires --group for hone', 2);
        if (o.batch && o.reconsiders) fail('--reconsiders belongs in each question in --batch mode', 2);
      }
      if ((o.group !== undefined || key.startsWith('question ') || key === 'decision correct') && !o['if-match']) fail('--if-match is required', 2);
      if ((key === 'decision seal' || key === 'decision correct') && !o['source-hash']) fail('--source-hash is required', 2);
      if (key === 'decision digest' && !o['sources-file']) fail('--sources-file is required', 2);
      const contentArgs = p.slice(discussion.operands);
      if (o.batch && contentArgs.length) fail('--batch requires --stdin or --file, not positional text', 2);
      text = input(o, contentArgs) as string;
      if (!text.trim()) fail('Text input must not be empty', 2);
      if (o['sources-file'] !== undefined) snapshot = decodeText(readFileSync(o['sources-file']));
    }
    const app = new Shortbow();
    if (discussion) result = discussionCommand(app, key, p, o, text ?? '', snapshot);
    else if (key === 'quiver add') result = app.capture(text!, o);
    else if (key === 'quiver list') result = app.list(o, !!o['all-projects'], !!o.all, { priority, sort: o.sort as 'priority' | 'due' | undefined, overdue: o.overdue, dueBefore: o['due-before'], dueAfter: o['due-after'] });
    else if (key === 'task') result = o.due !== undefined || o['clear-due'] ? app.setDue(p[0]!, o.due ?? null, o['if-match'], o) : app.setPriority(p[0]!, priority ?? null, o['if-match'], o);
    else if (key === 'archive') result = app.archive(o, !!o['all-projects']);
    else if (key === 'healer') {
      const reports = app.healer(o, !!o['all-projects']);
      if (reports.some(report => report.issues.length)) process.exitCode = 1;
      result = reports;
    }
    else if (key === 'nock') result = app.load(p[0]!, o);
    else if (key === 'project link') result = app.link(p[0]!, !!o.replace);
    else if (key === 'quest') {
      const interactive = !!process.stdin.isTTY && !!process.stderr.isTTY && !o.json;
      const prefix = await resolveProjectPrefix(o.prefix, app.prefixForQuest(p[0]!, o.project), interactive);
      const template = await resolveProjectTemplate({ outcome: o.outcome, milestone: o.milestone }, app.templateNeededForQuest(p[0]!, o.project), interactive);
      result = app.quest(p[0]!, o.project, !!o.link, prefix, template);
    }
    else if (key === 'adopt') result = app.adopt(p[0]!, o['if-match']);
    else if (key === 'draw') result = app.update(p[0]!, input(o) as string, o['if-match'], o, !!o['danger-mode']);
    else if (key === 'done' || key === 'reopen') result = app.complete(p[0]!, key === 'done', o['if-match'], o);
    else if (key === 'checkpoint') result = app.checkpoint(p[0]!, input(o, [], true) as Buffer, o['if-match'], o);
    else if (key === 'artifact list') result = app.artifactList(p[0]!, o);
    else if (key === 'fletch' || key === 'artifact replace') {
      const name = key === 'artifact replace' ? p[1]! : o.name ?? (o.file ? basename(o.file) : undefined);
      if (!name) fail('Fletch stdin requires --name', 2);
      result = app.artifactWrite(p[0]!, name, input(o, [], true) as Buffer, key === 'artifact replace', o['if-match'], o);
    }
    else if (key === 'route') result = app.route(p[0]!, o, o['if-match']);
    else fail('Invalid command or arguments', 2);
  }
  if (key === 'nock' || (discussion && (o.json || (key !== 'decision seal' && key !== 'decision correct')))) printWarnings(result);
  if (o.json) console.log(JSON.stringify(result));
  else if (discussion) printDiscussionResult(key, result);
  else if (key === 'nock') {
    const task = result as ReturnType<Shortbow['load']>;
    console.log(`# Task ${task.id}\n${task.path}\nSHA-256 ${task.hash}\n\n${task.content}`);
    console.log(`\n## Project context\n${task.project_content ?? 'No project context.'}`);
    console.log(`\n## Latest checkpoint\n${task.checkpoint_content ?? 'No checkpoint.'}`);
    console.log(`\n## Artifacts\n${task.artifacts.length ? task.artifacts.join('\n') : 'No artifacts.'}`);
    if (task.discussion) printDiscussion(task.discussion, p[0]!);
  }
  else if (key === 'quiver add') {
    const task = result as ReturnType<Shortbow['capture']>;
    console.log(`${task.id} ${task.path}`);
  }
  else if (key === 'healer') {
    const reports = result as ReturnType<Shortbow['healer']>;
    if (!reports.length) console.log('No projects to heal.');
    for (const report of reports) {
      console.log(`${report.project}: ${report.created.length ? `created ${report.created.join(', ')}` : report.issues.length ? 'needs attention' : report.renamed.length ? 'repaired task filenames' : 'up to date'}`);
      for (const move of report.renamed) console.log(`${report.project}: renamed ${move.from} -> ${move.to}`);
      for (const issue of report.issues) console.error(`${report.project}: ${issue}`);
    }
  }
  else if (key === 'archive' && Array.isArray(result) && result.length === 0) console.log('No completed tasks to archive.');
  else if (Array.isArray(result)) for (const row of result) console.log(`${row.name ?? row.id ?? 'pending'} ${row.path}${row.due === undefined ? '' : ` due ${row.due}`}`);
  else { const r = result as Record<string, unknown>; console.log(r.path ?? JSON.stringify(result)); if (r.warning) console.error(r.warning); }
}
if (import.meta.main) main().catch(error => { console.error(terminalText(error instanceof Error ? error.message : String(error))); process.exitCode = error instanceof Failure ? error.code : 1; });
