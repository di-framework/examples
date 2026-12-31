import { EntityRepository, Repository } from '@di-framework/repo';
import type { CaseConversation, ConversationStore } from '../conversations.ts';
import { applyLegalMigrations } from './migrations.ts';
import {
  type ConversationJson,
  RecordEntity,
  type RecordEntityType,
} from './models/record-entity.ts';
import storageAdapter, { database } from './storage-adapter.ts';

@Repository()
export class RecordEntityRepository extends EntityRepository<RecordEntity, string> {
  constructor() {
    super(storageAdapter);
  }

  async findByType(type: RecordEntityType): Promise<RecordEntity[]> {
    const rows = database
      .query<{ id: number; publicId: string; type: RecordEntityType; json: string }, [string]>(
        'SELECT id,publicId,type,json FROM record_entities WHERE type=?',
      )
      .all(type);
    return rows.map((row) => ({ ...row, id: Number(row.id), json: JSON.parse(row.json) }));
  }
}

export const recordEntityRepository = new RecordEntityRepository();

function newPublicId(): string {
  return typeof Bun.randomUUIDv7 === 'function' ? Bun.randomUUIDv7() : crypto.randomUUID();
}

function isConversationJson(value: unknown): value is ConversationJson {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<ConversationJson>;
  return (
    typeof record.label === 'string' &&
    typeof record.conversationId === 'string' &&
    typeof record.updatedAt === 'string'
  );
}

function toConversation(record: RecordEntity): CaseConversation | undefined {
  if (record.type !== 'conversation' || !isConversationJson(record.json)) return undefined;
  return {
    publicId: record.publicId,
    label: record.json.label,
    conversationId: record.json.conversationId,
    updatedAt: record.json.updatedAt,
  };
}

export function createRecordConversationStore(
  repository: RecordEntityRepository = recordEntityRepository,
): ConversationStore {
  return {
    async list() {
      const records = await repository.findByType('conversation');
      return records
        .map(toConversation)
        .filter((conversation): conversation is CaseConversation => conversation !== undefined)
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    },
    async create(label) {
      const now = new Date().toISOString();
      const entity = new RecordEntity();
      entity.publicId = newPublicId();
      entity.type = 'conversation';
      entity.json = {
        label,
        conversationId: entity.publicId,
        updatedAt: now,
      } satisfies ConversationJson;
      await repository.save(entity);
      return {
        publicId: entity.publicId,
        label,
        conversationId: entity.publicId,
        updatedAt: now,
      };
    },
    async touch(publicId) {
      const records = await repository.findByType('conversation');
      const record = records.find((entry) => entry.publicId === publicId);
      if (!record || !isConversationJson(record.json)) return;
      record.json = { ...record.json, updatedAt: new Date().toISOString() };
      await repository.save(record);
    },
  };
}

export async function openLegalConversationStore(): Promise<ConversationStore> {
  await applyLegalMigrations();
  return createRecordConversationStore();
}
