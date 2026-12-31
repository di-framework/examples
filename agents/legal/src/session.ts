import { assistantMessage, type MessageWindowChatMemory, userMessage } from '@di-framework/ai';
import type { ChatSession, CommandContext } from '@di-framework/tui/core';
import { isStageCommand } from './case-workflow.ts';
import type { ConversationSession } from './conversations.ts';
import type { History } from './database/history.ts';
import type { InteractiveAgent } from './interactive.ts';
import type { Progress } from './progress.ts';

export interface SavedSession {
  conversations: ConversationSession;
  history: History;
  memory: MessageWindowChatMemory;
  progress: Progress;
}

export function createSession(session: InteractiveAgent): ChatSession {
  const saved = session.saved;
  return {
    async chat(message: string, ui: CommandContext) {
      if (!saved) return session.agent.chat(message, { signal: ui.signal });
      const { history, conversations, memory, progress } = saved;
      const { conversationId } = conversations.current;
      // Restore only public messages. Tool results and injected documents never enter history.
      memory.replace(
        conversationId,
        history
          .context(conversationId)
          .flatMap((t) => [userMessage(t.prompt), assistantMessage(t.content)]),
      );
      progress.begin(ui);
      try {
        const response = await session.agent.chat(message, { signal: ui.signal, conversationId });
        ui.signal.throwIfAborted();
        const stage = isStageCommand(message) ? message : undefined;
        try {
          history.save({
            conversationId,
            createdAt: new Date().toISOString(),
            stage,
            prompt: message,
            content: response.content,
            updates: progress.updates(),
          });
        } catch (error) {
          ui.write(response.content, { role: 'assistant' });
          throw new Error(
            `Response was not saved to SQLite. ${error instanceof Error ? error.message : String(error)}`,
          );
        }
        if (stage)
          ui.write(
            `Saved ${stage} in SQLite · /show ${stage.slice(1)} · /export ${stage.slice(1)}`,
            { role: 'info' },
          );
        return response;
      } finally {
        progress.end();
        memory.clear(conversationId);
      }
    },
    clearHistory() {
      if (saved) saved.history.clear(saved.conversations.current.conversationId);
      return session.clearHistory();
    },
    close: () => session.close(),
  };
}
