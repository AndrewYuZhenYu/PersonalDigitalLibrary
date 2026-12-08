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
import { active, entity, touch, safeUrl, deviceId } from '../utils/core';
import { categoryIndex, validateBookCategories } from './categories';
import { standardCategoryTemplate } from '../models/category-template';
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
  await db.transaction('rw', [db.books, db.editions, db.categories, db.changes], async () => {
    Object.assign(copy, validateBookCategories(copy, await db.categories.toArray()));
    const before = await db.books.get(book.id);
    const saved = before ? touch({ ...copy, deviceId: deviceId() }) : copy;
    await db.books.put(saved);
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
    await audit(before ? '编辑书籍' : '添加书籍', 'book', book.id, before, saved);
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
  await db.transaction('rw', [db.books, db.categories, db.changes], async () => {
    const categories = await db.categories.toArray();
    for (const id of ids) {
      const before = await db.books.get(id);
      if (before && !before.deletedAt) {
        const next = { ...before, ...patch, id: before.id };
        if (patch.categoryIds && !Object.hasOwn(patch, 'primaryCategoryId'))
          next.primaryCategoryId = undefined;
        Object.assign(next, validateBookCategories(next, categories));
        await db.books.put(touch({ ...next, deviceId: deviceId() }));
      }
    }
    await audit('批量编辑', 'book', ids.join(','), undefined, patch);
  });
}
export type BatchCategoryMode = 'primary' | 'replace' | 'add' | 'remove' | 'clear' | 'repair';
export async function batchClassify(ids: string[], mode: BatchCategoryMode, categoryId = '') {
  return db.transaction('rw', [db.books, db.categories, db.changes], async () => {
    const categories = await db.categories.toArray();
    if (!['clear', 'repair'].includes(mode) && !categoryIndex(categories).byId.has(categoryId))
      throw new Error('请选择有效分类');
    let updated = 0;
    let skipped = 0;
    for (const id of ids) {
      const before = await db.books.get(id);
      if (!before || before.deletedAt) continue;
      const next = { ...before, categoryIds: [...before.categoryIds] };
      if (mode === 'primary') {
        next.categoryIds = [...new Set([...next.categoryIds, categoryId])];
        next.primaryCategoryId = categoryId;
      } else if (mode === 'replace') {
        next.categoryIds = [categoryId];
        next.primaryCategoryId = categoryId;
      } else if (mode === 'add') {
        if (!next.primaryCategoryId) {
          skipped++;
          continue;
        }
        next.categoryIds = [...new Set([...next.categoryIds, categoryId])];
      } else if (mode === 'remove') {
        if (next.primaryCategoryId === categoryId) {
          skipped++;
          continue;
        }
        next.categoryIds = next.categoryIds.filter((x) => x !== categoryId);
      } else if (mode === 'clear') {
        next.categoryIds = [];
        next.primaryCategoryId = undefined;
      } else if (mode === 'repair') {
        if (next.primaryCategoryId || next.categoryIds.length !== 1) {
          skipped++;
          continue;
        }
        next.primaryCategoryId = next.categoryIds[0];
      }
      Object.assign(next, validateBookCategories(next, categories));
      if (
        JSON.stringify([next.categoryIds, next.primaryCategoryId]) ===
        JSON.stringify([before.categoryIds, before.primaryCategoryId])
      )
        continue;
      await db.books.put(touch({ ...next, deviceId: deviceId() }));
      updated++;
    }
    await audit('批量分类', 'book', ids.join(','), undefined, {
      mode,
      categoryId,
      updated,
      skipped,
    });
    return { updated, skipped };
  });
}
export function descendants(categories: Category[], id: string): string[] {
  return categoryIndex(categories).descendants(id);
}
export async function saveCategory(category: Category) {
  const all = active(await db.categories.toArray());
  if (!category.name.trim()) throw new Error('请输入分类名');
  if (category.parentId && !all.some((c) => c.id === category.parentId))
    throw new Error('父分类不存在');
  if (
    all.some(
      (c) =>
        c.id !== category.id &&
        c.parentId === category.parentId &&
        c.name.trim() === category.name.trim(),
    )
  )
    throw new Error('同级分类名称已存在');
  if (category.parentId && descendants(all, category.id).includes(category.parentId))
    throw new Error('不能将分类移到自身或子分类中');
  await db.transaction('rw', [db.categories, db.changes], async () => {
    const before = await db.categories.get(category.id);
    const saved = before ? touch({ ...category, deviceId: deviceId() }) : category;
    await db.categories.put(saved);
    await audit('保存分类', 'category', category.id, before, saved);
  });
}
export async function installStandardCategories() {
  return db.transaction('rw', [db.categories, db.changes], async () => {
    const all = active(await db.categories.toArray());
    let added = 0;
    for (const [order, group] of standardCategoryTemplate.entries()) {
      let root = all.find((c) => c.parentId === null && c.name === group.name);
      if (!root) {
        root = {
          ...entity(),
          name: group.name,
          parentId: null,
          color: '#587a8b',
          icon: 'Folder',
          order,
        };
        await db.categories.add(root);
        await audit('新增标准分类', 'category', root.id, undefined, root);
        all.push(root);
        added++;
      }
      for (const [childOrder, name] of group.children.entries()) {
        if (all.some((c) => c.parentId === root.id && c.name === name)) continue;
        const child: Category = {
          ...entity(),
          name,
          parentId: root.id,
          color: root.color,
          icon: 'Folder',
          order: childOrder,
        };
        await db.categories.add(child);
        await audit('新增标准分类', 'category', child.id, undefined, child);
        all.push(child);
        added++;
      }
    }
    return added;
  });
}
export async function removeCategory(id: string, target: string | null, merge = false) {
  const all = await db.categories.toArray();
  const ids = descendants(all, id);
  if (!ids.length) throw new Error('分类不存在');
  if (target && ids.includes(target)) throw new Error('目标分类不能是自身或子分类');
  if (target && !all.some((c) => c.id === target && !c.deletedAt))
    throw new Error('目标分类不存在');
  await db.transaction('rw', [db.categories, db.books, db.changes], async () => {
    const removed = new Set(ids);
    for (const b of await db.books.toArray()) {
      if (
        b.categoryIds.some((x) => removed.has(x)) ||
        (b.primaryCategoryId && removed.has(b.primaryCategoryId))
      ) {
        const categoryIds = [
          ...new Set([
            ...b.categoryIds.filter((x) => !removed.has(x)),
            ...(target ? [target] : []),
          ]),
        ];
        const primaryCategoryId =
          b.primaryCategoryId && removed.has(b.primaryCategoryId)
            ? target || (categoryIds.length === 1 ? categoryIds[0] : undefined)
            : b.primaryCategoryId || (categoryIds.length === 1 ? categoryIds[0] : undefined);
        const updated = touch({ ...b, categoryIds, primaryCategoryId, deviceId: deviceId() });
        await db.books.put(updated);
        await audit('分类迁移', 'book', b.id, b, updated);
      }
    }
    for (const categoryId of ids) {
      const category = await db.categories.get(categoryId);
      if (category)
        await db.categories.put({
          ...touch(category),
          deviceId: deviceId(),
          deletedAt: Date.now(),
        });
    }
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
      const combinedCategories = [...new Set([...t.categoryIds, ...s.categoryIds])];
      await db.books.put(
        touch({
          ...t,
          deviceId: deviceId(),
          tags: [...new Set([...t.tags, ...s.tags])],
          categoryIds: combinedCategories,
          primaryCategoryId:
            [t.primaryCategoryId, s.primaryCategoryId].find(
              (id) => id && combinedCategories.includes(id),
            ) || (combinedCategories.length === 1 ? combinedCategories[0] : undefined),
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
