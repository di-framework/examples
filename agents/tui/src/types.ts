export type MessageRole = 'user' | 'assistant' | 'info' | 'progress' | 'error';

export interface WriteOptions {
  role?: MessageRole;
}

export interface ActivityState {
  label: string;
  detail?: string;
  startedAt: number;
  timeoutMs?: number;
  count?: number;
}

export interface SidebarItem {
  id: string;
  label: string;
  detail?: string;
  group?: string;
  active?: boolean;
}

export interface SidebarState {
  title: string;
  actionLabel?: string;
  items: readonly SidebarItem[];
}

export interface TranscriptMessage {
  role: MessageRole;
  content: string;
}

/** The controller's only dependency on a user interface. */
export interface ChatTerminal {
  readLine(prompt: string): Promise<string | null>;
  write(text: string, options?: WriteOptions): void;
  onInterrupt(handler: () => void): () => void;
  close(): void;
  setStatus?(text: string | null): void;
  setActivity?(activity: ActivityState | null): void;
  setHeader?(header: string | null): void;
  setBusy?(busy: boolean): void;
  setCommands?(commands: readonly CommandSuggestion[]): void;
  setSidebar?(sidebar: SidebarState | null): void;
  replaceMessages?(messages: readonly TranscriptMessage[]): void;
  onSidebarSelect?(handler: (id: string) => void): () => void;
  onSidebarAction?(handler: () => void): () => void;
  onSidebarDismiss?(handler: () => void): () => void;
}

export interface ChatSession {
  chat(message: string, options: CommandContext): Promise<{ content: string }>;
  clearHistory(): void | Promise<void>;
  /** If supplied, runChat owns cleanup and calls this once. */
  close?(): void | Promise<void>;
}

export interface CommandContext {
  signal: AbortSignal;
  write(text: string, options?: WriteOptions): void;
  setStatus(text: string): void;
}

export interface CommandSuggestion {
  name: `/${string}`;
  description?: string;
  /** Argument hint shown in the picker; completion leaves a space for input. */
  arguments?: string;
}

export interface ChatCommand extends CommandSuggestion {
  restoreTranscript?: boolean;
  run(args: string, context: CommandContext): Promise<string | void> | string | void;
}

export interface ChatErrorContext {
  command?: string;
  elapsedMs: number;
}

export interface ChatOptions {
  title: string;
  help: string;
  /** Compact startup text. Defaults to title plus help. */
  banner?: string;
  commands?: readonly ChatCommand[];
  initialMessage?: string;
  clearMessage?: string;
  cancelledMessage?: string;
  timeoutMs?: number;
  formatError?(error: unknown, context: ChatErrorContext): string;
  getHeader?(): string | Promise<string | undefined> | undefined;
  getSidebar?(): SidebarState | Promise<SidebarState | undefined> | undefined;
  getTranscript?():
    | readonly TranscriptMessage[]
    | Promise<readonly TranscriptMessage[] | undefined>
    | undefined;
  onSidebarSelect?(id: string): void | Promise<void>;
  onSidebarAction?(): void | Promise<void>;
  onSidebarDismiss?(): void | Promise<void>;
}
