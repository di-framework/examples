import type { ChatCommand } from '@di-framework/tui/core';

export interface CaseConversation {
  publicId: string;
  label: string;
  conversationId: string;
  updatedAt: string;
}

export interface ConversationStore {
  list(): Promise<CaseConversation[]>;
  create(label: string): Promise<CaseConversation>;
  touch(publicId: string): Promise<void>;
}

export class ConversationSession {
  current!: CaseConversation;

  constructor(private readonly store: ConversationStore) {}

  async open(defaultLabel = 'Current case'): Promise<CaseConversation> {
    const existing = await this.store.list();
    this.current = existing[0] ?? (await this.store.create(defaultLabel));
    return this.current;
  }

  list(): Promise<CaseConversation[]> {
    return this.store.list();
  }

  async create(label: string): Promise<CaseConversation> {
    const conversation = await this.store.create(label);
    this.current = conversation;
    return conversation;
  }

  async switchTo(query: string): Promise<CaseConversation> {
    const conversations = await this.store.list();
    const needle = query.trim().toLowerCase();
    const match =
      conversations.find((conversation) => conversation.publicId === query.trim()) ??
      conversations.find((conversation) => conversation.label.toLowerCase() === needle) ??
      conversations.find((conversation) => conversation.label.toLowerCase().startsWith(needle));
    if (!match)
      throw new Error(`No case conversation matches "${query}". Use /cases to list them.`);
    this.current = match;
    await this.store.touch(match.publicId);
    return match;
  }

  async touchCurrent(): Promise<void> {
    await this.store.touch(this.current.publicId);
  }
}

function formatConversation(conversation: CaseConversation, currentId: string): string {
  const marker = conversation.publicId === currentId ? '*' : ' ';
  return `${marker} ${conversation.label}  ${conversation.publicId}`;
}

export function createConversationCommands(session: ConversationSession): ChatCommand[] {
  return [
    {
      name: '/cases',
      description: 'List case conversations',
      async run(args) {
        if (args) throw new Error('/cases does not accept arguments.');
        const conversations = await session.list();
        if (!conversations.length) return 'No case conversations yet. Use /new <label>.';
        return [
          'Case conversations:',
          ...conversations.map((conversation) =>
            formatConversation(conversation, session.current.publicId),
          ),
          'Switch with /case <label>.',
        ].join('\n');
      },
    },
    {
      name: '/new',
      restoreTranscript: true,
      description: 'Start a new case conversation',
      arguments: 'LABEL',
      async run(args) {
        const label = args.trim();
        if (!label) throw new Error('Usage: /new <label>');
        const conversation = await session.create(label);
        return `Started case conversation "${conversation.label}".`;
      },
    },
    {
      name: '/case',
      restoreTranscript: true,
      description: 'Switch to a case conversation',
      arguments: 'LABEL',
      async run(args) {
        const query = args.trim();
        if (!query) throw new Error('Usage: /case <label>');
        const conversation = await session.switchTo(query);
        return `Switched to case conversation "${conversation.label}".`;
      },
    },
  ];
}
