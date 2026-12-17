// TPL-3a 배치 약속(계약 화면계약_TPL_AI규칙.md §6): 280 · 나머지 · 264 세 칸, 1150에서는 출력을 열고 닫는다.
// 390·768은 기존 진입 안내가 본다.
const { test, expect } = require('@playwright/test');
const { checkLayout } = require('../support/layout-check');

for (const width of [1150, 1280, 1413]) {
  test('TPL AI 규칙 배치 ' + width, async ({ page }, info) => {
    // 재는 것은 본문 맨 위에서 한다(스크롤로 지나간 머리줄은 G1이 넘침으로 본다). see는 스크린샷에 담을 곳이다
    const ok = async (name, see) => {
      await page.locator('.templates').evaluate((el) => { el.scrollTop = 0; });
      expect((await checkLayout(page, { width })).fails, name).toEqual([]);
      if (see) await page.locator(see).first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(name + '.png') });
    };
    const rect = (sel) => page.locator(sel).first().evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, width: r.width };
    });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/?deviceFiles=1');
    await page.waitForFunction(() => window.__DYH_TEST__);
    await page.evaluate(() => window.__DYH_TEST__.projectsIdle());
    await page.getByRole('navigation', { name: '작업 공간' }).getByRole('button', { name: '템플릿', exact: true }).click();
    await page.getByRole('button', { name: /^선택함/ }).click();
    await ok('design-empty');
    await page.getByRole('button', { name: 'AI 규칙', exact: true }).click();
    const toggle = page.getByRole('button', { name: '출력 보기' });
    if (width < 1280) {
      await expect(page.locator('.asm-out')).toBeHidden();
      await toggle.click();
    } else await expect(toggle).toBeHidden();
    await ok('empty');

    const left = await rect('.asm-left'), mid = await rect('.asm-mid'), out = await rect('.asm-out');
    expect([left.width, out.width]).toEqual([280, 264]);
    expect([mid.left - left.right, out.left - mid.right]).toEqual([16, 16]);
    expect([mid.top, out.top]).toEqual([left.top, left.top]);
    const heads = [await rect('.asm-left h3'), await rect('.asm-mid h3'), await rect('.asm-out h3')];
    expect(heads.map((h) => h.top)).toEqual([heads[0].top, heads[0].top, heads[0].top]);
    expect(heads.map((h) => h.left)).toEqual([left.left, mid.left, out.left]);
    const body = await page.locator('.templates').evaluate((el) => {
      const s = getComputedStyle(el);
      return { right: el.getBoundingClientRect().left + el.clientWidth - parseFloat(s.paddingRight), over: el.scrollWidth - el.clientWidth };
    });
    expect(body.over).toBe(0);
    expect(Math.abs(out.right - body.right)).toBeLessThan(1);
    const heights = await page.locator('.rule-opt').evaluateAll((all) => all.map((el) => el.getBoundingClientRect().height));
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(40);

    for (const name of ['Claude', 'GPT/Codex', 'Gemini', 'Local']) await page.getByRole('checkbox', { name, exact: true }).check();
    await page.getByRole('button', { name: '고신뢰형', exact: true }).click();
    await ok('bundle');
    await page.getByRole('button', { name: '적용', exact: true }).click();
    await page.getByRole('button', { name: '결함 등급과 규칙 승격 고치기' }).click();
    await ok('edit');
    await page.getByRole('textbox', { name: '본문' }).fill('');
    await ok('invalid', '.rule-error');
    await page.getByRole('button', { name: '원문으로' }).click();
    await page.locator('.rule-fixed summary').click();
    await ok('fixed', '.rule-fixed li:last-child');
    await page.locator('.asm-out summary').first().click();
    await ok('file');
  });
}
