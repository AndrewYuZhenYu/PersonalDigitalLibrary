import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
const browser = await chromium.launch({
  channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge',
  headless: true,
});
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
page.setDefaultTimeout(20000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') console.log('BROWSER', m.text());
});
const root = process.env.PRODUCTION_URL || 'http://127.0.0.1:4173/test-library/';
await page.goto(root);
await page.getByRole('heading', { name: '书库总览.' }).waitFor();
await page.evaluate(() =>
  Promise.race([
    navigator.serviceWorker.ready,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Service Worker 未在 20 秒内就绪')), 20000),
    ),
  ]),
);
await page.reload();
await page.getByRole('heading', { name: '书库总览.' }).waitFor();
await page.screenshot({ path: 'test-results/dashboard-desktop.png', fullPage: true });
await page.getByRole('link', { name: '全部书籍' }).first().click();
// RouterLink completes navigation asynchronously; wait before refreshing the deep link.
await page.getByRole('heading', { name: /全部书籍/ }).waitFor();
await page.reload();
try {
  await page.getByRole('heading', { name: /全部书籍/ }).waitFor();
} catch (error) {
  console.log('REFRESH-URL', page.url());
  console.log('REFRESH-BODY', await page.locator('body').innerText());
  console.log('ERRORS', errors);
  await page.screenshot({ path: 'test-results/refresh-error.png', fullPage: true });
  throw error;
}
console.log(
  'OFFLINE-START',
  await page.evaluate(async () => ({
    controlled: !!navigator.serviceWorker.controller,
    url: location.href,
    keys: await caches.keys(),
  })),
);
page.on('requestfailed', (request) => console.log('FAILED', request.url()));
await context.setOffline(true);
await page.reload();
try {
  await page.getByRole('heading', { name: /全部书籍/ }).waitFor();
} catch (e) {
  console.log('OFFLINE-BODY', await page.locator('body').innerText());
  console.log('ERRORS', errors);
  await page.screenshot({ path: 'test-results/offline-error.png', fullPage: true });
  throw e;
}
await page.getByLabel('全局搜索').fill('离线搜索');
await page.getByText('没有找到相关馆藏').waitFor();
await page.getByRole('button', { name: '清除搜索', exact: true }).first().click();
await page.getByRole('button', { name: '添加书籍', exact: true }).click();
await page.getByLabel(/^书名/).fill('离线添加验证');
await page.getByRole('button', { name: '保存书籍', exact: true }).click();
await page.getByRole('button', { name: '离线添加验证', exact: true }).waitFor();
await page.getByRole('link', { name: '书库总览', exact: true }).click();
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForFunction(
  () => document.querySelector('.sidebar').getBoundingClientRect().right <= 0,
);
await page.screenshot({ path: 'test-results/dashboard-mobile.png', fullPage: true });
if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth))
  throw new Error('手机横向溢出');
await page.evaluate(() =>
  localStorage.setItem(
    'pdl-firebase-config',
    JSON.stringify({
      apiKey: 'AIzaabcdefghijklmnopqrstuvwxy',
      authDomain: 'example.firebaseapp.com',
      projectId: 'example-project',
      appId: '1:123456:web:abcdef',
    }),
  ),
);
await page.reload();
await page.getByRole('heading', { name: '书库总览.' }).waitFor();
await page.evaluate(() => (location.hash = '#/settings'));
await page.getByText('Firebase 多端同步').waitFor();
await page.getByText('未登录', { exact: true }).waitFor();
if (errors.length) throw new Error(errors.join('\n'));
const result = {
  url: root,
  subpathRefresh: true,
  offlineNavigation: true,
  offlineSearch: true,
  offlineWrite: true,
  offlineConfiguredFirebaseShell: true,
  mobileOverflow: false,
  pageErrors: errors,
};
console.log(JSON.stringify(result));
mkdirSync('test-results', { recursive: true });
writeFileSync('test-results/production-check.json', JSON.stringify(result, null, 2));
await browser.close();
