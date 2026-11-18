#!/usr/bin/env bun
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { configInit, configSet, configShow, Shortbow, type Scope } from './shortbow.ts';
import { Failure, fail } from './storage.ts';
import { decodeText } from './notes.ts';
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
  quiver add [--filename <name>] [<text> | --stdin | --file <path>]
                                        Capture a task
  quiver list [--all] [--all-projects]   List open tasks, or all with --all
  nock <id>                             Load a task and its context
  task <id> (--priority <number> | --clear-priority) [--if-match <hash>]
                                        Set or clear task priority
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
  --sort priority         Sort lowest priority number first, unset last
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

Options vary by command. Put capture options before the first text argument;
everything after that argument is captured as text, including flags.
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

export interface Options extends Scope { json?: boolean; help?: boolean; stdin?: boolean; file?: string; filename?: string; 'if-match'?: string; 'danger-mode'?: boolean; name?: string; replace?: boolean; link?: boolean; prefix?: string; outcome?: string; milestone?: string; 'default-project'?: string; 'work-root'?: string; 'all-projects'?: boolean; all?: boolean; priority?: string; 'clear-priority'?: boolean; sort?: string }
function parse(args: string[], capture: boolean) {
  const options: Options = {}, positional: string[] = [];
  const flags = new Set(['json', 'help', 'stdin', 'replace', 'link', 'all-projects', 'all', 'danger-mode', 'clear-priority']);
  const valued = new Set(['project', 'prefix', 'outcome', 'milestone', 'default-project', 'file', 'filename', 'if-match', 'name', 'work-root', 'priority', 'sort']);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--') { positional.push(...args.slice(i + 1)); break; }
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      if (!flags.has(key) && !valued.has(key)) fail(`Unknown option: ${arg}`, 2);
      const repeated = Object.hasOwn(options, key);
      if (repeated) fail(`Repeated option: ${arg}`, 2);
      if (flags.has(key)) Object.assign(options, { [key]: true });
      else {
        const value = args[i + 1];
        if (value === undefined || value.startsWith('--')) fail(`Missing value for ${arg}`, 2);
        i++;
        Object.assign(options, { [key]: value });
      }
    } else {
      positional.push(arg);
      if (capture) { positional.push(...args.slice(i + 1)); break; }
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
async function main() {
  const args = process.argv.slice(2), command = args.shift();
  if (!command) fail('Usage: shortbow <command> [options]', 2);
  if (command === '--help') { console.log(usage); return; }
  const sub = ['config', 'project', 'artifact', 'quiver'].includes(command) && args[0] !== '--help' ? args.shift() : undefined;
  const aliases: Record<string, string> = { capture: 'quiver add', list: 'quiver list', show: 'nock', update: 'draw', 'artifact add': 'fletch' };
  const requested = sub === undefined ? command : `${command} ${sub}`;
  const key = aliases[requested] ?? requested;
  const { options: o, positional: p } = parse(args, key === 'quiver add');
  if (o.help && ['config', 'project', 'artifact', 'quiver'].includes(key)) { console.log(usage); return; }
  const scoped = ['json', 'project'];
  const allowed: Record<string, string[]> = {
    init: ['json', 'work-root'],
    'config show': ['json'], 'config set': ['json', 'work-root', 'default-project'],
    'project link': ['json', 'replace'],
    quest: ['json', 'project', 'prefix', 'link', 'outcome', 'milestone'],
    'quiver add': ['json', 'project', 'stdin', 'file', 'filename'], 'quiver list': [...scoped, 'all-projects', 'all', 'sort', 'priority'], nock: scoped,
    task: [...scoped, 'priority', 'clear-priority', 'if-match'],
    adopt: ['json', 'if-match'], draw: [...scoped, 'file', 'if-match', 'danger-mode'],
    checkpoint: [...scoped, 'stdin', 'file', 'if-match'],
    fletch: [...scoped, 'stdin', 'file', 'name'], 'artifact list': scoped,
    'artifact replace': [...scoped, 'stdin', 'file', 'if-match'],
    done: [...scoped, 'if-match'], reopen: [...scoped, 'if-match'], route: ['json', 'project', 'if-match'],
    archive: ['json', 'project', 'all-projects'],
    healer: ['json', 'project', 'all-projects'],
  };
  if (!allowed[key]) fail('Unknown command', 2);
  if (o.help) { console.log(usage); return; }
  for (const option of Object.keys(o)) if (!allowed[key]!.includes(option)) fail(`Option --${option} is not valid for ${key}`, 2);
  const arity = key === 'quiver add' ? undefined : key === 'init' || key === 'quiver list' || key === 'archive' || key === 'healer' || key.startsWith('config ') ? 0 : key === 'artifact replace' ? 2 : 1;
  if (arity !== undefined && p.length !== arity) fail(`Invalid arguments for ${key}`, 2);
  if (['adopt', 'draw', 'route', 'artifact replace'].includes(key) && !o['if-match'] && !(key === 'draw' && o['danger-mode'] && o['if-match'] === undefined)) fail('--if-match is required', 2);
  if (key === 'draw' && !o.file) fail('Draw requires --file', 2);
  if (['checkpoint', 'fletch', 'artifact replace'].includes(key) && Number(!!o.stdin) + Number(o.file !== undefined) !== 1) fail('Supply exactly one input source', 2);
  if (key === 'fletch' && o.stdin && !o.name) fail('Fletch stdin requires --name', 2);
  if (key === 'task' && Number(o.priority !== undefined) + Number(!!o['clear-priority']) !== 1) fail('Supply exactly one of --priority or --clear-priority', 2);
  if (o.sort !== undefined && o.sort !== 'priority') fail('--sort must be priority', 2);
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
    let text: string | undefined;
    if (key === 'quiver add') text = input(o, p) as string;
    const app = new Shortbow();
    if (key === 'quiver add') result = app.capture(text!, o);
    else if (key === 'quiver list') result = app.list(o, !!o['all-projects'], !!o.all, { priority, sort: o.sort as 'priority' | undefined });
    else if (key === 'task') result = app.setPriority(p[0]!, priority ?? null, o['if-match'], o);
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
  if (o.json) console.log(JSON.stringify(result));
  else if (key === 'nock') {
    const task = result as ReturnType<Shortbow['load']>;
    console.log(`# Task ${task.id}\n${task.path}\nSHA-256 ${task.hash}\n\n${task.content}`);
    console.log(`\n## Project context\n${task.project_content ?? 'No project context.'}`);
    console.log(`\n## Latest checkpoint\n${task.checkpoint_content ?? 'No checkpoint.'}`);
    console.log(`\n## Artifacts\n${task.artifacts.length ? task.artifacts.join('\n') : 'No artifacts.'}`);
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
  else if (Array.isArray(result)) for (const row of result) console.log(`${row.name ?? row.id ?? 'pending'} ${row.path}`);
  else { const r = result as Record<string, unknown>; console.log(r.path ?? JSON.stringify(result)); if (r.warning) console.error(r.warning); }
}
if (import.meta.main) main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = error instanceof Failure ? error.code : 1; });
