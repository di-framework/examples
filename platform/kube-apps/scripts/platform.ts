import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export const workspace = resolve(import.meta.dir, '..');
const localBinary = resolve(workspace, '../bin/di-framework-kube');
export const binary =
  process.env.DI_KUBE_BIN ?? (existsSync(localBinary) ? localBinary : 'di-framework-kube');
export const instance = process.env.DI_KUBE_NAME ?? 'local';

/**
 * The environment for a git command aimed at another checkout. Git exports `GIT_DIR` and friends
 * to hooks, and neither `cwd` nor `-C` overrides them, so a command that inherits them acts on the
 * hook's repository instead. `git rev-parse --local-env-vars` lists exactly those variables.
 */
export function gitCheckoutEnv(): Record<string, string> {
  const listed = Bun.spawnSync(['git', 'rev-parse', '--local-env-vars']);
  // Without the list nothing would be dropped, so do not run git with a guess.
  if (listed.exitCode !== 0) throw new Error('git rev-parse --local-env-vars failed');
  const local = listed.stdout.toString().split(/\r?\n/);
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env))
    if (value !== undefined && !local.includes(name)) env[name] = value;
  return env;
}

export async function run(
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv; capture?: boolean } = {},
) {
  const child = Bun.spawn(args, {
    cwd: options.cwd ?? workspace,
    env: options.env ?? process.env,
    stdout: options.capture ? 'pipe' : 'inherit',
    stderr: 'inherit',
  });
  const output = options.capture ? await new Response(child.stdout as ReadableStream).text() : '';
  const code = await child.exited;
  if (code !== 0) throw new Error(`${args[0]} ${args[1] ?? ''} failed (exit ${code})`);
  return output.trim();
}

export interface Platform {
  kubeconfig: string;
  namespace: string;
  endpoints: { http: string };
}

export async function outputs(): Promise<Platform> {
  return JSON.parse(await run([binary, 'outputs', '--name', instance], { capture: true }));
}

export function kubectl(platform: Platform, ...args: string[]) {
  return [
    'kubectl',
    '--kubeconfig',
    platform.kubeconfig,
    '--namespace',
    platform.namespace,
    ...args,
  ];
}
