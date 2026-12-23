// TPL-3c 배치 약속(화면계약_TPL_AI규칙.md §9, 화면계약_TPL_선택함.md §9): 내 규칙 창, 내 테마 편집 칸, 출력 탭, 통합 내보내기 3칸.
const { test, expect } = require('@playwright/test');
const { checkLayout } = require('../support/layout-check');

for (const width of [1150, 1280, 1413]) {
  test('TPL 3c 배치 ' + width, async ({ page }, info) => {
    const ok = async (name, see) => {
      await page.mouse.move(0, 0);
      await page.locator('.templates').evaluate((el) => { el.scrollTop = 0; });
      expect((await checkLayout(page, { width })).fails, name).toEqual([]);
      if (see) await page.locator(see).first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(name + '.png') });
    };
    const rect = (sel) => page.locator(sel).first().evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, width: r.width, height: r.height };
    });
    /** 넘친 자손 수. 칸 안의 입력·버튼이 칸을 밀어내지 않아야 한다 */
    const spill = (sel) => page.locator(sel).first().evaluate((box) => {
      const right = box.getBoundingClientRect().right;
      return [...box.querySelectorAll('*')].filter((el) => el.getBoundingClientRect().right > right + 0.5).length;
    });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/?deviceFiles=1');
    await page.waitForFunction(() => window.__DYH_TEST__);
    await page.evaluate(() => window.__DYH_TEST__.projectsIdle());
    await page.getByRole('navigation', { name: '작업 공간' }).getByRole('button', { name: '템플릿', exact: true }).click();
    await page.locator('.tpl-card', { hasText: '주문 목록' }).getByRole('checkbox').click();
    await page.getByRole('button', { name: /^선택함 \d+개$/ }).click();

    // 내 테마 편집 칸은 왼쪽 칸 안에 들어간다
    await page.getByRole('button', { name: '복사해 고치기' }).click();
    await expect(page.locator('.theme-edit')).toBeVisible();
    await ok('theme', '.theme-edit');
    for (const group of ['글자·간격', '곡률·그림자·선']) await page.locator('.theme-edit summary', { hasText: group }).click();
    await page.getByRole('textbox', { name: '강조 밝게 값' }).fill('red');
    await ok('theme-invalid', '.theme-edit .rule-error');
    expect((await rect('.asm-left')).width).toBe(280);
    expect(await spill('.asm-left')).toBe(0);

    // 출력 칸의 두 탭
    if (width < 1280) await page.getByRole('button', { name: '출력 보기' }).click();
    const tabs = page.getByRole('tablist', { name: '출력 종류' }).getByRole('tab');
    await expect(tabs).toHaveText(['요청', 'DESIGN.md']);
    const two = await tabs.evaluateAll((all) => all.map((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]; }));
    expect(two[0]).toEqual(two[1]);
    expect(two[0][1]).toBe(28);
    await tabs.nth(1).click();
    await ok('design-tab');
    expect(await spill('.asm-out')).toBe(0);

    // 내 규칙 창
    await page.getByRole('button', { name: 'AI 규칙', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Claude', exact: true }).check();
    await page.getByRole('button', { name: '+ 규칙 추가' }).click();
    const dialog = page.getByRole('dialog', { name: '내 규칙 추가' });
    await ok('rule-new');
    await dialog.getByRole('button', { name: '추가', exact: true }).click();
    await ok('rule-invalid');
    await dialog.getByLabel('제목').fill('아주 긴 규칙 제목이 한 줄을 넘기도록 적어 보는 내 규칙 제목입니다 말줄임');
    await dialog.getByLabel('본문').fill('커밋 메시지는 type(scope): 요약 형식으로 쓴다.');
    await dialog.getByRole('button', { name: '추가', exact: true }).click();
    await ok('rule-listed', '.rule-own');
    await page.getByRole('button', { name: /고치기$/ }).last().click();
    await page.getByRole('dialog', { name: '내 규칙 고치기' }).getByRole('button', { name: '지우기', exact: true }).click();
    await ok('rule-delete');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // 통합 내보내기 3칸
    await page.getByRole('button', { name: '통합 내보내기', exact: true }).click();
    await page.getByRole('tab', { name: 'CLAUDE.md', exact: true }).waitFor();
    await ok('export');
    const left = await rect('.asm-left'), mid = await rect('.asm-mid'), out = await rect('.asm-out');
    expect([left.width, mid.width]).toEqual([280, 264]);
    expect([mid.left - left.right, out.left - mid.right]).toEqual([16, 16]);
    expect([mid.top, out.top]).toEqual([left.top, left.top]);
    const heads = [await rect('.asm-left h3'), await rect('.asm-mid h3'), await rect('.asm-out h3')];
    expect(heads.map((h) => h.top)).toEqual([heads[0].top, heads[0].top, heads[0].top]);
    const body = await page.locator('.templates').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(body).toBe(0);
    expect(Math.abs(out.right - (await rect('.tpl-bag')).right)).toBeLessThan(1);
    const rows = await page.locator('.kit-files [role=tab]').evaluateAll((all) => all.map((el) => {
      const r = el.getBoundingClientRect();
      return { left: Math.round(r.left), height: Math.round(r.height), right: r.right };
    }));
    expect(new Set(rows.map((r) => r.left)).size).toBe(1);
    expect(new Set(rows.map((r) => r.height))).toEqual(new Set([32]));
    expect(await spill('.asm-mid')).toBe(0);
    expect(await spill('.asm-out')).toBe(0);
    // DEF-070 강한 버튼은 `패키지 다운로드` 하나: 본문 아래 두 버튼은 이름만 남긴 상자 없는 32px 아이콘
    const acts = await page.locator('.asm-out .rule-actions button').evaluateAll((all) => all.map((el) => {
      const css = getComputedStyle(el), r = el.getBoundingClientRect();
      return { name: el.getAttribute('aria-label'), text: el.textContent, icon: !!el.querySelector('svg'),
        size: [r.width, r.height], border: css.borderTopWidth, fill: css.backgroundColor, top: r.top };
    }));
    expect(acts.map((a) => a.name)).toEqual(['선택 파일 복사', '이 파일 저장']);
    for (const a of acts) expect(a).toMatchObject({ text: '', icon: true, size: [32, 32], border: '0px', fill: 'rgba(0, 0, 0, 0)' });
    expect(acts[1].top).toBe(acts[0].top);
    // 머리의 다운로드는 제목과 같은 중앙선, 오른쪽 끝
    const h2 = await rect('.tpl-bag h2'), take = await rect('.kit-download'), bag = await rect('.tpl-bag');
    expect(Math.abs(h2.top + h2.height / 2 - take.top - take.height / 2)).toBeLessThan(1);
    expect(Math.round(take.right)).toBe(Math.round(bag.right));
    // 막힌 상태(모델 없음)
    await page.getByRole('button', { name: 'AI 규칙', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Claude', exact: true }).uncheck();
    await page.getByRole('button', { name: '통합 내보내기', exact: true }).click();
    await expect(page.locator('.kit-download')).toBeDisabled();
    await ok('export-blocked');
  });
}
