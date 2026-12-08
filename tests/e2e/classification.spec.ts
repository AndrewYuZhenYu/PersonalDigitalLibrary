import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

test('多级主分类和辅助分类可编辑、筛选并在刷新后保留', async ({ page }) => {
  await page.goto('/#/library');
  const ids = await page.evaluate(async () => {
    const { db } = await import('/src/database/db.ts' as string);
    const { entity } = await import('/src/utils/core.ts' as string);
    const names = ['文学', '中国古典文学', '古典小说', '明清小说'];
    let parent: string | null = null;
    const main: string[] = [];
    const categories = names.map((name, order) => {
      const category = {
        ...entity(),
        name,
        parentId: parent,
        color: '#587a8b',
        icon: 'Folder',
        order,
      };
      parent = category.id;
      main.push(category.id);
      return category;
    });
    const history = {
      ...entity(),
      name: '历史',
      parentId: null,
      color: '#587a8b',
      icon: 'Folder',
      order: 1,
    };
    const biography = {
      ...entity(),
      name: '人物传记',
      parentId: history.id,
      color: '#587a8b',
      icon: 'Folder',
      order: 0,
    };
    await db.categories.bulkAdd([...categories, history, biography]);
    return { main, history: history.id, biography: biography.id };
  });

  await page.getByRole('button', { name: '添加书籍', exact: true }).click();
  await page.getByLabel(/^书名/).fill('红楼梦');
  for (const [depth, id] of ids.main.entries())
    await page.getByLabel(`主分类第 ${depth + 1} 级`).selectOption(id);
  await expect(
    page.getByText('文学 / 中国古典文学 / 古典小说 / 明清小说', { exact: true }),
  ).toBeVisible();
  await page.getByLabel('搜索辅助分类').fill('人物传记');
  await page.getByLabel('选择辅助分类').selectOption(ids.biography);
  await page.getByRole('button', { name: '添加', exact: true }).click();
  await page.getByRole('button', { name: '保存书籍', exact: true }).click();
  await expect(page.locator('.book-card')).toHaveCount(1);

  await page.getByRole('button', { name: '红楼梦', exact: true }).click();
  await expect(
    page.getByText('主：文学 / 中国古典文学 / 古典小说 / 明清小说', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('辅：历史 / 人物传记', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '编辑书籍', exact: true }).click();
  await expect(page.getByLabel('主分类第 4 级')).toHaveValue(ids.main[3]);
  await page.getByLabel('主分类第 1 级').selectOption(ids.history);
  await expect(page.getByLabel('主分类第 3 级')).toHaveCount(0);
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('button', { name: '筛选', exact: true }).click();
  await page.getByLabel('按分类筛选').selectOption(ids.main[0]);
  await expect(page.locator('.book-card')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('.book-card')).toHaveCount(1);
});

test('专项导入补全作者和分类而保留阅读进度', async ({ page }) => {
  await page.goto('/#/library');
  const id = await page.evaluate(async () => {
    const { db } = await import('/src/database/db.ts' as string);
    const { newBook } = await import('/src/utils/core.ts' as string);
    const book = { ...newBook('待整理书籍'), status: 'reading', progress: 35 };
    await db.books.add(book);
    return book.id;
  });
  await page.getByRole('link', { name: '设置中心', exact: true }).click();
  await page.getByRole('button', { name: '备份与恢复', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 JSON', exact: true }).click();
  const backup = JSON.parse(await readFile((await (await download).path())!, 'utf8'));
  const parent = {
    id: randomUUID(),
    createdAt: Date.now(),
    updatedAt: Date.now(),
    revision: 1,
    deviceId: 'test',
    schemaVersion: 1,
    name: '文学',
    parentId: null,
    color: '#587a8b',
    icon: 'Folder',
    order: 0,
  };
  const child = { ...parent, id: randomUUID(), name: '中国古典文学', parentId: parent.id };
  backup.data.categories.push(parent, child);
  const incoming = backup.data.books.find((b: { id: string }) => b.id === id);
  incoming.authors = ['补全作者'];
  incoming.categoryIds = [child.id];
  incoming.primaryCategoryId = child.id;
  incoming.status = 'finished';
  incoming.progress = 100;
  await page.locator('input[type=file][accept=".json,.zip"]').setInputFiles({
    name: '分类补全.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await page.getByLabel('导入方式').selectOption('metadata');
  await expect(page.getByText(/新增分类 2/)).toBeVisible();
  await page.getByRole('button', { name: '核对并恢复', exact: true }).click();
  await page.getByRole('button', { name: '确认操作', exact: true }).click();
  await expect(page.getByRole('heading', { name: '备份与恢复' })).toHaveCount(0);
  const result = await page.evaluate(async (bookId) => {
    const { db } = await import('/src/database/db.ts' as string);
    return db.books.get(bookId);
  }, id);
  expect(result).toMatchObject({
    authors: ['补全作者'],
    categoryIds: [child.id],
    primaryCategoryId: child.id,
    status: 'reading',
    progress: 35,
  });
});
