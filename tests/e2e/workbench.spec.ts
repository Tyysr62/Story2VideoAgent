import { expect, test } from '@playwright/test';

test('one active shot, continuous drafts, explicit navigation and no accidental generation', async ({ page }) => {
  const submissions: string[] = [];
  page.on('request', r => {
    if (r.method() === 'POST' && /\/m2\/(frames|videos)$/.test(r.url())) submissions.push(r.url());
  });
  await page.goto('/');
  await page.getByLabel('启用角色参考（V2）').check();
  await page.getByLabel('你的故事 / 创作要求').fill('工作台草稿切换');
  await page.getByRole('button', { name: '开始规划分镜' }).click();
  const strip = page.getByRole('navigation', { name: '镜头序列' });
  await expect(strip.getByRole('button')).toHaveCount(3, { timeout: 4000 });
  await expect(page.getByRole('button', { name: '前往角色定稿' })).toBeVisible();
  await page.getByLabel('镜头 1 描述').fill('手执旧信');
  await strip.getByRole('button').nth(1).click();
  await expect(page.getByLabel('镜头 1 描述')).not.toBeVisible();
  await page.getByLabel('镜头 2 描述').fill('窗边回望');
  await expect(page.getByRole('button', { name: '生成本镜首帧' })).toBeDisabled();
  await page.getByRole('button', { name: '故事设定', exact: true }).click();
  await page.getByLabel('视觉风格').fill('手绘');
  await page.getByRole('button', { name: '分镜工作台', exact: true }).click();
  await expect(page.getByLabel('镜头 2 描述')).toHaveValue('窗边回望');
  await strip.getByRole('button').first().click();
  await expect(page.getByLabel('镜头 1 描述')).toHaveValue('手执旧信');
  await page.getByRole('button', { name: '保存分镜', exact: true }).click();
  await expect(page.getByRole('button', { name: '前往角色定稿' })).toBeEnabled();
  await page.getByRole('button', { name: '前往角色定稿' }).click();
  await expect(page.getByTestId('character-fox')).toBeVisible();
  await page.getByRole('button', { name: '分镜工作台', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await strip.getByRole('button').last().click();
  await expect(page.getByLabel('镜头 3 描述')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(submissions).toEqual([]);
});
