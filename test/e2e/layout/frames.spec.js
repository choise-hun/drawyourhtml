// F4-2 S5: B+C 시안 전환 줄 — 4폭 배치(G0~G8)·지정 줄 정렬·긴 라벨·키보드 전환·전환 실패 시 선반영 없음
const { test, expect } = require('@playwright/test');
const { checkLayout } = require('../support/layout-check');

const LONG = '아주 긴 후보 이름이 탭 너비를 넘어가는 경우의 목록형 레이아웃';
function specDoc() {
  const st = (id, label, body) =>
    '<div data-dyh-state="' + id + '" data-dyh-state-label="' + label + '">' + body + '</div>';
  // C에는 빈 상태가 없다(F4-3 비교 누락 카드용)
  const sec = (id, label, rec, body, empty = true) =>
    '<section data-dyh-variant="' + id + '" data-dyh-label="' + label + '"' + (rec ? ' data-dyh-recommended' : '') + '>' +
    st('default', '기본', body) + (empty ? st('empty', '빈 상태', '<p style="margin:0">비었어요</p>') : '') + '</section>';
  const btn = (x) =>
    '<button style="position:absolute;left:' + x + 'px;top:100px;width:100px;height:40px;margin:0" data-dyh-toast="눌렀어요">버튼</button>';
  return (
    '<!doctype html><html><head><style>body{margin:0;padding:48px;display:flex;flex-direction:column;gap:48px;background:#F2F2F0}' +
    '[data-dyh-state]{position:relative;width:390px;min-height:844px;overflow:hidden;background:#FFFFFF}</style></head>' +
    '<body data-dyh-spec="1" data-dyh-width="390">' +
    sec('A', '카드형', true, btn(20)) + sec('B', LONG, false, btn(120)) + sec('C', '타일형', false, btn(220), false) +
    '</body></html>'
  );
}
const hook = (p, name) => p.evaluate((n) => window.__DYH_TEST__[n](), name);
const idle = (p) => hook(p, 'projectsIdle');
const tab = (p, id) => p.getByRole('tab', { name: new RegExp('^' + id + ' ·') });
async function openSpec(page) {
  await page.waitForFunction(() => window.__DYH_TEST__);
  await idle(page);
  await page.locator('input[type=file]').setInputFiles({
    name: 'spec.html',
    mimeType: 'text/html',
    buffer: Buffer.from(specDoc()),
  });
  await expect.poll(async () => (await hook(page, 'frameState')).kind).toBe('spec');
  await idle(page);
}

for (const width of [390, 768, 1150, 1280]) {
  test('시안 전환 줄 배치 ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await openSpec(page);
    if (width < 1150) {
      await expect(page.getByText('데스크톱(폭 1150px 이상)에서 열어 주세요')).toBeVisible();
      await expect(page.locator('.frames')).toBeHidden();
      await expect(page.getByRole('tab', { name: /^A ·/ })).toBeHidden();
    } else {
      const bar = await page.locator('.frames').boundingBox();
      expect(bar.height).toBe(44);
      expect(bar.width).toBe(width - 44); // TPL-1a 작업 공간 레일 44px
      const left = await page.locator('.layers').boundingBox();
      const right = await page.locator('.properties').boundingBox();
      expect(left.y).toBe(right.y);
      expect(left.y).toBe(bar.y + bar.height);
      // 긴 라벨: 탭 폭 제한·말줄임, 접근 가능한 이름은 전체
      const b = await tab(page, 'B').boundingBox();
      expect(b.width).toBeLessThanOrEqual(200);
      await expect(tab(page, 'B')).toHaveAccessibleName('B · ' + LONG);
      await expect(tab(page, 'A')).toHaveAccessibleName('A · 카드형 (추천)');
    }
    // 문서 가로 넘침 없음
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    await page.screenshot({ path: info.outputPath('frames.png') });
  });
}

