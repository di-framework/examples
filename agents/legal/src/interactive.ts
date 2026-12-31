import type { ChatAgentRunOptions } from '@di-framework/ai';
import {
  CHAT_HELP,
  type ChatTerminal,
  runChat,
  type SidebarState,
  type TranscriptMessage,
} from '@di-framework/tui/core';
import { CASE_WORKFLOW, CASE_WORKFLOW_SEQUENCE } from './case-workflow.ts';
import { createLegalCommands, historyCommands } from './commands.ts';
import { type ConversationSession, createConversationCommands } from './conversations.ts';
import { createSession, type SavedSession } from './session.ts';

export type { ChatTerminal } from '@di-framework/tui/core';

export interface InteractiveAgent {
  agent: {
    chat(message: string, options?: ChatAgentRunOptions): Promise<{ content: string }>;
  };
  workspace?: string;
  saved?: SavedSession;
  conversations?: ConversationSession;
  getTranscript?(): readonly TranscriptMessage[] | Promise<readonly TranscriptMessage[]>;
  clearHistory(): void | Promise<void>;
  close(): Promise<void>;
}

function caseAge(updatedAt: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(updatedAt)) / 60_000));
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d`;
  return `${Math.floor(days / 30)}mo`;
}

function caseGroup(updatedAt: string, now = new Date()): string {
  const updated = new Date(updatedAt);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86_400_000;
  if (updated.getTime() >= startOfToday) return 'Today';
  if (updated.getTime() >= startOfYesterday) return 'Yesterday';
  if (updated.getTime() >= startOfToday - 6 * 86_400_000) return 'Previous 7 days';
  return 'Older';
}

async function caseSidebar(session: ConversationSession): Promise<SidebarState> {
  const conversations = await session.list();
  return {
    title: 'Cases',
    actionLabel: '+ New case',
    items: conversations.map((conversation) => ({
      id: conversation.publicId,
      label: conversation.label,
      detail: caseAge(conversation.updatedAt),
      group: caseGroup(conversation.updatedAt),
      active: conversation.publicId === session.current.publicId,
    })),
  };
}

const HELP = [
  'Type a message and press Enter.',
  `Case workflow: ${CASE_WORKFLOW_SEQUENCE}`,
  ...CASE_WORKFLOW.map((step) => `${step.command.padEnd(10)}${step.description}`),
  '/stages    List saved workflow results and revisions',
  '/show      Read a saved stage, e.g. /show intake',
  '/export    Export a stage, all latest stages, or chat to a new folder',
  '/resume    Show saved case conversations',
  '/cases     List case conversations',
  '/new       Start a new case conversation',
  '/case      Switch to a case conversation',
  'After /resume, click a case or use Ctrl+B, arrows, and Enter.',
  'Run one stage at a time. Answer questions in chat; revisit any stage when facts change.',
  CHAT_HELP,
].join('\n');

/** Case commands remain agent policy; shared TUI owns input and lifecycle. */
export async function runInteractive(
  session: InteractiveAgent,
  terminal: ChatTerminal,
  options: { intake?: boolean } = {},
): Promise<void> {
  const saved = session.saved;
  const conversations = saved?.conversations ?? session.conversations;
  const chat = createSession(session);
  const records =
    saved && session.workspace
      ? historyCommands(session.workspace, () =>
          saved.history.turns(saved.conversations.current.conversationId),
        )
      : [];
  let resumeOpen = false;
  await runChat(chat, terminal, {
    title: 'Legal agent · Codex subscription',
    help: HELP,
    initialMessage: options.intake ? '/intake' : undefined,
    clearMessage: 'Chat history cleared. Saved stage results and case data remain available.',
    getHeader: conversations ? () => `Case: ${conversations.current.label}` : undefined,
    getSidebar: conversations
      ? () => (resumeOpen ? caseSidebar(conversations) : undefined)
      : undefined,
    getTranscript: saved
      ? () => saved.history.transcript(saved.conversations.current.conversationId)
      : session.getTranscript,
    onSidebarSelect: conversations
      ? async (id) => {
          await conversations.switchTo(id);
          resumeOpen = false;
        }
      : undefined,
    onSidebarAction: conversations
      ? async () => {
          const count = (await conversations.list()).length + 1;
          await conversations.create(`Case ${count}`);
          resumeOpen = false;
        }
      : undefined,
    onSidebarDismiss: () => {
      resumeOpen = false;
    },
    commands: [
      ...createLegalCommands(chat),
      ...records,
      ...(conversations
        ? [
            {
              name: '/resume' as const,
              description: 'Show saved case conversations',
              run(args: string) {
                if (args) throw new Error('/resume does not accept arguments.');
                resumeOpen = true;
              },
            },
            ...createConversationCommands(conversations),
          ]
        : []),
    ],
  });
}
