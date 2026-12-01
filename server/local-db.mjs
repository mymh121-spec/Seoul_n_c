import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

// The local HTTP server runs the same prepared SQL as the hosted D1 Worker.
export function openLocalDb(filename = ':memory:') {
  const sqlite = new DatabaseSync(filename);
  try {
    sqlite.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    sqlite.exec('BEGIN;');
    sqlite.exec(readFileSync(new URL('../drizzle/0000_meetups.sql', import.meta.url), 'utf8'));
    sqlite.exec('COMMIT;');
  } catch (error) {
    sqlite.close();
    throw error;
  }
  return {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      return {
        bind(...values) {
          return {
            first: () => statement.get(...values) ?? null,
            all: () => ({results: statement.all(...values)}),
            run: () => ({meta: {changes: statement.run(...values).changes}}),
          };
        },
      };
    },
    close: () => sqlite.close(),
  };
}
