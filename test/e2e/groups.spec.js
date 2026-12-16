// F3-2: 한 단계 그룹(FR-GRP-01·02) — 만들기·풀기·실행 취소 왕복, 클릭 묶음·더블클릭 개별,
// 레이어 그룹 행 접기·펴기, 새로고침 복구, 파츠 두 번 놓기 = 서로 다른 그룹
const { test, expect } = require('@playwright/test');
const { setRenderWidth } = require('./support/project-ui');
const source =
  '<style>body{margin:0;height:390px;background:#aec0d2}button{position:absolute;margin:0}</style>' +
  '<button style="left:40px;top:40px;width:120px;height:60px">가</button>' +
  '<button style="left:200px;top:150px;width:80px;height:40px">나</button>' +
  '<button style="left:300px;top:260px;width:60px;height:30px">다</button>';
const hook = (p, name) => p.evaluate((n) => window.__DYH_TEST__[n](), name);
const read = (p) => hook(p, 'getScene');
const order = async (p) => (await read(p)).nodes.map((n) => n.text.content);
const groupOf = async (p) =>
  Object.fromEntries((await read(p)).nodes.map((n) => [n.text.content, n.groupId]));
const panel = (p) => p.locator('.properties');
const layer = (p, name) => p.locator('.layer').filter({ hasText: name });

/** 뷰포트 1316px(레일 44 + 패널 460) → 무대 812px, 390px 보드 폭 맞춤 = 정확히 2배. 씬 좌표 → 화면 좌표 함수를 돌려준다. */
async function setup(page) {
  await page.setViewportSize({ width: 1316, height: 800 });
  await page.goto('/');
  await page.waitForFunction(() => window.__DYH_TEST__);
  await hook(page, 'projectsIdle');
  await setRenderWidth(page, 390);
  await page.locator('input[type=file]').setInputFiles({
    name: 'group.html',
    mimeType: 'text/html',
    buffer: Buffer.from(source),
  });
  await expect.poll(async () => (await read(page))?.nodes.length).toBe(3);
  await expect(page.locator('output')).toHaveText('200%');
  const stage = await page.locator('.upper-canvas').boundingBox();
  return (x, y) => [stage.x + 16 + x * 2, stage.y + 16 + y * 2];
}
/** 가(맨 아래)와 다(맨 위)를 Shift+클릭으로 골라 Ctrl+G */
async function groupFirstAndLast(page, at) {
  await page.mouse.click(...at(100, 70));
  await page.keyboard.down('Shift');
  await page.mouse.click(...at(330, 275));
  await page.keyboard.up('Shift');
  await expect(panel(page).getByText('2개 선택')).toBeVisible();
  await page.keyboard.press('Control+g');
  await expect(page.locator('.group-name')).toHaveText(['그룹 1']);
}

test('그룹 만들기 → 클릭 묶음·끌기 → 더블클릭 개별 → 풀기 → 실행 취소 왕복', async ({ page }) => {
  const at = await setup(page);
  expect(await order(page)).toEqual(['가', '나', '다']);
  await groupFirstAndLast(page, at);
  // 맨 위 구성원(다) 자리로 z를 모은다 → 나 · 가 · 다
  expect(await order(page)).toEqual(['나', '가', '다']);
  const s = await read(page);
  expect(s.groups).toHaveLength(1);
  expect(s.groups[0]).toMatchObject({
    name: '그룹 1',
    bbox: { x: 40, y: 40, w: 320, h: 250 },
  });
  expect(await groupOf(page)).toEqual({ 나: null, 가: s.groups[0].id, 다: s.groups[0].id });
  // 레이어: 그룹 행(펼침) + 들여쓴 자식 2(위 → 아래), 나는 그룹 밖
  await expect(page.getByRole('button', { name: '그룹 1 하위 요소' })).toHaveAttribute(
    'aria-expanded',
    'true'
  );
  await expect(page.locator('.layer.in')).toHaveText([/다/, /가/]);
  await expect(page.locator('.layer')).toHaveCount(3);

  // 빈 곳을 눌러 해제 → 가 하나를 클릭해도 묶음 전체가 잡히고, 바로 끌면 함께 움직인다.
  await page.mouse.click(...at(370, 20));
  await expect(panel(page).getByText('2개 선택')).toBeHidden();
  await page.mouse.click(...at(100, 70));
  await expect(panel(page).getByText('2개 선택')).toBeVisible();
  await expect(page.locator('.group-name')).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.click(...at(370, 20));
  const [x0, y0] = at(100, 70);
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x0 + 40, y0 + 20, { steps: 6 });
  await page.mouse.up();
  const moved = (await read(page)).nodes;
  const dx = (name) =>
    moved.find((n) => n.text.content === name).bbox.x -
    s.nodes.find((n) => n.text.content === name).bbox.x;
  expect(dx('가')).toBeGreaterThan(10);
  expect(Math.abs(dx('가') - dx('다'))).toBeLessThan(0.5);
  expect(dx('나')).toBe(0);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await read(page)).nodes[1].bbox.x).toBe(40);

  // 더블클릭 = 그 요소만(묶음 안 개별 선택)
  await page.mouse.dblclick(...at(100, 70));
  await expect(panel(page).getByText('2개 선택')).toBeHidden();
  await expect(layer(page, '가')).toHaveAttribute('aria-pressed', 'true');
  await expect(layer(page, '다')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.group-name')).toHaveAttribute('aria-pressed', 'false');

  // 하나만 골라도 Ctrl+Shift+G는 그 그룹 전체를 풀고, 요소들은 선택된 채 남는다.
  await page.keyboard.press('Control+Shift+G');
  await expect(page.locator('.group-name')).toHaveCount(0);
  await expect(panel(page).getByText('2개 선택')).toBeVisible();
  expect((await read(page)).groups).toEqual([]);
  expect(await groupOf(page)).toEqual({ 나: null, 가: null, 다: null });
  // 풀기는 z를 되돌리지 않는다(묶을 때 모은 순서 유지)
  expect(await order(page)).toEqual(['나', '가', '다']);

  // 실행 취소: 풀기 → 묶음 복귀(이름 유지), 한 번 더 → 묶기 전 순서
  await page.keyboard.press('Control+z');
  await expect(page.locator('.group-name')).toHaveText(['그룹 1']);
  expect((await read(page)).groups[0].id).toBe(s.groups[0].id);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.group-name')).toHaveCount(0);
  expect(await order(page)).toEqual(['가', '나', '다']);
  // 다시 실행 → 다시 묶임
  await page.keyboard.press('Control+Shift+z');
  await expect(page.locator('.group-name')).toHaveText(['그룹 1']);
});

