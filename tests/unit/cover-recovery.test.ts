import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../src/database/db';
import { snapshot } from '../../src/services/backup';
import { inspectMissingCovers, restoreMissingCovers } from '../../src/services/cover-recovery';
import { entity, newBook } from '../../src/utils/core';

beforeEach(async () => {
  await db.open();
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) await table.clear();
  });
});

describe('missing cover recovery', () => {
  it('restores an old cover for the same book from a local snapshot without changing its record', async () => {
    const book = { ...newBook('旧封面书籍'), coverId: 'old-cover' };
    await db.books.put(book);
    await db.covers.put({ id: 'old-cover', blob: new Blob(['image'], { type: 'image/jpeg' }) });
    await snapshot('同步前');
    await db.books.update(book.id, { coverId: 'new-cover' });
    await db.covers.delete('old-cover');

    const plan = await inspectMissingCovers();
    expect(plan).toMatchObject({ missing: 1, candidates: [{ targetCoverId: 'new-cover' }] });
    expect(await restoreMissingCovers(plan)).toBe(1);
    expect((await db.covers.get('new-cover'))?.blob.size).toBe(5);
    expect((await db.books.get(book.id))?.coverId).toBe('new-cover');
  });

  it('recovers an orphaned local cover when book change history identifies its owner', async () => {
    const book = { ...newBook('历史封面书籍'), coverId: 'new-cover' };
    await db.books.put(book);
    await db.covers.put({ id: 'old-cover', blob: new Blob(['image'], { type: 'image/jpeg' }) });
    await db.changes.add({
      ...entity(),
      action: '编辑书籍',
      entityType: 'book',
      entityId: book.id,
      before: { ...book, coverId: 'old-cover' },
      after: book,
    });

    const plan = await inspectMissingCovers();
    expect(plan).toMatchObject({ missing: 1, candidates: [{ sourceCoverId: 'old-cover' }] });
    expect(await restoreMissingCovers(plan)).toBe(1);
    expect((await db.covers.get('new-cover'))?.blob.size).toBe(5);
    expect((await db.covers.get('old-cover'))?.blob.size).toBe(5);
  });
});
