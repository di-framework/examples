import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ResearchRun } from '../src/repositories.ts';

const sandboxHome = mkdtempSync(join(tmpdir(), 'ml-researcher-git-'));
const empty = join(sandboxHome, 'empty');
mkdirSync(empty);
const gitConfig = join(sandboxHome, 'config');
writeFileSync(gitConfig, `[core]\n\thooksPath = ${empty}\n[init]\n\ttemplateDir = ${empty}\n`);

/**
 * The environment for the git commands that build fixtures.
 *
 * The pre-push hook runs this suite, and git exports `GIT_DIR` and friends to hooks; a fixture
 * `git init` or `git commit` that inherited them would rewrite the repository being pushed. Every
 * `GIT_*` variable is dropped, and the developer's global and system config (hooksPath, templates,
 * signing) are replaced by one that runs no hooks. Read on every call, so a variable set after
 * this module loaded is dropped too.
 */
export function gitSandboxEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env))
    if (value !== undefined && !name.startsWith('GIT_')) env[name] = value;
  return { ...env, GIT_CONFIG_GLOBAL: gitConfig, GIT_CONFIG_NOSYSTEM: '1' };
}

/** Run git in `cwd` with the sandbox environment; throws on failure. */
export async function git(cwd: string, args: string[]): Promise<string> {
  const child = Bun.spawn(['git', ...args], {
    cwd,
    env: gitSandboxEnv(),
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code !== 0) throw new Error(`git ${args.join(' ')} failed (${code}): ${stderr || stdout}`);
  return stdout.trim();
}

export async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'ml-researcher-'));
  const ml = join(root, 'ml'),
    framework = join(root, 'framework.git');
  await mkdir(ml);
  await git(ml, ['init']);
  await git(ml, [
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.test',
    'commit',
    '--allow-empty',
    '-m',
    'fixture',
  ]);
  await git(root, ['clone', '--bare', ml, framework]);
  const repositories = { ml: { path: ml }, framework: { path: framework } };
  const run = await ResearchRun.open({
    runsDir: join(root, 'runs'),
    repositories,
  });
  return { root, ml, framework, repositories, run, git };
}
