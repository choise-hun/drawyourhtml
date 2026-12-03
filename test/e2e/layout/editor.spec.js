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

// F3-1: 속성 패널 정렬 줄(다중 선택 `N개 선택` + 아이콘 4×2, 단일 선택 비활성 + 안내)
for (const width of [1150, 1280]) {
  test('정렬 줄 배치 ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await page.getByLabel('렌더 폭').selectOption('390');
    await page.locator('input[type=file]').setInputFiles({
      name: 'align.html',
      mimeType: 'text/html',
      buffer: Buffer.from(
        '<style>body{margin:0;height:300px;background:#aec0d2}button{position:absolute;margin:0;width:80px;height:40px}</style><button style="left:20px;top:20px">가</button><button style="left:160px;top:120px">나</button>'
      ),
    });
    const panel = page.locator('.properties');
    await expect(page.locator('.layer')).toHaveCount(2);
    await page.locator('.layer').first().click();
    await expect(panel.getByText('2개 이상 선택하면 정렬할 수 있어요')).toBeVisible();
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    await page.screenshot({ path: info.outputPath('align-single.png') });
    // 레이어 목록은 한 번에 하나만 고르므로 다중 선택은 캔버스에서 Shift+클릭한다.
    const stage = await page.locator('.upper-canvas').boundingBox();
    const zoom = (stage.width - 32) / 390;
    const at = (x, y) => [stage.x + 16 + x * zoom, stage.y + 16 + y * zoom];
    await page.mouse.click(...at(60, 40));
    await page.keyboard.down('Shift');
    await page.mouse.click(...at(200, 140));
    await page.keyboard.up('Shift');
    await expect(panel.getByText('2개 선택')).toBeVisible();
    const row = panel.getByRole('group', { name: '정렬' });
    const icons = row.getByRole('button');
    await expect(icons).toHaveCount(8);
    const boxes = await icons.evaluateAll((els) =>
      els.map((e) => e.getBoundingClientRect().toJSON())
    );
    // 4×2 격자, 칸 24px 이상(S-22), 패널 안쪽
    expect(new Set(boxes.map((b) => Math.round(b.top))).size).toBe(2);
    expect(new Set(boxes.map((b) => Math.round(b.left))).size).toBe(4);
    for (const b of boxes) {
      expect(b.width).toBeGreaterThanOrEqual(24);
      expect(b.height).toBeGreaterThanOrEqual(24);
    }
    const right = await panel.boundingBox();
    expect(Math.max(...boxes.map((b) => b.right))).toBeLessThanOrEqual(
      right.x + right.width
    );
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    await page.screenshot({ path: info.outputPath('align-multi.png') });
  });
}
