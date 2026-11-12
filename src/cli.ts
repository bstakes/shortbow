#!/usr/bin/env bun
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { configSet, configShow, Shortbow, type Scope } from './shortbow.ts';
import { Failure, fail } from './storage.ts';
import { decodeText } from './notes.ts';

export interface Options extends Scope { json?: boolean; stdin?: boolean; file?: string; 'if-match'?: string; name?: string; replace?: boolean; 'work-root'?: string }
function parse(args: string[], capture: boolean) {
  const options: Options = {}, positional: string[] = [];
  const flags = new Set(['json', 'general', 'stdin', 'replace']);
  const valued = new Set(['project', 'file', 'if-match', 'name', 'work-root']);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--') { positional.push(...args.slice(i + 1)); break; }
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      if (!flags.has(key) && !valued.has(key)) fail(`Unknown option: ${arg}`, 2);
      const repeated = Object.hasOwn(options, key);
      if (repeated && !(capture && (key === 'project' || key === 'general'))) fail(`Repeated option: ${arg}`, 2);
      if (flags.has(key)) { Object.assign(options, { [key]: true }); if (repeated) options.project = '../conflicting-destination'; }
      else {
        const value = args[i + 1];
        if (value === undefined || value.startsWith('--')) {
          if (capture && key === 'project') { options.project = '../missing-project-value'; continue; }
          fail(`Missing value for ${arg}`, 2);
        }
        i++;
        Object.assign(options, { [key]: repeated ? '../conflicting-destination' : value });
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
  const sub = command === 'config' || command === 'project' || command === 'artifact' ? args.shift() : undefined;
  const { options: o, positional: p } = parse(args, command === 'capture');
  const key = sub === undefined ? command : `${command} ${sub}`;
  const scoped = ['json', 'general', 'project'];
  const allowed: Record<string, string[]> = {
    'config show': ['json'], 'config set': ['json', 'work-root'],
    'project link': ['json', 'replace'],
    capture: [...scoped, 'stdin', 'file'], list: scoped, show: scoped,
    adopt: ['json', 'if-match'], update: [...scoped, 'file', 'if-match'],
    checkpoint: [...scoped, 'stdin', 'file', 'if-match'],
    'artifact add': [...scoped, 'stdin', 'file', 'name'], 'artifact list': scoped,
    'artifact replace': [...scoped, 'stdin', 'file', 'if-match'],
    done: [...scoped, 'if-match'], reopen: [...scoped, 'if-match'], route: [...scoped, 'if-match'],
  };
  if (!allowed[key]) fail('Unknown command', 2);
  for (const option of Object.keys(o)) if (!allowed[key]!.includes(option)) fail(`Option --${option} is not valid for ${key}`, 2);
  const arity = key === 'capture' ? undefined : key === 'list' || key.startsWith('config ') ? 0 : key === 'artifact replace' ? 2 : 1;
  if (arity !== undefined && p.length !== arity) fail(`Invalid arguments for ${key}`, 2);
  if (['adopt', 'update', 'route', 'artifact replace'].includes(key) && !o['if-match']) fail('--if-match is required', 2);
  if (key === 'update' && !o.file) fail('Update requires --file', 2);
  if (['checkpoint', 'artifact add', 'artifact replace'].includes(key) && Number(!!o.stdin) + Number(o.file !== undefined) !== 1) fail('Supply exactly one input source', 2);
  if (key === 'artifact add' && o.stdin && !o.name) fail('Artifact stdin requires --name', 2);
  let result: unknown;
  if (command === 'config') {
    if (p.length) fail('Unexpected arguments', 2);
    if (sub === 'show') result = configShow();
    else if (sub === 'set' && o['work-root']) result = configSet(o['work-root']);
    else fail('Usage: config show | config set --work-root <absolute-path>', 2);
  } else {
    // Validate input before configuration or source reads where possible.
    let text: string | undefined;
    if (command === 'capture') text = input(o, p) as string;
    const app = new Shortbow();
    if (command === 'capture') result = app.capture(text!, o);
    else if (command === 'list' && !p.length) result = app.list(o);
    else if (command === 'show' && p.length === 1) result = app.find(p[0]!, o);
    else if (command === 'project' && sub === 'link' && p.length === 1) result = app.link(p[0]!, !!o.replace);
    else if (command === 'adopt' && p.length === 1) result = app.adopt(p[0]!, o['if-match']);
    else if (command === 'update' && p.length === 1) {
      if (!o.file || o.stdin || !o['if-match']) fail('Update requires --file and --if-match', 2);
      result = app.update(p[0]!, input(o) as string, o['if-match'], o);
    }
    else if ((command === 'done' || command === 'reopen') && p.length === 1) result = app.complete(p[0]!, command === 'done', o['if-match'], o);
    else if (command === 'checkpoint' && p.length === 1) result = app.checkpoint(p[0]!, input(o, [], true) as Buffer, o['if-match'], o);
    else if (command === 'artifact' && sub === 'list' && p.length === 1) result = app.artifactList(p[0]!, o);
    else if (command === 'artifact' && (sub === 'add' || sub === 'replace') && p.length === (sub === 'add' ? 1 : 2)) {
      const name = sub === 'replace' ? p[1]! : o.name ?? (o.file ? basename(o.file) : undefined);
      if (!name) fail('Artifact stdin requires --name', 2);
      result = app.artifactWrite(p[0]!, name, input(o, [], true) as Buffer, sub === 'replace', o['if-match'], o);
    }
    else if (command === 'route' && p.length === 1) result = app.route(p[0]!, o, o['if-match']);
    else fail('Invalid command or arguments', 2);
  }
  if (o.json) console.log(JSON.stringify(result));
  else if (Array.isArray(result)) for (const row of result) console.log(`${row.name ?? row.id ?? 'pending'} ${row.path}`);
  else { const r = result as Record<string, unknown>; console.log(r.path ?? JSON.stringify(result)); if (r.warning) console.error(r.warning); }
}
if (import.meta.main) main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = error instanceof Failure ? error.code : 1; });
