import JSZip from 'jszip';
import { db } from '../database/db';
import { backupTables, type Backup, type BackupTable } from '../models/types';
import { safeUrl, download, touch, deviceId, entity } from '../utils/core';
import { categoryIndex, validateBookCategories } from './categories';
function isSyncSetting(key: string) {
  return (
    key === 'firebaseBoundAccount' ||
    key.startsWith('firebaseCheckpoint:') ||
    key.startsWith('firebaseCovers:') ||
    key.startsWith('firebaseLastSync:')
  );
}
export async function createBackup(): Promise<Backup> {
  const data = {} as Backup['data'];
  await db.transaction(
    'r',
    backupTables.map((t) => db.table(t)),
    async () => {
      for (const t of backupTables) {
        const rows = await db.table(t).toArray();
        data[t] = t === 'settings' ? rows.filter((row) => !isSyncSetting(row.key)) : rows;
      }
    },
  );
  return { kind: 'pdl-backup', schemaVersion: 1, exportedAt: Date.now(), data };
}
export function validateBackup(value: unknown): Backup {
  const b = value as Backup;
  if (!b || b.kind !== 'pdl-backup' || b.schemaVersion !== 1 || !b.data)
    throw new Error('不是支持的图书馆备份（schemaVersion 1）');
  for (const t of backupTables) {
    if (!Array.isArray(b.data[t])) throw new Error(`备份缺少数据表 ${t}`);
    const ids = new Set();
    for (const row of b.data[t]) {
      const id = t === 'settings' ? row.key : row.id;
      if (typeof id !== 'string' || !id || ids.has(id)) throw new Error(`${t} 主键缺失或重复`);
      ids.add(id);
      if (
        t !== 'settings' &&
        !['scanCache', 'ignored'].includes(t) &&
        (!Number.isFinite(row.createdAt) ||
          !Number.isFinite(row.updatedAt) ||
          !Number.isInteger(row.revision) ||
          row.schemaVersion !== 1)
      )
        throw new Error(`${t} 同步字段无效`);
    }
  }
  const bookIds = new Set(b.data.books.map((x) => x.id));
  const editions = new Map(b.data.editions.map((x) => [x.id, x]));
  const fileIds = new Set(b.data.files.map((x) => x.id));
  const catIds = new Set(b.data.categories.map((x) => x.id));
  const categoryTree = categoryIndex(b.data.categories);
  if (categoryTree.issues.length) throw new Error(categoryTree.issues.join('；'));
  const hashes = new Set();
  for (const book of b.data.books)
    if (
      typeof book.title !== 'string' ||
      !book.title.trim() ||
      !Array.isArray(book.authors) ||
      !Array.isArray(book.tags) ||
      !Array.isArray(book.categoryIds) ||
      !['unread', 'reading', 'finished', 'paused', 'planned', 'abandoned'].includes(book.status) ||
      !Number.isFinite(book.progress) ||
      book.progress < 0 ||
      book.progress > 100
    )
      throw new Error('书籍字段无效');
  const categoryProblems: string[] = [];
  for (const book of b.data.books)
    try {
      const fixed = validateBookCategories(book, b.data.categories);
      book.categoryIds = fixed.categoryIds;
      if (!book.primaryCategoryId && fixed.primaryCategoryId)
        book.primaryCategoryId = fixed.primaryCategoryId;
    } catch (error) {
      categoryProblems.push(`「${book.title}」：${String(error)}`);
    }
  if (categoryProblems.length)
    throw new Error(
      `有 ${categoryProblems.length} 本书分类引用无效：${categoryProblems.slice(0, 20).join('；')}`,
    );
  for (const e of editions.values())
    if (!bookIds.has(e.bookId) || typeof e.name !== 'string')
      throw new Error('版本引用了不存在的书籍');
  for (const f of b.data.files) {
    if (!bookIds.has(f.bookId) || editions.get(f.editionId)?.bookId !== f.bookId)
      throw new Error('文件的书籍或版本关联无效');
    if (
      !/^[a-f0-9]{64}$/.test(f.sha256) ||
      hashes.has(f.sha256) ||
      !Number.isSafeInteger(f.size) ||
      f.size < 0 ||
      typeof f.filename !== 'string'
    )
      throw new Error('文件指纹重复、格式无效或容量无效');
    hashes.add(f.sha256);
  }
  for (const l of b.data.locations) {
    if (!fileIds.has(l.fileId) || !['local', 'remote'].includes(l.type))
      throw new Error('存储位置关联无效');
    if (l.url) safeUrl(l.url);
    if (l.shareUrl) safeUrl(l.shareUrl);
  }
  for (const c of b.data.categories) {
    const seen = new Set([c.id]);
    let parent = c.parentId;
    while (parent) {
      if (!catIds.has(parent) || seen.has(parent)) throw new Error('分类存在循环或无效父节点');
      seen.add(parent);
      parent = b.data.categories.find((x) => x.id === parent)?.parentId;
    }
  }
  return b;
}
export const metadataFields = [
  'authors',
  'translators',
  'editors',
  'categoryIds',
  'tags',
  'publisher',
  'publishedAt',
  'isbn10',
  'isbn13',
  'language',
  'description',
] as const;
export type MetadataField = (typeof metadataFields)[number];
const hasMetadataValue = (value: unknown) =>
  Array.isArray(value)
    ? value.length > 0
    : typeof value === 'string'
      ? value.trim().length > 0
      : value !== null && value !== undefined;
