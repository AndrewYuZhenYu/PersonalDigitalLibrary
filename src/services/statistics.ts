import type { Book, Edition, LibraryFile, Location, Category, Device } from '../models/types';
import { active } from '../utils/core';
import { categoryIndex } from './categories';
export const sizeBins = [
  { label: '< 1 MB', max: 1 },
  { label: '1–10 MB', max: 10 },
  { label: '10–25 MB', max: 25 },
  { label: '25–50 MB', max: 50 },
  { label: '50–100 MB', max: 100 },
  { label: '100–200 MB', max: 200 },
  { label: '200–500 MB', max: 500 },
  { label: '500 MB–1 GB', max: 1024 },
  { label: '1–2 GB', max: 2048 },
  { label: '2–5 GB', max: 5120 },
  { label: '≥ 5 GB', max: Infinity },
];
export function statistics(
  books: Book[],
  editions: Edition[],
  files: LibraryFile[],
  locations: Location[],
  categories: Category[],
  devices: Device[],
) {
  const bs = active(books),
    es = active(editions),
    fs = active(files),
    ls = active(locations);
  const fileMap = new Map(fs.map((f) => [f.id, f]));
  const locs = ls.filter((l) => fileMap.has(l.fileId));
  const links = locs.filter((l) => l.type === 'remote');
  const linked = new Set(links.map((l) => l.fileId));
  const count = (items: string[]) =>
    Object.entries(
      items.reduce((m, v) => ((m[v] = (m[v] || 0) + 1), m), {} as Record<string, number>),
    )
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
  const bins = sizeBins.map((bin, i) => {
    const values = fs.filter(
      (f) => f.size < bin.max * 1048576 && f.size >= (i ? sizeBins[i - 1].max * 1048576 : 0),
    );
    return { name: bin.label, value: values.length, bytes: values.reduce((n, f) => n + f.size, 0) };
  });
  const monthly = Array.from({ length: 12 }, (_, i) => {
    const d = new Date();
    d.setMonth(d.getMonth() - 11 + i, 1);
    return {
      name: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
      value: bs.filter(
        (b) =>
          new Date(b.createdAt).getFullYear() === d.getFullYear() &&
          new Date(b.createdAt).getMonth() === d.getMonth(),
      ).length,
    };
  });
  const copies = new Map<string, number>();
  const tree = categoryIndex(categories, bs);
  const roots = tree.children.get(null) || [];
  for (const l of locs) copies.set(l.fileId, (copies.get(l.fileId) || 0) + 1);
  return {
    books: bs.length,
    editions: es.length,
    files: fs.length,
    copies: locs.length,
    resources: links.length,
    uniqueBytes: fs.reduce((n, f) => n + f.size, 0),
    actualBytes: locs.reduce((n, l) => n + (fileMap.get(l.fileId)?.size || 0), 0),
    linked: linked.size,
    unlinked: fs.length - linked.size,
    platforms: new Set(links.map((l) => l.provider)).size,
    devices: active(devices).length,
    duplicateCopies: [...copies.values()].reduce((n, c) => n + Math.max(0, c - 1), 0),
    recent: bs.filter((b) => b.createdAt > Date.now() - 30 * 86400000).length,
    formats: count(fs.map((f) => f.format)),
    formatBytes: [...new Set(fs.map((f) => f.format))].map((name) => ({
      name,
      value: fs.filter((f) => f.format === name).reduce((n, f) => n + f.size, 0),
    })),
    categories: [
      ...roots.map((c) => ({ name: c.name, value: tree.count(c.id) })),
      { name: '待分类', value: bs.filter((b) => !b.categoryIds.length).length },
    ].sort((a, b) => b.value - a.value),
    reading: count(bs.map((b) => b.status)),
    platformDistribution: count(links.map((l) => l.provider)),
    deviceBytes: active(devices).map((d) => ({
      name: d.name,
      value: locs
        .filter((l) => l.ownerDeviceId === d.id)
        .reduce((n, l) => n + (fileMap.get(l.fileId)?.size || 0), 0),
    })),
    bins,
    monthly,
  };
}
