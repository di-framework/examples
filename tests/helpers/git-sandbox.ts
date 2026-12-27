/**
 * Preloaded before every test file (`bunfig.toml`): makes each process the suite spawns safe to
 * run from a git hook.
 *
 * `.githooks/pre-push` runs this suite, and git hooks export `GIT_DIR` and friends. A spawned
 * `git init` or `git commit` that inherits them writes to the repository being pushed instead of
 * the sandbox in its `cwd`. Every `GIT_*` variable is therefore removed from this process, so no
 * child can inherit one. The developer's global and system git config (hooksPath, templates, url
 * rewrites, signing) are ignored too: a sandbox global config points `core.hooksPath` and
 * `init.templateDir` at an empty directory, so no hook runs in a sandbox repository.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'examples-git-sandbox-'));
const empty = join(home, 'empty');
mkdirSync(empty);
const config = join(home, 'config');
writeFileSync(config, `[core]\n\thooksPath = ${empty}\n[init]\n\ttemplateDir = ${empty}\n`);

for (const name of Object.keys(process.env)) if (name.startsWith('GIT_')) delete process.env[name];
process.env.GIT_CONFIG_GLOBAL = config;
process.env.GIT_CONFIG_NOSYSTEM = '1';