test('DEF-019 공식 표준 예제의 후보명과 짧은 상태명을 전환 줄에서 읽을 수 있다', async ({ page }) => {
  await page.setViewportSize({ width: 1150, height: 800 });
  await page.goto('/');
  await page.waitForFunction(() => window.__DYH_TEST__);
  await idle(page);
  await page.locator('input[type=file]').setInputFiles('test/fixtures/dyh-spec-v1.html');
  await expect.poll(async () => (await hook(page, 'frameState')).kind).toBe('spec');
  const state = page.getByRole('combobox', { name: '상태' });
  const textSpace = await state.evaluate((el) => {
    const css = getComputedStyle(el);
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = css.fontSize + ' ' + css.fontFamily;
    // Chromium 네이티브 화살표와 줄임표 여유까지 남겨 짧은 이름을 자르지 않는다.
    return el.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight)
      - 30 - ctx.measureText(el.selectedOptions[0].text).width;
  });
  expect.soft(textSpace).toBeGreaterThanOrEqual(0);
  await expect.soft(tab(page, 'A')).toHaveAccessibleName('A · 카드형 (추천)');
  await views(page).getByRole('button', { name: '비교' }).click();
  await expect(dialog(page).locator('figure[data-variant="B"] figcaption')).toHaveText('B · 목록형');
});

test('후보 탭 키보드 전환: 방향키·Home·End는 선택과 포커스를 함께 옮기고 캔버스 단축키로 새지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await openSpec(page);
  // 캔버스 리프를 고른 채 탭에서 방향키를 눌러도 리프는 움직이지 않는다.
  await page.locator('.layer').first().click();
  const x0 = (await hook(page, 'getScene')).nodes[0].bbox.x;
  await tab(page, 'A').focus();
  await expect(tab(page, 'A')).toHaveAttribute('tabindex', '0');
  await expect(tab(page, 'B')).toHaveAttribute('tabindex', '-1');
  await page.keyboard.press('ArrowRight');
  await idle(page);
  await expect(tab(page, 'B')).toBeFocused();
  await expect(tab(page, 'B')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('End');
  await idle(page);
  await expect(tab(page, 'C')).toBeFocused();
  await page.keyboard.press('ArrowRight'); // 순환
  await idle(page);
  await expect(tab(page, 'A')).toBeFocused();
  expect((await hook(page, 'getScene')).nodes[0].bbox.x).toBe(x0);
  await page.keyboard.press('End');
  await idle(page);
  await page.keyboard.press('Home');
  await idle(page);
  await expect(tab(page, 'A')).toHaveAttribute('aria-selected', 'true');
  // 상태 select는 같은 후보 안에서 원본 순서
  const select = page.getByRole('combobox', { name: '상태' });
  await expect(select.locator('option')).toHaveText(['기본', '빈 상태']);
  await select.selectOption('empty');
  await idle(page);
  expect((await hook(page, 'frameState')).active).toEqual({ variantId: 'A', stateId: 'empty' });
});

test('전환 전 저장이 실패하면 후보 탭이 선반영되지 않고 실패 상태를 1150에서 정렬해 보여 준다', async ({ page }, info) => {
  await page.setViewportSize({ width: 1150, height: 800 });
  await page.goto('/');
  await openSpec(page);
  await page.evaluate(() => window.__DYH_TEST__.saveDelay(60000));
  await page.locator('.layer').first().click();
  await page.keyboard.press('Shift+ArrowRight');
  await page.evaluate(() => window.__DYH_TEST__.holdSave());
  await tab(page, 'B').click();
  await expect(page.locator('.frame-status')).toHaveText('저장 중…');
  await expect(tab(page, 'A')).toHaveAttribute('aria-selected', 'true');
  await expect(tab(page, 'B')).toHaveAttribute('aria-selected', 'false');
  await expect.poll(() => hook(page, 'heldSave')).toBe(1);
  expect((await checkLayout(page, { width: 1150 })).fails).toEqual([]);
  await page.screenshot({ path: info.outputPath('frames-saving.png') });
  await page.evaluate(() => window.__DYH_TEST__.releaseSave(true));
  await idle(page);
  await expect(page.getByText('저장하지 못했어요')).toBeVisible();
  await expect(tab(page, 'A')).toHaveAttribute('aria-selected', 'true');
  expect((await checkLayout(page, { width: 1150 })).fails).toEqual([]);
  await page.screenshot({ path: info.outputPath('frames-failed.png') });
});

