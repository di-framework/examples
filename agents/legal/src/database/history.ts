import type { Database } from 'bun:sqlite';
import type { TranscriptMessage } from '@di-framework/tui/core';
import { isStageCommand, type StageCommand } from '../case-workflow.ts';

export interface Turn {
  conversationId: string;
  createdAt: string;
  prompt: string;
  content: string;
  updates: string[];
  stage?: StageCommand;
  hidden?: boolean;
  source?: 'recovered';
  status?: 'provisional';
}

/** One successful exchange is one row, including the full stage response on reruns. */
export class History {
  constructor(private readonly db: Database) {}

  save(turn: Turn) {
    if (!turn.content.trim()) throw new Error('The agent returned an empty response.');
    const type = turn.stage?.slice(1) ?? 'chat';
    this.db.transaction(() => {
      const result = this.db
        .query(`UPDATE record_entities SET json=json_set(json,'$.updatedAt',?)
        WHERE type='conversation' AND json_extract(json,'$.conversationId')=?`)
        .run(turn.createdAt, turn.conversationId);
      if (Number(result.changes) !== 1) throw new Error('Conversation not found.');
      this.db
        .query('INSERT INTO record_entities(publicId,type,json) VALUES(?,?,?)')
        .run(Bun.randomUUIDv7(), type, JSON.stringify(turn));
    })();
  }

  turns(id: string): Turn[] {
    const rows = this.db
      .query<{ json: string }, [string]>(`SELECT json FROM record_entities
      WHERE type <> 'conversation' AND json_extract(json,'$.conversationId')=? ORDER BY id`)
      .all(id);
    return rows.map((row) => JSON.parse(row.json) as Turn);
  }

  transcript(id: string): TranscriptMessage[] {
    return this.turns(id)
      .filter((t) => !t.hidden)
      .flatMap((turn): TranscriptMessage[] => [
        { role: 'user', content: turn.prompt },
        ...turn.updates.map((content) => ({ role: 'progress' as const, content })),
        { role: 'assistant', content: turn.content },
        ...(turn.source === 'recovered'
          ? [
              {
                role: 'info' as const,
                content:
                  'Recovered from the prior run and saved to SQLite. The original file warning is historical.',
              },
            ]
          : []),
      ]);
  }

  // Keep the latest version of every stage available beyond the rolling chat window.
  context(id: string): Turn[] {
    const turns = this.turns(id);
    const stages = latestStages(turns);
    const recent = new Set(turns.filter((t) => !t.stage && !t.hidden).slice(-(20 - stages.size)));
    return turns.filter((t) => (t.stage ? stages.get(t.stage) === t : recent.has(t)));
  }

  clear(id: string) {
    this.db.transaction(() => {
      this.db
        .query(
          "DELETE FROM record_entities WHERE type='chat' AND json_extract(json,'$.conversationId')=?",
        )
        .run(id);
      this.db
        .query(`UPDATE record_entities SET json=json_set(json,'$.hidden',json('true'))
        WHERE type NOT IN ('conversation','chat') AND json_extract(json,'$.conversationId')=?`)
        .run(id);
    })();
  }
}

export function latestStages(turns: Turn[]) {
  const latest = new Map<StageCommand, Turn>();
  for (const turn of turns) {
    if (turn.stage && isStageCommand(turn.stage)) latest.set(turn.stage, turn);
  }
  return latest;
}
