import { test, expect } from '@playwright/test';

test('藏书库品牌图标在桌面与手机加载，标签和安装清单一致', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('藏书库 · 个人数字图书馆');
  const brand = page.getByRole('link', { name: '藏书库 · 个人数字图书馆' });
  await expect(brand).toBeVisible();
  await expect(brand.locator('img')).toHaveJSProperty('naturalWidth', 128);
  await expect(page.getByRole('link', { name: '书库设置' }).locator('img')).toHaveJSProperty(
    'naturalWidth',
    128,
  );
  await page.screenshot({ path: '/private/tmp/pdl-brand-desktop.png' });

  const favicon = await page.request.get('/icons/brand-64.png');
  expect(favicon.ok()).toBe(true);
  expect((await favicon.body()).byteLength).toBeLessThan(10_000);
  const manifest = await (await page.request.get('/manifest.webmanifest')).json();
  expect(manifest).toMatchObject({ name: '藏书库 · 个人数字图书馆', short_name: '藏书库' });
  for (const icon of manifest.icons) expect((await page.request.get(`/${icon.src}`)).ok()).toBe(true);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '打开导航' }).click();
  await expect(brand).toBeVisible();
  await expect(brand.locator('img')).toHaveJSProperty('naturalWidth', 128);
  await expect(page.locator('.sidebar')).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)');
  await page.screenshot({ path: '/private/tmp/pdl-brand-mobile.png' });
});
