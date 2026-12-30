const { test, expect } = require('@playwright/test');
const { openPlayer, button, screen, click, drag, hook, marks, request, V3, palette } = require('../support/annotations');
const { checkLayout } = require('../support/layout-check');

const menu = page => page.getByRole('menu', { name: '요소 편집' });
const item = (page, name) => menu(page).getByRole('menuitem', { name, exact: true });
const nodes = async page => (await hook(page, 'getScene')).nodes;
async function right(page, x, y) {
  await page.mouse.click(...await screen(page, x, y), { button: 'right' });
  await expect(menu(page)).toBeVisible({ timeout: 1500 });
}
async function shot(page, width, state) {
  if (process.env.LAYOUT_SHOTS)
    await page.screenshot({ path: process.env.LAYOUT_SHOTS + '/elements-' + width + '-' + state + '.png' });
  expect((await checkLayout(page, { width })).fails).toEqual([]);
}
for (const width of [390, 768, 1150, 1280]) {
  test('요소 메뉴 배치 ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    if (width < 1150) {
      await expect(page.getByText('데스크톱(폭 1150px 이상)에서 열어 주세요')).toBeVisible();
      return shot(page, width, 'blocked');
    }
    await openPlayer(page);
    await right(page, 580, 165);
    await expect(item(page, '붙여넣기')).toHaveAttribute('aria-disabled', 'true');
    await shot(page, width, 'menu');
    await item(page, '크기 조정').click();
    const dialog = page.getByRole('dialog', { name: '크기 조정' });
    await expect(dialog.locator('[data-align-group="elementSize:left,right"]')).toHaveCount(2);
    await shot(page, width, 'resize');
    await dialog.getByLabel('너비').fill('0');
    await button(dialog, '적용').click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
}
for (const ai of [false, true]) {
  test((ai ? 'AI 표시' : '기본') + ' 시안 요소 선택·메뉴·이력', async ({ page }) => {
    await page.goto('/');
    await openPlayer(page);
    if (ai) await button(page, 'AI 표시').click();
    await click(page, 580, 165);
    await expect(page.locator('.layer[aria-pressed=true]')).toContainText('0:14', { timeout: 1500 });
    if (ai) await expect(palette(page)).toBeVisible();
    await right(page, 715, 166);
    await expect(page.locator('.layer[aria-pressed=true]')).toContainText('0:22');
    await item(page, '크기 조정').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('너비').fill('156');
    await dialog.getByLabel('높이').fill('60');
    await button(dialog, '적용').click();
    const changed = await nodes(page);
    expect(changed.find(n => n.bbox.w === 156).bbox.h).toBe(60);
    await right(page, 715, 166);
    await item(page, '복사').click();
    await right(page, 400, 240);
    await item(page, '붙여넣기').click();
    const pasted = await nodes(page);
    expect(pasted).toHaveLength(5);
    expect(new Set(pasted.map(n => n.id)).size).toBe(5);
    expect(pasted[4].bbox.x).toBeCloseTo(400, -1);
    await right(page, 410, 251);
    await item(page, '잘라내기').click();
    expect(await nodes(page)).toEqual(changed);
    await page.keyboard.press('Control+v');
    expect(await nodes(page)).toHaveLength(5);
    await right(page, 425, 265);
    await item(page, '삭제').click();
    expect(await nodes(page)).toEqual(changed);
    await page.keyboard.press('Control+z');
    expect(await nodes(page)).toHaveLength(5);
    expect(await marks(page)).toEqual([]);
    if (ai) await expect(palette(page)).toBeVisible();
  });
}
test('표시 선 우클릭은 시안과 분리하고 복사한 표시를 일반 요소로 붙이지 않는다', async ({ page }) => {
  await page.goto('/');
  await openPlayer(page);
  const before = await nodes(page);
  await button(page, 'AI 표시').click();
  await request(page, V3[0]);
  await right(page, 600, 139);
  await item(page, '잘라내기').click();
  expect((await marks(page))[0].marks).toHaveLength(1);
  await button(page, '선택').click();
  await right(page, 580, 165);
  await expect(item(page, '붙여넣기')).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
  await button(page, 'AI 표시').click();
  await right(page, 400, 250);
  await item(page, '붙여넣기').click();
  expect(await marks(page)).toHaveLength(2);
  expect(await nodes(page)).toEqual(before);
});

test('AI 표시에서 선택 후 끌면 요소를 옮기고, 빈 곳에서 끌면 표시를 그린다', async ({ page }) => {
  await page.goto('/');
  await openPlayer(page);
  await button(page, 'AI 표시').click();
  await click(page, 580, 165);
  const before = await nodes(page);
  await drag(page, 580, 165, -120, 80);
  const moved = await nodes(page);
  expect(moved.find(n => n.text.content === '0:14').bbox.x).toBeCloseTo(432, -1);
  expect(await marks(page)).toEqual([]);
  await page.keyboard.press('Control+z');
  expect(await nodes(page)).toEqual(before);
  await right(page, 580, 165);
  await click(page, 310, 260);
  await expect(menu(page)).toBeHidden();
  await drag(page, 305, 270, 100, 60);
  expect(await marks(page)).toHaveLength(1);
  expect(await nodes(page)).toEqual(before);
});

