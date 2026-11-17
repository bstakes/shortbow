import { createInterface } from 'node:readline/promises';
import { validateProjectTemplate, type ProjectTemplate, validPrefix } from './project.ts';
import { fail } from './storage.ts';

async function terminalQuestion(question = 'Project prefix, uppercase letters such as SB: ') {
  const terminal = createInterface({ input: process.stdin, output: process.stderr });
  const controller = new AbortController();
  const cancel = () => controller.abort();
  terminal.on('close', cancel);
  terminal.on('SIGINT', cancel);
  try { return await terminal.question(question, { signal: controller.signal }); }
  catch { return fail('Project creation cancelled; no input supplied', 2); }
  finally { terminal.close(); }
}

// Keep terminal interaction out of project persistence and injectable in tests.
export async function resolveProjectPrefix(
  provided: string | undefined,
  existing: string | null,
  interactive: boolean,
  ask: () => Promise<string> = terminalQuestion,
) {
  let prefix = provided ?? existing;
  if (prefix === null) {
    if (!interactive) fail('Project prefix is required; pass --prefix <PREFIX> in noninteractive mode', 2);
    prefix = (await ask()).trim();
  }
  if (!validPrefix(prefix)) fail('Project prefix must contain uppercase letters A-Z only', 2);
  return prefix;
}

// Resolve all answers before the caller starts project or binding persistence.
export async function resolveProjectTemplate(
  provided: ProjectTemplate,
  created: boolean,
  interactive: boolean,
  ask: (question: string) => Promise<string> = terminalQuestion,
): Promise<ProjectTemplate> {
  const result = validateProjectTemplate(provided);
  if (!created || !interactive) return result;
  for (const [key, question] of [['outcome', 'Outcome: '], ['milestone', 'Current milestone: ']] as const) {
    if (result[key] === undefined) result[key] = validateProjectTemplate({ [key]: await ask(question) })[key];
  }
  return result;
}

