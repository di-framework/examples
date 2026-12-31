import type { DatabaseOptions } from 'bun:sqlite';

const databaseFileName: string = './db.sqlite';

const databaseOptions: DatabaseOptions = {
  create: true,
  readonly: false,
  readwrite: true,
  safeIntegers: true,
  strict: true,
};

export { databaseFileName, databaseOptions };
