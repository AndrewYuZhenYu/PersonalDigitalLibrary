import { db } from '../database/db';
import type {
  Book,
  Category,
  Edition,
  Entity,
  Location,
  LibraryFile,
  ReadingList,
} from '../models/types';
import { active, entity, touch, safeUrl } from '../utils/core';
export async function audit(
  action: string,
  entityType: string,
  entityId: string,
  before?: unknown,
  after?: unknown,
) {
  await db.changes.add({ ...entity(), action, entityType, entityId, before, after });
}
export async function saveBook(book: Book, editionName?: string) {
  if (!book.title.trim()) throw new Error('请输入书名');
  if (book.progress < 0 || book.progress > 100 || book.rating < 0 || book.rating > 5)
    throw new Error('进度或评分超出范围');
  const copy = JSON.parse(JSON.stringify(book)) as Book;
  const prior = await db.books.get(book.id);
  if (
    (copy.status === 'reading' || copy.status === 'finished') &&
    (!prior ||
      prior.status !== copy.status ||
      prior.progress !== copy.progress ||
      prior.currentPage !== copy.currentPage)
  ) {
    copy.lastReadAt = Date.now();
    copy.startedAt = copy.startedAt || Date.now();
    if (copy.status === 'finished') {
      copy.finishedAt = Date.now();
      copy.progress = 100;
    }
  }
  await db.transaction('rw', [db.books, db.editions, db.changes], async () => {
    const before = await db.books.get(book.id);
    await db.books.put(before ? touch(copy) : copy);
    if (!before)
      await db.editions.add({
        ...entity(),
        bookId: book.id,
        name: editionName || '默认版本',
        language: book.language,
        publisher: book.publisher,
        isbn: book.isbn13 || book.isbn10,
        translators: book.translators,
        publishedAt: book.publishedAt,
      });
    await audit(before ? '编辑书籍' : '添加书籍', 'book', book.id, before, copy);
  });
}
export async function saveEdition(edition: Edition) {
  if (!edition.name.trim()) throw new Error('请输入版本名称');
  if (!(await db.books.get(edition.bookId))) throw new Error('所属书籍不存在');
  await db.transaction('rw', [db.editions, db.changes], async () => {
    const old = await db.editions.get(edition.id);
    await db.editions.put(touch(edition));
    await audit('保存版本', 'edition', edition.id, old, edition);
  });
}
export async function saveLocation(location: Location) {
  const copy = JSON.parse(JSON.stringify(location)) as Location;
  if (copy.type === 'remote') {
    if (!copy.url && !copy.shareUrl) throw new Error('请输入下载或分享链接');
    if (copy.url) copy.url = safeUrl(copy.url);
    if (copy.shareUrl) copy.shareUrl = safeUrl(copy.shareUrl);
  }
  if (!(await db.files.get(copy.fileId))) throw new Error('关联文件不存在');
  await db.transaction('rw', [db.locations, db.changes], async () => {
    const before = await db.locations.get(copy.id);
    await db.locations.put(touch(copy));
    await audit(before ? '更新下载链接' : '添加存储位置', 'location', copy.id, before, copy);
  });
}
export function newLocation(fileId: string): Location {
  return {
    ...entity(),
    fileId,
    name: '',
    type: 'remote',
    provider: '自定义',
    relativePath: '',
    remoteFileId: '',
    objectKey: '',
    url: '',
    shareUrl: '',
    password: '',
    linkType: 'share',
    status: 'unverified',
    notes: '',
    primary: false,
    requiresLogin: false,
    requiresClient: false,
  };
}
export async function registerRemoteFile(record: LibraryFile) {
  if (!/^[a-f0-9]{64}$/i.test(record.sha256)) throw new Error('请输入真实的 64 位 SHA-256 指纹');
  record.sha256 = record.sha256.toLowerCase();
  if (record.size < 0 || !Number.isSafeInteger(record.size))
    throw new Error('文件大小应为有效字节数');
  await db.transaction('rw', [db.files, db.editions, db.changes], async () => {
    const edition = await db.editions.get(record.editionId);
    if (!edition || edition.bookId !== record.bookId) throw new Error('版本与书籍不一致');
    await db.files.add(record);
    await audit('登记文件', 'file', record.id, undefined, record);
  });
}
export async function trashBook(id: string, restore = false) {
  await db.transaction(
    'rw',
    [db.books, db.editions, db.files, db.locations, db.changes],
    async () => {
      const book = await db.books.get(id);
      if (!book) return;
      const stamp = restore ? undefined : Date.now();
      const oldStamp = book.deletedAt;
      await db.books.put({ ...touch(book), deletedAt: stamp });
      const editions = await db.editions.where('bookId').equals(id).toArray();
      const files = await db.files.where('bookId').equals(id).toArray();
      for (const tableItems of [
        { table: db.editions, items: editions },
        { table: db.files, items: files },
      ])
        for (const item of tableItems.items)
          if (restore ? item.deletedAt === oldStamp : !item.deletedAt)
            await tableItems.table.update(item.id, {
              deletedAt: stamp,
              updatedAt: Date.now(),
            } as any);
      for (const file of files)
        for (const l of await db.locations.where('fileId').equals(file.id).toArray())
          if (restore ? l.deletedAt === oldStamp : !l.deletedAt)
            await db.locations.put({ ...touch(l), deletedAt: stamp });
      await audit(restore ? '恢复书籍' : '移入回收站', 'book', id, book, { deletedAt: stamp });
    },
  );
}
export async function trashLocation(id: string, restore = false) {
  await db.transaction('rw', [db.locations, db.changes], async () => {
    const l = await db.locations.get(id);
    if (!l) return;
    await db.locations.put({ ...touch(l), deletedAt: restore ? undefined : Date.now() });
    await audit(restore ? '恢复资源' : '删除资源', 'location', id, l);
  });
}
export async function purgeBook(id: string) {
  await db.transaction(
    'rw',
    [
      db.books,
      db.editions,
      db.files,
      db.locations,
      db.bindings,
      db.covers,
      db.readingLists,
      db.changes,
    ],
    async () => {
      const b = await db.books.get(id);
      if (!b?.deletedAt) throw new Error('仅可永久删除回收站记录');
      const files = await db.files.where('bookId').equals(id).toArray();
      for (const f of files) {
        const locs = await db.locations.where('fileId').equals(f.id).toArray();
        await db.bindings.bulkDelete(locs.map((l) => l.id));
        await db.locations.bulkDelete(locs.map((l) => l.id));
      }
      await db.files.bulkDelete(files.map((f) => f.id));
      await db.editions.where('bookId').equals(id).delete();
      if (b.coverId) await db.covers.delete(b.coverId);
      await db.books.delete(id);
      await db.readingLists.toCollection().modify((l) => {
        l.bookIds = l.bookIds.filter((x) => x !== id);
      });
      await audit('永久删除书籍记录', 'book', id);
    },
  );
}
export async function batchEdit(ids: string[], patch: Partial<Book>) {
  await db.transaction('rw', [db.books, db.changes], async () => {
    for (const id of ids) {
      const before = await db.books.get(id);
      if (before && !before.deletedAt)
        await db.books.put(touch({ ...before, ...patch, id: before.id }));
    }
    await audit('批量编辑', 'book', ids.join(','), undefined, patch);
  });
}
export function descendants(categories: Category[], id: string): string[] {
  const found = new Set([id]);
  let more = true;
  while (more) {
    more = false;
    for (const c of categories)
      if (c.parentId && found.has(c.parentId) && !found.has(c.id)) {
        found.add(c.id);
        more = true;
      }
  }
  return [...found];
}
export async function saveCategory(category: Category) {
  const all = active(await db.categories.toArray());
  if (!category.name.trim()) throw new Error('请输入分类名');
  if (category.parentId && descendants(all, category.id).includes(category.parentId))
    throw new Error('不能将分类移到自身或子分类中');
  await db.transaction('rw', [db.categories, db.changes], async () => {
    await db.categories.put(touch(category));
    await audit('保存分类', 'category', category.id, undefined, category);
  });
}
export async function removeCategory(id: string, target: string | null, merge = false) {
  const all = await db.categories.toArray();
  const ids = descendants(all, id);
  if (target && ids.includes(target)) throw new Error('目标分类不能是自身或子分类');
  await db.transaction('rw', [db.categories, db.books, db.changes], async () => {
    await db.books.toCollection().modify((b) => {
      if (b.categoryIds.some((x) => ids.includes(x))) {
        b.categoryIds = [
          ...new Set([
            ...b.categoryIds.filter((x) => !ids.includes(x)),
            ...(target ? [target] : []),
          ]),
        ];
        if (b.primaryCategoryId && ids.includes(b.primaryCategoryId))
          b.primaryCategoryId = target || undefined;
        b.updatedAt = Date.now();
        b.revision++;
      }
    });
    for (const categoryId of ids) await db.categories.update(categoryId, { deletedAt: Date.now() });
    await audit(merge ? '合并分类' : '删除分类', 'category', id, undefined, { target, ids });
  });
}
export async function mergeBooks(sourceId: string, targetId: string) {
  if (sourceId === targetId) throw new Error('请选择不同书籍');
  await db.transaction(
    'rw',
    [db.books, db.editions, db.files, db.readingLists, db.changes],
    async () => {
      const s = await db.books.get(sourceId),
        t = await db.books.get(targetId);
      if (!s || !t || s.deletedAt || t.deletedAt) throw new Error('书籍不存在');
      await db.editions.where('bookId').equals(sourceId).modify({ bookId: targetId });
      await db.files.where('bookId').equals(sourceId).modify({ bookId: targetId });
      await db.books.put(
        touch({
          ...t,
          tags: [...new Set([...t.tags, ...s.tags])],
          categoryIds: [...new Set([...t.categoryIds, ...s.categoryIds])],
        }),
      );
      await db.books.put({ ...touch(s), deletedAt: Date.now() });
      await db.readingLists.toCollection().modify((l) => {
        l.bookIds = [...new Set(l.bookIds.map((x) => (x === sourceId ? targetId : x)))];
      });
      await audit('合并书籍', 'book', sourceId, s, { targetId });
    },
  );
}
export async function saveReadingList(list: ReadingList) {
  if (!list.name.trim()) throw new Error('请输入书单名称');
  await db.readingLists.put(touch(JSON.parse(JSON.stringify(list))));
}
export async function saveFileMetadata(file: LibraryFile) {
  const old = await db.files.get(file.id);
  if (!old || old.deletedAt) throw new Error('文件不存在或位于回收站');
  const updated = touch({
    ...old,
    quality: file.quality,
    pages: file.pages,
    scanned: file.scanned,
    hasText: file.hasText,
    hasOutline: file.hasOutline,
    annotated: file.annotated,
  });
  await db.transaction('rw', [db.files, db.changes], async () => {
    await db.files.put(updated);
    await audit('编辑文件信息', 'file', file.id, old, updated);
  });
}
export async function trashFile(id: string, restore = false) {
  await db.transaction('rw', [db.files, db.books, db.locations, db.changes], async () => {
    const f = await db.files.get(id);
    if (!f) return;
    if (restore && (await db.books.get(f.bookId))?.deletedAt) throw new Error('请先恢复所属书籍');
    const stamp = restore ? undefined : Date.now();
    await db.files.put({ ...touch(f), deletedAt: stamp });
    for (const l of await db.locations.where('fileId').equals(id).toArray())
      if (restore ? l.deletedAt === f.deletedAt : !l.deletedAt)
        await db.locations.put({ ...touch(l), deletedAt: stamp });
    await audit(restore ? '恢复文件记录' : '删除文件记录', 'file', id, f, { deletedAt: stamp });
  });
}
export async function purgeFile(id: string) {
  await db.transaction('rw', [db.files, db.locations, db.bindings, db.changes], async () => {
    const f = await db.files.get(id);
    if (!f?.deletedAt) throw new Error('仅可永久删除回收站文件记录');
    const locs = await db.locations.where('fileId').equals(id).toArray();
    await db.bindings.bulkDelete(locs.map((l) => l.id));
    await db.locations.bulkDelete(locs.map((l) => l.id));
    await db.files.delete(id);
    await audit('永久删除文件记录', 'file', id);
  });
}
export async function integrityCheck(): Promise<string[]> {
  const books = new Set((await db.books.toArray()).map((x) => x.id));
  const editions = new Map((await db.editions.toArray()).map((x) => [x.id, x]));
  const files = await db.files.toArray();
  const issues: string[] = [];
  for (const e of editions.values())
    if (!books.has(e.bookId)) issues.push(`版本 ${e.name} 缺少书籍`);
  for (const f of files) {
    if (!books.has(f.bookId) || editions.get(f.editionId)?.bookId !== f.bookId)
      issues.push(`文件 ${f.filename} 的关联无效`);
    if (!/^[a-f0-9]{64}$/.test(f.sha256)) issues.push(`文件 ${f.filename} 指纹无效`);
  }
  const fileIds = new Set(files.map((x) => x.id));
  for (const l of await db.locations.toArray())
    if (!fileIds.has(l.fileId)) issues.push(`资源 ${l.name || l.id} 缺少文件`);
  return issues;
}
