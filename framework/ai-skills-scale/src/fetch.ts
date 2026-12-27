import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { CORPUS_REPOSITORY, checkoutDirectory, defaultSkillsDirectory } from './corpus.ts';

export const AWESOME_COPILOT_REVISION = 'a80885b76044550770f60f360f8a0e5ae3524a31';

/**
 * The environment for a git command aimed at another checkout. Git exports `GIT_DIR` and friends
 * to hooks, and neither `cwd` nor `-C` overrides them, so a command that inherits them acts on the
 * hook's repository instead. `git rev-parse --local-env-vars` lists exactly those variables.
 */
function gitCheckoutEnv(): Record<string, string> {
  const listed = Bun.spawnSync(['git', 'rev-parse', '--local-env-vars']);
  // Without the list nothing would be dropped, so do not run git with a guess.
  if (listed.exitCode !== 0) throw new Error('git rev-parse --local-env-vars failed');
  const local = listed.stdout.toString().split(/\r?\n/);
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env))
    if (value !== undefined && !local.includes(name)) env[name] = value;
  return env;
}

async function run(command: readonly string[]): Promise<void> {
  const child = Bun.spawn([...command], {
    env: gitCheckoutEnv(),
    stdout: 'inherit',
    stderr: 'inherit',
  });
  const exitCode = await child.exited;
  if (exitCode !== 0) throw new Error(`${command.join(' ')} exited with ${exitCode}`);
}

export async function fetchCorpus(): Promise<void> {
  if (existsSync(checkoutDirectory)) {
    await run([
      'git',
      '-C',
      checkoutDirectory,
      'fetch',
      '--depth',
      '1',
      'origin',
      AWESOME_COPILOT_REVISION,
    ]);
  } else {
    mkdirSync(dirname(checkoutDirectory), { recursive: true });
    await run([
      'gh',
      'repo',
      'clone',
      CORPUS_REPOSITORY,
      checkoutDirectory,
      '--',
      '--depth',
      '1',
      '--filter=blob:none',
      '--sparse',
    ]);
  }
  await run(['git', '-C', checkoutDirectory, 'checkout', '--detach', AWESOME_COPILOT_REVISION]);
  await run(['git', '-C', checkoutDirectory, 'sparse-checkout', 'set', 'skills']);
  const revision = Bun.spawnSync(['git', '-C', checkoutDirectory, 'rev-parse', 'HEAD'], {
    env: gitCheckoutEnv(),
  });
  const actual = revision.stdout.toString().trim();
  if (revision.exitCode !== 0 || actual !== AWESOME_COPILOT_REVISION) {
    throw new Error(
      `Expected awesome-copilot ${AWESOME_COPILOT_REVISION}; found ${actual || 'unknown'}`,
    );
  }
  console.log(actual);
  console.log(`skills directory: ${defaultSkillsDirectory}`);
}

if (import.meta.main) await fetchCorpus();
