const { test, expect } = require('@playwright/test');
const { checkLayout } = require('../support/layout-check');
const { setRenderWidth } = require('../support/project-ui');

async function openBoard(page) {
  await setRenderWidth(page, 390);
  await page.locator('input[type=file]').setInputFiles({
    name: 'drawing.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<style>body{margin:0;height:300px;background:#aec0d2}button{position:absolute;left:40px;top:40px;width:100px;height:40px}</style><button>확대 기준</button>'),
  });
  await expect(page.locator('.layer')).toHaveCount(1);
}

const button = (page, name) => page.getByRole('button', { name, exact: true });
const tools = ['사각형', '타원', '직선', '화살표', '글자', '글자 박스', '펜', '형광펜', '지우개'];
for (const width of [390, 768, 1150, 1280]) {
  test('EDIT-2 배치 ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    if (width < 1150) {
      await expect(page.getByText('데스크톱(폭 1150px 이상)에서 열어 주세요')).toBeVisible();
      await expect(page.getByRole('toolbar')).toBeHidden();
    } else {
      const draw = button(page, '그리기');
      await expect(draw).toBeDisabled();
      await openBoard(page);
      await expect(page.locator('button[aria-label="돋보기"] + button')).toHaveAccessibleName('그리기');
      await draw.press('Enter');
      await expect(draw).toHaveAttribute('aria-pressed', 'true');
      const palette = page.getByRole('toolbar', { name: '시안에 추가' });
      await expect(palette).toContainText('시안에 추가');
      for (const name of tools) {
        await expect(button(palette, name)).toHaveAttribute('aria-pressed', String(name === '사각형'));
      }
      await expect(page.locator('[data-align-group="drawTools:center-y@1150"]')).toHaveCount(9);
      await expect(page.locator('[data-align-group="drawBars:center-x@1150"]')).toHaveCount(2);
      const bar = await page.getByRole('toolbar', { name: '편집 도구' }).boundingBox();
      const row = await palette.boundingBox();
      expect(row.y + row.height).toBeLessThanOrEqual(bar.y);
      expect(Math.abs(row.x + row.width / 2 - bar.x - bar.width / 2)).toBeLessThanOrEqual(1);
    }
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    if (process.env.LAYOUT_SHOTS)
      await page.screenshot({ path: 'test-results/layout-shots/edit-drawing-' + width + '.png', fullPage: true });
  });
}
