/** @jsxImportSource @opentui/react */
import { type CliRenderer, createCliRenderer } from '@opentui/core';
import { createRoot, type Root } from '@opentui/react';
import { ChatView } from './chat-view.tsx';
import { silenceInheritedCliStderr } from './cli-stderr.ts';
import { createReadlineTerminal, type InterruptSource } from './readline-terminal.ts';
import { createTerminalModel } from './terminal-model.ts';
import type { ChatTerminal } from './types.ts';

export interface TerminalOptions {
  input?: NodeJS.ReadStream;
  output?: NodeJS.WriteStream;
  error?: NodeJS.WriteStream;
  interrupts?: InterruptSource;
  mode?: 'auto' | 'plain' | 'ink' | 'opentui';
}

/** Composition root: process streams and OpenTUI are selected only at the boundary. */
export function createTerminal(options: TerminalOptions = {}): ChatTerminal {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const interrupts = options.interrupts ?? process;
  const interactive = Boolean(input.isTTY && output.isTTY && input.setRawMode);
  const restoreCliStderr = silenceInheritedCliStderr();
  const wantsPlain =
    options.mode === 'plain' ||
    (options.mode !== 'ink' && options.mode !== 'opentui' && !interactive);
  if (wantsPlain) {
    const terminal = createReadlineTerminal({ input, output, interrupts });
    return {
      ...terminal,
      close() {
        restoreCliStderr();
        terminal.close();
      },
    };
  }
  if (!interactive) {
    restoreCliStderr();
    throw new Error('OpenTUI mode requires TTY input and output');
  }
  const model = createTerminalModel();
  let renderer: CliRenderer | undefined;
  let root: Root | undefined;
  let closed = false;
  const ready = (async () => {
    renderer = await createCliRenderer({
      stdin: input,
      stdout: output,
      exitOnCtrlC: false,
      consoleMode: 'console-overlay',
      screenMode: 'alternate-screen',
    });
    if (closed) {
      renderer.destroy();
      return;
    }
    root = createRoot(renderer);
    root.render(<ChatView model={model} />);
  })();
  const interrupt = () => model.interrupt();
  const end = () => model.endInput();
  interrupts.on('SIGINT', interrupt);
  input.on('end', end);
  return {
    ...model.terminal,
    close() {
      if (closed) return;
      closed = true;
      interrupts.off('SIGINT', interrupt);
      input.off('end', end);
      model.terminal.close();
      void ready.finally(() => {
        root?.unmount();
        renderer?.destroy();
        restoreCliStderr();
      });
    },
  };
}
