import { expect, test } from 'bun:test';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ChatResponse, FakeChatModel } from '@di-framework/ai';
import { createLegalAgent } from './agent.ts';
import { type ChatTerminal, runInteractive } from './interactive.ts';

function terminal(lines: string[]) {
  const output: string[] = [];
  let interrupt = () => {};
  const io: ChatTerminal = {
    readLine: async () => lines.shift() ?? null,
    write: (text) => {
      output.push(text);
    },
    onInterrupt: (handler) => {
      interrupt = handler;
      return () => {
        interrupt = () => {};
      };
    },
    close: () => {},
  };
  return { io, output, interrupt: () => interrupt() };
}

test('the seven requested stages, follow-ups and reruns use the same chat agent', async () => {
  const ui = terminal([
    '/intake',
    'The audience is our case reviewer.',
    '/timeline',
    '/issues',
    '/gaps',
    '/research',
    '/verify',
    '/brief',
    '/clear',
    '/timeline',
    '/exit',
  ]);
  const turns: string[] = [];
  let closed = 0;
  await runInteractive(
    {
      agent: {
        chat: async (message, options) => {
          expect(options?.signal).toBeInstanceOf(AbortSignal);
          turns.push(message);
          return { content: 'Stage response' };
        },
      },
      clearHistory: () => {
        turns.push('clear');
      },
      close: async () => {
        closed++;
      },
    },
    ui.io,
  );
  expect(turns).toEqual([
    '/intake',
    'The audience is our case reviewer.',
    '/timeline',
    '/issues',
    '/gaps',
    '/research',
    '/verify',
    '/brief',
    'clear',
    '/timeline',
  ]);
  expect(closed).toBe(1);
  expect(ui.output.filter((line) => line === 'Stage response')).toHaveLength(9);
});

for (const outcome of ['missing input', 'provider failure', 'cancellation'] as const) {
  test(`${outcome} does not advance to another workflow stage`, async () => {
    const ui = terminal(['/research', '/exit']);
    const turns: string[] = [];
    await runInteractive(
      {
        agent: {
          chat: async (message, options) => {
            turns.push(message);
            if (outcome === 'provider failure') throw new Error('Provider unavailable');
            if (outcome === 'cancellation') {
              queueMicrotask(ui.interrupt);
              await new Promise<void>((_, reject) => {
                options?.signal?.addEventListener('abort', () => reject(new Error('Aborted')), {
                  once: true,
                });
              });
            }
            return { content: 'Which jurisdiction should I use?' };
          },
        },
        clearHistory: () => {},
        close: async () => {},
      },
      ui.io,
    );
    expect(turns).toEqual(['/research']);
    expect(ui.output).toContain(
      outcome === 'cancellation'
        ? 'Request cancelled.'
        : outcome === 'provider failure'
          ? 'Request failed: Provider unavailable'
          : 'Which jurisdiction should I use?',
    );
  });
}

test('workspace agent instructions govern literal commands and reload in a new session', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'legal-instructions-'));
  try {
    await mkdir(join(workspace, '.agents/plugin'), { recursive: true });
    await cp(
      resolve(import.meta.dir, '../.agents/plugins/legal'),
      join(workspace, '.agents/plugin/legal'),
      { recursive: true },
    );
    const instructionsPath = join(workspace, '.agents/AGENTS.md');
    await writeFile(instructionsPath, 'Custom workflow: use REVIEW-NOTE-A for /timeline.\n');
    const firstModel = new FakeChatModel(() => ChatResponse.of('First response'));
    const first = await createLegalAgent(firstModel, { workspace, mcp: false });
    try {
      await first.agent.chat('/timeline');
      expect(firstModel.calls[0]?.getUserMessage().text).toBe('/timeline');
      expect(firstModel.calls[0]?.getSystemMessage().text).toContain('REVIEW-NOTE-A');
      expect(firstModel.calls[0]?.getSystemMessage().text).not.toContain(
        'For intake, activate state',
      );
    } finally {
      await first.close();
    }
    await writeFile(instructionsPath, 'Custom workflow: use REVIEW-NOTE-B for /timeline.\n');
    const secondModel = new FakeChatModel(() => ChatResponse.of('Second response'));
    const second = await createLegalAgent(secondModel, {
      workspace,
      mcp: false,
    });
    try {
      await second.agent.chat('/timeline');
      expect(secondModel.calls[0]?.getUserMessage().text).toBe('/timeline');
      expect(secondModel.calls[0]?.getSystemMessage().text).toContain('REVIEW-NOTE-B');
      expect(secondModel.calls[0]?.getSystemMessage().text).not.toContain('REVIEW-NOTE-A');
    } finally {
      await second.close();
    }
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
