const { test, expect } = require('@playwright/test');
const { checkLayout } = require('../support/layout-check');
const { setRenderWidth } = require('../support/project-ui');

async function openBoard(page) {
  await setRenderWidth(page, 390);
  await page.locator('input[type=file]').setInputFiles({
    name: 'zoom.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<style>body{margin:0;height:300px;background:#aec0d2}button{position:absolute;left:40px;top:40px;width:100px;height:40px}</style><button>확대 기준</button>'),
  });
  await expect(page.locator('.layer')).toHaveCount(1);
}

for (const width of [390, 768, 1150, 1280]) {
  test('EDIT-1 배치 ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    const lens = page.getByRole('button', { name: '돋보기' });
    const zoom = page.locator('button.tb-zoom');
    if (width < 1150) {
      await expect(page.getByText('데스크톱(폭 1150px 이상)에서 열어 주세요')).toBeVisible();
      await expect(page.getByRole('toolbar')).toBeHidden();
    } else {
      await expect(lens).toBeDisabled();
      await expect(zoom).toHaveText('—');
      await expect(zoom).toBeDisabled();
      await openBoard(page);
      await expect(page.locator('[data-align-group="editTools:center-y@1150"]')).toHaveCount(10);
      await expect(page.locator('button[aria-label="이동"] + button')).toHaveAccessibleName('돋보기');
      await lens.click();
      await expect(lens).toHaveAttribute('aria-pressed', 'true');
      await zoom.click();
      await expect(page.locator('input.tb-zoom')).toBeFocused();
      expect((await checkLayout(page, { width })).fails).toEqual([]);
      await page.keyboard.press('Escape');
    }
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    if (process.env.LAYOUT_SHOTS)
      await page.screenshot({ path: 'test-results/layout-shots/edit-zoom-' + width + '.png', fullPage: true });
  });
}

const view = page => page.evaluate(() => window.__DYH_TEST__.viewState());
async function enter(page, value, key = 'Enter') {
  await page.locator('button.tb-zoom').click();
  const input = page.locator('input.tb-zoom');
  expect(await input.evaluate(el => el.value === el.value.slice(el.selectionStart, el.selectionEnd))).toBe(true);
  if (value !== null) await input.fill(value);
  await input.press(key);
}
function fixed(before, after, point) {
  point.forEach((x, i) => {
    const doc = (x - before.offset[i]) / before.zoom;
    expect(Math.abs(doc * after.zoom + after.offset[i] - x)).toBeLessThanOrEqual(1);
  });
}

test('EDIT-1 클릭 기준점·단계·선택·문맥 메뉴', async ({ page }) => {
  await page.goto('/');
  await openBoard(page);
  const layer = page.locator('.layer');
  await layer.click();
  const scene = () => page.evaluate(() => {
    const { exportedAt, image: { fileName, ...image }, ...data } = window.__DYH_TEST__.getScene();
    return { ...data, image, status: window.__DYH_TEST__.saveStatus() };
  });
  const original = await scene();
  const stage = await page.locator('.upper-canvas').boundingBox();
  const fit = await view(page);
  await enter(page, '100');
  fixed(fit, await view(page), [stage.width / 2, stage.height / 2]);
  const lens = page.getByRole('button', { name: '돋보기' });
  await lens.press('Space');
  await expect(lens).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => {
    window.menus = [];
    window.addEventListener('contextmenu', ev => window.menus.push(ev.defaultPrevented));
  });
  async function click(button, expected) {
    const before = await view(page);
    await page.mouse.click(stage.x + 230, stage.y + 245, { button });
    await expect(page.locator('button.tb-zoom')).toHaveText(expected + '%');
    const after = await view(page);
    expect(after.zoom).toBe(expected / 100);
    fixed(before, after, [230, 245]);
  }
  await click('left', 125);
  await click('right', 100);
  expect(await page.evaluate(() => window.menus)).toEqual([true]);
  await enter(page, ' 137% ', 'Tab');
  await click('left', 150);
  await enter(page, '137');
  await click('right', 125);
  for (const n of [100, 75, 67, 50, 33, 25, 15, 10, 10]) await click('right', n);
  for (const n of [15, 25, 33, 50, 67, 75, 100, 125, 150, 200, 300, 400, 400]) await click('left', n);
  await expect(layer).toHaveAttribute('aria-pressed', 'true');
  expect(await scene()).toEqual(original);
  expect((await view(page)).undo).toBe(fit.undo);
  await page.keyboard.press('Escape');
  await expect(lens).toHaveAttribute('aria-pressed', 'false');
  await page.mouse.click(stage.x + 230, stage.y + 245, { button: 'right' });
  expect(await page.evaluate(() => window.menus.at(-1))).toBe(false);
});

