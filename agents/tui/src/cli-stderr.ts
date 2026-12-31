const CLI_NAMES = new Set(['codex', 'claude', 'grok', 'agy', 'junie']);

/** Drain a piped CLI stderr stream so a child process cannot block on a full buffer. */
async function drain(
  stream: ReadableStream<Uint8Array> | number | undefined | null,
): Promise<void> {
  if (!stream || typeof stream === 'number') return;
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done } = await reader.read();
      if (done) break;
    }
  } catch {
    /* The child may exit while the drain is in flight. */
  } finally {
    reader.releaseLock();
  }
}

function executableName(command: unknown): string {
  const value = Array.isArray(command) ? String(command[0] ?? '') : String(command ?? '');
  return value.split(/[/\\]/).pop() ?? value;
}

/**
 * Codex and sibling CLIs write banners, prompt dumps, and MCP traces to stderr.
 * Inherited stderr lands on the same TTY as Ink, so capture those streams instead.
 */
export function silenceInheritedCliStderr(): () => void {
  const original = Bun.spawn;
  const wrapped = ((command: unknown, options?: { stderr?: unknown }) => {
    const name = executableName(command);
    if (CLI_NAMES.has(name) && (options?.stderr === 'inherit' || options?.stderr === undefined)) {
      const child = original(command as never, { ...(options as object), stderr: 'pipe' } as never);
      const stderr =
        child && typeof child === 'object' && 'stderr' in child ? child.stderr : undefined;
      if (stderr && typeof stderr !== 'number') void drain(stderr);
      return child;
    }
    return original(command as never, options as never);
  }) as typeof Bun.spawn;
  Bun.spawn = wrapped;
  return () => {
    if (Bun.spawn === wrapped) Bun.spawn = original;
  };
}
