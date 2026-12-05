import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') console.log('CONSOLE', m.type(), m.text());
});
await page.goto('http://127.0.0.1:5173/');
await page.getByRole('heading', { name: '书库总览.' }).waitFor();
await page.screenshot({ path: 'test-results/dashboard-desktop.png', fullPage: true });
await page.getByRole('button', { name: '导入本地书库', exact: true }).click();
console.log(
  'DIALOGS',
  await page.locator('dialog').count(),
  await page
    .locator('dialog')
    .evaluateAll((xs) => xs.map((x) => ({ open: x.open, html: x.outerHTML.slice(0, 300) }))),
);
await page.screenshot({ path: 'test-results/import-desktop.png', fullPage: true });
await page
  .locator('input[type=file][multiple]:not([webkitdirectory])')
  .setInputFiles({
    name: 'check.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('some content'),
  });
await page.waitForTimeout(3000);
console.log('AFTER', await page.locator('body').innerText());
await browser.close();