test('AI 표시의 크기 조정·복사·삭제와 보드 교체 시 클립보드 초기화', async ({ page }) => {
  await page.goto('/');
  await openPlayer(page);
  await button(page, 'AI 표시').click();
  await request(page, V3[0]);
  await right(page, 600, 139);
  await item(page, '크기 조정').click();
  await page.getByRole('dialog').getByLabel('너비').fill('180');
  await button(page.getByRole('dialog'), '적용').click();
  expect((await marks(page))[0].marks[0].bbox.w).toBe(180);
  await right(page, 600, 139);
  await item(page, '복사').click();
  await right(page, 350, 250);
  await item(page, '붙여넣기').click();
  const list = await marks(page);
  expect(list[1].marks[0].id).not.toBe(list[0].marks[0].id);
  await right(page, 400, 250);
  await item(page, '삭제').click();
  expect(await marks(page)).toEqual(list.slice(0,1));
  await page.locator('.layer').filter({ hasText: '0:22' }).click();
  await expect(palette(page)).toBeVisible();
  await page.keyboard.press('Control+c');
  await button(page, '선택').click();
  await right(page, 580, 165);
  await expect(item(page, '붙여넣기')).not.toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
  page.once('dialog', dialog => dialog.accept());
  await page.locator('input[type=file]').setInputFiles({
    name: 'next.html', mimeType: 'text/html',
    buffer: Buffer.from('<style>body{margin:0;height:500px}button{width:150px;height:60px}</style><button>다음</button>'),
  });
  await expect(page.locator('.layer')).toHaveCount(1);
  await right(page, 60, 30);
  await expect(item(page, '붙여넣기')).toHaveAttribute('aria-disabled', 'true');
});

test('묶음 우클릭 복사와 키보드 붙여넣기는 새 묶음 하나로 저장된다', async ({ page }) => {
  await page.goto('/');
  await openPlayer(page);
  await click(page, 580, 165);
  await page.keyboard.down('Shift');
  await click(page, 715, 165);
  await page.keyboard.up('Shift');
  await page.keyboard.press('Control+g');
  const source = (await hook(page, 'getScene')).groups;
  expect(source).toHaveLength(1);
  await button(page, 'AI 표시').click();
  await right(page, 580, 165);
  await page.keyboard.press('ArrowDown');
  await expect(item(page, '복사')).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+v');
  const copy = await hook(page, 'getScene');
  expect(copy.groups).toHaveLength(2);
  expect(copy.groups[1].id).not.toBe(source[0].id);
  expect(copy.nodes.slice(-2).map(n => n.groupId)).toEqual([copy.groups[1].id, copy.groups[1].id]);
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  await page.reload();
  await expect(page.locator('.upper-canvas')).toBeVisible();
  await expect.poll(async () => (await hook(page, 'getScene'))?.groups).toEqual(copy.groups);
});

test('미리보기에서 우클릭과 잘라내기·붙여넣기는 시안에 영향을 주지 않는다', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles('test/fixtures/dyh-spec-v1.html');
  await button(page, '미리보기').click();
  await expect.poll(async () => (await hook(page, 'viewState')).centered).toBe(true);
  const before = await nodes(page);
  const box = before[0].bbox;
  await page.mouse.click(...await screen(page, box.x + box.w / 2, box.y + box.h / 2), { button: 'right' });
  await expect(menu(page)).toHaveCount(0);
  await page.keyboard.press('Control+x');
  await page.keyboard.press('Control+v');
  expect(await nodes(page)).toEqual(before);
});

test('AI 요청 글은 글자 크기를 바꾸고 숨긴 표시는 요소 선택을 가로채지 않는다', async ({ page }) => {
  await page.goto('/');
  await openPlayer(page);
  await button(page, 'AI 표시').click();
  await request(page, { rects: [], at: [550, 150], note: '겹치는 글자 확인' });
  await right(page, 577, 159);
  await item(page, '크기 조정').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('글자 크기').fill('24');
  await button(dialog, '적용').click();
  expect((await marks(page))[0].note.text.fontSize).toBe(24);
  await button(page, '표시 숨기기').click();
  await click(page, 577, 159);
  await expect(page.locator('.layer[aria-pressed=true]')).toContainText('0:14');
  await expect(button(page, '표시 보이기')).toBeVisible();
  await right(page, 577, 159);
  await expect(menu(page)).toHaveAccessibleName('시안 요소 편집');
});