test('그룹 행 접기·펴기, 이름 행 = 묶음 선택, 새로고침 복구, 입력 중 단축키 무시', async ({ page }) => {
  const at = await setup(page);
  await groupFirstAndLast(page, at);
  const caret = page.getByRole('button', { name: '그룹 1 하위 요소' });
  await caret.click();
  await expect(caret).toHaveAttribute('aria-expanded', 'false');
  await expect(caret).toHaveText('▸');
  await expect(page.locator('.layer.in').first()).toBeHidden();
  await caret.click();
  await expect(caret).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.layer.in')).toHaveCount(2);

  // 자식 행 = 그 요소만, 그룹 이름 행 = 묶음 전체
  await layer(page, '다').click();
  await expect(panel(page).getByText('2개 선택')).toBeHidden();
  await page.locator('.group-name').click();
  await expect(panel(page).getByText('2개 선택')).toBeVisible();

  // 속성 입력란에서 Ctrl+Shift+G는 무시(FR-EDT-08과 같은 규칙)
  await layer(page, '나').click();
  await panel(page).locator('input').first().focus();
  await page.keyboard.press('Control+Shift+G');
  await expect(page.locator('.group-name')).toHaveText(['그룹 1']);

  const before = await read(page);
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  await page.reload();
  await page.waitForFunction(() => window.__DYH_TEST__);
  await hook(page, 'projectsIdle');
  await expect(page.locator('.group-name')).toHaveText(['그룹 1']);
  const after = await read(page);
  expect(after.groups).toEqual(before.groups);
  expect(after.nodes.map((n) => n.groupId)).toEqual(before.nodes.map((n) => n.groupId));
  // 복구 뒤에도 클릭 = 묶음
  const at2 = await (async () => {
    const stage = await page.locator('.upper-canvas').boundingBox();
    const z = parseInt(await page.locator('output').textContent(), 10) / 100;
    return (x, y) => [stage.x + 16 + x * z, stage.y + 16 + y * z];
  })();
  await page.mouse.click(...at2(330, 275));
  await expect(panel(page).getByText('2개 선택')).toBeVisible();
});

test('그룹을 파츠로 저장해 두 번 놓으면 서로 다른 그룹 id·새 이름', async ({ page }) => {
  const at = await setup(page);
  await groupFirstAndLast(page, at);
  await page.getByRole('tab', { name: /^파츠/ }).click();
  const before = await hook(page, 'partsSettled');
  page.once('dialog', (d) => d.accept('묶음'));
  await page.getByRole('button', { name: '선택 요소 저장' }).click();
  await expect.poll(() => hook(page, 'partsSettled')).toBeGreaterThan(before);
  const parts = await hook(page, 'getParts');
  expect(parts[0].nodes.map((n) => n.groupId)).toEqual([
    parts[0].nodes[0].groupId,
    parts[0].nodes[0].groupId,
  ]);
  const card = page.getByRole('list', { name: '파츠 목록' }).getByRole('listitem').first();
  const stage = page.locator('.stage .upper-canvas');
  for (const position of [
    { x: 200, y: 200 },
    { x: 500, y: 500 },
  ]) {
    const settled = await hook(page, 'dropsSettled');
    await card.dragTo(stage, { targetPosition: position });
    await expect.poll(() => hook(page, 'dropsSettled')).toBeGreaterThan(settled);
  }
  const s = await read(page);
  expect(s.nodes).toHaveLength(7);
  expect(s.groups.map((g) => g.name)).toEqual(['그룹 1', '그룹 2', '그룹 3']);
  expect(new Set(s.groups.map((g) => g.id)).size).toBe(3);
  // 놓은 묶음마다 두 리프가 같은 새 그룹
  const placed = s.nodes.filter((n) => n.origin === 'library');
  expect(placed.map((n) => n.groupId)).toEqual([
    s.groups[1].id,
    s.groups[1].id,
    s.groups[2].id,
    s.groups[2].id,
  ]);
  await page.getByRole('tab', { name: '레이어' }).click();
  await expect(page.locator('.group-name')).toHaveText(['그룹 3', '그룹 2', '그룹 1']);
});
