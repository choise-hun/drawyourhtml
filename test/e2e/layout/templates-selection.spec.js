// TPL-2a 배치 약속(계약 화면계약_TPL_선택함.md §4): 카드 체크 겹침 없음, 선택함 칩이 경로·검색 줄 중앙선에 맞음,
// 선택함 본문(빈·담음·함께 필요·테마·경고)과 상세의 후보 버튼. 390·768은 기존 진입 안내가 본다.
const { test, expect } = require('@playwright/test');
const { checkLayout } = require('../support/layout-check');
const { catalogWith, item } = require('../support/catalog');

const LONG = '결제 플로우 v2 — 모바일 체크아웃과 예약 내역 관리까지 한 번에 보는 아주 긴 템플릿 이름';
const chip = (p) => p.getByRole('button', { name: /^선택함 \d+개$/ });

async function open(page, width) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/?deviceFiles=1');
  await page.waitForFunction(() => window.__DYH_TEST__);
  await page.evaluate(() => window.__DYH_TEST__.projectsIdle());
  await page.getByRole('navigation', { name: '작업 공간' }).getByRole('button', { name: '템플릿', exact: true }).click();
  await expect(page.locator('.tpl-card').first()).toBeVisible();
}
const shoot = (page, info, width) => async (name) => {
  expect((await checkLayout(page, { width })).fails, name).toEqual([]);
  await page.screenshot({ path: info.outputPath(name + '.png') });
};

for (const width of [1150, 1280, 1413]) {
  test('TPL 선택함 배치 ' + width, async ({ page }, info) => {
    const ok = shoot(page, info, width);
    await open(page, width);
    const check = (title) => page.locator('.tpl-card', { hasText: title }).getByRole('checkbox');
    await ok('list-empty');
    await check('주문 목록').click();
    await check('서비스 소개').click();
    // 체크는 썸네일 오른쪽 위 모서리 안에 있고(카드 밖으로 나가지 않음), 32px 이상이다
    const geo = await page.locator('.tpl-card').first().evaluate((el) => {
      const c = el.getBoundingClientRect(), k = el.querySelector('[role=checkbox]').getBoundingClientRect(), t = el.querySelector('.tpl-thumb').getBoundingClientRect();
      return { w: k.width, h: k.height, top: k.top - t.top, right: t.right - k.right, inside: k.right <= c.right && k.bottom <= t.bottom };
    });
    expect(geo.w).toBeGreaterThanOrEqual(32);
    expect(geo.h).toBeGreaterThanOrEqual(32);
    expect(geo.inside).toBe(true);
    expect(Math.round(geo.top)).toBe(Math.round(geo.right));
    // 칩은 검색칸과 같은 중앙선(tpl-path:center-y 그룹 — checkLayout G가 함께 본다)
    const mid = await page.evaluate(() => {
      const c = (el) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
      return [c(document.querySelector('.tpl-bag-chip')), c(document.querySelector('.templates .home-search')), c(document.querySelector('.tpl-arrow'))];
    });
    expect(Math.max(...mid) - Math.min(...mid)).toBeLessThan(1);
    await ok('list-picked');

    await chip(page).click();
    await expect(page.locator('.tpl-bag .tpl-theme')).toBeVisible();
    await ok('bag');
    await page.getByRole('radio', { name: /Vibrant Bento/ }).check();
    await ok('bag-theme');
    await page.screenshot({ path: info.outputPath('bag-full.png'), fullPage: false });

    await page.getByRole('button', { name: '주문 목록', exact: true }).click();
    await expect(page.locator('.tpl-detail')).toBeVisible();
    await ok('detail');
  });

  test('TPL 선택함 배치 빈 선택함·긴 제목·지원하지 않는 테마 ' + width, async ({ page }, info) => {
    const ok = shoot(page, info, width);
    const theme = (id, rank, title) => ({
      ...item(id, { kind: 'preset', title, category: '테마', rank }),
      thumbnailKey: undefined, sourceKey: undefined, widths: undefined, states: undefined, format: undefined, slots: undefined, presetRefs: undefined, defaultPreset: undefined,
      light: { bg1: '#ffffff', bg2: '#f0f0f0', bg3: '#e0e0e0', text1: '#111111', text2: '#444444', text3: '#666666', line1: '#dddddd', line2: '#cccccc', accent: '#2563eb', success: '#15803d', warning: '#b45309', error: '#b91c1c' },
      dark: { bg1: '#000000', bg2: '#101010', bg3: '#202020', text1: '#ffffff', text2: '#cccccc', text3: '#aaaaaa', line1: '#222222', line2: '#333333', accent: '#60a5fa', success: '#4ade80', warning: '#fbbf24', error: '#f87171' },
      typeScale: { headingFont: 'sans', bodyFont: 'sans', monoFont: 'mono', minSize: 12, lineHeight: 1.5, letterSpacing: 0 },
      spacing: { unit: 4, scale: [4, 8] }, radius: { sm: 2, md: 4, lg: 6, pill: 9999 }, elevation: 'none', border: { thin: 1, thick: 2 },
    });
    await catalogWith(page, [
      theme('theme-a', 1, '테마 가'), theme('theme-b', 2, '테마 나'),
      item('long-a', { title: LONG, presetRefs: [{ id: 'theme-a', version: 1 }], defaultPreset: { id: 'theme-a', version: 1 } }),
      item('long-b', { title: LONG + ' 둘째', rank: 2, presetRefs: [{ id: 'theme-a', version: 1 }, { id: 'theme-b', version: 1 }], defaultPreset: { id: 'theme-b', version: 1 } }),
    ]);
    await open(page, width);
    await chip(page).click();
    await ok('bag-empty');
    await page.getByRole('button', { name: '템플릿 찾기' }).click();
    await page.locator('.tpl-card', { hasText: LONG }).first().getByRole('checkbox').click();
    await page.locator('.tpl-card', { hasText: '둘째' }).getByRole('checkbox').click();
    await ok('list-long');
    await chip(page).click();
    await page.getByRole('radio', { name: /테마 나/ }).check();
    await expect(page.locator('.tpl-bag-warn')).toBeVisible();
    await ok('bag-warn');
  });
}
