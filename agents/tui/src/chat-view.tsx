/** @jsxImportSource @opentui/react */
import type { KeyEvent, TextareaRenderable } from '@opentui/core';
import { useKeyboard } from '@opentui/react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CommandPicker } from './command-picker.tsx';
import { type CompletionState, completeInput, matchingCommands } from './completion.ts';
import type { EditorKey } from './editor.ts';
import { formatElapsed } from './format.ts';
import { Markdown } from './markdown.tsx';
import { Sidebar } from './sidebar.tsx';
import type { ChatMessage, TerminalModel } from './terminal-model.ts';
import type { ActivityState } from './types.ts';
import { UserInput } from './user-input.tsx';

function ActivityStrip({ activity }: { activity: ActivityState }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const elapsed = formatElapsed(now - activity.startedAt);
  const budget = activity.timeoutMs ? ` / ${formatElapsed(activity.timeoutMs)}` : '';
  return (
    <box flexDirection="column" marginTop={1}>
      <text fg="#67E8F9">
        {activity.label}
        {activity.detail ? ` · ${activity.detail}` : ''}
        {activity.count && activity.count > 1 ? ` · ${activity.count} steps` : ''}
        {` · ${elapsed}${budget}`}
      </text>
      <text fg="#6B7280">Ctrl+C cancels · typed lines queue until this turn finishes</text>
    </box>
  );
}

export function MessageView({ message }: { message: ChatMessage }) {
  const color = {
    user: '#86EFAC',
    assistant: '#E6EDF3',
    info: '#9CA3AF',
    progress: '#FDE68A',
    error: '#FCA5A5',
  }[message.role];
  const label =
    message.role === 'user'
      ? 'You'
      : message.role === 'assistant'
        ? 'Agent'
        : message.role === 'progress'
          ? 'Evidence check'
          : undefined;
  return (
    <box flexDirection="column" marginBottom={1} width="100%">
      {label && (
        <text fg={message.role === 'user' ? '#86EFAC' : '#67E8F9'}>
          <b>{label}:</b>
        </text>
      )}
      <box flexDirection="column" paddingLeft={label ? 2 : 0} width="100%">
        {message.role === 'assistant' ? (
          <Markdown content={message.content} color={color} />
        ) : (
          <text fg={color}>{message.content}</text>
        )}
      </box>
    </box>
  );
}

function toEditorKey(key: KeyEvent): EditorKey {
  return {
    ctrl: key.ctrl,
    meta: key.meta,
    shift: key.shift,
    return: key.name === 'return',
    backspace: key.name === 'backspace',
    delete: key.name === 'delete',
    leftArrow: key.name === 'left',
    rightArrow: key.name === 'right',
    upArrow: key.name === 'up',
    downArrow: key.name === 'down',
    escape: key.name === 'escape',
    tab: key.name === 'tab',
  };
}

