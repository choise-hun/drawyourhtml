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
    await page.getByRole('tab', { name: 'LOCAL_LLM_RULES.md', exact: true }).click();
    await ok('file', '.rule-body');
    // TPL-3b: 파일 탭은 출력 칸 안에서 줄을 바꾸고, 본문·버튼은 칸을 넘지 않는다
    const outBox = await rect('.asm-out');
    const inside = await page.locator('.asm-out .rule-tabs button, .asm-out .rule-body, .asm-out .rule-panel .rule-actions button').evaluateAll(
      (all, bounds) => all.map((el) => { const r = el.getBoundingClientRect(); return r.left >= bounds.left - 0.5 && r.right <= bounds.right + 0.5; }),
      { left: outBox.left, right: outBox.right });
    expect(inside.every(Boolean)).toBe(true);
    const tabTops = await page.locator('.rule-tabs button').evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().top)));
    expect(new Set(tabTops).size, '4개 모델+DESIGN이면 두 줄 이상').toBeGreaterThan(1);
    // 같은 줄의 탭은 윗선이 같고 높이도 같다
    const tabBox = await page.locator('.rule-tabs button').evaluateAll((all) => all.map((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]; }));
    expect(new Set(tabBox.map((b) => b[1]))).toEqual(new Set([28]));
    // 설정 파일: 읽지 못한 이유와 가져오기 확인이 왼쪽 칸 안에 들어간다
    await page.locator('.rule-config summary').click();
    const picker = page.locator('.rule-config input[type=file]');
    await picker.setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{') });
    await expect(page.locator('.rule-config').getByRole('alert')).toContainText('JSON 형식이 아니에요');
    await ok('config-error', '.rule-config');
    await page.getByRole('button', { name: '설정 저장' }).click();
    const leftBox = await rect('.asm-left');
    const wide = await page.locator('.rule-config *').evaluateAll((all, bounds) => all.filter((el) => el.getBoundingClientRect().right > bounds + 0.5).length, leftBox.right);
    expect(wide, '설정 파일 칸이 왼쪽 칸을 넘지 않는다').toBe(0);
  });
}
