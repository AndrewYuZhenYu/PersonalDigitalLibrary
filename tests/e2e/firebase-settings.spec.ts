import { test, expect } from '@playwright/test';

test('预配置项目可显示且允许本机覆盖，并拒绝无效 Web 配置', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/#/settings');
  await expect(page.getByText('Firebase 多端同步')).toBeVisible();
  await expect(page.getByText('未登录', { exact: true })).toBeVisible();
  await page.getByText('Firebase Web 项目配置').click();
  await expect(page.getByLabel('projectId')).toHaveValue('personaldigitallibrary-71d3f');
  await page.getByLabel('apiKey').fill('not-a-firebase-key');
  await page.getByLabel('authDomain').fill('example.firebaseapp.com');
  await page.getByLabel('projectId').fill('example-project');
  await page.getByLabel('appId').fill('1:123456:web:abcdef');
  await page.getByRole('button', { name: '保存并连接项目' }).click();
  await expect(page.getByText(/Firebase Web 配置不完整/)).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('pdl-firebase-config'))).toBeNull();
  await page.getByLabel('apiKey').fill('AIzaabcdefghijklmnopqrstuvwxy');
  await page.getByRole('button', { name: '保存并连接项目' }).click();
  await expect(page.getByText('未登录', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('未登录', { exact: true })).toBeVisible();
  await expect(page.getByText('Firebase 多端同步')).toBeVisible();
  await page.getByText('Firebase Web 项目配置').click();
  await page.getByRole('button', { name: '使用预设项目' }).click();
  await expect(page.getByLabel('projectId')).toHaveValue('personaldigitallibrary-71d3f');
  await page.screenshot({ path: 'test-results/firebase-settings.png', fullPage: true });
  expect(errors).toEqual([]);
});
