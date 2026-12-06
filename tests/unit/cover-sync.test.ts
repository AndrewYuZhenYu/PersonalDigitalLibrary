import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../src/database/db';
import { syncCovers, type CoverSyncProgress } from '../../src/services/cover-sync';
import type { FirebaseClient } from '../../src/services/firebase-client';
import type { Book } from '../../src/models/types';

const account = 'project:user';
const key = `firebaseCovers:${account}`;
const thumbnail = 'data:image/jpeg;base64,YQ==';
const encode = async () => thumbnail;

async function booksWithCovers(count: number) {
  await db.books.bulkPut(
    Array.from({ length: count }, (_, index) => ({
      id: `book-${index}`,
      title: `Book ${index}`,
      coverId: `cover-${index}`,
    })) as Book[],
  );
}

beforeEach(async () => {
  await db.open();
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) await table.clear();
  });
});

describe('cover sync', () => {
  it('reads covers in batches and reports saved, uploaded, and downloaded counts', async () => {
    await booksWithCovers(10);
    await db.settings.put({ key, value: ['cover-0'] });
    await db.covers.bulkPut(
      [0, 2, 3, 4, 5, 6, 7, 8, 9].map((index) => ({
        id: `cover-${index}`,
        blob: new Blob(['cover'], { type: 'image/jpeg' }),
      })),
    );
    const readCovers = vi.fn(
      async (_uid: string, ids: string[]) =>
        new Map(ids.includes('cover-1') ? [['cover-1', thumbnail]] : []),
    );
    const writeCover = vi.fn(async () => {});
    const updates: CoverSyncProgress[] = [];
    const result = await syncCovers(
      { readCovers, writeCover } as Pick<FirebaseClient, 'readCovers' | 'writeCover'>,
      'user',
      account,
      () => true,
      (state) => updates.push(state),
      encode,
    );
    expect(readCovers).toHaveBeenCalledTimes(2);
    expect(readCovers.mock.calls[0][1]).toHaveLength(8);
    expect(writeCover).toHaveBeenCalledTimes(8);
    expect(result).toMatchObject({ done: 10, total: 10, uploaded: 8, downloaded: 1 });
    expect(updates[0]).toMatchObject({ done: 1, total: 10 });
    expect((await db.settings.get(key))?.value).toHaveLength(10);
    expect((await db.covers.get('cover-1'))?.blob.size).toBe(1);
  });

  it('saves successful covers when another cover fails, then resumes the rest', async () => {
    await booksWithCovers(4);
    await db.covers.bulkPut(
      Array.from({ length: 4 }, (_, index) => ({
        id: `cover-${index}`,
        blob: new Blob(['cover'], { type: 'image/jpeg' }),
      })),
    );
    const readCovers = vi.fn(async () => new Map<string, string>());
    const writeCover = vi.fn(async (_uid: string, id: string) => {
      if (id === 'cover-1' && writeCover.mock.calls.filter((call) => call[1] === id).length === 1)
        throw new Error('temporary failure');
    });
    const client = { readCovers, writeCover } as Pick<FirebaseClient, 'readCovers' | 'writeCover'>;
    await expect(
      syncCovers(
        client,
        'user',
        account,
        () => true,
        () => {},
        encode,
      ),
    ).rejects.toThrow('temporary failure');
    expect(((await db.settings.get(key))?.value as string[]).sort()).toEqual([
      'cover-0',
      'cover-2',
    ]);
    const result = await syncCovers(
      client,
      'user',
      account,
      () => true,
      () => {},
      encode,
    );
    expect(result).toMatchObject({ done: 4, total: 4, uploaded: 2 });
    expect(writeCover.mock.calls.filter((call) => call[1] === 'cover-0')).toHaveLength(1);
    expect(writeCover.mock.calls.filter((call) => call[1] === 'cover-2')).toHaveLength(1);
    expect((await db.settings.get(key))?.value).toHaveLength(4);
  });
});
