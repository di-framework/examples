import { afterEach, expect, test } from 'bun:test';
import { testRender } from '@opentui/react/test-utils';
import { ChatView } from '../src/components.ts';
import { createTerminalModel, runChat } from '../src/core.ts';

const setups: Array<{ renderer: { destroy(): void } }> = [];

afterEach(() => {
  for (const setup of setups.splice(0)) setup.renderer.destroy();
});

async function renderChat(model: ReturnType<typeof createTerminalModel>) {
  const setup = await testRender(<ChatView model={model} />, { width: 80, height: 24 });
  setups.push(setup);
  await setup.renderOnce();
  return setup;
}

test('OpenTUI shows a case sidebar and switches with keyboard selection', async () => {
  const model = createTerminalModel();
  model.terminal.setSidebar?.({
    title: 'Cases',
    actionLabel: '+ New case',
    items: [
      { id: 'a', label: 'Current case', detail: 'now', group: 'Today', active: true },
      { id: 'b', label: 'Smith matter', detail: '2h', group: 'Today' },
    ],
  });
  const selected: string[] = [];
  model.terminal.onSidebarSelect?.((id) => {
    selected.push(id);
  });
  const view = await renderChat(model);
  const frame = await view.waitForFrame((value) => value.includes('Smith matter'));
  expect(frame).toContain('+ New case');
  expect(frame).toContain('Current case');
  view.mockInput.pressArrow('down');
  view.mockInput.pressEnter();
  await view.waitFor(() => selected.length === 1);
  expect(selected).toEqual(['b']);
});

test('OpenTUI input reaches the injected model, including backspace and multiline paste', async () => {
  const model = createTerminalModel();
  const view = await renderChat(model);
  const line = model.terminal.readLine('You> ');
  await view.mockInput.typeText('hellx');
  view.mockInput.pressBackspace();
  await view.mockInput.typeText('o');
  view.mockInput.pasteBracketedText('\nworld');
  view.mockInput.pressEnter();
  expect(await line).toBe('hello\nworld');
  model.terminal.write('**A reply**', { role: 'assistant' });
  const frame = await view.waitForFrame((value) => value.includes('A reply'));
  expect(frame).toContain('A reply');
});

test('Ctrl+C interrupts and Ctrl+D resolves EOF through the OpenTUI bindings', async () => {
  const model = createTerminalModel();
  let interrupts = 0;
  model.terminal.onInterrupt(() => {
    interrupts++;
  });
  const view = await renderChat(model);
  view.mockInput.pressCtrlC();
  expect(interrupts).toBe(1);
  const line = model.terminal.readLine('You> ');
  view.mockInput.pressKey('d', { ctrl: true });
  expect(await line).toBeNull();
});

test('OpenTUI shows filtered commands, follows arrows, and completes with Tab and Enter before submitting', async () => {
  const model = createTerminalModel();
  model.terminal.setCommands?.([
    { name: '/intake', description: 'Start intake' },
    { name: '/issues', description: 'Identify issues' },
    { name: '/help', description: 'Show commands' },
  ]);
  const view = await renderChat(model);
  await view.mockInput.typeText('/');
  await view.waitForFrame((value) => value.includes('/intake'));
  expect(view.captureCharFrame()).toContain('/help');
  await view.mockInput.typeText('i');
  view.mockInput.pressArrow('down');
  await view.waitForFrame((value) => value.includes('❯ /issues'));
  expect(view.captureCharFrame()).not.toContain('/help');
  view.mockInput.pressArrow('up');
  view.mockInput.pressTab();
  await view.waitForFrame((value) => value.includes('/intake'));
  expect(view.captureCharFrame()).not.toContain('Tab/Enter complete');
  expect(model.getSnapshot().messages).toHaveLength(0);
  const first = model.terminal.readLine('You> ');
  view.mockInput.pressEnter();
  expect(await first).toBe('/intake');

  await view.mockInput.typeText('/he');
  view.mockInput.pressEnter();
  expect(model.getSnapshot().messages).toHaveLength(1);
  const second = model.terminal.readLine('You> ');
  view.mockInput.pressEnter();
  expect(await second).toBe('/help');
});

test('controller supplies custom commands and switches suggestions for multiline drafts', async () => {
  const model = createTerminalModel();
  const view = await renderChat(model);
  const prompts: string[] = [];
  const task = runChat(
    {
      async chat(message) {
        prompts.push(message);
        return { content: 'reply' };
      },
      clearHistory() {},
    },
    model.terminal,
    {
      title: 'Test',
      help: '',
      commands: [{ name: '/intake', description: 'Begin intake', run: () => 'intake' }],
    },
  );
  await view.waitForFrame((value) => value.includes('You>'));
  await view.mockInput.typeText('/');
  await view.waitForFrame((value) => value.includes('Begin intake'));
  await view.mockInput.typeText('paste');
  view.mockInput.pressEnter();
  view.mockInput.pressEnter();
  await view.waitForFrame((value) => value.includes('/send') || value.includes('Enter lines'));
  expect(model.getSnapshot().commands.map(({ name }) => name)).toEqual([
    '/send',
    '/cancel',
    '/exit',
    '/quit',
  ]);
  await view.mockInput.typeText('draft text');
  view.mockInput.pressEnter();
  await view.mockInput.typeText('/s');
  view.mockInput.pressTab();
  view.mockInput.pressEnter();
  await view.waitFor(() => prompts.length === 1);
  expect(prompts).toEqual(['draft text']);
  expect(model.getSnapshot().commands.some(({ name }) => name === '/intake')).toBe(true);
  model.endInput();
  await task;
});
