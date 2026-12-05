import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import writeExcelFile from 'write-excel-file/node';
import { readSheet } from 'read-excel-file/node';
import { createHash } from 'node:crypto';

test('手动建档、ZIP 封面备份恢复、XLSX 清单往返', async ({ page }) => {
  await page.goto('/#/library');
  await page.getByRole('button', { name: '添加书籍', exact: true }).click();
  await page.getByLabel(/^书名/).fill('没有下载链接的馆藏');
  await page.getByLabel('作者', { exact: true }).fill('作者甲, 作者乙');
  await page.getByLabel('标签', { exact: true }).fill('数字人文, 测试');
  await page.getByLabel('个人备注与阅读笔记').fill('<script>alert(1)</script> 私人笔记');
  await page.getByLabel('封面图片').setInputFiles({
    name: 'cover.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=',
      'base64',
    ),
  });
  await page.getByRole('button', { name: '保存书籍', exact: true }).click();
  await expect(page.locator('.book-card')).toHaveCount(1);
  const xlsxDownload = page.waitForEvent('download');
  await page.getByLabel('导出馆藏格式').selectOption('xlsx');
  const excel = await xlsxDownload;
  const rows = await readSheet(await readFile((await excel.path())!));
  expect(rows[1][1]).toBe('没有下载链接的馆藏');
  await page.getByRole('link', { name: '设置中心', exact: true }).click();
  await page.getByRole('button', { name: '备份与恢复', exact: true }).click();
  const zipDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 ZIP + 封面', exact: true }).click();
  const saved = await zipDownload;
  const buffer = await readFile((await saved.path())!);
  const archive = await JSZip.loadAsync(buffer);
  expect(archive.file('library.json')).toBeTruthy();
  expect(
    Object.keys(archive.files).filter((x) => x.startsWith('covers/') && !x.endsWith('/')),
  ).toHaveLength(1);
  await page.evaluate(async () => {
    const { db } = await import('/src/database/db.ts' as string);
    await db.transaction('rw', [db.books, db.editions, db.covers], async () => {
      await db.books.clear();
      await db.editions.clear();
      await db.covers.clear();
    });
  });
  await page
    .locator('input[type=file][accept=".json,.zip"]')
    .setInputFiles({ name: 'restore.zip', mimeType: 'application/zip', buffer });
  await expect(page.getByText('restore.zip', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '核对并恢复', exact: true }).click();
  await page.getByRole('button', { name: '确认操作', exact: true }).click();
  await expect(page.getByRole('heading', { name: '备份与恢复', exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: '全部书籍' }).first().click();
  await expect(page.locator('.book-card')).toHaveCount(1);
  await expect(page.locator('.book-card img')).toHaveCount(1);
});

test('XLSX 批量链接解析和实际资源匹配', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await page.getByRole('button', { name: '导入本地书库', exact: true }).click();
  await page.locator('input[type=file][multiple]:not([webkitdirectory])').setInputFiles({
    name: 'book.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('An actual book file'),
  });
  await page.getByRole('button', { name: '确认导入 1 个位置' }).click();
  await expect(page.getByText('书库已入藏')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('link', { name: '资源管理', exact: true }).click();
  await page.getByRole('button', { name: '批量登记链接', exact: true }).click();
  const buffer = await writeExcelFile([
    ['filename', 'provider', 'url', 'password'],
    ['book.txt', '测试平台', 'https://example.org/one', '1234'],
    ['book.txt', '备用平台', 'https://example.org/two', ''],
  ]).toBuffer();
  await page.locator('input[type=file][accept=".json,.csv,.xlsx,.txt"]').setInputFiles({
    name: 'links.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer,
  });
  await expect(page.getByRole('heading', { name: '匹配审核' })).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: '确认登记 2 条资源' }).click();
  await expect(page.locator('.virtual-window .resource-row')).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('真实 Worker 大文件分块、暂停继续与取消', async ({ page }) => {
  await page.goto('/');
  const size = 12 * 1024 * 1024 + 17;
  const expected = createHash('sha256').update(Buffer.alloc(size)).digest('hex');
  const result = await page.evaluate(async (size) => {
    const { HashTask } = await import('/src/services/hashing.ts' as string);
    const task = new HashTask();
    const bytes: number[] = [];
    const file = new File([new Uint8Array(size)], 'large.bin');
    task.pause();
    const pending = task.hash(file, (n: number) => bytes.push(n));
    setTimeout(() => task.resume(), 50);
    const hash = await pending;
    task.dispose();
    const cancelled = new HashTask();
    const next = cancelled.hash(file);
    cancelled.cancel();
    let rejected = false;
    try {
      await next;
    } catch {
      rejected = true;
    }
    return { hash, bytes, rejected };
  }, size);
  expect(result.hash).toBe(expected);
  expect(result.bytes).toEqual([4194304, 8388608, 12582912, size]);
  expect(result.rejected).toBe(true);
});