export interface MetadataPreview {
  addedCategories: number;
  changedCategories: number;
  changedPrimary: number;
  filledAuthors: number;
  unmatched: number;
  conflicts: number;
  needsReview: number;
  updatedBooks: number;
  reviewBooks: string[];
  unmatchedBooks: string[];
}
export async function previewMetadataImport(
  input: unknown,
  fields: MetadataField[],
): Promise<MetadataPreview> {
  const backup = validateBackup(JSON.parse(JSON.stringify(input)));
  const localBooks = new Map((await db.books.toArray()).map((b) => [b.id, b]));
  const localCategories = new Map((await db.categories.toArray()).map((c) => [c.id, c]));
  const incomingCategories = backup.data.categories.filter((c) => !c.deletedAt);
  const preview: MetadataPreview = {
    addedCategories: incomingCategories.filter((c) => !localCategories.has(c.id)).length,
    changedCategories: 0,
    changedPrimary: 0,
    filledAuthors: 0,
    unmatched: 0,
    conflicts: 0,
    needsReview: 0,
    updatedBooks: 0,
    reviewBooks: [],
    unmatchedBooks: [],
  };
  for (const category of incomingCategories) {
    const local = localCategories.get(category.id);
    if (local && JSON.stringify(local) !== JSON.stringify(category)) preview.conflicts++;
  }
  for (const incoming of backup.data.books) {
    const local = localBooks.get(incoming.id);
    if (!local) {
      preview.unmatched++;
      preview.unmatchedBooks.push(`「${incoming.title}」(${incoming.id})`);
      continue;
    }
    if (
      fields.includes('categoryIds') &&
      !incoming.primaryCategoryId &&
      incoming.categoryIds.length > 1
    ) {
      preview.needsReview++;
      preview.reviewBooks.push(`「${incoming.title}」(${incoming.id})`);
    }
    let changed = false;
    if (
      fields.includes('categoryIds') &&
      incoming.categoryIds.length &&
      local.primaryCategoryId !== incoming.primaryCategoryId
    ) {
      preview.changedPrimary++;
      changed = true;
    }
    for (const field of fields) {
      if (!hasMetadataValue(incoming[field])) continue;
      if (JSON.stringify(local[field]) === JSON.stringify(incoming[field])) continue;
      changed = true;
      if (field === 'categoryIds') {
        preview.changedCategories++;
      }
      if (field === 'authors' && !local.authors.length && incoming.authors.length)
        preview.filledAuthors++;
      if (local[field] && (Array.isArray(local[field]) ? local[field].length : true))
        preview.conflicts++;
    }
    if (changed) preview.updatedBooks++;
  }
  return preview;
}
export async function importMetadata(input: unknown, fields: MetadataField[]) {
  const backup = validateBackup(JSON.parse(JSON.stringify(input)));
  if (!fields.length) throw new Error('请选择要更新的书目字段');
  const preview = await previewMetadataImport(backup, fields);
  if (fields.includes('categoryIds') && preview.needsReview)
    throw new Error(
      `有 ${preview.needsReview} 本书缺少主分类，请先确认：${preview.reviewBooks.slice(0, 20).join('；')}`,
    );
  await snapshot('书目元数据导入前快照');
  await db.transaction('rw', [db.books, db.categories, db.changes], async () => {
    for (const category of backup.data.categories.filter((c) => !c.deletedAt))
      if (!(await db.categories.get(category.id))) {
        await db.categories.add({ ...category, deviceId: deviceId() });
        await db.changes.add({
          ...entity(),
          action: '导入分类',
          entityType: 'category',
          entityId: category.id,
          after: category,
        });
      }
    const categories = await db.categories.toArray();
    const tree = categoryIndex(categories);
    if (tree.issues.length) throw new Error(tree.issues.join('；'));
    for (const incoming of backup.data.books) {
      const local = await db.books.get(incoming.id);
      if (!local || local.deletedAt) continue;
      const next = { ...local };
      for (const field of fields)
        if (hasMetadataValue(incoming[field]))
          (next as any)[field] = structuredClone(incoming[field]);
      if (fields.includes('categoryIds') && incoming.categoryIds.length)
        next.primaryCategoryId = incoming.primaryCategoryId;
      Object.assign(next, validateBookCategories(next, categories));
      if (fields.includes('categoryIds') && next.categoryIds.length > 1 && !next.primaryCategoryId)
        throw new Error(`「${next.title}」有多个分类但无主分类，请先确认`);
      if (JSON.stringify(next) === JSON.stringify(local)) continue;
      const updated = touch({ ...next, deviceId: deviceId() });
      await db.books.put(updated);
      await db.changes.add({
        ...entity(),
        action: '导入书目元数据',
        entityType: 'book',
        entityId: local.id,
        before: local,
        after: updated,
      });
    }
  });
  return preview;
}
export interface ImportPreview {
  table: BackupTable;
  added: number;
  existing: number;
  conflicts: number;
  removed: number;
}
export async function previewBackup(
  b: Backup,
  mode: 'merge' | 'replace',
  tables: BackupTable[] = [...backupTables],
): Promise<ImportPreview[]> {
  validateBackup(b);
  const result: ImportPreview[] = [];
  for (const table of tables) {
    const allLocal = await db.table(table).toArray();
    const local =
      table === 'settings' ? allLocal.filter((row) => !isSyncSetting(row.key)) : allLocal;
    const key = (x: any) => (table === 'settings' ? x.key : x.id);
    const map = new Map(local.map((x) => [key(x), x]));
    const incoming =
      table === 'settings' ? b.data[table].filter((row) => !isSyncSetting(row.key)) : b.data[table];
    const incomingKeys = new Set(incoming.map(key));
    result.push({
      table,
      added: incoming.filter((x) => !map.has(key(x))).length,
      existing: incoming.filter((x) => map.has(key(x))).length,
      conflicts: incoming.filter(
        (x) => map.has(key(x)) && JSON.stringify(map.get(key(x))) !== JSON.stringify(x),
      ).length,
      removed: mode === 'replace' ? local.filter((x) => !incomingKeys.has(key(x))).length : 0,
    });
  }
  return result;
}
export async function snapshot(reason = '手动快照') {
  const data = await createBackup();
  const id = crypto.randomUUID();
  const covers = await db.covers.toArray();
  await db.snapshots.add({ id, createdAt: Date.now(), reason, data, covers });
  return id;
}
export async function restoreBackup(
  input: unknown,
  mode: 'merge' | 'replace',
  conflict: 'local' | 'incoming' = 'local',
  tables: BackupTable[] = [...backupTables],
  covers: Array<{ id: string; blob: Blob }> = [],
) {
  const b = validateBackup(JSON.parse(JSON.stringify(input)));
  b.data.settings = b.data.settings.filter((row) => !isSyncSetting(row.key));
  await snapshot(mode === 'replace' ? '覆盖导入前自动快照' : '合并导入前自动快照');
  // Validate the resulting graph as well as the incoming graph, before a single write.
  const combined = await createBackup();
  for (const table of tables) {
    if (mode === 'replace') combined.data[table] = b.data[table];
    else {
      const key = (x: any) => (table === 'settings' ? x.key : x.id);
      const map = new Map(combined.data[table].map((x) => [key(x), x]));
      for (const row of b.data[table])
        if (!map.has(key(row)) || conflict === 'incoming') map.set(key(row), row);
      combined.data[table] = [...map.values()];
    }
  }
  if (tables.includes('settings'))
    combined.data.settings.push(
      ...(await db.settings.toArray()).filter((row) => isSyncSetting(row.key)),
    );
  validateBackup(combined);
  await db.transaction(
    'rw',
    [...backupTables.map((t) => db.table(t)), db.bindings, db.covers],
    async () => {
      for (const t of tables) {
        await db.table(t).clear();
        await db.table(t).bulkPut(combined.data[t]);
      }
      if (mode === 'replace' && tables.includes('locations')) await db.bindings.clear();
      if (tables.includes('books') && covers.length)
        await db.covers.bulkPut(covers.map((c) => ({ id: c.id, blob: c.blob })));
    },
  );
}
export async function exportBackup(zip = false) {
  const backup = await createBackup();
  if (zip) {
    const archive = new JSZip();
    archive.file('library.json', JSON.stringify(backup));
    for (const c of await db.covers.toArray()) archive.file(`covers/${c.id}`, c.blob);
    download(
      await archive.generateAsync({ type: 'blob' }),
      `藏书库-${new Date().toISOString().slice(0, 10)}.zip`,
    );
  } else
    download(
      JSON.stringify(backup, null, 2),
      `藏书库-${new Date().toISOString().slice(0, 10)}.json`,
    );
  await db.settings.put({ key: 'lastBackup', value: Date.now() });
}
export async function readBackup(
  file: File,
): Promise<{ backup: Backup; covers: Array<{ id: string; blob: Blob }> }> {
  if (file.name.toLowerCase().endsWith('.zip')) {
    if (file.size > 256 * 1024 * 1024) throw new Error('ZIP 超过 256 MB，请拆分封面后导入 JSON');
    const zip = await JSZip.loadAsync(file);
    const data = await zip.file('library.json')?.async('text');
    if (!data) throw new Error('ZIP 中缺少 library.json');
    const backup = validateBackup(JSON.parse(data));
    const ids = new Set(backup.data.books.map((x) => x.coverId).filter(Boolean));
    const covers = [];
    for (const id of ids) {
      const entry = zip.file(`covers/${id}`);
      if (entry) {
        const blob = await entry.async('blob');
        if (blob.size > 5 * 1024 * 1024) throw new Error('单张封面超过 5 MB');
        covers.push({ id, blob });
      }
    }
    return { backup, covers };
  }
  return { backup: validateBackup(JSON.parse(await file.text())), covers: [] };
}