test('EDIT-1 입력 검증·실수 유지·휠·Space 이동·폭 맞춤', async ({ page }) => {
  await page.goto('/');
  await openBoard(page);
  const fit = await view(page);
  const input = page.locator('input.tb-zoom');
  const error = page.getByText('10~400 사이의 정수를 입력하세요');
  await page.locator('button.tb-zoom').press('Space');
  await expect(input).toBeFocused();
  await input.press('Escape');
  await expect(page.locator('button.tb-zoom')).toBeFocused();
  await page.locator('button.tb-zoom').press('Enter');
  for (const key of ['Enter', 'Escape']) {
    await input.dispatchEvent('keydown', { key, isComposing: true, bubbles: true });
    await expect(input).toBeFocused();
  }
  await input.press('m');
  await input.press('Space');
  await expect(page.getByRole('button', { name: '선택', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await input.press('Escape');
  for (const value of ['9', '401', '', 'abc', '12.5', '1e2']) {
    await enter(page, value);
    await expect(error).toBeVisible();
    await expect(input).toBeFocused();
    await input.press('Escape');
    await expect(error).toBeHidden();
    expect(await view(page)).toEqual(fit);
  }
  await enter(page, '0', 'Tab');
  await expect(error).toBeVisible();
  await expect(input).toHaveCount(0);
  await enter(page, null);
  expect(await view(page)).toEqual(fit);
  await enter(page, '150', 'Escape');
  expect(await view(page)).toEqual(fit);
  await enter(page, '100');
  await page.locator('.layer').click();
  const lens = page.getByRole('button', { name: '돋보기' });
  await lens.click();
  const stage = await page.locator('.upper-canvas').boundingBox();
  const x = stage.x + 200, y = stage.y + 200;
  await page.mouse.move(x, y);
  const before = await view(page);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -1);
  await page.keyboard.up('Control');
  await expect.poll(async () => (await view(page)).zoom).toBeGreaterThan(1);
  const wheel = await view(page);
  fixed(before, wheel, [200, 200]);
  await expect(page.locator('button.tb-zoom')).toHaveText('100%');
  await enter(page, null);
  expect(await view(page)).toEqual(wheel);
  await page.mouse.click(x, y, { button: 'right' });
  expect((await view(page)).zoom).toBe(1);
  const base = await view(page);
  await page.mouse.wheel(0, 30);
  await expect.poll(async () => (await view(page)).offset[1]).toBeCloseTo(base.offset[1] - 30);
  await page.keyboard.down('Space');
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 20, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  const moved = await view(page);
  await expect(page.locator('.layer')).toHaveAttribute('aria-pressed', 'true');
  expect(moved.offset[0]).toBeCloseTo(base.offset[0] + 60);
  expect(moved.offset[1]).toBeCloseTo(base.offset[1] - 10);
  await expect(lens).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.click(x, y);
  expect((await view(page)).zoom).toBe(1.25);
  await page.getByRole('button', { name: '폭 맞춤' }).click();
  expect(await view(page)).toEqual(fit);
});

test('EDIT-1 기존 화면 위에 새 파일 로드 중 배율 잠금', async ({ page }) => {
  await page.goto('/');
  await openBoard(page);
  const lens = page.getByRole('button', { name: '돋보기' });
  await lens.click();
  const initial = await view(page);
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      if (this.name === 'wait.html') await new Promise(resolve => { window.releaseRead = resolve; });
      return read.call(this);
    };
  });
  page.once('dialog', dialog => dialog.accept());
  await page.locator('input[type=file]').setInputFiles({
    name: 'wait.html', mimeType: 'text/html', buffer: Buffer.from('<p>새 화면</p>'),
  });
  await page.waitForFunction(() => !!window.releaseRead);
  await expect(page.locator('button.tb-zoom')).toHaveText('—');
  await expect(lens).toBeDisabled();
  const stage = await page.locator('.upper-canvas').boundingBox();
  await page.mouse.click(stage.x + 42, stage.y + 42);
  expect(await view(page)).toEqual(initial);
  await page.evaluate(() => window.releaseRead());
  await expect(page.locator('.layer')).toContainText('새 화면');
  await expect(lens).toBeEnabled();
});

test('EDIT-1 보기 전용에서도 배율만 조작', async ({ page }) => {
  const { installFakeCloud } = require('../support/fake-cloud');
  const cloud = await installFakeCloud(page);
  await page.goto('/');
  await openBoard(page);
  await page.getByRole('button', { name: '이 기기에만 저장 ▾' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Google로 계속' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '올리기' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
  await expect(page.locator('.save-state')).toHaveText('저장됨 · 동기화됨');
  const id = await page.evaluate(() => window.__DYH_TEST__.projectsIdle());
  cloud.projects.get(id).role = 'viewer';
  await page.reload();
  await expect(page.locator('.save-state')).toHaveText('보기 전용이에요');
  await enter(page, '137');
  await page.getByRole('button', { name: '돋보기' }).click();
  await page.locator('.upper-canvas').click();
  await expect(page.locator('button.tb-zoom')).toHaveText('150%');
  await page.keyboard.press('m');
  await expect(page.getByRole('button', { name: '마스킹', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: '돋보기' })).toHaveAttribute('aria-pressed', 'true');
  expect((await view(page)).undo).toBe(false);
});

test('EDIT-1 파일 선택 줄이 배율 오류를 가리지 않는다', async ({ page }) => {
  await page.goto('/?deviceFiles=1');
  await openBoard(page);
  await expect(page.locator('.design-bar')).toBeVisible();
  await enter(page, '401');
  const error = page.getByText('10~400 사이의 정수를 입력하세요');
  await expect(error).toBeVisible();
  expect(await error.evaluate(el => {
    const r = el.getBoundingClientRect();
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el;
  })).toBe(true);
});
