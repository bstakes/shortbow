import { constants, closeSync, fstatSync, lstatSync, openSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { decodeText, editable, parseNote } from './notes.ts';
import { groupId, type QuestionGroup } from './question-record.ts';
import { create, fail, guardedReplace, hash, safePath } from './storage.ts';

interface DecisionFile { path: string; hash: string; content: string }
export interface ManagedResolution { ref: string; supersedes: string[] }
export interface SealedDecision extends DecisionFile { group: string; resolutions: ManagedResolution[] }
interface Source { group: string; file: string; sha256: string }
export interface DecisionSnapshot {
  version: 1;
  task: string;
  digest_hash: string | null;
  sources: (Source & { content: string })[];
}
export interface DecisionCoverage {
  status: 'missing' | 'current' | 'stale' | 'invalid';
  missing: string[];
  new: string[];
  changed: string[];
}
interface InvalidRecord { path: string; hash?: string; content?: string }
export interface DecisionOverview {
  digest: DecisionFile | null;
  coverage: DecisionCoverage;
  warnings: string[];
  invalid: InvalidRecord[];
}

type SealMetadata = {
  kind: 'shortbow-sealed'; version: 1; group: string;
  source: { file: string; sha256: string };
  sealed_at: string; corrected_at?: string; resolutions: ManagedResolution[];
};
const digestName = 'decision-digest.md';
const sealName = (group: string) => `sealed-${group}.md`;
const questionName = (group: string) => `questions-${group}.md`;
const sealPattern = /^sealed-(\d{3,})\.md$/i;
const sha256 = (s: unknown): s is string => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const questionId = /^q[1-9]\d*$/;
const resolutionId = /^e\d{3,}$/;
const integrity = (path: string, reason: string): never => fail(`Integrity error: ${path}: ${reason}`, 4);
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const absent = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

function fields(value: unknown, required: string[], optional: string[] = []): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
}
function manifestEntry(value: unknown, withContent = false): value is Source {
  return fields(value, ['group', 'file', 'sha256', ...(withContent ? ['content'] : [])]) &&
    groupId(value.group) && value.file === sealName(value.group) && sha256(value.sha256);
}
function utc(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) return false;
  const time = new Date(value);
  return Number.isFinite(time.valueOf()) && time.toISOString() === (value.length === 20 ? value.replace(/Z$/, '.000Z') : value);
}
function refs(value: unknown): value is string[] {
  return Array.isArray(value) && new Set(value).size === value.length && value.every(ref => {
    if (typeof ref !== 'string') return false;
    const [group, question, resolution, extra] = ref.split('/');
    return groupId(group) && question !== undefined && questionId.test(question) &&
      resolution !== undefined && resolutionId.test(resolution) && extra === undefined;
  });
}
function sameRefs(a: string[], b: string[]) { return a.length === b.length && a.every(ref => b.includes(ref)); }
function contentInput(text: string) {
  if (!text.trim() || !text.isWellFormed()) fail('Decision body must be nonempty UTF-8 Markdown', 2);
}
function serialized(metadata: object, text: string) {
  return `---\n${stringify(metadata, { lineWidth: 0 })}---\n\n${text}`;
}
function metadata(content: string): unknown {
  const note = parseNote(content);
  if (!note.document || note.document.warnings.length) fail('Missing or invalid frontmatter');
  editable(note); // In particular, reject duplicate keys and aliases before converting to JS.
  if (!content.slice(note.end).trim()) fail('Missing summary body');
  return note.document.toJS();
}
function requiredHash(value: string | undefined, flag: string) {
  if (value === undefined) fail(`${flag} is required`, 2);
  if (!sha256(value)) fail(`${flag} must be a SHA-256 hash`, 2);
  return value;
}

// The caller owns the task lock (including for snapshots) and resolves the support folder.
export class Decisions {
  constructor(
    private readonly root: string,
    private readonly folder: string,
    private readonly task: string,
    private readonly ensureOwner: () => void,
    private readonly getGroup: (group: string) => QuestionGroup,
  ) {}

  // Include orphaned seals in completion checks, even if their source was removed.
  sealedGroupIds() { return this.entries().flatMap(name => sealPattern.exec(name)?.[1] ?? []); }
  private entries() {
    safePath(this.root, this.folder);
    try { return readdirSync(this.folder).filter(name => sealPattern.test(name) || name.toLowerCase() === digestName).sort(); }
    catch (error) { if (absent(error)) return []; throw error; }
  }

  private matching(name: string, entries: string[]) {
    return entries.filter(entry => entry.toLowerCase() === name);
  }

