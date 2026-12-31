import { Database } from 'bun:sqlite';
import { afterEach, expect, test } from 'bun:test';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  ChatResponse,
  FakeChatModel,
  MessageWindowChatMemory,
  toolCall,
  toolCallResponse,
} from '@di-framework/ai';
import { createLegalAgent } from './agent.ts';
import { exportTurns } from './artifacts.ts';
import { CASE_WORKFLOW } from './case-workflow.ts';
import { ConversationSession } from './conversations.ts';
import { History, latestStages } from './database/history.ts';
import { applyLegalMigrations } from './database/migrations.ts';
import { type ChatTerminal, runInteractive } from './interactive.ts';
import { Progress } from './progress.ts';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

async function fixture() {
  const workspace = await mkdtemp(join(tmpdir(), 'legal-history-'));
  const file = join(workspace, 'db.sqlite');
  await applyLegalMigrations(file);
  let db = new Database(file);
  cleanup.push(async () => {
    db.close();
    await rm(workspace, { force: true, recursive: true });
  });
  const cases = ['alpha', 'beta'].map((label) => ({
    label,
    publicId: label,
    conversationId: label,
    updatedAt: new Date().toISOString(),
  }));
  for (const c of cases)
    db.query("INSERT INTO record_entities(publicId,type,json) VALUES(?,'conversation',?)").run(
      c.publicId,
      JSON.stringify(c),
    );
  const conversations = new ConversationSession({
    list: async () => cases,
    create: async () => {
      throw Error('Unexpected creation');
    },
    touch: async () => {},
  });
  await conversations.open();
  const open = () => {
    db.close();
    db = new Database(file);
    return {
      conversations,
      history: new History(db),
      progress: new Progress(),
      memory: new MessageWindowChatMemory({ maxMessages: 40 }),
    };
  };
  return { open, workspace };
}

function terminal(lines: string[]) {
  const output: string[] = [];
  const activities: string[] = [];
  const io: ChatTerminal = {
    readLine: async () => lines.shift() ?? null,
    write: (text) => output.push(text),
    onInterrupt: () => () => {},
    close: () => {},
    setActivity: (a) => {
      if (a?.detail) activities.push(a.detail);
    },
    replaceMessages: (messages) => {
      output.push(...messages.map((m) => m.content));
    },
  };
  return { io, output, activities };
}

test('all stages, ordinary chat and public progress survive restart, case switch and reruns', async () => {
  const { open, workspace } = await fixture();
  const saved = open();
  const ui = terminal([
    ...CASE_WORKFLOW.slice(1).map((c) => c.command),
    'An update',
    '/timeline',
    '/case beta',
    'Hello',
    '/case alpha',
    '/stages',
    '/show timeline',
    '/exit',
  ]);
  let calls = 0;
  await runInteractive(
    {
      saved,
      workspace,
      agent: {
        async chat(prompt) {
          calls++;
          saved.progress.event({
            type: 'tool_use',
            name: 'Read',
            input: { filePath: '/private/record.md' },
          });
          const result = { type: 'tool_result' as const, content: 'SECRET' };
          saved.progress.event(result);
          await saved.progress.tool.call(
            JSON.stringify({ summary: `Checking sources for ${prompt}` }),
          );
          return { content: `Result ${calls}` };
        },
      },
      clearHistory() {},
      async close() {},
    },
    ui.io,
    { intake: true },
  );
  expect(calls).toBe(10);
  expect(ui.activities).toContain('Step 1 · Read record.md');
  expect(ui.output.join(' ')).toContain('/timeline · v2');
  expect(ui.output.join(' ')).not.toContain('SECRET');
  const { history } = open();
  expect(history.turns('alpha')).toHaveLength(9);
  expect(history.turns('beta')).toHaveLength(1);
  expect(latestStages(history.turns('alpha')).size).toBe(7);
  expect(history.context('alpha').map((t) => t.content)).not.toContain('Result 2');
  expect(
    history.transcript('alpha').some((m) => m.content === 'Checking sources for An update'),
  ).toBe(true);
  expect(history.transcript('alpha').some((m) => m.content === 'Result 10')).toBe(false);
  expect(
    await Bun.file(join(workspace, 'legal-references/VA/case-work/timeline.md')).exists(),
  ).toBe(false);
  history.clear('alpha');
  expect(history.transcript('alpha')).toEqual([]);
  expect(history.context('alpha')).toHaveLength(7);
  expect(history.turns('beta')).toHaveLength(1);
});

