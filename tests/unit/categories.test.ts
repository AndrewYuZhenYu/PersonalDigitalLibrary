import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../src/database/db';
import { categoryIndex } from '../../src/services/categories';
import {
  batchClassify,
  installStandardCategories,
  removeCategory,
  saveBook,
  saveCategory,
} from '../../src/services/library';
import {
  createBackup,
  importMetadata,
  previewMetadataImport,
  validateBackup,
} from '../../src/services/backup';
import { entity, newBook } from '../../src/utils/core';
import type { Category } from '../../src/models/types';

beforeEach(async () => {
  await db.open();
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) await table.clear();
  });
});

describe('多级知识分类', () => {
  it('检测循环、孤立节点和同级重名，允许不同父分类下同名', () => {
    const root = { ...entity(), name: '文学', parentId: null, color: '', icon: '', order: 0 };
    const other = { ...entity(), name: '历史', parentId: null, color: '', icon: '', order: 1 };
    const a = { ...entity(), name: '小说', parentId: root.id, color: '', icon: '', order: 0 };
    const b = { ...entity(), name: '小说', parentId: other.id, color: '', icon: '', order: 0 };
    expect(categoryIndex([root, other, a, b]).issues).toEqual([]);
    expect(categoryIndex([root, a, { ...a, id: crypto.randomUUID() }]).issues).toContain(
      '同级分类「小说」重复',
    );
    expect(
      categoryIndex([{ ...root, parentId: a.id }, a]).issues.some((x) => x.includes('循环')),
    ).toBe(true);
    expect(
      categoryIndex([{ ...a, parentId: 'missing' }]).issues.some((x) => x.includes('父分类不存在')),
    ).toBe(true);
  });

  it('十一大类模板可重复补充，十二本书保留三级路径并对父分类去重', async () => {
    expect(await installStandardCategories()).toBe(225);
    expect(await installStandardCategories()).toBe(0);
    const categories = await db.categories.toArray();
    expect(
      categoryIndex(categories)
        .children.get(null)
        ?.map((c) => c.name),
    ).toEqual([
      '文学',
      '历史',
      '人文学科',
      '社会科学',
      '自然科学与形式科学',
      '计算机科学与技术',
      '工程与技术',
      '医学与生命健康',
      '农林与食品科学',
      '生活与个人发展',
      '综合性图书',
    ]);
    const samples: Array<[string, string[]]> = [
      ['红楼梦', ['文学', '中国古典文学', '古典小说']],
      ['一九八四', ['文学', '英国文学', '小说']],
      ['鼠疫', ['文学', '法国文学', '小说']],
      ['史记', ['历史', '历史文献与史料', '正史']],
      ['毛泽东传', ['历史', '人物传记', '政治人物']],
      ['理想国', ['人文学科', '哲学', '西方哲学']],
      ['论语', ['人文学科', '哲学', '中国哲学']],
      ['金融学', ['社会科学', '金融学']],
      ['投资学', ['社会科学', '金融学', '投资学']],
      ['离散数学', ['自然科学与形式科学', '数学', '离散数学']],
      ['C++程序设计', ['计算机科学与技术', '程序设计语言', 'C++']],
      ['黄帝内经', ['医学与生命健康', '中医学', '中医经典']],
    ];
    const ids = new Map<string, string>();
    for (const [title, path] of samples) {
      let parent: string | null = null;
      for (const name of path) {
        let category: Category | undefined = (await db.categories.toArray()).find(
          (c) => c.parentId === parent && c.name === name,
        );
        if (!category) {
          category = {
            ...entity(),
            parentId: parent,
            name,
            color: '#587a8b',
            icon: 'Folder',
            order: 0,
          };
          await saveCategory(category);
        }
        parent = category.id;
      }
      ids.set(title, parent!);
      await saveBook({ ...newBook(title), categoryIds: [parent!] });
    }
    const tree = categoryIndex(await db.categories.toArray(), await db.books.toArray());
    for (const [title, path] of samples) expect(tree.path(ids.get(title)!)).toBe(path.join(' / '));
    const literature = [...tree.byId.values()].find((c) => c.name === '文学' && !c.parentId)!;
    expect(tree.count(literature.id)).toBe(3);
    const red = (await db.books.toArray()).find((b) => b.title === '红楼梦')!;
    await batchClassify([red.id], 'add', ids.get('一九八四')!);
    expect(
      categoryIndex(await db.categories.toArray(), await db.books.toArray()).count(literature.id),
    ).toBe(3);
    const foreignNovel = (await db.categories.get(ids.get('一九八四')!))!;
    expect(tree.path(foreignNovel.id)).not.toBe(tree.path(ids.get('鼠疫')!));
    await saveCategory({ ...foreignNovel, name: '英国小说' });
    expect(categoryIndex(await db.categories.toArray()).path(foreignNovel.id)).toContain(
      '英国小说',
    );
    await removeCategory(foreignNovel.id, null);
    expect((await db.books.get(red.id))?.categoryIds).not.toContain(foreignNovel.id);
  });

  it('补全 JSON 只更新选定书目字段，保留阅读记录、文件和链接', async () => {
    const root: Category = {
      ...entity(),
      name: '文学',
      parentId: null,
      color: '#587a8b',
      icon: 'Folder',
      order: 0,
    };
    await saveCategory(root);
    const book = {
      ...newBook('旧书'),
      status: 'reading' as const,
      progress: 42,
      rating: 4,
      favorite: true,
    };
    await saveBook(book);
    const edition = (await db.editions.toArray())[0];
    const file = {
      ...entity(),
      bookId: book.id,
      editionId: edition.id,
      filename: 'old.pdf',
      format: 'PDF',
      size: 100,
      sha256: 'a'.repeat(64),
      mime: 'application/pdf',
      fileModifiedAt: Date.now(),
      importedAt: Date.now(),
      quality: '',
      scanned: false,
      annotated: false,
      status: 'available' as const,
    };
    await db.files.add(file);
    const location = {
      ...entity(),
      fileId: file.id,
      name: '资源',
      type: 'remote' as const,
      provider: 'GitHub',
      relativePath: '',
      remoteFileId: '',
      objectKey: '',
      url: 'https://example.org/old.pdf',
      shareUrl: '',
      password: '',
      linkType: 'direct' as const,
      status: 'available' as const,
      notes: '',
      primary: true,
      requiresLogin: false,
      requiresClient: false,
    };
    await db.locations.add(location);
    const incoming = structuredClone(await createBackup());
    const child: Category = {
      ...entity(),
      name: '中国古典文学',
      parentId: root.id,
      color: '#587a8b',
      icon: 'Folder',
      order: 0,
    };
    incoming.data.categories.push(child);
    incoming.data.books[0].authors = ['新作者'];
    incoming.data.books[0].categoryIds = [child.id];
    incoming.data.books[0].primaryCategoryId = child.id;
    const legacy = structuredClone(incoming);
    delete legacy.data.books[0].primaryCategoryId;
    expect(validateBackup(legacy).data.books[0].primaryCategoryId).toBe(child.id);
    incoming.data.books[0].status = 'finished';
    incoming.data.books[0].progress = 100;
    incoming.data.files[0].sha256 = 'b'.repeat(64);
    incoming.data.locations[0].url = 'https://example.org/new.pdf';
    const preview = await previewMetadataImport(incoming, ['authors', 'categoryIds']);
    expect(preview).toMatchObject({
      addedCategories: 1,
      changedCategories: 1,
      filledAuthors: 1,
      updatedBooks: 1,
    });
    await importMetadata(incoming, ['authors', 'categoryIds']);
    const result = (await db.books.get(book.id))!;
    expect(result).toMatchObject({
      authors: ['新作者'],
      categoryIds: [child.id],
      primaryCategoryId: child.id,
      status: 'reading',
      progress: 42,
      rating: 4,
      favorite: true,
    });
    expect((await db.files.get(file.id))?.sha256).toBe(file.sha256);
    expect((await db.locations.get(location.id))?.url).toBe(location.url);
    expect(await db.snapshots.count()).toBe(1);
    const invalid = structuredClone(incoming);
    invalid.data.books[0].categoryIds = ['missing'];
    expect(() => validateBackup(invalid)).toThrow('分类');
  });

  it('移动分类保留 ID，删除子树后迁移书籍且不留下分类引用', async () => {
    const make = (name: string, parentId: string | null): Category => ({
      ...entity(),
      name,
      parentId,
      color: '#587a8b',
      icon: 'Folder',
      order: 0,
    });
    const literature = make('文学', null);
    const history = make('历史', null);
    const novel = make('小说', literature.id);
    const classic = make('古典小说', novel.id);
    for (const category of [literature, history, novel, classic]) await saveCategory(category);
    const book = { ...newBook('测试书'), categoryIds: [classic.id], primaryCategoryId: classic.id };
    await saveBook(book);
    await saveCategory({ ...novel, parentId: history.id });
    expect(categoryIndex(await db.categories.toArray()).path(classic.id)).toBe(
      '历史 / 小说 / 古典小说',
    );
    expect((await db.books.get(book.id))?.primaryCategoryId).toBe(classic.id);
    await removeCategory(novel.id, literature.id, true);
    expect(await db.categories.get(novel.id)).toMatchObject({
      id: novel.id,
      deletedAt: expect.any(Number),
    });
    expect(await db.categories.get(classic.id)).toMatchObject({ deletedAt: expect.any(Number) });
    expect(await db.books.get(book.id)).toMatchObject({
      id: book.id,
      categoryIds: [literature.id],
      primaryCategoryId: literature.id,
    });
  });
});
