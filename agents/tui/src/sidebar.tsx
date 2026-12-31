/** @jsxImportSource @opentui/react */
import type { SidebarItem, SidebarState } from './types.ts';

function truncate(value: string, width: number): string {
  if (value.length <= width) return value;
  return `${value.slice(0, Math.max(0, width - 1))}…`;
}

export function Sidebar({
  sidebar,
  selectedId,
  query,
  focused,
  onSelect,
  onAction,
}: {
  sidebar: SidebarState;
  selectedId?: string;
  query: string;
  focused: boolean;
  onSelect(id: string): void;
  onAction(): void;
}) {
  const needle = query.trim().toLowerCase();
  const items = needle
    ? sidebar.items.filter((item) => item.label.toLowerCase().includes(needle))
    : sidebar.items;
  const groups: { name: string; items: SidebarItem[] }[] = [];
  for (const item of items) {
    const name = item.group ?? '';
    const current = groups.at(-1);
    if (!current || current.name !== name) groups.push({ name, items: [item] });
    else current.items.push(item);
  }

  return (
    <box
      flexDirection="column"
      width={28}
      height="100%"
      border={['right']}
      borderColor="#374151"
      paddingRight={1}
    >
      {sidebar.actionLabel && (
        // biome-ignore lint/a11y/noStaticElementInteractions: OpenTUI boxes are the clickable terminal control.
        <box onMouseDown={onAction} paddingLeft={1} paddingRight={1}>
          <text fg={focused ? '#F9FAFB' : '#E5E7EB'}>{sidebar.actionLabel}</text>
        </box>
      )}
      <box paddingLeft={1} marginTop={1}>
        <text fg="#9CA3AF">{sidebar.title}</text>
      </box>
      <scrollbox flexGrow={1} width="100%">
        {groups.map((group) => (
          <box key={group.name || 'items'} flexDirection="column" width="100%">
            {group.name && (
              <box paddingLeft={1} marginTop={1}>
                <text fg="#6B7280">{group.name}</text>
              </box>
            )}
            {group.items.map((item) => {
              const selected = item.id === selectedId || item.active;
              return (
                // biome-ignore lint/a11y/noStaticElementInteractions: OpenTUI boxes are the clickable terminal control.
                <box
                  key={item.id}
                  flexDirection="row"
                  width="100%"
                  paddingLeft={1}
                  backgroundColor={selected ? '#1F2937' : undefined}
                  onMouseDown={() => onSelect(item.id)}
                >
                  <text fg={item.active ? '#F9FAFB' : '#D1D5DB'}>{truncate(item.label, 18)}</text>
                  <box flexGrow={1} />
                  {item.detail && <text fg="#6B7280">{item.detail}</text>}
                </box>
              );
            })}
          </box>
        ))}
      </scrollbox>
      <box paddingLeft={1} marginTop={1}>
        <text fg="#6B7280">{query ? `Search ${query}` : 'Search  Ctrl+B'}</text>
      </box>
    </box>
  );
}
