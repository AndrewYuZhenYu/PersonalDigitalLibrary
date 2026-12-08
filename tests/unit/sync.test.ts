import { describe, expect, it } from 'vitest';
import {
  ABSENT,
  planSync,
  recordHash,
  recordKey,
  type RemoteRecord,
} from '../../src/services/sync-core';

const key = recordKey('books', 'book-1');
const initial = { id: 'book-1', title: '原书名', revision: 1 };
const localEdit = { ...initial, title: '本地修改', revision: 2 };
const remoteEdit = { ...initial, title: '云端修改', revision: 2 };
async function remote(record: Record<string, unknown> | null): Promise<RemoteRecord> {
  return {
    key,
    table: 'books',
    id: 'book-1',
    record,
    hash: await recordHash(record),
    updatedAtMs: 1,
  };
}

describe('Firebase sync planning', () => {
  it('uploads category nodes before books and pulls a completed primary classification', async () => {
    const root = { id: 'root', parentId: null, name: '文学', revision: 1 };
    const child = { id: 'child', parentId: 'root', name: '小说', revision: 1 };
    const book = { id: 'book-1', categoryIds: ['child'], primaryCategoryId: 'child', revision: 2 };
    const first = await planSync({ books: [book], categories: [root, child] }, [], {});
    expect(first.pushes.map((action) => action.table)).toEqual([
      'categories',
      'categories',
      'books',
    ]);

    const old = { ...book, categoryIds: [], primaryCategoryId: undefined, revision: 1 };
    const bookKey = recordKey('books', book.id);
    const baseline = { [bookKey]: await recordHash(old) };
    const completed: RemoteRecord = {
      key: bookKey,
      table: 'books',
      id: book.id,
      record: book,
      hash: await recordHash(book),
      updatedAtMs: 1,
    };
    const received = await planSync({ books: [old] }, [completed], baseline);
    expect(received.pulls[0].record).toMatchObject({
      categoryIds: ['child'],
      primaryCategoryId: 'child',
    });
    const concurrent = await planSync(
      { books: [{ ...old, title: '旧设备编辑' }] },
      [completed],
      baseline,
    );
    expect(concurrent.conflicts).toHaveLength(1);
  });
  it('uses stable content hashes independent of object key order', async () => {
    expect(await recordHash({ a: 1, b: { x: 2, y: 3 } })).toBe(
      await recordHash({ b: { y: 3, x: 2 }, a: 1 }),
    );
  });
  it('uploads an existing local library to an empty account', async () => {
    const plan = await planSync({ books: [initial] }, [], {});
    expect(plan.pushes.map((action) => action.key)).toEqual([key]);
    expect(plan.pushes[0].expectedRemoteHash).toBe(ABSENT);
    expect(plan.pulls).toHaveLength(0);
  });
  it('downloads a remote record to a new device', async () => {
    const plan = await planSync({}, [await remote(initial)], {});
    expect(plan.pulls[0].record).toEqual(initial);
    expect(plan.pushes).toHaveLength(0);
  });
  it('preserves unilateral changes and detects concurrent edits', async () => {
    const baseline = { [key]: await recordHash(initial) };
    const localOnly = await planSync({ books: [localEdit] }, [], baseline);
    expect(localOnly.pushes).toHaveLength(1);
    const remoteOnly = await planSync({ books: [initial] }, [await remote(remoteEdit)], baseline);
    expect(remoteOnly.pulls).toHaveLength(1);
    const concurrent = await planSync({ books: [localEdit] }, [await remote(remoteEdit)], baseline);
    expect(concurrent.conflicts).toHaveLength(1);
    expect(concurrent.pushes).toHaveLength(0);
    expect(concurrent.pulls).toHaveLength(0);
  });
  it('requires the exact conflict versions before applying a choice', async () => {
    const baseline = { [key]: await recordHash(initial) };
    const first = await planSync({ books: [localEdit] }, [await remote(remoteEdit)], baseline);
    const conflict = first.conflicts[0];
    const choice = {
      [key]: {
        choice: 'remote' as const,
        localHash: conflict.localHash,
        remoteHash: conflict.remoteHash,
      },
    };
    expect(
      (await planSync({ books: [localEdit] }, [await remote(remoteEdit)], baseline, choice)).pulls,
    ).toHaveLength(1);
    const newer = { ...remoteEdit, title: '再次修改' };
    expect(
      (await planSync({ books: [localEdit] }, [await remote(newer)], baseline, choice)).conflicts,
    ).toHaveLength(1);
  });
  it('propagates hard deletion as a tombstone and accepts a remote tombstone', async () => {
    const baseline = { [key]: await recordHash(initial) };
    const deletedHere = await planSync({}, [], baseline);
    expect(deletedHere.pushes[0].record).toBeNull();
    expect(deletedHere.pushes[0].hash).toBe(ABSENT);
    const deletedThere = await planSync({ books: [initial] }, [await remote(null)], baseline);
    expect(deletedThere.pulls[0].record).toBeNull();
  });
  it('does not overwrite independently created records with the same ID', async () => {
    const plan = await planSync({ books: [localEdit] }, [await remote(remoteEdit)], {});
    expect(plan.conflicts).toHaveLength(1);
  });
  it('does not silently resurrect a cloud tombstone on a newly connected device', async () => {
    const plan = await planSync({ books: [initial] }, [await remote(null)], {});
    expect(plan.conflicts).toHaveLength(1);
    expect(plan.pushes).toHaveLength(0);
    const conflict = plan.conflicts[0];
    const resolved = await planSync(
      { books: [initial] },
      [await remote(null)],
      {},
      {
        [key]: {
          choice: 'remote',
          localHash: conflict.localHash,
          remoteHash: conflict.remoteHash,
        },
      },
    );
    expect(resolved.pulls[0].record).toBeNull();
  });
});
