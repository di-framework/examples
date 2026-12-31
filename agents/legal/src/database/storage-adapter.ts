import { Database } from 'bun:sqlite';
import { chmodSync } from 'node:fs';
import { BunSqliteAdapter } from '@di-framework/repo';
import { databaseFileName, databaseOptions } from './config.ts';

import type { RecordEntity, RecordEntityType } from './models/record-entity.ts';

export const database = new Database(databaseFileName, databaseOptions);
chmodSync(databaseFileName, 0o600);
export default new BunSqliteAdapter<RecordEntity, string>(database, {
  table: 'record_entities',
  entityToRow(entity) {
    return {
      id: entity.id,
      publicId: entity.publicId,
      type: entity.type,
      json: JSON.stringify(entity.json),
    };
  },
  rowToEntity(row) {
    return {
      id: Number(row.id),
      publicId: String(row.publicId),
      type: String(row.type) as RecordEntityType,
      json: JSON.parse(String(row.json)),
    };
  },
});
