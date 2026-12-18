import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

interface JournalEntry {
  idx: number;
  version: string;
  when: number;
  tag: string;
  breakpoints: boolean;
}

interface MigrationJournal {
  version: string;
  dialect: string;
  entries: JournalEntry[];
}

describe('Drizzle Migration Journal Sync', () => {
  it('registers 100% of database/migrations/*.sql files sequentially (idx 0..N-1) in meta/_journal.json', () => {
    const migrationsDir = resolve(process.cwd(), 'database/migrations');
    const sqlFiles = readdirSync(migrationsDir)
      .filter((name) => name.endsWith('.sql'))
      .toSorted((a, b) => a.localeCompare(b));

    const journalPath = resolve(migrationsDir, 'meta/_journal.json');
    const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as MigrationJournal;

    expect(sqlFiles.length).toBeGreaterThan(0);
    expect(journal.entries).toHaveLength(sqlFiles.length);

    const expectedTags = sqlFiles.map((file) => file.replace(/\.sql$/, ''));
    const actualTags = journal.entries.map((entry) => entry.tag);
    expect(actualTags).toEqual(expectedTags);

    journal.entries.forEach((entry, index) => {
      expect(entry.idx).toBe(index);
      expect(entry.tag).toBe(expectedTags[index]);
    });
  });
});
