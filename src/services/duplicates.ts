import type { Book, LibraryFile, Location } from '../models/types';
import { active, normalize } from '../utils/core';
export function duplicateGroups(books: Book[], files: LibraryFile[], locations: Location[]) {
  const titleGroups = new Map<string, Book[]>();
  for (const b of active(books)) {
    const key = normalize(b.title);
    if (key) titleGroups.set(key, [...(titleGroups.get(key) || []), b]);
  }
  const names = new Map<string, LibraryFile[]>();
  for (const f of active(files)) names.set(f.filename, [...(names.get(f.filename) || []), f]);
  const byFile = new Map<string, Location[]>();
  for (const l of active(locations)) byFile.set(l.fileId, [...(byFile.get(l.fileId) || []), l]);
  return {
    books: [...titleGroups.values()].filter((g) => g.length > 1),
    conflicts: [...names.values()].filter((g) => new Set(g.map((f) => f.sha256)).size > 1),
    copies: active(files).flatMap((f) => {
      const copies = byFile.get(f.id) || [];
      return copies.length > 1 ? [{ file: f, locations: copies }] : [];
    }),
  };
}
