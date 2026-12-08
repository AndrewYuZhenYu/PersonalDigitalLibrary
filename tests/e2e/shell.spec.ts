import { expect, test } from '@playwright/test';

test('主脚本加载失败时显示重试入口而不是空白页', async ({ page }) => {
  await page.route('**/src/main.ts', (route) => route.abort());
  await page.goto('/');
  await expect(page.getByText('页面资源未能加载，请重新加载。')).toBeVisible();
  await expect(page.getByRole('button', { name: '重新加载' })).toBeVisible();
});
