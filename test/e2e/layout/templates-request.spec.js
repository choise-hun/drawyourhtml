// TPL-1d 배치 약속: 속성 패널 머리의 `내보내기`(48px 주 버튼) 아래 `AI 구현 요청`(36px, 같은 폭)과 ≤560px 창.
// 390·768의 진입 안내는 layout/workspace-nav.spec.js가 본다.
const { test, expect } = require('@playwright/test');
const { checkLayout } = require('../support/layout-check');

for (const width of [1150, 1280, 1413]) {
  test('TPL AI 구현 요청 배치 ' + width, async ({ page }, info) => {
    const ok = async (name) => {
      expect((await checkLayout(page, { width })).fails, name).toEqual([]);
      await page.screenshot({ path: info.outputPath(name + '.png') });
    };
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/?deviceFiles=1');
    await page.waitForFunction(() => window.__DYH_TEST__);
    await page.evaluate(() => window.__DYH_TEST__.projectsIdle());
    await page.locator('input[type=file]').setInputFiles({
      name: '주문 목록과 예약 내역을 함께 보는 아주 긴 시안 파일 이름.html', mimeType: 'text/html',
      buffer: Buffer.from('<body style="margin:0;height:400px"><button>주문</button></body>'),
    });
    const open = page.getByRole('button', { name: 'AI 구현 요청' });
    await expect(open).toBeEnabled();
    const [a, b] = [await open.boundingBox(), await page.getByRole('button', { name: '내보내기', exact: true }).boundingBox()];
    expect(a.y - (b.y + b.height)).toBe(8);
    expect([a.x, a.width]).toEqual([b.x, b.width]);
    expect([a.height, b.height]).toEqual([36, 48]);
    await ok('editor');
    await open.click();
    const dialog = page.getByRole('dialog', { name: 'AI 구현 요청' });
    await expect(dialog.getByRole('img', { name: '지금 프레임 미리보기' })).toBeVisible();
    expect((await dialog.boundingBox()).width).toBeLessThanOrEqual(560);
    await ok('empty');
    await dialog.getByRole('textbox', { name: '구현 목표' }).fill('예약 관리 화면을 구현해 주세요');
    await dialog.getByRole('textbox', { name: '대상 저장소 내 범위' }).fill('예약 목록 페이지만');
    await ok('filled');
    await dialog.getByRole('button', { name: 'MCP 읽기' }).click();
    await expect(dialog.getByRole('button', { name: '다시 확인' })).toBeVisible();
    await ok('mcp-unpublished');
  });
}
