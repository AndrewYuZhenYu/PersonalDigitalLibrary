import { db } from '../database/db';
import type { Book, Snapshot } from '../models/types';

export interface CoverRecoveryCandidate {
  bookId: string;
  title: string;
  targetCoverId: string;
  sourceCoverId: string;
  snapshotId?: string;
}

export interface CoverRecoveryPlan {
  missing: number;
  candidates: CoverRecoveryCandidate[];
}

export async function inspectMissingCovers(): Promise<CoverRecoveryPlan> {
  const [books, localKeys] = await Promise.all([
    db.books.toArray(),
    db.covers.toCollection().primaryKeys(),
  ]);
  const localIds = new Set(localKeys);
  const missing = new Map<string, Book>();
  for (const book of books)
    if (book.coverId && !localIds.has(book.coverId) && !missing.has(book.coverId))
      missing.set(book.coverId, book);
  const found = new Map<string, CoverRecoveryCandidate>();
  const snapshotKeys = await db.snapshots.orderBy('createdAt').reverse().primaryKeys();
  for (const snapshotKey of snapshotKeys) {
    if (found.size === missing.size) break;
    const snapshot = await db.snapshots.get(snapshotKey);
    if (!snapshot) continue;
    const savedIds = new Set(
      (snapshot.covers || []).filter((cover) => cover.blob?.size).map((cover) => cover.id),
    );
    const priorBooks = new Map(snapshot.data.data.books.map((book: Book) => [book.id, book]));
    for (const [targetCoverId, book] of missing) {
      if (found.has(targetCoverId)) continue;
      const priorId = priorBooks.get(book.id)?.coverId;
      if (savedIds.has(targetCoverId))
        found.set(targetCoverId, {
          bookId: book.id,
          title: book.title,
          targetCoverId,
          sourceCoverId: targetCoverId,
          snapshotId: snapshot.id,
        });
      else if (priorId && (savedIds.has(priorId) || localIds.has(priorId)))
        found.set(targetCoverId, {
          bookId: book.id,
          title: book.title,
          targetCoverId,
          sourceCoverId: priorId,
          snapshotId: savedIds.has(priorId) ? snapshot.id : undefined,
        });
    }
  }
  if (found.size < missing.size) {
    const missingByBookId = new Map([...missing.values()].map((book) => [book.id, book]));
    const changes = await db.changes.orderBy('createdAt').reverse().toArray();
    for (const change of changes) {
      if (change.entityType !== 'book') continue;
      const book = missingByBookId.get(change.entityId);
      if (!book?.coverId || found.has(book.coverId)) continue;
      for (const prior of [change.after, change.before]) {
        const sourceCoverId = (prior as Partial<Book> | undefined)?.coverId;
        if (sourceCoverId && localIds.has(sourceCoverId)) {
          found.set(book.coverId, {
            bookId: book.id,
            title: book.title,
            targetCoverId: book.coverId,
            sourceCoverId,
          });
          break;
        }
      }
    }
  }
  return { missing: missing.size, candidates: [...found.values()] };
}

export async function restoreMissingCovers(plan: CoverRecoveryPlan): Promise<number> {
  let restored = 0;
  const snapshots = new Map<string, CoverRecoveryCandidate[]>();
  for (const candidate of plan.candidates) {
    if (candidate.snapshotId) {
      const group = snapshots.get(candidate.snapshotId) || [];
      group.push(candidate);
      snapshots.set(candidate.snapshotId, group);
    } else {
      const book = await db.books.get(candidate.bookId);
      if (
        book?.coverId !== candidate.targetCoverId ||
        (await db.covers.get(candidate.targetCoverId))
      )
        continue;
      const source = await db.covers.get(candidate.sourceCoverId);
      if (source?.blob?.size) {
        await db.covers.put({ id: candidate.targetCoverId, blob: source.blob });
        restored++;
      }
    }
  }
  for (const [snapshotId, candidates] of snapshots) {
    const snapshot: Snapshot | undefined = await db.snapshots.get(snapshotId);
    const covers = new Map(snapshot?.covers?.map((cover) => [cover.id, cover.blob]));
    for (const candidate of candidates) {
      const book = await db.books.get(candidate.bookId);
      if (
        book?.coverId !== candidate.targetCoverId ||
        (await db.covers.get(candidate.targetCoverId))
      )
        continue;
      const blob = covers.get(candidate.sourceCoverId);
      if (blob?.size) {
        await db.covers.put({ id: candidate.targetCoverId, blob });
        restored++;
      }
    }
  }
  return restored;
}
