// F4-2 S5: B+C 시안 전환 줄 — 4폭 배치(G0~G8)·지정 줄 정렬·긴 라벨·키보드 전환·전환 실패 시 선반영 없음
const { test, expect } = require('@playwright/test');
const { checkLayout } = require('../support/layout-check');

const LONG = '아주 긴 후보 이름이 탭 너비를 넘어가는 경우의 목록형 레이아웃';
function specDoc() {
  const st = (id, label, body) =>
    '<div data-dyh-state="' + id + '" data-dyh-state-label="' + label + '">' + body + '</div>';
  const sec = (id, label, rec, body) =>
    '<section data-dyh-variant="' + id + '" data-dyh-label="' + label + '"' + (rec ? ' data-dyh-recommended' : '') + '>' +
    st('default', '기본', body) + st('empty', '빈 상태', '<p style="margin:0">비었어요</p>') + '</section>';
  const btn = (x) =>
    '<button style="position:absolute;left:' + x + 'px;top:100px;width:100px;height:40px;margin:0">버튼</button>';
  return (
    '<!doctype html><html><head><style>body{margin:0;padding:48px;display:flex;flex-direction:column;gap:48px;background:#F2F2F0}' +
    '[data-dyh-state]{position:relative;width:390px;min-height:844px;overflow:hidden;background:#FFFFFF}</style></head>' +
    '<body data-dyh-spec="1" data-dyh-width="390">' +
    sec('A', '카드형', true, btn(20)) + sec('B', LONG, false, btn(120)) + sec('C', '타일형', false, btn(220)) +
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
      expect(bar.width).toBe(width);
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
