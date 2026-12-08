import Fuse from 'fuse.js';
import { db } from '../database/db';
import { categoryIndex } from '../services/categories';
let index: Fuse<{ id: string; text: string }> | undefined;
let generation = 0;
self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'invalidate') {
      index = undefined;
      generation++;
      return;
    }
    const gen = generation;
    if (!index) {
      const [books, files, locations, categories] = await Promise.all([
        db.books.toArray(),
        db.files.toArray(),
        db.locations.toArray(),
        db.categories.toArray(),
      ]);
      const byBook = new Map<string, string[]>();
      const fMap = new Map(files.map((f) => [f.id, f]));
      for (const f of files) {
        const a = byBook.get(f.bookId) || [];
        a.push(f.filename, f.format, f.sha256);
        byBook.set(f.bookId, a);
      }
      for (const l of locations) {
        const f = fMap.get(l.fileId);
        if (f && !l.deletedAt) byBook.get(f.bookId)?.push(l.provider, l.relativePath, l.notes);
      }
      const cats = categoryIndex(categories);
      index = new Fuse(
        books
          .filter((b) => !b.deletedAt)
          .map((b) => ({
            id: b.id,
            text: [
              b.title,
              b.englishTitle,
              b.originalTitle,
              b.subtitle,
              ...b.authors,
              ...b.translators,
              b.isbn13,
              b.isbn10,
              b.publisher,
              ...b.tags,
              ...b.categoryIds.map((id) => cats.path(id)),
              b.notes,
              b.description,
              ...(byBook.get(b.id) || []),
            ]
              .join(' ')
              .toLowerCase(),
          })),
        { keys: ['text'], threshold: 0.25, ignoreLocation: true, includeScore: true },
      );
      if (gen !== generation) {
        index = undefined;
        self.postMessage({ id: data.id, stale: true });
        return;
      }
    }
    const terms = data.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let result: Map<string, number> | undefined;
    for (const term of terms) {
      const hits = new Map(
        index.search(term).map((x) => [x.item.id, x.item.text.includes(term) ? 0 : x.score || 1]),
      );
      result = result
        ? new Map(
            [...result]
              .filter(([id]) => hits.has(id))
              .map(([id, score]) => [id, score + hits.get(id)!]),
          )
        : hits;
    }
    self.postMessage({
      id: data.id,
      ids: [...(result || [])].sort((a, b) => a[1] - b[1]).map(([id]) => id),
    });
  } catch (e) {
    self.postMessage({ id: data.id, error: e instanceof Error ? e.message : String(e) });
  }
};
