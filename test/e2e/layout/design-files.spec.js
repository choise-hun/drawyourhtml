const { test, expect } = require('@playwright/test');
const { checkLayout } = require('../support/layout-check');

test('B 파일 드롭다운은 데스크톱 두 폭에서 정렬되고 좁은 폭에서는 편집기 안내를 유지한다', async ({ page }, info) => {
  for (const width of [1150, 1280, 390, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/?deviceFiles=1');
    await page.waitForFunction(() => window.__DYH_TEST__);
    await page.evaluate(() => window.__DYH_TEST__.projectsIdle());
    const trigger = page.getByRole('button', { name: /^시안 파일 목록/ });
    if (width < 1150) {
      await expect(page.getByText('데스크톱(폭 1150px 이상)에서 열어 주세요')).toBeVisible();
      await expect(trigger).toBeHidden();
    } else {
      await trigger.click();
      const files = page.getByRole('navigation', { name: '시안 파일' });
      await expect(files.getByText('아직 시안 파일이 없어요')).toBeVisible();
      const panel = await files.boundingBox(), button = await trigger.boundingBox();
      expect(panel.width).toBe(280);
      expect(panel.x + panel.width).toBeCloseTo(button.x + button.width, 0);
      expect(panel.y).toBeGreaterThanOrEqual(button.y + button.height);
      await expect(files.getByRole('button', { name: 'HTML 가져오기' })).toBeVisible();
      if (width === 1280) {
        const name = '긴'.repeat(95) + '.html';
        await page.locator('input[type=file]').setInputFiles({
          name, mimeType: 'text/html', buffer: Buffer.from('<h1>시안 파일</h1>'),
        });
        await expect(trigger).toHaveAccessibleName('시안 파일 목록 · ' + name);
        await trigger.click();
        const row = files.getByRole('button', { name: new RegExp(name) });
        await expect(row).toHaveAttribute('aria-current', 'true');
        await expect(files.getByRole('status')).toHaveCount(0);
        expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      }
    }
    const layout = await checkLayout(page);
    expect(layout.fails, JSON.stringify(layout.fails)).toEqual([]);
    if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: info.outputPath('files-' + width + '.png') });
  }
});