  private canonical(name: string, matches: string[]): string | undefined {
    if (!matches.length) return undefined;
    if (matches.length !== 1 || matches[0] !== name) {
      integrity(join(this.folder, name), `noncanonical or ambiguous managed filename (${matches.join(', ')}); resolve the filename conflict`);
    }
    return join(this.folder, name);
  }

  private bytes(path: string) {
    safePath(this.root, path);
    if (!lstatSync(path).isFile()) fail('Managed record is not a regular file');
    // Do not follow a link (or block on a FIFO) even if an external process
    // changes the entry after directory enumeration or the containment check.
    const descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      if (!fstatSync(descriptor).isFile()) fail('Managed record is not a regular file');
      return readFileSync(descriptor);
    } finally { closeSync(descriptor); }
  }

  private inspect<T>(path: string, validate: (file: DecisionFile) => T):
    { value: T } | { invalid: InvalidRecord; warning: string } {
    const raw: InvalidRecord = { path };
    try {
      const bytes = this.bytes(path);
      const digest = raw.hash = hash(bytes);
      const content = raw.content = decodeText(bytes);
      return { value: validate({ path, hash: digest, content }) };
    } catch (error) {
      return { invalid: raw, warning: `Integrity error: ${path}: ${message(error)}` };
    }
  }

  private verifiedSeal(file: DecisionFile, group: string): { file: SealedDecision; metadata: SealMetadata } {
    const m = metadata(file.content);
    if (!fields(m, ['kind', 'version', 'group', 'source', 'sealed_at', 'resolutions'], ['corrected_at']) ||
        m.kind !== 'shortbow-sealed' || m.version !== 1 || m.group !== group ||
        !fields(m.source, ['file', 'sha256']) || m.source.file !== questionName(group) || !sha256(m.source.sha256) ||
        !utc(m.sealed_at) || (Object.hasOwn(m, 'corrected_at') && !utc(m.corrected_at)) || !Array.isArray(m.resolutions)) {
      fail('Invalid sealed summary metadata');
    }
    const expected = new Map(this.resolutions(group, m.source.sha256).map(r => [r.ref, r.supersedes]));
    const resolutions: ManagedResolution[] = [];
    for (const r of m.resolutions) {
      if (!fields(r, ['ref', 'supersedes']) || typeof r.ref !== 'string' || !refs(r.supersedes)) fail('Invalid sealed resolution metadata');
      const supersedes = expected.get(r.ref);
      if (!supersedes || !sameRefs(supersedes, r.supersedes)) fail(`Sealed resolutions differ from the question history at ${r.ref}`);
      expected.delete(r.ref);
      resolutions.push({ ref: r.ref, supersedes: r.supersedes });
    }
    if (expected.size) fail('Sealed summary omits accepted resolutions from the question history');
    const provenance: SealMetadata = {
      kind: 'shortbow-sealed', version: 1, group, source: { file: m.source.file, sha256: m.source.sha256 },
      sealed_at: m.sealed_at, ...(typeof m.corrected_at === 'string' ? { corrected_at: m.corrected_at } : {}), resolutions,
    };
    return { file: { ...file, group, resolutions }, metadata: provenance };
  }

  private resolutions(group: string, sourceHash: string, publication = false): ManagedResolution[] {
    const source = this.getGroup(group);
    if (source.group !== group) fail(`Wrong question record for group ${group}`, 4);
    if (source.hash !== sourceHash) {
      if (publication) fail(`Stale question source hash for ${questionName(group)}; re-read the discussion and review the summary`, 3);
      fail(`Question source hash mismatch for ${questionName(group)}; preserve both files and recover the original sealed discussion bytes`, 4);
    }
    if (source.status !== 'resolved' || !source.questions.length || source.questions.some(q => q.status !== 'resolved' || !q.resolution)) {
      fail(`Question group ${group} must be nonempty and fully resolved`, publication ? 3 : 4);
    }
    const seen = new Set<string>();
    return source.questions.map(q => {
      const r = q.resolution!;
      const supersedes = r.supersedes ?? [];
      if (!questionId.test(q.id) || seen.has(q.id) || !resolutionId.test(r.id) || !r.text.trim() ||
          !refs(supersedes) || supersedes.some(ref => ref.startsWith(`${group}/`))) {
        integrity(source.path, `invalid accepted resolution for ${q.id}`);
      }
      seen.add(q.id);
      return { ref: `${group}/${q.id}/${r.id}`, supersedes };
    });
  }

  private readSeal(group: string, entries: string[]) {
    const name = sealName(group);
    const path = this.canonical(name, this.matching(name, entries));
    if (!path) return undefined;
    const record = this.inspect(path, file => this.verifiedSeal(file, group));
    if ('warning' in record) fail(record.warning, 4);
    return record.value;
  }

  sealExists(group: string): boolean {
    if (!groupId(group)) fail('Invalid question group ID', 2);
    return this.matching(sealName(group), this.entries()).length !== 0;
  }

  sealed(group: string): SealedDecision | undefined {
    if (!groupId(group)) fail('Invalid question group ID', 2);
    return this.readSeal(group, this.entries())?.file;
  }

  seal(group: string, text: string, sourceHash?: string, ifMatch?: string, correct = false) {
    if (!groupId(group)) fail('Invalid question group ID', 2);
    contentInput(text);
    const expectedSource = requiredHash(sourceHash, '--source-hash');
    const expectedTarget = correct ? requiredHash(ifMatch, '--if-match') : undefined;
    if (!correct && ifMatch !== undefined) fail('--if-match is only supported for decision correct', 2);
    const name = sealName(group), path = join(this.folder, name);
    const existing = this.readSeal(group, this.entries());
    if (!correct && existing) fail(`Question group ${group} is already sealed; use decision correct to fix its summary`, 3);
    if (correct && !existing) fail(`Sealed summary does not exist: ${path}`, 3);
    if (existing && existing.file.hash !== expectedTarget) fail(`Stale content hash: ${path}`, 3);
    const resolutions = this.resolutions(group, expectedSource, true);
    const now = Date.now();
    const previousCorrection = existing?.metadata.corrected_at;
    // Even a same-body correction within the same clock tick changes the seal.
    const timestamp = new Date(previousCorrection && Date.parse(previousCorrection) === now ? now + 1 : now).toISOString();
    const meta: SealMetadata = existing ? { ...existing.metadata, corrected_at: timestamp } : {
      kind: 'shortbow-sealed', version: 1, group,
      source: { file: questionName(group), sha256: expectedSource }, sealed_at: timestamp, resolutions,
    };
    const content = serialized(meta, text);
    this.ensureOwner();
    this.resolutions(group, expectedSource, true);
    const target = this.canonical(name, this.matching(name, this.entries()));
    if (correct && !target) fail(`Sealed summary disappeared: ${path}`, 3);
    if (!correct && target) fail(`Destination exists: ${path}`, 3);
    if (expectedTarget !== undefined) guardedReplace(this.root, path, content, expectedTarget);
    else create(this.root, path, content);
    const warning = `Group ${group} ${correct ? 'summary corrected' : 'sealed'}; decision digest needs updating.`;
    return { group, path, hash: hash(content), warning };
  }

  private scanSeals(entries: string[], bad: (record: InvalidRecord, warning: string) => void) {
    const result: DecisionSnapshot['sources'] = [];
    const names = entries.filter(name => sealPattern.test(name));
    const counts = new Map<string, number>();
    for (const name of names) counts.set(name.toLowerCase(), (counts.get(name.toLowerCase()) ?? 0) + 1);
    for (const name of names) {
      const path = join(this.folder, name), group = sealPattern.exec(name)![1];
      const record = this.inspect(path, file => {
        if (!groupId(group) || name !== sealName(group) || counts.get(name) !== 1) fail('Noncanonical or ambiguous sealed filename; resolve the filename conflict');
        return this.verifiedSeal(file, group).file;
      });
      if ('warning' in record) bad(record.invalid, record.warning);
      else result.push({ group: record.value.group, file: name, sha256: record.value.hash, content: record.value.content });
    }
    return result.sort((a, b) => Number(a.group) - Number(b.group));
  }

  sources(): DecisionSnapshot {
    const entries = this.entries();
    const sources = this.scanSeals(entries, (_record, warning) => fail(warning, 4));
    const path = this.canonical(digestName, this.matching(digestName, entries));
    // The digest is a derived record. A malformed regular file can be rebuilt
    // with its exact current hash, but a symlink or an alias cannot be replaced.
    let digest_hash = null;
    if (path) {
      try { digest_hash = hash(this.bytes(path)); }
      catch (error) { integrity(path, message(error)); }
    }
    return { version: 1, task: this.task, digest_hash, sources };
  }

  private snapshot(text: string): DecisionSnapshot {
    let value: unknown;
    try { value = JSON.parse(text); } catch { fail('Invalid decision source snapshot JSON', 2); }
    if (!fields(value, ['version', 'task', 'digest_hash', 'sources']) || value.version !== 1 || value.task !== this.task ||
        !(value.digest_hash === null || sha256(value.digest_hash)) || !Array.isArray(value.sources) || !value.sources.length) {
      fail('Expected a nonempty version 1 decision source snapshot for this task', 2);
    }
    const seen = new Set<string>();
    const sources = value.sources.map((entry: unknown) => {
      if (!manifestEntry(entry, true) || !('content' in entry) || typeof entry.content !== 'string' ||
          !entry.content.isWellFormed() || seen.has(entry.group)) fail('Invalid or duplicate entry in decision source snapshot', 2);
      if (hash(entry.content) !== entry.sha256) fail(`Decision snapshot content/hash mismatch: ${entry.file}`, 2);
      seen.add(entry.group);
      return { group: entry.group, file: entry.file, sha256: entry.sha256, content: entry.content };
    });
    return { version: 1, task: this.task, digest_hash: value.digest_hash, sources };
  }

  digest(text: string, snapshotJsonText: string, ifMatch?: string) {
    contentInput(text);
    const snapshot = this.snapshot(snapshotJsonText);
    if (ifMatch !== undefined) requiredHash(ifMatch, '--if-match');
    const path = join(this.folder, digestName);
    const verify = (current: DecisionSnapshot) => {
      const byGroup = new Map(current.sources.map(source => [source.group, source]));
      if (current.sources.length !== snapshot.sources.length || snapshot.sources.some(source => {
        const found = byGroup.get(source.group);
        return found?.sha256 !== source.sha256 || found.content !== source.content;
      })) fail('Stale decision source snapshot; read decision sources and rebuild from all current seals', 3);
      if (current.digest_hash !== snapshot.digest_hash) fail(`Stale decision digest hash in snapshot: ${path}`, 3);
      if (current.digest_hash !== null && ifMatch === undefined) fail('--if-match is required to replace the decision digest', 2);
      if (ifMatch !== undefined && ifMatch !== current.digest_hash) fail(`Stale content hash: ${path}`, 3);
    };
    const current = this.sources();
    verify(current);
    const content = serialized({
      kind: 'shortbow-digest', version: 1, published_at: new Date().toISOString(),
      sources: current.sources.map(({ group, file, sha256 }) => ({ group, file, sha256 })),
    }, text);
    this.ensureOwner();
    verify(this.sources());
    if (ifMatch !== undefined) guardedReplace(this.root, path, content, ifMatch);
    else create(this.root, path, content);
    return { path, hash: hash(content) };
  }

  overview(): DecisionOverview {
    const entries = this.entries();
    const warnings: string[] = [], invalid: InvalidRecord[] = [];
    const bad = (record: InvalidRecord, warning: string) => { invalid.push(record); warnings.push(warning); };
    const sources = this.scanSeals(entries, bad);
    const matches = this.matching(digestName, entries);
    let digest: DecisionFile | null = null;
    let manifest: Source[] = [];
    for (const name of matches) {
      const record = this.inspect(join(this.folder, name), file => {
        if (name !== digestName || matches.length !== 1) fail('Noncanonical or ambiguous digest filename; resolve the filename conflict');
        const m = metadata(file.content);
        if (!fields(m, ['kind', 'version', 'published_at', 'sources']) || m.kind !== 'shortbow-digest' || m.version !== 1 ||
            !utc(m.published_at) || !Array.isArray(m.sources) || !m.sources.length) fail('Invalid decision digest metadata');
        const byGroup = new Map<string, Source>();
        for (const entry of m.sources) {
          if (!manifestEntry(entry) || byGroup.has(entry.group)) fail('Invalid or duplicate source in decision digest manifest');
          byGroup.set(entry.group, entry);
        }
        return { file, manifest: [...byGroup.values()] };
      });
      if ('warning' in record) bad(record.invalid, record.warning);
      else { digest = record.value.file; manifest = record.value.manifest; }
    }
    const published = new Map(manifest.map(source => [source.group, source.sha256]));
    const present = new Set(sources.map(source => source.group));
    const missing = manifest.filter(source => !present.has(source.group)).map(source => source.group);
    const added = sources.filter(source => !published.has(source.group)).map(source => source.group);
    const changed = sources.filter(source => published.has(source.group) && published.get(source.group) !== source.sha256).map(source => source.group);
    const status = invalid.length ? 'invalid' : !digest ? 'missing' : missing.length || added.length || changed.length ? 'stale' : 'current';
    return { digest, coverage: { status, missing, new: added, changed }, warnings, invalid };
  }

  decisionShow(group?: string) {
    if (group !== undefined) {
      const seal = this.sealed(group);
      if (!seal) fail(`Sealed summary not found for group ${group}`);
      return seal;
    }
    const { digest, coverage, warnings, invalid } = this.overview();
    if (!digest) {
      const index = invalid.findIndex(record => record.path.toLowerCase() === join(this.folder, digestName).toLowerCase());
      if (index !== -1) fail(warnings[index]!, 4);
      fail('Decision digest not found');
    }
    return { ...digest, coverage, warnings, invalid };
  }
}
