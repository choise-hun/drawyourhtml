// TPL-2c 배치 약속(계약 화면계약_TPL_선택함.md §8): 조립 3분할의 열 폭·윗선, 1150px대 출력 칸 열고 닫기, 통과·보완·오류 상태.
const { test, expect } = require('@playwright/test');
const { checkLayout } = require('../support/layout-check');

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });
const ref = (id) => ({ id, version: 1 });

for (const width of [1150, 1280, 1413]) {
  test('TPL 조립 3분할 배치 ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/?deviceFiles=1');
    await page.waitForFunction(() => window.__DYH_TEST__);
    await page.evaluate(() => window.__DYH_TEST__.projectsIdle());
    await page.getByRole('navigation', { name: '작업 공간' }).getByRole('button', { name: '템플릿', exact: true }).click();
    for (const t of ['주문 목록', '예약 목록']) await page.locator('.tpl-card', { hasText: t }).getByRole('checkbox').click();
    await page.getByRole('button', { name: /^선택함 \d+개$/ }).click();
    const ok = async (name) => {
      await page.mouse.move(0, 0);
      const { fails } = await checkLayout(page, { width });
      await page.screenshot({ path: info.outputPath(name + '.png') });
      expect(fails, name).toEqual([]);
    };
    const boxes = () => page.evaluate(() => Object.fromEntries(['left', 'mid', 'out'].map((n) => {
      const r = document.querySelector('.asm-' + n).getBoundingClientRect();
      return [n, { x: r.left, r: r.right, y: r.top, w: r.width }];
    })));
    await expect(page.locator('.asm-mid iframe')).toBeVisible();
    const toggle = page.getByRole('button', { name: /^출력 (보기|숨기기)$/ });
    if (width < 1280) {
      // 1150px대: 처음에는 두 칸이고, 버튼으로 출력 칸을 열고 닫는다
      expect((await boxes()).out.w).toBe(0);
      await ok('two');
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    } else await expect(toggle).toBeHidden();
    const b = await boxes();
    expect(Math.round(b.left.w)).toBe(280);
    expect(Math.round(b.out.w)).toBe(264);
    expect(b.mid.w).toBeGreaterThan(300);
    expect([b.mid.y, b.out.y]).toEqual([b.left.y, b.left.y]);
    expect(b.left.r).toBeLessThan(b.mid.x);
    expect(b.mid.r).toBeLessThan(b.out.x);
    // 본문이 스크롤 상자라 G1은 칸이 밀려난 것을 못 본다. 출력 칸이 본문 오른쪽 끝에 맞고 가로 스크롤이 없어야 한다
    expect(await page.evaluate(() => {
      const t = document.querySelector('.templates');
      const right = (q) => document.querySelector(q).getBoundingClientRect().right;
      return { out: Math.round(right('.asm-out') - right('.tpl-bag')), scroll: t.scrollWidth - t.clientWidth };
    })).toEqual({ out: 0, scroll: 0 });
    // 묶음 제목은 앞 목록에 붙지 않는다
    const gap = await page.evaluate(() => {
      const list = document.querySelector('[aria-labelledby=tpl-bag-picked] .tpl-bag-list').getBoundingClientRect();
      return document.querySelector('#tpl-bag-needed').getBoundingClientRect().top - list.bottom;
    });
    expect(gap).toBeGreaterThanOrEqual(16);
    await ok('three');
    await page.locator('.asm-mid').getByRole('button', { name: '390px' }).click();
    await ok('blocked');

    await page.getByRole('button', { name: 'AI 요청' }).click();
    const d = page.getByRole('dialog', { name: 'AI 요청' });
    await d.getByLabel('목적').fill('예약 내역을 날짜로 찾기');
    await d.getByLabel('대상 사용자').fill('운영 담당자');
    await d.getByLabel('주요 행동').fill('예약 검색');
    await d.getByRole('radio', { name: '1280px' }).check();
    await d.getByRole('button', { name: '기획 요청 복사' }).click();
    await expect(d.getByText('복사했어요. 외부 AI에')).toBeVisible();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    const req = JSON.parse(text.slice(text.indexOf('{')));
    await d.getByLabel('응답(JSON)').fill(JSON.stringify({
      schema: 'dyh.choice/v1', requestId: req.requestId, phase: 'plan', catalogVersion: req.catalogVersion, result: 'partial_fit',
      reason: '예약을 시간 순서로 보여 주는 표와 이름 검색이 목적에 맞아요. 날짜 필터는 후보에 없어 보완이 필요해요.',
      selection: {
        screen: ref('reservation-list'), preset: req.preset.ref, slots: { search: ref('search-bar'), list: ref('data-table') },
        patterns: [ref('empty-result')], copy: {}, alternatives: [{ ref: ref('order-list'), reason: '주문 금액 중심이라 목적과 달라요' }],
        proposedAdditions: [{ area: '날짜 필터', description: '날짜 하나를 골라 목록을 좁히는 입력칸', reason: '후보에 없어요' }],
      },
    }));
    await d.getByRole('button', { name: '응답 확인' }).click();
    await d.getByRole('button', { name: '조합 미리보기' }).scrollIntoViewIfNeeded();
    await ok('dialog-accepted');
    await d.getByRole('button', { name: '조합 미리보기' }).click();
    await expect(page.locator('.asm-mid iframe')).toBeVisible();
    // 세 버튼은 제목과 같은 중앙선이고 가져오기가 오른쪽 끝이다
    const head = await page.evaluate(() => {
      const c = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { y: r.top + r.height / 2, r: r.right }; };
      return { h: c('.tpl-bag h2'), ask: c('.tpl-ask'), take: c('.asm-import'), bag: c('.tpl-bag') };
    });
    expect(Math.abs(head.h.y - head.take.y)).toBeLessThan(1);
    expect(Math.abs(head.ask.y - head.take.y)).toBeLessThan(1);
    expect(Math.round(head.take.r)).toBe(Math.round(head.bag.r));
    await ok('accepted');
  });
}
