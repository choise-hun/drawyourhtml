// TPL-1b 배치 약속(계약 화면계약_TPL_템플릿_탐색.md §4): 3열 16:9, 경로·도구 줄 중앙선, 정상·긴 제목·필터·상세·빈 결과·읽는 중·오류.
// 390·768의 진입 안내는 layout/workspace-nav.spec.js가 본다.
const { test, expect } = require('@playwright/test');
const { checkLayout } = require('../support/layout-check');
const { catalogWith, item } = require('../support/catalog');

const LONG = '결제 플로우 v2 — 모바일 체크아웃과 예약 내역 관리까지 한 번에 보는 아주 긴 템플릿 이름';

async function open(page, width) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/?deviceFiles=1');
  await page.waitForFunction(() => window.__DYH_TEST__);
  await page.evaluate(() => window.__DYH_TEST__.projectsIdle());
  await page.getByRole('navigation', { name: '작업 공간' }).getByRole('button', { name: '템플릿', exact: true }).click();
}
const shoot = (page, info, width) => async (name) => {
  expect((await checkLayout(page, { width })).fails, name).toEqual([]);
  await page.screenshot({ path: info.outputPath(name + '.png') });
};

for (const width of [1150, 1280, 1413]) {
  test('TPL 템플릿 배치 ' + width, async ({ page }, info) => {
    const ok = shoot(page, info, width);
    await open(page, width);
    const list = page.getByRole('list', { name: '템플릿 목록' });
    await expect(list.getByRole('button').first()).toBeVisible();
    await expect.poll(() => page.locator('.tpl-card img').evaluateAll((l) => l.every((i) => i.complete))).toBe(true);
    const boxes = await page.locator('.tpl-card').evaluateAll((l) => l.map((el) => {
      const r = el.getBoundingClientRect(), t = el.querySelector('.tpl-thumb').getBoundingClientRect();
      return { x: r.x, y: r.y, ratio: t.width / t.height };
    }));
    expect(boxes.filter((b) => b.y === boxes[0].y)).toHaveLength(3);
    expect(Math.abs(boxes[0].ratio - 16 / 9)).toBeLessThan(0.02);
    await ok('list');
    await page.getByRole('button', { name: /^필터/ }).click();
    await ok('filter');
    await page.keyboard.press('Escape');
    await list.getByRole('button').first().click();
    await expect(page.locator('.tpl-detail')).toBeVisible();
    const add = page.getByRole('button', { name: '편집기로 가져오기' });
    await expect(add).toBeEnabled();
    await expect(page.frameLocator('.tpl-preview iframe').getByText('주문 등록')).toBeVisible();
    await ok('detail');
    await add.click();
    await expect(page.getByRole('dialog', { name: '어느 프로젝트로 가져올까요?' })).toBeVisible();
    await ok('target');
    await page.keyboard.press('Escape');
    await expect(add).toBeFocused();
    await page.getByRole('button', { name: '이전', exact: true }).click();
    await page.getByRole('searchbox', { name: '템플릿 검색' }).fill('없는 말');
    await ok('empty');
  });

  test('TPL 템플릿 배치 긴 제목·읽는 중·오류 ' + width, async ({ page }, info) => {
    const ok = shoot(page, info, width);
    await catalogWith(page, [item('a', { title: LONG }), item('b'), item('c'), item('d', { title: LONG, rank: 4 })]);
    await open(page, width);
    await expect(page.locator('.tpl-card')).toHaveCount(4);
    await ok('long');
    await page.locator('.tpl-card', { hasText: LONG }).first().getByRole('button').click();
    await ok('long-detail');

    await page.unroute('**/templates/catalog.json');
    let release;
    const gate = new Promise((r) => (release = r));
    await page.route('**/templates/catalog.json', async (route) => {
      await gate;
      await route.fulfill({ status: 500, body: 'no' });
    });
    await open(page, width);
    await expect(page.locator('.tpl-skeleton').first()).toBeVisible();
    await ok('loading');
    release();
    await expect(page.getByRole('alert')).toBeVisible();
    await ok('error');
  });
}

for (const width of [1150, 1280]) {
  test('TPL 표준 시안 상세 배치 ' + width, async ({ page }, info) => {
    const ok = shoot(page, info, width);
    await open(page, width);
    await page.locator('.tpl-card', { hasText: '모바일 결제 3안' }).getByRole('button').click();
    await expect(page.getByRole('group', { name: '후보' })).toBeVisible();
    await expect(page.frameLocator('.tpl-preview iframe').getByText('9,000원 결제하기')).toBeVisible();
    await ok('spec');
    await page.getByRole('group', { name: '후보' }).getByRole('button', { name: /확인 창/ }).click();
    await page.getByRole('group', { name: '미리보기 상태' }).getByRole('button', { name: '결제 확인' }).click();
    await expect(page.locator('.tpl-preview iframe')).toHaveCount(2);
    await expect(page.frameLocator('.tpl-preview iframe >> nth=1').getByText('9,000원을 결제할까요?')).toBeVisible();
    // 확인 창이 16:9 틀 안에 실제로 보인다(잘리지 않는다)
    const box = await page.locator('.tpl-preview').boundingBox();
    const sheet = await page.frameLocator('.tpl-preview iframe >> nth=1').locator('.sheet').boundingBox();
    expect(sheet.y + sheet.height).toBeLessThanOrEqual(box.y + box.height);
    await ok('spec-overlay');
  });
}
