import { basename } from 'node:path';
import { functionToolCallback } from '@di-framework/ai';
import type { CommandContext } from '@di-framework/tui/core';

function plain(value: unknown, limit: number) {
  return typeof value === 'string'
    ? value
        .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
        .trim()
        .slice(0, limit)
    : '';
}

/** Display public, source-based updates. Never echo raw tool inputs or results. */
export class Progress {
  private ui?: CommandContext;
  private count = 0;
  private notes: string[] = [];

  begin(ui: CommandContext) {
    this.ui = ui;
    this.count = 0;
    this.notes = [];
    ui.setStatus('Reviewing the request and saved context');
  }

  end() {
    this.ui = undefined;
  }

  updates() {
    return [...this.notes];
  }

  event = (
    event:
      | { type: 'tool_use'; name: string; input: Record<string, unknown> }
      | { type: 'tool_result'; is_error?: boolean },
  ) => {
    if (!this.ui) return;
    if (event.type === 'tool_result') {
      if (event.is_error) this.ui.setStatus('Tool returned an error');
      return;
    }
    if (event.name === 'ReportProgress') return;
    const target =
      event.name === 'Read'
        ? basename(plain(event.input.filePath, 512)).slice(-50)
        : event.name === 'Skill'
          ? plain(event.input.command, 36)
          : '';
    const label = [plain(event.name, 36), target].filter(Boolean).join(' ');
    this.ui.setStatus(`Step ${++this.count} · ${label}`);
  };

  readonly tool = functionToolCallback<{ summary: string }>({
    name: 'ReportProgress',
    description:
      'Show a short public update about the current check, evidence and its relevance or uncertainty. Do not include private deliberations or quote sensitive records.',
    inputSchema: {
      type: 'object',
      properties: { summary: { type: 'string', minLength: 1, maxLength: 420 } },
      required: ['summary'],
      additionalProperties: false,
    },
    call: ({ summary }) => {
      const note = plain(summary, 420);
      if (!this.ui || !note) return 'No update displayed.';
      this.notes.push(note);
      this.ui.write(note, { role: 'progress' });
      this.ui.setStatus('Reviewing evidence and open questions');
      return 'Update displayed.';
    },
  });
}
