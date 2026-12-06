import { describe, it, expect, beforeEach, vi } from 'vitest';
import { reactive } from 'vue';
import { createSHA256 } from 'hash-wasm';
import { db } from '../../src/database/db';
import { entity, newBook } from '../../src/utils/core';
import {
  saveBook,
  saveCategory,
  removeCategory,
  trashBook,
  batchEdit,
  mergeBooks,
  integrityCheck,
  newLocation,
  saveLocation,
  trashFile,
  saveFileMetadata,
} from '../../src/services/library';
import {
  createBackup,
  restoreBackup,
  validateBackup,
  previewBackup,
} from '../../src/services/backup';
import { compareDevices, exportIndex, importIndex, addDevice } from '../../src/services/devices';
import {
  parseCSV,
  csv,
  parseLinkText,
  matchLinks,
  commitLinks,
} from '../../src/services/resources';
import { statistics } from '../../src/services/statistics';
vi.mock('../../src/services/hashing', () => ({
  HashTask: class {
    async hash(file: File, progress?: (n: number) => void) {
      const h = await createSHA256();
      h.init();
      for (let o = 0; o < file.size; o += 1024) {
        h.update(new Uint8Array(await file.slice(o, o + 1024).arrayBuffer()));
        progress?.(Math.min(file.size, o + 1024));
      }
      return h.digest('hex');
    }
    pause() {}
    resume() {}
    cancel() {}
    dispose() {}
  },
}));
vi.mock('../../src/services/metadata', () => ({
  filenameMetadata: (filename: string) => ({
    title: filename.replace(/\.[^.]+$/, ''),
    source: 'filename',
  }),
  extractMetadata: async (file: File) => ({
    title: file.name.replace(/\.[^.]+$/, ''),
    source: 'filename',
    cover: file.name === '补封面.epub' ? new Blob(['image'], { type: 'image/jpeg' }) : undefined,
  }),
}));
import { Scanner, type ScanOptions } from '../../src/services/scanner';
beforeEach(async () => {
  await db.open();
  await db.transaction('rw', db.tables, async () => {
    for (const t of db.tables) await t.clear();
  });
});
const options = (deviceId = 'device-a'): ScanOptions => ({
  deviceId,
  rootId: 'library',
  force: false,
  foldersAsCategories: true,
  metadata: false,
  ignore: [],
  formats: ['txt', 'pdf', 'epub'],
});
async function scanFiles(
  inputs: Array<{ name: string; content: string; path?: string; modified?: number }>,
  opts = options(),
) {
  const scanner = new Scanner();
  await scanner.scan(
    inputs.map((x) => ({
      file: new File([x.content], x.name, { lastModified: x.modified || 123 }),
      path: x.path || x.name,
    })),
    opts,
    () => {},
  );
  return scanner;
}
describe('馆藏、版本、文件、位置模型', () => {
  it('精确识别异名相同内容、同名冲突；建立多级分类并只登记一个唯一文件', async () => {
    const s = await scanFiles([
      { name: 'one.txt', content: 'same', path: '社会科学/经济学/one.txt' },
      { name: 'renamed.txt', content: 'same' },
      { name: 'one.txt', content: 'different' },
    ]);
    expect(s.progress.duplicates).toBe(1);
    expect(s.drafts[2].conflict).toBe(true);
    await s.commit(options());
    expect(await db.files.count()).toBe(2);
    expect(await db.locations.count()).toBe(3);
    expect(await db.categories.count()).toBe(2);
    expect(await integrityCheck()).toEqual([]);
  });
  it('后续扫描识别同名不同内容且保留历史文件；增量缓存可以强制复核', async () => {
    await (await scanFiles([{ name: 'one.txt', content: 'old' }])).commit(options());
    const second = await scanFiles([{ name: 'one.txt', content: 'new', modified: 456 }]);
    expect(second.drafts[0].conflict).toBe(true);
    await second.commit(options());
    expect(await db.files.count()).toBe(2);
    expect((await db.locations.toArray()).filter((l) => l.status === 'missing')).toHaveLength(1);
    const cached = await scanFiles([{ name: 'one.txt', content: 'new', modified: 456 }]);
    expect(cached.drafts[0].cached).toBe(true);
    const forced = await scanFiles([{ name: 'one.txt', content: 'new', modified: 456 }], {
      ...options(),
      force: true,
    });
    expect(forced.drafts[0].cached).toBe(false);
  });
  it('重新扫描相同电子书时可重新提取已丢失的封面', async () => {
    const input = [{ name: '补封面.epub', content: 'same-book' }];
    const withMetadata = { ...options(), metadata: true };
    await (await scanFiles(input, withMetadata)).commit(withMetadata);
    const book = (await db.books.toArray())[0];
    expect(book.coverId).toBeTruthy();
    await db.covers.delete(book.coverId!);
    const scan = await scanFiles(input, withMetadata);
    expect(scan.drafts[0].existingFileId).toBeTruthy();
    expect(scan.drafts[0].metadata.cover).toBeTruthy();
    await scan.commit(withMetadata);
    expect((await db.covers.get(book.coverId!))?.blob.size).toBe(5);
    expect(await db.files.count()).toBe(1);
  });
  it('不同设备的相同文件保留两份位置，以真实指纹比较设备', async () => {
    await addDevice('A');
    await (
      await scanFiles([
        { name: 'one.txt', content: 'same' },
        { name: 'a.txt', content: 'only-a' },
      ])
    ).commit(options('a'));
    await (
      await scanFiles(
        [
          { name: 'renamed.txt', content: 'same' },
          { name: 'b.txt', content: 'only-b' },
        ],
        options('b'),
      )
    ).commit(options('b'));
    const diff = compareDevices(await db.files.toArray(), await db.locations.toArray(), 'a', 'b');
    expect(diff.shared).toHaveLength(1);
    expect(diff.renamed).toHaveLength(1);
    expect(diff.onlyLeft).toHaveLength(1);
    expect(diff.onlyRight).toHaveLength(1);
  });
  it('用户可以将不同文件关联到同一本书的不同版本', async () => {
    const book = newBook('经济学原理');
    await saveBook(book, '第七版');
    const s = await scanFiles([{ name: 'eighth.txt', content: 'edition-8' }]);
    s.drafts[0].bookId = book.id;
    s.drafts[0].editionName = '第八版';
    await s.commit(options());
    expect(await db.books.count()).toBe(1);
    expect(await db.editions.count()).toBe(2);
  });
  it('取消扫描不提交、不标记缺失；空文件使用真实 SHA-256', async () => {
    const s = await scanFiles([{ name: 'empty.txt', content: '' }]);
    expect(s.drafts[0].sha256).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    s.cancel();
    await expect(s.commit(options())).rejects.toThrow('取消');
    expect(await db.books.count()).toBe(0);
  });
  it('批量修改、软删除与恢复保持关联，单独删除的资源不会意外复活', async () => {
    await (await scanFiles([{ name: 'book.txt', content: 'book' }])).commit(options());
    const b = (await db.books.toArray())[0];
    const f = (await db.files.toArray())[0];
    const l = { ...newLocation(f.id), url: 'https://example.org/book', deletedAt: 10 };
    await db.locations.add(l);
    await batchEdit([b.id], { tags: ['阅读'], favorite: true });
    await trashBook(b.id);
    expect((await db.files.get(f.id))?.deletedAt).toBeTruthy();
    await trashBook(b.id, true);
    expect((await db.books.get(b.id))?.favorite).toBe(true);
    expect((await db.files.get(f.id))?.deletedAt).toBeUndefined();
    expect((await db.locations.get(l.id))?.deletedAt).toBe(10);
  });
  it('移动分类防循环；合并分类不会删除书籍', async () => {
    const a = { ...entity(), name: 'A', parentId: null, color: '#000', icon: 'Folder', order: 0 };
    const b = { ...entity(), name: 'B', parentId: a.id, color: '#000', icon: 'Folder', order: 0 };
    await saveCategory(a);
    await saveCategory(b);
    await expect(saveCategory({ ...a, parentId: b.id })).rejects.toThrow('子分类');
    const book = { ...newBook('书'), categoryIds: [b.id] };
    await saveBook(book);
    await removeCategory(a.id, null);
    expect((await db.books.get(book.id))?.categoryIds).toEqual([]);
    expect((await db.books.get(book.id))?.deletedAt).toBeUndefined();
  });
  it('合并书籍完整保留各版本及文件', async () => {
    await (
      await scanFiles([
        { name: 'a.txt', content: 'a' },
        { name: 'b.txt', content: 'b' },
      ])
    ).commit(options());
    const books = await db.books.toArray();
    await mergeBooks(books[0].id, books[1].id);
    expect(await db.editions.where('bookId').equals(books[1].id).toArray()).toHaveLength(2);
    expect(await db.files.count()).toBe(2);
    expect(await integrityCheck()).toEqual([]);
  });
});
describe('备份、设备索引、资源导入与安全', () => {
  it('支持界面传入响应式备份、快照封面与设备索引', async () => {
    const d = await addDevice('此设备');
    await (await scanFiles([{ name: 'a.txt', content: 'a' }], options(d.id))).commit(options(d.id));
    const backup = reactive(await createBackup());
    await restoreBackup(backup, 'merge');
    await importIndex(reactive(await exportIndex(d.id)));
    expect(await db.files.count()).toBe(1);
    expect(await integrityCheck()).toEqual([]);
  });
  it('文件质量编辑和单独软删除恢复不影响书籍或此前删除的资源', async () => {
    await (await scanFiles([{ name: 'a.txt', content: 'a' }])).commit(options());
    const file = (await db.files.toArray())[0];
    await saveFileMetadata({ ...file, scanned: true, quality: '清晰扫描', pages: 100 });
    await trashFile(file.id);
    expect((await db.books.get(file.bookId))?.deletedAt).toBeUndefined();
    expect((await db.locations.toArray())[0].deletedAt).toBeTruthy();
    await trashFile(file.id, true);
    expect((await db.files.get(file.id))?.quality).toBe('清晰扫描');
    expect((await db.locations.toArray())[0].deletedAt).toBeUndefined();
  });
  it('导出→清空→完整恢复；覆盖前快照；合并冲突保留本地', async () => {
    await (await scanFiles([{ name: 'a.txt', content: 'a' }])).commit(options());
    const backup = await createBackup();
    const book = backup.data.books[0];
    await batchEdit([book.id], { title: '本地新版' });
    const p = await previewBackup(backup, 'merge');
    expect(p.find((x) => x.table === 'books')?.conflicts).toBe(1);
    await restoreBackup(backup, 'merge');
    expect((await db.books.get(book.id))?.title).toBe('本地新版');
    await db.books.clear();
    await db.editions.clear();
    await db.files.clear();
    await db.locations.clear();
    await restoreBackup(backup, 'replace');
    expect(JSON.parse(JSON.stringify(await createBackup()))).toMatchObject({
      data: JSON.parse(JSON.stringify(backup.data)),
    });
    expect(await db.snapshots.count()).toBe(2);
    expect(await integrityCheck()).toEqual([]);
  });
  it('备份不外传 Firebase 账号绑定和游标，恢复时保留本机同步状态', async () => {
    await db.settings.bulkPut([
      { key: 'preferences', value: { theme: 'dark' } },
      { key: 'firebaseBoundAccount', value: 'project:local-user' },
      {
        key: 'firebaseCheckpoint:project:local-user',
        value: { cursorMs: 123, hashes: { a: 'b' } },
      },
    ]);
    const backup = await createBackup();
    expect(backup.data.settings.map((row) => row.key)).toEqual(['preferences']);
    backup.data.settings.push({ key: 'firebaseBoundAccount', value: 'foreign-user' });
    await restoreBackup(backup, 'replace');
    expect((await db.settings.get('firebaseBoundAccount'))?.value).toBe('project:local-user');
    expect((await db.settings.get('firebaseCheckpoint:project:local-user'))?.value).toEqual({
      cursorMs: 123,
      hashes: { a: 'b' },
    });
    expect((await db.settings.get('preferences'))?.value).toEqual({ theme: 'dark' });
  });
  it('拒绝损坏关联、重复指纹及危险协议；事务不会半途写入', async () => {
    await (await scanFiles([{ name: 'a.txt', content: 'a' }])).commit(options());
    const backup = await createBackup();
    const corrupt = structuredClone(backup);
    corrupt.data.files[0].editionId = 'missing';
    expect(() => validateBackup(corrupt)).toThrow('关联');
    await expect(restoreBackup(corrupt, 'replace')).rejects.toThrow();
    expect(await db.books.count()).toBe(1);
    const f = (await db.files.toArray())[0];
    await expect(
      saveLocation({ ...newLocation(f.id), url: 'javascript:alert(1)' }),
    ).rejects.toThrow('HTTP');
    expect(await db.locations.count()).toBe(1);
  });
  it('设备索引重新导入按 SHA 合并，不覆盖已有书籍且不需要文件本体', async () => {
    const d = await addDevice('A');
    await (await scanFiles([{ name: 'a.txt', content: 'a' }], options(d.id))).commit(options(d.id));
    const index = await exportIndex(d.id);
    index.books[0].title = '外部修改';
    await importIndex(index);
    expect(await db.files.count()).toBe(1);
    expect(await db.locations.count()).toBe(1);
    expect((await db.books.toArray())[0].title).toBe('a');
    expect(await integrityCheck()).toEqual([]);
  });
  it('批量链接预览精确匹配，同名多候选需人工选择；多资源不覆盖', async () => {
    await (await scanFiles([{ name: 'a.txt', content: 'a' }])).commit(options());
    const rows = parseLinkText(
      'filename,provider,url,password\r\na.txt,NAS,https://example.org/a,1234\r\na.txt,Backup,https://example.org/b,',
    );
    const matches = await matchLinks(rows);
    expect(matches.every((x) => x.fileId)).toBe(true);
    await commitLinks(matches);
    expect((await db.locations.toArray()).filter((l) => l.type === 'remote')).toHaveLength(2);
    const repeated = await matchLinks(rows);
    expect(repeated.every((x) => x.duplicate)).toBe(true);
  });
  it('CSV 正确处理引号、换行和 BOM，并防止导出公式注入', () => {
    expect(parseCSV('\uFEFFname,url\r\n"A, B","hello\nworld"')).toEqual([
      ['name', 'url'],
      ['A, B', 'hello\nworld'],
    ]);
    expect(csv([['=HYPERLINK("x")']])).toContain("'=HYPERLINK");
    expect(() => parseCSV('a,"b')).toThrow('未闭合');
  });
  it('统计区分书籍、版本、文件和副本，覆盖 11 个大小区间', async () => {
    await (
      await scanFiles([
        { name: 'a.txt', content: 'a' },
        { name: 'b.txt', content: 'a' },
      ])
    ).commit(options());
    const s = statistics(
      await db.books.toArray(),
      await db.editions.toArray(),
      await db.files.toArray(),
      await db.locations.toArray(),
      await db.categories.toArray(),
      [],
    );
    expect(s.books).toBe(1);
    expect(s.editions).toBe(1);
    expect(s.files).toBe(1);
    expect(s.copies).toBe(2);
    expect(s.uniqueBytes).toBe(1);
    expect(s.actualBytes).toBe(2);
    expect(s.unlinked).toBe(1);
    expect(s.bins).toHaveLength(11);
  });
});
