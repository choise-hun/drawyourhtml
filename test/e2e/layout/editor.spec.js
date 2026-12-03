const { test, expect } = require('@playwright/test');
const { checkLayout } = require('../support/layout-check');

for (const width of [390, 768, 1150, 1280]) {
  test('편집기 배치 ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    if (width < 1150) {
      await expect(
        page.getByText('데스크톱(폭 1150px 이상)에서 열어 주세요')
      ).toBeVisible();
      await expect(page.getByRole('toolbar')).toBeHidden();
    } else {
      await expect(page.getByRole('toolbar')).toBeVisible();
      await expect(
        page.getByRole('button', { name: '내보내기' })
      ).toBeDisabled();
      const left = await page.locator('.layers').boundingBox();
      const right = await page.locator('.properties').boundingBox();
      expect(left.width).toBe(204);
      expect(right.width).toBe(256);
      expect(left.y).toBe(right.y);
    }
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    await page.screenshot({ path: info.outputPath('layout.png') });
    if (width >= 1150) {
      // F2-2: 좌측 `파츠` 탭(빈 상태)도 같은 폭·윗선과 정렬 규칙을 지킨다.
      await page.getByRole('tab', { name: /^파츠/ }).click();
      await expect(page.getByText('등록된 파츠가 없어요')).toBeVisible();
      const left = await page.locator('.layers').boundingBox();
      const right = await page.locator('.properties').boundingBox();
      expect(left.width).toBe(204);
      expect(left.y).toBe(right.y);
      expect((await checkLayout(page, { width })).fails).toEqual([]);
      await page.screenshot({ path: info.outputPath('layout-parts.png') });
    }
  });
}
