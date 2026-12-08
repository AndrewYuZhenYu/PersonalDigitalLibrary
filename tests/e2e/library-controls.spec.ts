import { test, expect } from '@playwright/test';

test('分类与标签筛选、连续字体调节和云端资源优先显示', async ({ page }) => {
  await page.goto('/#/library');
  expect(await page.getByText('我的私人图书馆', { exact: true }).count()).toBe(0);

  const ids = await page.evaluate(async () => {
    const { db } = await import('/src/database/db.ts' as string);
    const { entity, newBook } = await import('/src/utils/core.ts' as string);
    const parent = {
      ...entity(),
      name: '测试学科',
      parentId: null,
      color: '#587a8b',
      icon: 'Folder',
      order: 0,
    };
    const child = {
      ...entity(),
      name: '测试子类',
      parentId: parent.id,
      color: '#587a8b',
      icon: 'Folder',
      order: 0,
    };
    const book = {
      ...newBook('已分类测试书籍'),
      categoryIds: [child.id],
      primaryCategoryId: child.id,
      tags: ['精选'],
    };
    const unclassified = newBook('未分类测试书籍');
    const edition = {
      ...entity(),
      bookId: book.id,
      name: '默认版本',
      language: '',
      publisher: '',
      isbn: '',
      translators: [],
      publishedAt: '',
    };
    const file = {
      ...entity(),
      bookId: book.id,
      editionId: edition.id,
      filename: 'book.pdf',
      format: 'PDF',
      size: 100,
      sha256: 'a'.repeat(64),
      mime: 'application/pdf',
      fileModifiedAt: Date.now(),
      importedAt: Date.now(),
      quality: '',
      scanned: false,
      annotated: false,
      status: 'available',
    };
    const baseLocation = {
      ...entity(),
      fileId: file.id,
      name: '本地测试',
      type: 'local',
      provider: '本地文件',
      relativePath: 'book.pdf',
      remoteFileId: '',
      objectKey: '',
      url: '',
      shareUrl: '',
      password: '',
      linkType: 'direct',
      status: 'available',
      notes: '',
      primary: false,
      requiresLogin: false,
      requiresClient: false,
    };
    const remoteLocation = {
      ...baseLocation,
      ...entity(),
      name: 'book.pdf',
      type: 'remote',
      provider: 'GitHub',
      relativePath: '',
      url: 'https://example.org/book.pdf',
      linkType: 'share',
    };
    const anotherRemoteLocation = {
      ...remoteLocation,
      ...entity(),
      provider: 'OneDrive',
      url: 'https://example.org/backup.pdf',
    };
    await db.transaction(
      'rw',
      [db.categories, db.books, db.editions, db.files, db.locations],
      async () => {
        await db.categories.bulkAdd([parent, child]);
        await db.books.bulkAdd([book, unclassified]);
        await db.editions.add(edition);
        await db.files.add(file);
        await db.locations.bulkAdd([baseLocation, remoteLocation, anotherRemoteLocation]);
      },
    );
    return { parent: parent.id, child: child.id };
  });

  await expect(page.locator('.book-card')).toHaveCount(2);
  await page.getByRole('button', { name: '筛选', exact: true }).click();
  await page.getByLabel('按分类筛选').selectOption(ids.parent);
  await expect(page.locator('.book-card')).toHaveCount(1);
  await page.getByLabel('按分类筛选').selectOption(ids.child);
  await expect(page.locator('.book-card')).toHaveCount(1);
  await page.getByLabel('按标签筛选').selectOption('精选');
  await expect(page.locator('.book-card')).toHaveCount(1);
  await page.getByLabel('按分类筛选').selectOption('__uncategorized__');
  await expect(page.locator('.book-card')).toHaveCount(0);
  await page.getByLabel('按标签筛选').selectOption('__untagged__');
  await expect(page.locator('.book-card')).toHaveCount(1);
  await page.getByLabel('按分类筛选').selectOption('');
  await page.getByLabel('按标签筛选').selectOption('');

  await page.getByRole('button', { name: '已分类测试书籍', exact: true }).click();
  await page.getByRole('button', { name: '版本与文件', exact: true }).click();
  const rows = page.locator('.resource-row');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0).locator('.resource-provider')).toBeVisible();
  await expect(rows.nth(1).locator('.resource-provider')).toBeVisible();
  expect((await rows.locator('.resource-provider').allTextContents()).sort()).toEqual([
    'GitHub',
    'OneDrive',
  ]);
  await expect(rows.filter({ hasText: 'GitHub book.pdf' }).locator('strong')).toContainText(
    'GitHub book.pdf',
  );
  await expect(rows.filter({ hasText: 'OneDrive book.pdf' }).locator('strong')).toContainText(
    'OneDrive book.pdf',
  );
  await expect(rows.last()).toContainText('本地测试');
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click();

  await page.getByRole('link', { name: '设置中心', exact: true }).click();
  await page.getByLabel('字体大小').evaluate((input: HTMLInputElement) => {
    input.value = '17.4';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(page.locator('html')).toHaveCSS('font-size', '17.4px');
  await expect(page.getByText('17.4 px', { exact: true })).toBeVisible();
});
