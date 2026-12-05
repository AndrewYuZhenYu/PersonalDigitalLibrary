import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
function pdf() {
  const parts = ['%PDF-1.4\n'];
  const offsets = [0];
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length 43 >>\nstream\nBT /F1 20 Tf 40 300 Td (Hello Library) Tj ET\nendstream',
    '<< /Title (A Real PDF) /Author (Library Author) >>',
  ];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(parts.join('')));
    parts.push(`${i + 1} 0 obj\n${objects[i]}\nendobj\n`);
  }
  const xref = Buffer.byteLength(parts.join(''));
  parts.push(
    `xref\n0 7\n0000000000 65535 f \n${offsets
      .slice(1)
      .map((x) => String(x).padStart(10, '0') + ' 00000 n \n')
      .join('')}trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF`,
  );
  return Buffer.from(parts.join(''));
}
async function epub() {
  const z = new JSZip();
  z.file('mimetype', 'application/epub+zip');
  z.file(
    'META-INF/container.xml',
    '<container><rootfiles><rootfile full-path="OPS/package.opf"/></rootfiles></container>',
  );
  z.file(
    'OPS/package.opf',
    '<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>EPUB 元数据测试</dc:title><dc:creator>测试作者</dc:creator><dc:publisher>测试出版社</dc:publisher><dc:language>zh</dc:language><dc:identifier>9781234567897</dc:identifier></metadata><manifest><item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="chapter"/></spine></package>',
  );
  z.file('OPS/chapter.xhtml', '<html><body><p>Test</p></body></html>');
  return z.generateAsync({ type: 'nodebuffer' });
}
test('真实 PDF / EPUB 导入、指纹去重、链接、刷新持久化与回收站恢复', async ({ page }) => {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '书库总览.' })).toBeVisible();
  await page.getByRole('button', { name: '导入本地书库', exact: true }).click();
  const file = pdf();
  await page.locator('input[type=file][multiple]:not([webkitdirectory])').setInputFiles([
    { name: 'original.pdf', mimeType: 'application/pdf', buffer: file },
    { name: 'renamed.pdf', mimeType: 'application/pdf', buffer: file },
    {
      name: 'original.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.concat([file, Buffer.from('\n% changed')]),
    },
    { name: 'sample.epub', mimeType: 'application/epub+zip', buffer: await epub() },
  ]);
  await expect(page.getByText('扫描完成，请审核')).toBeVisible({ timeout: 60000 });
  await expect(
    page.locator('input[aria-label="审核书名"]').filter({ visible: true }).first(),
  ).toHaveValue('A Real PDF');
  await expect(page.locator('input[aria-label="审核书名"]').last()).toHaveValue('EPUB 元数据测试');
  await page.getByRole('button', { name: '确认导入 4 个位置' }).click();
  await expect(page.getByText('书库已入藏')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('link', { name: '全部书籍' }).first().click();
  await expect(page.locator('.book-card')).toHaveCount(3);
  await page.getByRole('button', { name: 'EPUB 元数据测试', exact: true }).click();
  await expect(page.getByText('测试作者', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: '版本与文件', exact: true }).click();
  await page.getByRole('button', { name: '登记资源', exact: true }).click();
  await page.getByLabel('下载网址').fill('https://example.org/book.epub');
  await page.getByRole('button', { name: '保存资源', exact: true }).click();
  await expect(page.getByText('https://example.org/book.epub', { exact: true })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click();
  await page.reload();
  await expect(page.locator('.book-card')).toHaveCount(3);
  await page.getByRole('button', { name: 'EPUB 元数据测试', exact: true }).click();
  await page.getByRole('button', { name: '移入回收站', exact: true }).click();
  await page.getByRole('button', { name: '确认操作', exact: true }).click();
  await expect(page.locator('.book-card')).toHaveCount(2);
  await page.getByRole('link', { name: '回收站', exact: true }).click();
  await page.getByRole('button', { name: '恢复', exact: true }).click();
  await page.getByRole('link', { name: '全部书籍' }).first().click();
  await expect(page.locator('.book-card')).toHaveCount(3);
  expect(errors).toEqual([]);
});
test('手机布局、深色模式和搜索安全', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '书库总览.' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: '打开导航' }).click();
  await page.getByRole('link', { name: '设置中心', exact: true }).click();
  await page.getByLabel('主题', { exact: true }).selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByLabel('全局搜索').fill('<img src=x onerror=alert(1)>');
  await expect(page.getByRole('heading', { name: /搜索结果/ })).toBeVisible();
  await expect(page.getByText('没有找到相关馆藏')).toBeVisible({ timeout: 20000 });
  expect(await page.locator('.page img').count()).toBe(0);
});
test('50,000 条隔离测试记录：受限 DOM 与后台搜索', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('/');
  const seedMs = await page.evaluate(async () => {
    const { db } = await import('/src/database/db.ts' as string);
    const start = performance.now();
    const stamp = Date.now();
    const books = Array.from({ length: 50000 }, (_, i) => ({
      id: crypto.randomUUID(),
      title: `性能测试书籍 ${i}`,
      authors: [`作者 ${i % 100}`],
      englishTitle: '',
      originalTitle: '',
      subtitle: '',
      translators: [],
      editors: [],
      publisher: '',
      publishedAt: '',
      isbn10: '',
      isbn13: '',
      language: 'zh',
      categoryIds: [],
      tags: ['测试'],
      description: '仅测试上下文数据',
      notes: '',
      status: 'unread',
      progress: 0,
      currentPage: 0,
      rating: 0,
      favorite: false,
      createdAt: stamp,
      updatedAt: stamp,
      revision: 1,
      deviceId: 'test',
      schemaVersion: 1,
    }));
    await db.books.bulkPut(books);
    return performance.now() - start;
  });
  await page.getByRole('link', { name: '全部书籍' }).first().click();
  await expect(page.locator('.heading-count')).toHaveText('50,000', { timeout: 30000 });
  expect(await page.locator('.book-card').count()).toBeLessThan(100);
  const start = Date.now();
  await page.getByLabel('全局搜索').fill('性能测试书籍 49999');
  await expect(page.getByRole('button', { name: '性能测试书籍 49999', exact: true })).toBeVisible({
    timeout: 60000,
  });
  const searchMs = Date.now() - start;
  console.log(
    JSON.stringify({
      records: 50000,
      seedMs,
      searchMs,
      renderedCards: await page.locator('.book-card').count(),
    }),
  );
  await page.screenshot({ path: 'test-results/performance-50000.png', fullPage: true });
});
