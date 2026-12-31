import { afterEach, describe, expect, it } from 'bun:test';
import { testRender } from '@opentui/react/test-utils';
import { Markdown } from '../src/markdown.tsx';

const setups: Array<{ renderer: { destroy(): void } }> = [];

afterEach(() => {
  for (const setup of setups.splice(0)) setup.renderer.destroy();
});

async function renderMarkdown(content: string) {
  const setup = await testRender(
    <box width={60} height={16}>
      <Markdown content={content} />
    </box>,
    { width: 60, height: 16 },
  );
  setups.push(setup);
  await setup.renderOnce();
  return setup.captureCharFrame();
}

describe('Markdown component', () => {
  it('renders headings, emphasis, and links', async () => {
    const output = await renderMarkdown(
      '# Title\n\nThis is **bold** and _italic_.\nVisit [docs](https://example.test).',
    );
    expect(output).toContain('Title');
    expect(output).toContain('bold');
    expect(output).toContain('italic');
    expect(output).toContain('docs');
  });

  it('renders lists and fenced code blocks', async () => {
    const output = await renderMarkdown('- item one\n- item two\n\n```ts\nconst answer = 42;\n```');
    expect(output).toContain('item one');
    expect(output).toContain('item two');
    expect(output).toContain('const answer = 42;');
  });

  it('renders nothing for empty content', async () => {
    const output = await renderMarkdown('');
    expect(output).not.toContain('Title');
  });
});
