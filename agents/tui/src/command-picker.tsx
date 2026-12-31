/** @jsxImportSource @opentui/react */
import type { CommandSuggestion } from './types.ts';

export function CommandPicker({
  commands,
  selected,
}: {
  commands: readonly CommandSuggestion[];
  selected: number;
}) {
  if (!commands.length) return null;
  const index = Math.max(0, Math.min(selected, commands.length - 1));
  const start = Math.max(0, Math.min(index - 3, commands.length - 6));
  return (
    <box flexDirection="column" paddingLeft={2}>
      {commands.slice(start, start + 6).map((command, offset) => {
        const active = start + offset === index;
        return (
          <text key={command.name} fg={active ? '#67E8F9' : '#9CA3AF'}>
            {active ? '❯ ' : '  '}
            {command.name}
            {command.arguments ? ` ${command.arguments}` : ''}
            {command.description ? `  ${command.description}` : ''}
          </text>
        );
      })}
      <text fg="#6B7280">
        ↑/↓ select · Tab/Enter complete · Esc dismiss
        {commands.length > 6 ? ` · ${index + 1}/${commands.length}` : ''}
      </text>
    </box>
  );
}
