import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { childEnvironment, runProcess } from '../src/process.ts';
import { fixture, git } from './helpers.ts';

// What a git hook exports. From a linked worktree, `GIT_DIR` is always among them.
const HOOK_VARIABLES = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX'] as const;

let bystander: string;
let saved: Record<string, string | undefined>;
const temporary: string[] = [];

/** Everything a stray git command could change in the bystander repository. */
async function snapshot() {
  const gitDir = join(bystander, '.git');
  return {
    config: await readFile(join(gitDir, 'config'), 'utf8'),
    head: await readFile(join(gitDir, 'HEAD'), 'utf8'),
    refs: await git(bystander, ['for-each-ref', '--format=%(refname) %(objectname)']),
    log: await git(bystander, ['log', '--all', '--format=%H %s']),
    worktrees: await git(bystander, ['worktree', 'list', '--porcelain']),
    status: await git(bystander, ['status', '--porcelain']),
    entries: (await readdir(gitDir)).sort(),
  };
}

beforeEach(async () => {
  bystander = await realpath(await mkdtemp(join(tmpdir(), 'ml-researcher-bystander-')));
  temporary.push(bystander);
  await git(bystander, ['init', '-b', 'main']);
  await git(bystander, [
    '-c',
    'user.name=Bystander',
    '-c',
    'user.email=bystander@example.test',
    'commit',
    '--allow-empty',
    '-m',
    'bystander',
  ]);
  saved = Object.fromEntries(HOOK_VARIABLES.map((name) => [name, process.env[name]]));
});

afterEach(async () => {
  for (const name of HOOK_VARIABLES) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
  for (const path of temporary.splice(0)) await rm(path, { recursive: true, force: true });
});

/** Put this process in the state a pre-push hook in a linked worktree starts in. */
function enterHook() {
  process.env.GIT_DIR = join(bystander, '.git');
  process.env.GIT_WORK_TREE = bystander;
  process.env.GIT_INDEX_FILE = join(bystander, '.git', 'index');
  process.env.GIT_PREFIX = '';
}

test('fixtures and prepared worktrees leave the repository named by GIT_DIR untouched', async () => {
  const before = await snapshot();
  enterHook();

  const f = await fixture();
  temporary.push(f.root);
  const ml = await f.run.prepare('ml');
  const framework = await f.run.prepare('framework');
  await f.git(ml.path, ['checkout', '-b', 'scratch']);

  // The fixture built its own repositories, and the run worked in those.
  expect(await realpath(await f.git(f.ml, ['rev-parse', '--absolute-git-dir']))).toBe(
    await realpath(join(f.ml, '.git')),
  );
  expect(ml.commit).toBe(await f.git(f.ml, ['rev-parse', 'HEAD']));
  expect(ml.commit).toBe(framework.commit);
  expect(await f.git(f.ml, ['log', '--format=%s'])).toBe('fixture');

  expect(await snapshot()).toEqual(before);
});

test('a spawned command acts on the repository in its cwd, not the inherited one', async () => {
  const f = await fixture();
  temporary.push(f.root);
  enterHook();
  const result = await runProcess({
    command: 'git',
    args: ['rev-parse', '--absolute-git-dir'],
    cwd: f.ml,
  });
  expect(result.code).toBe(0);
  expect(await realpath(result.stdout.trim())).toBe(await realpath(join(f.ml, '.git')));
});

test('child environments drop repository variables but keep explicit and unrelated ones', () => {
  const env = childEnvironment(
    { GIT_DIR: '/explicit', EXTRA: '1' },
    {
      GIT_DIR: '/inherited',
      GIT_WORK_TREE: '/inherited',
      GIT_INDEX_FILE: '/inherited/index',
      GIT_COMMON_DIR: '/inherited',
      GIT_SSH_COMMAND: 'ssh -o BatchMode=yes',
      PATH: '/bin',
      UNSET: undefined,
    },
  );
  expect(env).toEqual({
    GIT_DIR: '/explicit',
    EXTRA: '1',
    GIT_SSH_COMMAND: 'ssh -o BatchMode=yes',
    PATH: '/bin',
  });
});
