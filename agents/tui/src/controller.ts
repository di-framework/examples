import { commandSuggestions } from './commands.ts';
import { defaultFormatError, formatElapsed } from './format.ts';
import type {
  ActivityState,
  ChatOptions,
  ChatSession,
  ChatTerminal,
  CommandContext,
} from './types.ts';

export const CHAT_HELP = [
  '/retry    Repeat the last request',
  '/clear    Clear this session’s conversation history',
  '/paste    Compose multiple lines; /send submits, /cancel discards',
  '/help     Show commands',
  '/exit     Close the session',
  'Ctrl+C cancels a running request; at the prompt it exits. Ctrl+D ends input.',
].join('\n');

function activityText(activity: ActivityState, now = Date.now()): string {
  const elapsed = formatElapsed(now - activity.startedAt);
  const budget = activity.timeoutMs ? ` / ${formatElapsed(activity.timeoutMs)}` : '';
  const count = activity.count && activity.count > 1 ? ` · ${activity.count} steps` : '';
  const detail = activity.detail ? ` · ${activity.detail}` : '';
  return `${activity.label}${detail}${count} · ${elapsed}${budget} · Ctrl+C cancels`;
}

/** Serializes turns; neither the model nor the renderer owns command routing. */
export async function runChat(
  session: ChatSession,
  terminal: ChatTerminal,
  options: ChatOptions,
): Promise<void> {
  let stopped = false;
  let active: AbortController | undefined;
  let removeInterrupt = () => {};
  let removeSidebarSelect = () => {};
  let removeSidebarAction = () => {};
  let removeSidebarDismiss = () => {};
  let lastTurn: string | undefined;
  let activity: ActivityState | null = null;
  let ticker: ReturnType<typeof setInterval> | undefined;

  const publishActivity = (next: ActivityState | null) => {
    activity = next;
    if (terminal.setActivity) terminal.setActivity(next);
    const text = next ? activityText(next) : null;
    if (terminal.setStatus) terminal.setStatus(text);
    else if (terminal.setActivity) terminal.setActivity(next);
    else if (text && !next?.detail) terminal.write(text);
  };
  const status = (text: string | null) => {
    if (!text) {
      publishActivity(null);
      return;
    }
    publishActivity({
      ...(activity ?? { label: text, startedAt: Date.now(), timeoutMs: options.timeoutMs }),
      label: activity?.label ?? text,
      detail: text === 'Working…' ? activity?.detail : text,
    });
  };
  const refreshHeader = async () => {
    if (!terminal.setHeader || !options.getHeader) return;
    const header = await options.getHeader();
    terminal.setHeader(header ?? null);
  };
  const refreshSidebar = async () => {
    if (!terminal.setSidebar || !options.getSidebar) return;
    terminal.setSidebar((await options.getSidebar()) ?? null);
  };
  const restoreTranscript = async () => {
    if (!terminal.replaceMessages || !options.getTranscript) return;
    const messages = await options.getTranscript();
    if (messages) terminal.replaceMessages(messages);
  };
  const stopTicker = () => {
    if (ticker) clearInterval(ticker);
    ticker = undefined;
  };
  const perform = async (
    work: (context: CommandContext) => Promise<string | void> | string | void,
    command?: string,
  ) => {
    const controller = new AbortController();
    if (active) return;
    active = controller;
    const startedAt = Date.now();
    terminal.setBusy?.(true);
    publishActivity({
      label: command ?? 'Working',
      startedAt,
      timeoutMs: options.timeoutMs,
    });
    ticker = setInterval(() => {
      if (activity) publishActivity({ ...activity });
    }, 1000);
    try {
      const result = await work({
        signal: controller.signal,
        write: (text, settings) => {
          if (!controller.signal.aborted) terminal.write(text, settings);
        },
        setStatus: (text) => {
          if (!controller.signal.aborted) status(text);
        },
      });
      controller.signal.throwIfAborted();
      if (typeof result === 'string') terminal.write(result, { role: 'assistant' });
    } catch (error) {
      const elapsedMs = Date.now() - startedAt;
      terminal.write(
        controller.signal.aborted
          ? (options.cancelledMessage ?? 'Request cancelled.')
          : (options.formatError ?? defaultFormatError)(error, { command, elapsedMs }),
        { role: 'error' },
      );
    } finally {
      stopTicker();
      active = undefined;
      terminal.setBusy?.(false);
      publishActivity(null);
      await refreshHeader();
      await refreshSidebar();
    }
  };
  const respond = (message: string) =>
    perform(
      async (context) => {
        const result = await session.chat(message, context);
        return result.content;
      },
      message.startsWith('/') ? message.split(/\s/, 1)[0] : 'Working',
    );

  const dispatch = async (line: string) => {
    const command = line.trim();
    if (!command) return;
    if (command === '/retry') {
      if (!lastTurn) {
        terminal.write('Nothing to retry.');
        return;
      }
      await dispatch(lastTurn);
      return;
    }
    lastTurn =
      command === '/help' || command === '/paste' || command === '/clear' ? lastTurn : command;
    switch (command) {
      case '/help':
        terminal.write(options.help);
        break;
      case '/clear':
        await perform(async () => {
          await session.clearHistory();
          await restoreTranscript();
          terminal.write(options.clearMessage ?? 'Conversation history cleared.');
        }, '/clear');
        break;
      case '/paste':
        return 'paste';
      default: {
        if (!command.startsWith('/')) {
          await respond(line);
          break;
        }
        const name = command.split(/\s/, 1)[0];
        const handler = options.commands?.find((entry) => entry.name === name);
        if (handler)
          await perform(async (context) => {
            const result = await handler.run(command.slice(handler.name.length).trim(), context);
            if (handler.restoreTranscript) {
              lastTurn = undefined;
              await restoreTranscript();
            }
            return result;
          }, name);
        else terminal.write('Unknown command. Use /help.');
      }
    }
  };

  try {
    removeInterrupt = terminal.onInterrupt(() => {
      if (active) active.abort();
      else {
        stopped = true;
        terminal.close();
      }
    });
    removeSidebarSelect =
      terminal.onSidebarSelect?.((id) => {
        void perform(async () => {
          lastTurn = undefined;
          await options.onSidebarSelect?.(id);
          await restoreTranscript();
        }, 'Switch case');
      }) ?? removeSidebarSelect;
    removeSidebarAction =
      terminal.onSidebarAction?.(() => {
        void perform(async () => {
          lastTurn = undefined;
          await options.onSidebarAction?.();
          await restoreTranscript();
        }, 'New case');
      }) ?? removeSidebarAction;
    removeSidebarDismiss =
      terminal.onSidebarDismiss?.(() => {
        void perform(async () => {
          await options.onSidebarDismiss?.();
        }, 'Close cases');
      }) ?? removeSidebarDismiss;
    terminal.setCommands?.(commandSuggestions(options.commands));
    terminal.write(options.banner ?? `${options.title}\n${options.help}`);
    await refreshHeader();
    await refreshSidebar();
    if (options.getTranscript && terminal.replaceMessages) {
      const prior = await options.getTranscript();
      if (prior?.length) terminal.replaceMessages(prior);
    }
    if (options.initialMessage !== undefined) {
      lastTurn = options.initialMessage;
      await respond(options.initialMessage);
    }
    let draft: string[] | undefined;
    while (!stopped) {
      terminal.setCommands?.(commandSuggestions(options.commands, Boolean(draft)));
      const line = await terminal.readLine(draft ? '... ' : 'You> ');
      if (line === null || stopped) break;
      const command = line.trim();
      if (command === '/exit' || command === '/quit') break;
      if (draft) {
        if (command === '/cancel') {
          draft = undefined;
          terminal.write('Draft discarded.');
        } else if (command === '/send') {
          const message = draft.join('\n').trim();
          draft = undefined;
          if (message) {
            lastTurn = message;
            await respond(message);
          }
        } else draft.push(line);
        continue;
      }
      if (!command) continue;
      const result = await dispatch(line);
      if (result === 'paste') {
        draft = [];
        terminal.write('Enter lines, then /send. Use /cancel to discard.');
      }
    }
  } finally {
    stopTicker();
    // A failed terminal cleanup must not leak the agent's resources.
    try {
      removeInterrupt();
    } finally {
      try {
        removeSidebarSelect?.();
        removeSidebarAction?.();
        removeSidebarDismiss?.();
        terminal.close();
      } finally {
        await session.close?.();
      }
    }
  }
}
