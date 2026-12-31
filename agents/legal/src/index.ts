import { parseArgs } from 'node:util';
import { createChatModel, MessageWindowChatMemory } from '@di-framework/ai';
import { createLegalAgent } from './agent.ts';
import { CASE_WORKFLOW_SEQUENCE } from './case-workflow.ts';
import { ConversationSession } from './conversations.ts';
import { History } from './database/history.ts';
import { openLegalConversationStore } from './database/repository.ts';
import { database } from './database/storage-adapter.ts';
import { runInteractive } from './interactive.ts';
import { Progress } from './progress.ts';
import { createTerminal } from './terminal.ts';

export { createLegalAgent, loadLegalPlugin } from './agent.ts';
export { CASE_WORKFLOW } from './case-workflow.ts';
export { runInteractive } from './interactive.ts';

if (import.meta.main) {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    allowPositionals: false,
    options: {
      help: { type: 'boolean', short: 'h' },
      'no-mcp': { type: 'boolean' },
      intake: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log('Usage: bun start [--no-mcp] [--intake]');
    console.log('Opens an interactive chat using your existing Codex ChatGPT subscription login.');
    console.log(`Case workflow: ${CASE_WORKFLOW_SEQUENCE}`);
    console.log('Type a stage command or a message, /help for commands, or /exit to finish.');
    console.log(
      'MODEL optionally overrides the model. Plugin and case data resolve from the working directory.',
    );
  } else {
    const progress = new Progress();
    const conversationMemory = new MessageWindowChatMemory({ maxMessages: 40 });
    const conversations = new ConversationSession(await openLegalConversationStore());
    await conversations.open();
    const legal = await createLegalAgent(
      createChatModel({
        provider: 'openai',
        auth: 'subscription',
        subscription: { timeoutMs: 600_000, maxCalls: 96, onEvent: progress.event },
      }),
      {
        progressTool: progress.tool,
        conversationMemory,
        conversationId: conversations.current.conversationId,
        mcp: !values['no-mcp'],
        onWarning: (message) => console.error(message),
      },
    );
    try {
      console.error(`Plugin: ${legal.plugin.name}; skills: ${legal.toolbox.skills.length}`);
      await runInteractive(
        {
          ...legal,
          saved: {
            conversations,
            history: new History(database),
            memory: conversationMemory,
            progress,
          },
          clearHistory: () => conversationMemory.clear(conversations.current.conversationId),
        },
        createTerminal(),
        { intake: values.intake },
      );
    } finally {
      await legal.close();
    }
  }
}
