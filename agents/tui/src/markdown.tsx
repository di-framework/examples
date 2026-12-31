/** @jsxImportSource @opentui/react */
import { SyntaxStyle } from '@opentui/core';
import { useRenderer } from '@opentui/react';
import { useEffect, useMemo } from 'react';

export type MarkdownProps = {
  content: string;
  color?: string;
};

const TABLE_OPTIONS = {
  style: 'grid' as const,
  widthMode: 'full' as const,
  columnFitter: 'balanced' as const,
  wrapMode: 'word' as const,
  cellPaddingX: 1,
  borders: true,
  outerBorder: true,
  borderStyle: 'rounded' as const,
  borderColor: '#6b7280',
};

export function Markdown({ content, color }: MarkdownProps) {
  const renderer = useRenderer();
  const syntaxStyle = useMemo(
    () =>
      SyntaxStyle.fromStyles(
        {
          default: { fg: color ?? '#E6EDF3' },
          'markup.heading.1': { fg: '#58A6FF', bold: true },
          'markup.heading.2': { fg: '#7EE787', bold: true },
          'markup.heading.3': { fg: '#D2A8FF', bold: true },
          'markup.heading': { fg: '#58A6FF', bold: true },
          'markup.list': { fg: '#FF7B72' },
          'markup.raw': { fg: '#A5D6FF' },
          'markup.link': { fg: '#58A6FF', underline: true },
          'markup.strong': { bold: true },
        },
        renderer.nativeScene,
      ),
    [color, renderer],
  );
  useEffect(() => () => syntaxStyle.destroy(), [syntaxStyle]);
  if (!content) return null;
  return (
    <markdown
      content={content}
      syntaxStyle={syntaxStyle}
      conceal
      width="100%"
      tableOptions={TABLE_OPTIONS}
    />
  );
}
