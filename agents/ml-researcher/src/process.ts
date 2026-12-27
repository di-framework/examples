import { spawn } from 'node:child_process';

export interface ProcessRequest {
  command: string;
  args: readonly string[];
  cwd: string;
  input?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  env?: Record<string, string>;
}
export interface ProcessResult {
  code: number | null;
  stdout: string;
  stderr: string;
  cancelled: boolean;
  timedOut: boolean;
  durationMs: number;
  truncated: boolean;
}
export type ProcessRunner = (request: ProcessRequest) => Promise<ProcessResult>;

/**
 * Variables git uses to name a repository instead of discovering it from the working directory
 * (`git rev-parse --local-env-vars`). Git exports them to hooks and to `rebase --exec` commands,
 * and neither `cwd` nor `git -C` overrides them: a child that inherits `GIT_DIR` reads and writes
 * that repository, not the one it was started in.
 */
const GIT_REPOSITORY_VARIABLES = new Set([
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_CONFIG',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
  'GIT_OBJECT_DIRECTORY',
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_IMPLICIT_WORK_TREE',
  'GIT_GRAFT_FILE',
  'GIT_INDEX_FILE',
  'GIT_NO_REPLACE_OBJECTS',
  'GIT_REPLACE_REF_BASE',
  'GIT_PREFIX',
  'GIT_SHALLOW_FILE',
  'GIT_COMMON_DIR',
]);

/**
 * The environment a child starts with: this process's, minus the variables that would point git
 * at a repository other than the one in `cwd`, plus the request's own (which always win).
 */
export function childEnvironment(
  overrides: Record<string, string> = {},
  inherited: Record<string, string | undefined> = process.env,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(inherited))
    if (value !== undefined && !GIT_REPOSITORY_VARIABLES.has(name)) env[name] = value;
  return { ...env, ...overrides };
}

/**
 * No shell interpolation; cancellation terminates the process group on Unix. Every command acts on
 * the repository in its `cwd`, whatever git environment this process was started with.
 */
export const runProcess: ProcessRunner = async (request) => {
  request.signal?.throwIfAborted();
  const timeout = request.timeoutMs ?? 600_000;
  if (!Number.isFinite(timeout) || timeout < 1) throw new Error('timeoutMs must be positive');
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn(request.command, [...request.args], {
      cwd: request.cwd,
      env: childEnvironment(request.env),
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '',
      stderr = '',
      cancelled = false,
      timedOut = false,
      truncated = false;
    let escalation: ReturnType<typeof setTimeout> | undefined;
    const kill = (signal: NodeJS.Signals) => {
      if (!child.pid) return;
      try {
        if (process.platform === 'win32') child.kill(signal);
        else process.kill(-child.pid, signal);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
      }
    };
    const stop = () => {
      kill('SIGTERM');
      escalation ??= setTimeout(() => kill('SIGKILL'), 250);
    };
    const abort = () => {
      cancelled = true;
      stop();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeout);
    const cleanup = () => {
      clearTimeout(timer);
      // Kill surviving descendants even if the leader exited on SIGTERM.
      if (cancelled || timedOut) kill('SIGKILL');
      clearTimeout(escalation);
      request.signal?.removeEventListener('abort', abort);
    };
    const append = (value: string, chunk: string) => {
      const combined = value + chunk;
      if (combined.length > 65_536) truncated = true;
      return combined.slice(0, 65_536);
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout = append(stdout, chunk);
    });
    child.stderr.on('data', (chunk: string) => {
      stderr = append(stderr, chunk);
    });
    child.stdin.on('error', () => {}); // A rejected command may close stdin before reading.
    child.on('error', (error) => {
      cleanup();
      reject(error);
    });
    child.on('close', (code) => {
      cleanup();
      resolve({
        code,
        stdout,
        stderr,
        cancelled,
        timedOut,
        durationMs: Date.now() - started,
        truncated,
      });
    });
    request.signal?.addEventListener('abort', abort, { once: true });
    if (request.signal?.aborted) abort();
    child.stdin.end(request.input);
  });
};

export function assertProcess(result: ProcessResult): ProcessResult {
  if (result.cancelled) throw new Error('Command cancelled');
  if (result.timedOut) throw new Error('Command timed out');
  if (result.code !== 0)
    throw new Error(`Command failed (${result.code}): ${result.stderr || result.stdout}`);
  return result;
}
