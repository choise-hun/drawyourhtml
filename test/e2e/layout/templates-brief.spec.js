// TPL-2b 배치 약속(계약 화면계약_TPL_선택함.md §5 추가분): 선택함 제목 줄의 `AI 요청` 버튼과 AI 요청 창(입력·차단·통과·실패 결과).
const { test, expect } = require('@playwright/test');
const { checkLayout } = require('../support/layout-check');

const chip = (p) => p.getByRole('button', { name: /^선택함 \d+개$/ });
const dialog = (p) => p.getByRole('dialog', { name: 'AI 요청' });

for (const width of [1150, 1280, 1413]) {
  test('TPL AI 요청 배치 ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/?deviceFiles=1');
    await page.waitForFunction(() => window.__DYH_TEST__);
    await page.evaluate(() => window.__DYH_TEST__.projectsIdle());
    await page.getByRole('navigation', { name: '작업 공간' }).getByRole('button', { name: '템플릿', exact: true }).click();
    await expect(page.locator('.tpl-card').first()).toBeVisible();
    await page.locator('.tpl-card', { hasText: '주문 목록' }).getByRole('checkbox').click();
    await chip(page).click();
    const ok = async (name) => {
      expect((await checkLayout(page, { width })).fails, name).toEqual([]);
      await page.screenshot({ path: info.outputPath(name + '.png') });
    };
    // 버튼은 선택함 제목과 같은 줄의 오른쪽 끝, 세로 중앙이 맞는다
    const head = await page.evaluate(() => {
      const b = document.querySelector('.tpl-ask').getBoundingClientRect(), h = document.querySelector('.tpl-bag h2').getBoundingClientRect();
      const bag = document.querySelector('.tpl-bag').getBoundingClientRect();
      return { dy: Math.abs((b.top + b.height / 2) - (h.top + h.height / 2)), right: Math.round(bag.right - b.right), height: b.height };
    });
    expect(head.dy).toBeLessThan(1);
    expect(head.right).toBe(0);
    expect(head.height).toBeGreaterThanOrEqual(28);
    await ok('bag-ask');

    await page.getByRole('button', { name: 'AI 요청' }).click();
    await expect(dialog(page)).toBeVisible();
    const box = await dialog(page).evaluate((el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; });
    expect(box.l).toBeGreaterThanOrEqual(0);
    expect(box.r).toBeLessThanOrEqual(width);
    expect(box.t).toBeGreaterThanOrEqual(0);
    expect(box.b).toBeLessThanOrEqual(900);
    await ok('dialog-empty');

    await dialog(page).getByLabel('목적').fill('주문 관리 화면을 만든다. '.repeat(20));
    await dialog(page).getByLabel('대상 사용자').fill('운영 담당자');
    await dialog(page).getByLabel('주요 행동').fill('주문 검색');
    await dialog(page).getByRole('radio', { name: '390px' }).check();
    await ok('dialog-blocked');
    await dialog(page).getByRole('radio', { name: '1280px' }).check();
    await dialog(page).getByRole('button', { name: '기획 요청 복사' }).click();
    await expect(dialog(page).getByLabel('복사한 요청 전문')).toBeVisible();
    await dialog(page).getByLabel('응답(JSON)').fill('{"schema":');
    await dialog(page).getByRole('button', { name: '응답 확인' }).click();
    await expect(dialog(page).locator('.choice-fail')).toBeVisible();
    await dialog(page).locator('.choice-fail').scrollIntoViewIfNeeded();
    await ok('dialog-fail');
  });
}
