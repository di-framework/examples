export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function defaultFormatError(
  error: unknown,
  context: { command?: string; elapsedMs: number },
): string {
  const message = errorMessage(error);
  const target = context.command ?? 'Request';
  if (/timed out/i.test(message)) {
    return [
      `${target} stopped after ${formatElapsed(context.elapsedMs)}.`,
      'Nothing new was saved from this turn. Retry with /retry.',
    ].join('\n');
  }
  if (/tool call limit/i.test(message)) {
    return [
      `${target} reached the tool-call limit after ${formatElapsed(context.elapsedMs)}.`,
      'Retry with /retry, or narrow the request.',
    ].join('\n');
  }
  return `Request failed: ${message}`;
}
