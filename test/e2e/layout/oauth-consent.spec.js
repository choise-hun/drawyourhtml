const { test, expect } = require('@playwright/test');
const { checkLayout } = require('../support/layout-check');
const { setup, press, path } = require('../support/oauth-consent');
test('AK8c C 계정 전환 안내와 동의 행동 배치', async ({ page }, info) => {
  await setup(page);
  for (const width of [390, 768, 1150, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(path);
    await expect(page.getByText('kim@example.com')).toBeVisible();
    const warning = await page.getByText(/이 브라우저의 drawyourhtml/).boundingBox();
    expect(warning.y + warning.height).toBeLessThanOrEqual(
      (await page.getByRole('button', { name: '다른 계정 사용' }).boundingBox()).y,
    );
    for (const stage of ['account', 'decision']) {
      if (stage === 'decision') {
        await press(page, '계속하기');
        await expect(page.getByRole('button', { name: '허용' })).toBeVisible();
        await expect(page.locator('[data-align-group="decision:top,height"]')).toHaveCount(2);
      }
      expect(await page.locator('[data-align-group="consent:left,right"]').count()).toBeGreaterThanOrEqual(4);
      expect((await checkLayout(page)).fails).toEqual([]);
      if (process.env.LAYOUT_SHOTS)
        await page.screenshot({ path: info.outputPath(stage + '-' + width + '.png') });
    }
  }
});
