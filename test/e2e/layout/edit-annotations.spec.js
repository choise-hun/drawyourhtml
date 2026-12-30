// EDIT-3 배치 약속: 그리기 다음 `AI 표시`, 하단 바로 위 도구 줄, 속성 칸의 요청 목록
const { test, expect } = require('@playwright/test');
const { checkLayout } = require('../support/layout-check');
const { V3, openPlayer, button, panel, palette, rows, request, drag } = require('../support/annotations');

const tools = ['사각형', '타원', '직선', '화살표', '글자', '글자 박스', '펜', '형광펜', '지우개'];
for (const width of [390, 768, 1150, 1280]) {
  test('EDIT-3 배치 ' + width, async ({ page }) => {
    const ok = async (name) => {
      // 속성 칸은 G1 예외(세로 스크롤)라 가로 넘침을 따로 본다
      const over = await page.locator('aside.properties').evaluateAll((els) => els.map((el) => el.scrollWidth - el.clientWidth));
      expect(over.filter((v) => v > 0), '속성 칸 가로 넘침 ' + name).toEqual([]);
      expect((await checkLayout(page, { width })).fails, name).toEqual([]);
      if (process.env.LAYOUT_SHOTS)
        await page.screenshot({ path: `test-results/layout-shots/edit-annotations-${width}${name}.png`, fullPage: true });
    };
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    if (width < 1150) {
      await expect(page.getByText('데스크톱(폭 1150px 이상)에서 열어 주세요')).toBeVisible();
      await expect(page.getByRole('toolbar')).toBeHidden();
      return ok('');
    }
    const mark = button(page, 'AI 표시');
    await expect(mark).toBeDisabled();
    await openPlayer(page);
    await expect(panel(page)).toHaveCount(0);
    await expect(page.locator('button[aria-label="그리기"] + button')).toHaveAccessibleName('AI 표시');
    await mark.press('Enter');
    await expect(mark).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, '그리기')).toHaveAttribute('aria-pressed', 'false');
    await expect(palette(page)).toContainText('AI에게만 표시');
    for (const name of tools)
      await expect(button(palette(page), name)).toHaveAttribute('aria-pressed', String(name === '사각형'));
    await expect(page.locator('[data-align-group="editTools:center-y@1150"]')).toHaveCount(10);
    await expect(page.locator('[data-align-group="drawBars:center-x@1150"]')).toHaveCount(2);
    const bar = await page.getByRole('toolbar', { name: '편집 도구' }).boundingBox();
    const row = await palette(page).boundingBox();
    expect(row.y + row.height).toBeLessThanOrEqual(bar.y);
    await ok('-empty');
    for (const r of V3) await request(page, r);
    await drag(page, 120, 60, 200, 90);
    await expect(rows(page)).toHaveCount(4);
    await ok('');
    await rows(page).first().click();
    await expect(panel(page).getByRole('textbox', { name: '요청 글' })).toBeVisible();
    await ok('-picked');
    await button(page, '선택').click();
    await expect(rows(page)).toHaveCount(4);
    await ok('-select');
    await button(page, 'AI 표시').click();
    await button(panel(page), '표시로 요청').click();
    await expect(page.getByRole('img', { name: '고른 요청을 합친 미리보기' })).toBeVisible();
    await ok('-request');
  });
}