export function ChatView({ model }: { model: TerminalModel }) {
  const snapshot = useSyncExternalStore(model.subscribe, model.getSnapshot, model.getSnapshot);
  const textareaRef = useRef<TextareaRenderable>(null);
  const [editor, setEditor] = useState<CompletionState>({
    value: '',
    cursor: 0,
    selected: 0,
  });
  const [sidebarFocused, setSidebarFocused] = useState(false);
  const [sidebarQuery, setSidebarQuery] = useState('');
  const [sidebarIndex, setSidebarIndex] = useState(0);
  const currentEditor = useRef(editor);
  const syncEditor = (next: CompletionState) => {
    currentEditor.current = next;
    setEditor(next);
    if (textareaRef.current && textareaRef.current.plainText !== next.value) {
      textareaRef.current.setText(next.value);
    }
  };

  const visibleSidebarItems =
    snapshot.sidebar?.items.filter((item) =>
      item.label.toLowerCase().includes(sidebarQuery.trim().toLowerCase()),
    ) ?? [];

  useEffect(() => {
    setSidebarFocused(Boolean(snapshot.sidebar));
    if (!snapshot.sidebar) {
      setSidebarQuery('');
      setSidebarIndex(0);
    }
  }, [snapshot.sidebar]);

  useKeyboard((key) => {
    if (snapshot.closed || snapshot.inputEnded) return;
    if (key.ctrl && key.name === 'c') {
      key.preventDefault();
      model.interrupt();
      return;
    }
    if (key.ctrl && key.name === 'd' && !currentEditor.current.value) {
      key.preventDefault();
      model.endInput();
      return;
    }
    if (snapshot.sidebar && key.ctrl && key.name === 'b') {
      key.preventDefault();
      setSidebarFocused((focused) => !focused);
      return;
    }
    if (!sidebarFocused || !snapshot.sidebar) return;
    if (key.name === 'escape') {
      key.preventDefault();
      setSidebarFocused(false);
      setSidebarQuery('');
      model.dismissSidebar();
      return;
    }
    if (key.name === 'up' || key.name === 'down') {
      key.preventDefault();
      setSidebarIndex((index) => {
        const last = Math.max(0, visibleSidebarItems.length - 1);
        return key.name === 'up' ? Math.max(0, index - 1) : Math.min(last, index + 1);
      });
      return;
    }
    if (key.name === 'return') {
      key.preventDefault();
      const item = visibleSidebarItems[sidebarIndex];
      if (item) model.selectSidebarItem(item.id);
      setSidebarFocused(false);
      return;
    }
    if (key.name === 'backspace') {
      key.preventDefault();
      setSidebarQuery((query) => query.slice(0, -1));
      setSidebarIndex(0);
      return;
    }
    if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
      key.preventDefault();
      setSidebarQuery((query) => query + key.sequence);
      setSidebarIndex(0);
    }
  });

  const applyKey = (key: KeyEvent) => {
    const matches = matchingCommands(currentEditor.current, model.getSnapshot().commands);
    if (!matches.length) return false;
    if (!['up', 'down', 'tab', 'return', 'escape'].includes(key.name)) return false;
    const result = completeInput(
      currentEditor.current,
      '',
      toEditorKey(key),
      model.getSnapshot().commands,
    );
    syncEditor(result.state);
    key.preventDefault();
    return true;
  };

  return (
    <box flexDirection="row" width="100%" height="100%">
      {snapshot.sidebar && (
        <Sidebar
          sidebar={snapshot.sidebar}
          selectedId={visibleSidebarItems[sidebarIndex]?.id}
          query={sidebarQuery}
          focused={sidebarFocused}
          onSelect={(id) => model.selectSidebarItem(id)}
          onAction={() => model.activateSidebarAction()}
        />
      )}
      <box flexDirection="column" flexGrow={1} height="100%">
        {snapshot.header && <text fg="#67E8F9">{snapshot.header}</text>}
        <scrollbox flexGrow={1} stickyScroll stickyStart="bottom" width="100%">
          {snapshot.messages.map((message) => (
            <MessageView key={message.id} message={message} />
          ))}
        </scrollbox>
        {snapshot.activity ? (
          <ActivityStrip activity={snapshot.activity} />
        ) : (
          snapshot.status && <text fg="#67E8F9">{snapshot.status}</text>
        )}
        {!snapshot.closed && !snapshot.inputEnded && (
          <>
            <UserInput
              textareaRef={textareaRef}
              prompt={snapshot.busy ? 'Queued> ' : snapshot.prompt}
              focused={!sidebarFocused}
              onContentChange={(value) => {
                syncEditor({
                  ...currentEditor.current,
                  value,
                  cursor: value.length,
                  selected:
                    value === currentEditor.current.value ? currentEditor.current.selected : 0,
                });
              }}
              onKeyDown={(event) => {
                applyKey(event as KeyEvent);
              }}
              onSubmit={() => {
                const matches = matchingCommands(
                  currentEditor.current,
                  model.getSnapshot().commands,
                );
                if (matches.length) {
                  const result = completeInput(
                    currentEditor.current,
                    '',
                    { return: true },
                    model.getSnapshot().commands,
                  );
                  syncEditor(result.state);
                  return;
                }
                const line = textareaRef.current?.plainText ?? currentEditor.current.value;
                model.submit(line);
                syncEditor({ value: '', cursor: 0, selected: 0 });
              }}
            />
            {!snapshot.busy && !sidebarFocused && (
              <CommandPicker
                commands={matchingCommands(editor, snapshot.commands)}
                selected={editor.selected}
              />
            )}
          </>
        )}
      </box>
    </box>
  );
}
