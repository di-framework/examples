import { Migration, type MigrationExecutionContext, MigrationRunner } from '@di-framework/repo';
import { databaseFileName } from './config.ts';

@Migration({
  version: 1,
  description: 'create record_entities table',
  binding: 'default',
})
export class CreateRecordEntityTable {
  async up(ctx: MigrationExecutionContext): Promise<void> {
    await ctx.sql(
      'CREATE TABLE record_entities (id INTEGER PRIMARY KEY AUTOINCREMENT, publicId TEXT NOT NULL UNIQUE, type TEXT NOT NULL, json TEXT NOT NULL)',
    );
    await ctx.sql('CREATE INDEX idx_record_entities_type ON record_entities (type)');
  }

  async down(ctx: MigrationExecutionContext): Promise<void> {
    await ctx.sql('DROP TABLE record_entities');
  }
}

export async function applyLegalMigrations(db: string = databaseFileName): Promise<void> {
  await new MigrationRunner({ db }).execute();
}