// F4-3 V5: 미리보기·비교 모달(성공·누락·로딩·오류) 배치. 390/768은 데스크톱 안내(위 테스트)라 보기 도구가 없다.
const views = (p) => p.getByRole('group', { name: '보기 도구' });
const dialog = (p) => p.getByRole('dialog', { name: /^후보 비교/ });
async function cardsAligned(page) {
  const boxes = await dialog(page).locator('figure').evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      return { top: r.top, width: r.width, left: r.left, right: r.right };
    })
  );
  expect(boxes).toHaveLength(3);
  for (const b of boxes) {
    expect(Math.abs(b.top - boxes[0].top)).toBeLessThanOrEqual(1);
    expect(Math.abs(b.width - boxes[0].width)).toBeLessThanOrEqual(1);
  }
  expect(boxes[0].right).toBeLessThanOrEqual(boxes[1].left);
  // 카드 그림은 카드 안에 다 들어간다(잘림·넘침 없음, 종횡비 유지)
  const imgs = await dialog(page).locator('figure').evaluateAll((els) =>
    els.map((f) => {
      const img = f.querySelector('img');
      if (!img) return null;
      const a = f.getBoundingClientRect(),
        b = img.getBoundingClientRect();
      return {
        inside: b.left >= a.left - 0.5 && b.right <= a.right + 0.5 && b.top >= a.top - 0.5 && b.bottom <= a.bottom + 0.5,
        ratio: Math.abs(b.width / b.height - img.naturalWidth / img.naturalHeight),
      };
    })
  );
  for (const i of imgs.filter(Boolean)) {
    expect(i.inside).toBe(true);
    expect(i.ratio).toBeLessThan(0.02);
  }
  const d = await dialog(page).boundingBox();
  const vp = page.viewportSize();
  expect(d.x).toBeGreaterThanOrEqual(0);
  expect(d.y).toBeGreaterThanOrEqual(0);
  expect(d.x + d.width).toBeLessThanOrEqual(vp.width);
  expect(d.y + d.height).toBeLessThanOrEqual(vp.height);
}
for (const width of [390, 768, 1150, 1280]) {
  test('미리보기·비교 배치 ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await openSpec(page);
    if (width < 1150) {
      await expect(views(page)).toBeHidden();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      return;
    }
    // 미리보기: 패널·편집 도구가 없고 캔버스가 작업 영역 전체, 아트보드는 가운데
    await views(page).getByRole('button', { name: '미리보기' }).click();
    await expect(page.locator('.properties')).toHaveCount(0);
    await expect.poll(async () => (await hook(page, 'viewState')).centered).toBe(true);
    const stage = await page.locator('.stage').boundingBox();
    const bar = await page.locator('.frames').boundingBox();
    // 미리보기에서도 작업 공간 레일 44px은 남는다(TPL-1a)
    expect(stage.x).toBe(44);
    expect(stage.width).toBe(width - 44);
    expect(stage.y).toBe(bar.y + bar.height);
    const action = await page.locator('.preview-frame .action').first().boundingBox();
    expect(action.x).toBeGreaterThan(stage.x);
    expect(action.y).toBeGreaterThan(stage.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    await page.screenshot({ path: info.outputPath('preview.png') });
    // 비교: 3열 같은 폭·같은 윗선, 모달은 화면 안
    await views(page).getByRole('button', { name: '비교' }).click();
    await expect(dialog(page).locator('img')).toHaveCount(3);
    await cardsAligned(page);
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    await page.screenshot({ path: info.outputPath('compare.png') });
    await page.keyboard.press('Escape');
    await expect(views(page).getByRole('button', { name: '비교' })).toBeFocused();
  });
}

test('비교 누락·로딩·오류 카드 배치 1150', async ({ page }, info) => {
  await page.setViewportSize({ width: 1150, height: 800 });
  await page.goto('/');
  await openSpec(page);
  const select = page.getByRole('combobox', { name: '상태' });
  await select.selectOption('empty');
  await idle(page);
  await page.evaluate(() => window.__DYH_TEST__.holdCompare(['B']));
  await views(page).getByRole('button', { name: '비교' }).click();
  await expect.poll(() => hook(page, 'heldCompare')).toBe(1);
  await expect(dialog(page)).toHaveAccessibleName('후보 비교 · 빈 상태');
  const card = (v) => dialog(page).locator('figure[data-variant="' + v + '"]');
  await expect(card('C')).toContainText('이 상태 없음');
  await expect(card('B')).toContainText('불러오는 중…');
  await expect(card('A').locator('img')).toBeVisible();
  await cardsAligned(page);
  expect((await checkLayout(page, { width: 1150 })).fails).toEqual([]);
  await page.screenshot({ path: info.outputPath('compare-loading.png') });
  await page.evaluate(() => window.__DYH_TEST__.releaseCompare(true));
  await expect(card('B')).toContainText('이 상태를 불러오지 못했어요');
  await cardsAligned(page);
  expect((await checkLayout(page, { width: 1150 })).fails).toEqual([]);
  await page.screenshot({ path: info.outputPath('compare-error.png') });
});
