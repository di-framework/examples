/** @jsxImportSource @opentui/react */
import type { TextareaRenderable } from '@opentui/core';
import type { Ref } from 'react';

export type UserInputProps = {
  prompt?: string;
  focused?: boolean;
  textareaRef?: Ref<TextareaRenderable>;
  onContentChange?: (value: string) => void;
  onSubmit?: () => void;
  onKeyDown?: (event: { preventDefault(): void; name: string }) => void;
};

export function UserInput({
  prompt = 'You> ',
  focused = true,
  textareaRef,
  onContentChange,
  onSubmit,
  onKeyDown,
}: UserInputProps) {
  return (
    <box flexDirection="row" width="100%" marginTop={1}>
      <text fg="#E879F9">{prompt}</text>
      <textarea
        ref={textareaRef}
        flexGrow={1}
        minHeight={1}
        maxHeight={6}
        focused={focused}
        wrapMode="word"
        placeholder="Type a message or / for commands"
        textColor="#F9FAFB"
        focusedTextColor="#F9FAFB"
        onContentChange={() => {
          const current =
            textareaRef && typeof textareaRef !== 'function' ? textareaRef.current : undefined;
          onContentChange?.(current?.plainText ?? '');
        }}
        onSubmit={onSubmit}
        onKeyDown={onKeyDown}
        keyBindings={[
          { name: 'return', action: 'submit' },
          { name: 'return', shift: true, action: 'newline' },
          { name: 'return', meta: true, action: 'newline' },
        ]}
      />
    </box>
  );
}
