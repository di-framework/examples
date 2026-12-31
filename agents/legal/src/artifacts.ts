import { lstat, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readCaseData } from './case-data.ts';
import { isStageCommand, STAGE_ARTIFACTS } from './case-workflow.ts';
import { latestStages, type Turn } from './database/history.ts';

function scopeFrom(intake?: Turn) {
  for (const block of intake?.content.matchAll(/^```json\s*\n([\s\S]*?)\n```/gim) ?? []) {
    try {
      const scope = JSON.parse(block[1] ?? '');
      if (
        scope?.mode === 'case-specific' &&
        typeof scope.stateCode === 'string' &&
        /^[A-Z]{2}$/.test(scope.stateCode)
      )
        return scope;
    } catch {
      /* The original Markdown is always available even without valid scope JSON. */
    }
  }
}

async function privateDirectory(root: string, name: string) {
  const directory = join(root, name);
  try {
    await mkdir(directory, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  if (!(await lstat(directory)).isDirectory()) throw new Error('Unsafe export directory.');
  return directory;
}

/** Each export is a new snapshot. No existing annotations or corpus files are replaced. */
export async function exportTurns(workspace: string, turns: Turn[], selection: string) {
  const latest = latestStages(turns);
  const scope = scopeFrom(latest.get('/intake'));
  const files = new Map<string, string>();
  if (selection === 'chat') {
    const chat = turns
      .filter((t) => !t.hidden)
      .map((t) =>
        [`## You · ${t.createdAt}`, t.prompt, ...t.updates, '## Agent', t.content].join('\n\n'),
      );
    if (chat.length) files.set('chat.md', chat.join('\n\n'));
  } else {
    const command = `/${selection.replace(/^\//, '')}`;
    if (selection !== 'all' && !isStageCommand(command))
      throw new Error('Usage: /export <stage|all|chat>');
    for (const [stage, turn] of latest) {
      if (selection !== 'all' && stage !== command) continue;
      files.set(STAGE_ARTIFACTS[stage], turn.content);
      if (stage === '/intake' && scope)
        files.set('00-intake/scope.json', `${JSON.stringify(scope, null, 2)}\n`);
    }
  }
  if (!files.size) return 'Nothing saved for this selection in the active conversation.';
  const data = scope ? undefined : await readCaseData(workspace);
  const state =
    scope?.stateCode ??
    data?.match(/\b[Ss]tate\b[^\n]*?\(([A-Z]{2})\)/)?.[1] ??
    data?.match(/\b[Ss]tate:\s*([A-Z]{2})\b/)?.[1] ??
    'unscoped';
  let root = workspace;
  for (const part of ['legal-references', state, 'exports'])
    root = await privateDirectory(root, part);
  const dir = await mkdtemp(join(root, 'snapshot-'));
  for (const [path, content] of files) {
    const [parent, child] = path.split('/');
    if (child && parent) await privateDirectory(dir, parent);
    await writeFile(join(dir, path), content, { flag: 'wx', mode: 0o600 });
  }
  const missingScope = files.has(STAGE_ARTIFACTS['/intake']) && !scope;
  return [
    `Exported to ${dir}`,
    ...files.keys(),
    ...(missingScope
      ? ['No valid scope JSON was supplied. The full intake reply is in intake.md.']
      : []),
  ].join('\n');
}
