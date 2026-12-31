import type { ChatCommand, ChatSession } from '@di-framework/tui/core';
import { exportTurns } from './artifacts.ts';
import { CASE_WORKFLOW, isStageCommand } from './case-workflow.ts';
import { latestStages, type Turn } from './database/history.ts';

export function createLegalCommands(agent: Pick<ChatSession, 'chat'>): ChatCommand[] {
  return CASE_WORKFLOW.map(({ command, description }) => ({
    name: command,
    description,
    async run(args, context) {
      if (args) throw new Error(`${command} does not accept arguments; answer questions in chat.`);
      return (await agent.chat(command, context)).content;
    },
  }));
}

export function historyCommands(workspace: string, turns: () => Turn[]): ChatCommand[] {
  return [
    {
      name: '/stages',
      description: 'Show saved stages and revision counts',
      run(args) {
        if (args) throw new Error('Usage: /stages');
        const records = turns();
        const latest = latestStages(records);
        return CASE_WORKFLOW.map(({ command }) => {
          const turn = latest.get(command);
          const count = records.filter((t) => t.stage === command).length;
          return turn
            ? `${command} · v${count} · ${turn.createdAt}${turn.status ? ` · ${turn.status}` : ''}`
            : `${command} · no saved response`;
        }).join('\n');
      },
    },
    {
      name: '/show',
      arguments: 'STAGE',
      description: 'Read the most recent saved stage',
      run(args) {
        const stage = `/${args.replace(/^\//, '')}`;
        if (!isStageCommand(stage)) throw new Error('Usage: /show <stage>');
        return latestStages(turns()).get(stage)?.content ?? 'No saved response for this stage.';
      },
    },
    {
      name: '/export',
      arguments: 'STAGE|all|chat',
      description: 'Write saved results or chat to a new folder',
      run(args) {
        return exportTurns(workspace, turns(), args || 'all');
      },
    },
  ];
}