test('restored context reaches the next model call without a follow-up prompt or workspace Write', async () => {
  const { open, workspace } = await fixture();
  await cp(resolve(import.meta.dir, '../.agents'), join(workspace, '.agents'), { recursive: true });
  await mkdir(join(workspace, 'case-data'));
  await writeFile(join(workspace, 'case-data/README.md'), 'State: VA');
  const evidence = join(workspace, 'case-data/sample.md');
  await writeFile(evidence, 'SOURCE-E1');
  const saved = open();
  const model = new FakeChatModel((prompt) => {
    const results = prompt.messages.filter((m) => m.messageType === 'tool');
    if (!results.length)
      return toolCallResponse([toolCall('open', 'Read', { filePath: evidence })]);
    if (results.length === 1)
      return toolCallResponse([
        toolCall('note', 'ReportProgress', { summary: 'E1 supports the date.' }),
      ]);
    expect(JSON.stringify(results)).toContain('SOURCE-E1');
    expect(JSON.stringify(results)).toContain('Update displayed.');
    return ChatResponse.of('Timeline E1');
  });
  const create = async (saved: ReturnType<typeof open>, model: FakeChatModel, lines: string[]) => {
    const legal = await createLegalAgent(model, {
      workspace,
      mcp: false,
      conversationMemory: saved.memory,
      progressTool: saved.progress.tool,
    });
    const ui = terminal(lines);
    await runInteractive({ ...legal, saved, clearHistory() {} }, ui.io);
    return ui.output;
  };
  const output = await create(saved, model, ['/timeline', '/exit']);
  expect(output).toContain('Timeline E1');
  expect(model.calls).toHaveLength(3);
  expect(model.calls[0]?.options?.toolCallbacks?.map((t) => t.toolDefinition.name)).not.toContain(
    'Write',
  );
  const second = open();
  const next = new FakeChatModel(() => ChatResponse.of('Issue I1'));
  const restored = await create(second, next, ['/issues', '/exit']);
  expect(restored).toContain('E1 supports the date.');
  expect(next.calls).toHaveLength(1);
  expect(next.calls[0]?.getUserMessage().text).toBe('/issues');
  expect(next.calls[0]?.messages.some((m) => m.text === 'Timeline E1')).toBe(true);
  expect(JSON.stringify(next.calls[0]?.messages)).not.toContain('SOURCE-E1');
  expect(second.history.turns('alpha').map((t) => t.stage)).toEqual(['/timeline', '/issues']);
});

test('exports are local snapshots, preserve exact Markdown and structured scope, and reject unsafe paths', async () => {
  const { workspace, open } = await fixture();
  const saved = open();
  const scope = { mode: 'case-specific', stateCode: 'VA', caseLabel: 'Example' };
  const content = `Intake\n\`\`\`json\n${JSON.stringify(scope)}\n\`\`\``;
  saved.history.save({
    conversationId: 'alpha',
    createdAt: new Date().toISOString(),
    stage: '/intake',
    prompt: '/intake',
    content,
    updates: [],
  });
  const ui = terminal([
    '/export intake',
    '/export all',
    '/export chat',
    '/export ../../oops',
    '/exit',
  ]);
  await runInteractive(
    {
      saved,
      workspace,
      agent: {
        chat: async () => {
          throw Error('Unexpected model call');
        },
      },
      clearHistory() {},
      async close() {},
    },
    ui.io,
  );
  const dirs = ui.output
    .filter((line) => line.startsWith('Exported to '))
    .map((line) => line.split('\n')[0]?.slice(12) ?? '');
  expect(new Set(dirs).size).toBe(3);
  const [first, second, third] = dirs;
  if (!first || !second || !third) throw Error('Missing export directory');
  expect(await readFile(join(first, '00-intake/intake.md'), 'utf8')).toBe(content);
  expect(await Bun.file(join(second, '00-intake/scope.json')).json()).toEqual(scope);
  expect(await readFile(join(third, 'chat.md'), 'utf8')).toContain(content);
  expect(ui.output.join(' ')).toContain('Usage: /export');
  const alt = join(workspace, 'other');
  await mkdir(alt);
  await symlink(workspace, join(alt, 'legal-references'));
  await expect(exportTurns(alt, saved.history.turns('alpha'), 'all')).rejects.toThrow('Unsafe');
});

test('cancelled, empty and failed turns never create saved exchanges', async () => {
  const { workspace, open } = await fixture();
  const saved = open();
  const ui = terminal(['/intake', '/issues', '/brief', '/exit']);
  let abort = () => {};
  ui.io.onInterrupt = (handler) => {
    abort = handler;
    return () => {};
  };
  await runInteractive(
    {
      workspace,
      saved,
      agent: {
        async chat(message) {
          if (message === '/intake') abort();
          if (message === '/issues') throw Error('Provider unavailable');
          return { content: message === '/brief' ? '' : 'Cancelled reply' };
        },
      },
      clearHistory() {},
      async close() {},
    },
    ui.io,
  );
  expect(saved.history.turns('alpha')).toEqual([]);
  expect(ui.output.join(' ')).toContain('not saved');
});
