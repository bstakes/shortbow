import { basename } from 'node:path';
import type { Task } from './shortbow.ts';
import type { Note } from './notes.ts';

export type Audience = 'human' | 'agent';
export type ActionKind = 'answer_question' | 'review_reply' | 'plan' | 'continue';
export interface ProjectAction {
  audience: Audience;
  kind: ActionKind;
  path: string;
  ref?: string;
  text?: string;
}

export interface ProjectTask {
  id: string;
  title: string;
  path: string;
  priority?: number;
  due?: string;
  overdue: boolean;
  actions: ProjectAction[];
}

export interface ProjectView {
  project: string;
  audience: Audience;
  tasks: ProjectTask[];
  unregistered: { kind: 'register_note'; path: string }[];
  warnings: string[];
}

function compactLine(text: string) {
  const first = text.trim().split(/\r?\n/, 1)[0]!.replace(/^#{1,6}\s+/, '');
  const letters = [...first];
  return letters.length > 100 ? letters.slice(0, 97).join('') + '...' : first;
}

export function projectTask(task: Task & { id: string }, note: Note, today: string, actions: ProjectAction[]): ProjectTask {
  const { id, path, priority, due } = task;
  const stem = basename(path, '.md');
  const fallback = stem.toLowerCase() === id.toLowerCase()
    ? note.raw.slice(note.end).trimStart().replace(/^## Original capture\r?\n/, '')
    : stem.replaceAll('-', ' ');
  const title = compactLine(typeof note.metadata.title === 'string' && note.metadata.title.trim() ? note.metadata.title : fallback) || id;
  return { id, title, path, priority, due, overdue: due !== undefined && due < today, actions };
}

export function sortProjectTasks(tasks: ProjectTask[], audience: Audience) {
  const attention = (task: ProjectTask) => Number(task.actions.some(action => action.audience === audience));
  tasks.sort((a, b) => attention(b) - attention(a)
    || Number(b.overdue) - Number(a.overdue)
    || (a.priority ?? Infinity) - (b.priority ?? Infinity)
    || (a.due ?? '9999-99-99').localeCompare(b.due ?? '9999-99-99'));
}

const labels: Record<ActionKind, string> = {
  answer_question: 'Needs an answer',
  review_reply: 'Reply needs review',
  plan: 'Can help plan',
  continue: 'Can continue',
};

export function renderProjectView(view: ProjectView) {
  const lines = [`${view.project}: ${view.audience} view`, ''];
  if (!view.tasks.length) lines.push('No matching open tasks.');
  for (const task of view.tasks) {
    const details = [task.priority === undefined ? '' : `priority ${task.priority}`, task.due ? `due ${task.due}${task.overdue ? ' (overdue)' : ''}` : ''].filter(Boolean);
    lines.push(`${task.id}  ${task.title}${details.length ? `  [${details.join(', ')}]` : ''}`, `  ${task.path}`);
    for (const action of task.actions) {
      const excerpt = action.text ? `: ${compactLine(action.text)}` : '';
      lines.push(`  ${labels[action.kind]}${action.ref ? ` ${action.ref}` : ''}${excerpt}`);
      if (action.path !== task.path) lines.push(`    ${action.path}`);
    }
  }
  if (view.unregistered.length) lines.push('', 'Notes without task IDs', ...view.unregistered.map(note => `  ${note.path}`));
  return lines.join('\n');
}
