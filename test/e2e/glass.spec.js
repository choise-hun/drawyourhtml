// F3-3: 글래스 재질(FR-GLS-01) — 재질 구역(일반 | 글래스 · 프리셋 3 · 막대 3)·실행 취소 단계·저장 복구,
// 흐림 생성 요청 순번 가드(옮김·삭제·프로젝트 전환 뒤 늦게 끝난 결과 버림), 실패 시 반투명 채움 + 알림 1줄
const { test, expect } = require('@playwright/test');
const source =
  '<style>body{margin:0;height:390px;background:repeating-linear-gradient(90deg,#1d1d1f 0 10px,#fb5102 10px 20px)}' +
  'button{position:absolute;margin:0;border:0;background:#E6E6E4}</style>' +
  '<button style="left:40px;top:40px;width:160px;height:100px;border-radius:12px">가</button>' +
  '<button style="left:220px;top:200px;width:120px;height:80px">나</button>';
const hook = (p, name, ...args) =>
  p.evaluate(([n, a]) => window.__DYH_TEST__[n](...a), [name, args]);
const read = (p) => hook(p, 'getScene');
const node = async (p, text) => (await read(p)).nodes.find((n) => n.text.content === text);
const panel = (p) => p.locator('.properties');
const material = (p) => panel(p).getByRole('group', { name: '재질' });
const presets = (p) => panel(p).getByRole('group', { name: '글래스 프리셋' });
const slider = (p, name) => panel(p).getByRole('slider', { name });
const state = async (p, text) => hook(p, 'glassStatus', (await node(p, text)).id);
const ERROR = '배경 흐림을 만들지 못해 반투명 채움만 보여요';

async function setup(page) {
  await page.setViewportSize({ width: 1272, height: 800 });
  await page.goto('/');
  await page.waitForFunction(() => window.__DYH_TEST__);
  await hook(page, 'projectsIdle');
  await page.getByLabel('렌더 폭').selectOption('390');
  await page.locator('input[type=file]').setInputFiles({
    name: 'glass.html',
    mimeType: 'text/html',
    buffer: Buffer.from(source),
  });
  await expect.poll(async () => (await read(page))?.nodes.length).toBe(2);
  await page.locator('.layer').filter({ hasText: '가' }).click();
  await expect(material(page).getByRole('button', { name: '일반' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
}
const ready = (page, text = '가') =>
  expect.poll(async () => (await state(page, text)).state).toBe('ready');

// 실제 필터 설정 중 지정한 요청 한 건만 실패시킨다. 각 테스트는 별도 페이지를 쓴다.
async function failFilterAssignment(page, attempt) {
  await page.evaluate((attempt) => {
    const proto = CanvasRenderingContext2D.prototype;
    const filter = Object.getOwnPropertyDescriptor(proto, 'filter');
    let assignments = 0;
    Object.defineProperty(proto, 'filter', {
      ...filter,
      set(value) {
        if (!value.startsWith('blur(') || ++assignments !== attempt)
          filter.set.call(this, value);
      },
    });
  }, attempt);
}

test('재질 전환·프리셋·막대 = 각 실행 취소 1단계, 일반으로 되돌리면 원본 unchanged, 새로고침 복구', async ({ page }) => {
  await setup(page);
  const fill = (await node(page, '가')).style.fill;
  expect(fill).toMatch(/^#[0-9A-F]{6}$/);
  await material(page).getByRole('button', { name: '글래스' }).click();
  let n = await node(page, '가');
  // 기본 프리셋 밝게, 유리 색 = 지금 채움색, 퍼센트는 0–1
  expect(n.style.glass).toEqual({ blur: 12, tint: fill, tintOpacity: 0.3, highlight: 0.45 });
  expect(n.change).toEqual({
    status: 'modified',
    fields: ['style.glass'],
    before: { style: { glass: null } },
  });
  await expect(presets(page).getByRole('button', { name: '밝게' })).toHaveAttribute('aria-pressed', 'true');
  await ready(page);
  // 막대: 흐림 0–40, 채움·빛 0–100
  await expect(slider(page, '흐림')).toHaveAttribute('max', '40');
  await expect(slider(page, '채움')).toHaveAttribute('max', '100');
  await expect(slider(page, '테두리 빛')).toHaveAttribute('max', '100');

  await presets(page).getByRole('button', { name: '맑게' }).click();
  expect((await node(page, '가')).style.glass).toMatchObject({ blur: 20, tintOpacity: 0.15, highlight: 0.25 });
  // 흐림이 바뀌면 새 그림을 만든다
  await ready(page);
  await slider(page, '채움').fill('40');
  expect((await node(page, '가')).style.glass).toMatchObject({ blur: 20, tintOpacity: 0.4, highlight: 0.25 });
  await expect(presets(page).locator('[aria-pressed=true]')).toHaveCount(0);
  await expect(panel(page).getByText('40%')).toBeVisible();
  // 채움만 바꾸면 흐림 그림은 그대로(다시 만들지 않음)
  expect((await state(page, '가')).state).toBe('ready');
  // 유리 색: 배경색 대신 유리 색을 고른다(원래 채움색은 그대로 남아 일반으로 돌아갈 때 쓰인다)
  await expect(panel(page).getByLabel('배경색')).toHaveCount(0);
  await expect(panel(page).getByText('유리 색')).toBeVisible();

  await material(page).getByRole('button', { name: '일반' }).click();
  n = await node(page, '가');
  expect('glass' in n.style).toBe(false);
  expect(n.style.fill).toBe(fill);
  expect(n.change.status).toBe('unchanged');
  await expect(presets(page)).toHaveCount(0);

  // 일반 → 막대 → 프리셋 → 글래스 순서로 한 단계씩 되돌아간다
  const undo = () => page.keyboard.press('Control+z');
  await undo();
  expect((await node(page, '가')).style.glass).toMatchObject({ tintOpacity: 0.4 });
  await undo();
  expect((await node(page, '가')).style.glass).toMatchObject({ blur: 20, tintOpacity: 0.15 });
  await undo();
  expect((await node(page, '가')).style.glass).toMatchObject({ blur: 12, tintOpacity: 0.3 });
  await undo();
  expect('glass' in (await node(page, '가')).style).toBe(false);
  await page.keyboard.press('Control+Shift+z');
  const saved = (await node(page, '가')).style.glass;
  expect(saved).toMatchObject({ blur: 12 });

  // 저장 후 새로고침: style.glass 복구, 흐림 그림은 다시 만든다(저장본에 그림을 넣지 않음)
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  await page.reload();
  await page.waitForFunction(() => window.__DYH_TEST__);
  await hook(page, 'projectsIdle');
  expect((await node(page, '가')).style.glass).toEqual(saved);
  await ready(page);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('늦은 흐림 결과 버림: 옮김(새 요청이 먼저 끝남)·삭제·프로젝트 전환', async ({ page }) => {
  await setup(page);
  // ① 옮김: 첫 요청을 붙잡은 채 상자를 옮기면 새 요청이 생긴다. 새 것이 먼저, 옛 것이 나중에 끝나도
  //    옛 결과(옮기기 전 자리)는 버리고 지금 자리의 그림만 남는다.
  await hook(page, 'holdGlass');
  await material(page).getByRole('button', { name: '글래스' }).click();
  await expect.poll(() => hook(page, 'heldGlass')).toBe(1);
  const first = (await state(page, '가')).want;
  await page.locator('.layer').filter({ hasText: '가' }).click();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => hook(page, 'heldGlass')).toBe(2);
  const moved = await state(page, '가');
  expect(moved.want).not.toBe(first);
  expect(moved.state).toBe('pending');
  const settled = await hook(page, 'glassSettled');
  expect(await hook(page, 'releaseGlass', true)).toBe(2);
  await expect.poll(() => hook(page, 'glassSettled')).toBe(settled + 2);
  expect(await state(page, '가')).toEqual({ state: 'ready', want: moved.want, applied: moved.want });

  // ② 삭제: 흐림을 바꿔 새 요청을 붙잡은 채 상자를 지우면 결과를 버리고 오류도 알리지 않는다.
  await hook(page, 'holdGlass');
  await slider(page, '흐림').fill('30');
  await expect.poll(() => hook(page, 'heldGlass')).toBe(1);
  const id = (await node(page, '가')).id;
  await page.locator('.layer').filter({ hasText: '가' }).click();
  await page.keyboard.press('Delete');
  await expect(page.locator('.layer')).toHaveCount(1);
  await hook(page, 'releaseGlass');
  await expect.poll(() => hook(page, 'glassSettled')).toBe(settled + 3);
  expect(await hook(page, 'glassStatus', id)).toEqual({ state: 'none', want: null, applied: null });
  // 실행 취소로 되살리면 그 자리 그림을 다시 만든다
  await page.keyboard.press('Control+z');
  await ready(page);

  // ③ 프로젝트 전환: 다른 보드로 바뀐 뒤 끝난 결과는 쓰지 않는다. 돌아오면 새로 만든다.
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  await hook(page, 'holdGlass');
  await page.locator('.layer').filter({ hasText: '나' }).click();
  await material(page).getByRole('button', { name: '글래스' }).click();
  await expect.poll(() => hook(page, 'heldGlass')).toBe(1);
  const other = (await node(page, '나')).id;
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  page.once('dialog', (d) => d.accept('두번째'));
  await page.getByRole('button', { name: '새 프로젝트' }).click();
  await hook(page, 'projectsIdle');
  expect(await read(page)).toBeNull();
  const before = await hook(page, 'glassSettled');
  await hook(page, 'releaseGlass');
  await expect.poll(() => hook(page, 'glassSettled')).toBe(before + 1);
  expect(await hook(page, 'glassStatus', other)).toEqual({ state: 'none', want: null, applied: null });
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('combobox', { name: '프로젝트' }).selectOption({ label: '기본 프로젝트' });
  await hook(page, 'projectsIdle');
  await ready(page, '나');
  await ready(page, '가');
});

test('같은 키로 되돌린 뒤에도 오래된 글래스 실패 폐기 (DEF-017)', async ({ page }) => {
  await setup(page);
  await failFilterAssignment(page, 3);
  await hook(page, 'holdGlass');
  await material(page).getByRole('button', { name: '글래스' }).click();
  await expect.poll(() => hook(page, 'heldGlass')).toBe(1);
  const initial = (await state(page, '가')).want;
  await presets(page).getByRole('button', { name: '맑게' }).click();
  await expect.poll(() => hook(page, 'heldGlass')).toBe(2);
  await presets(page).getByRole('button', { name: '밝게' }).click();
  await expect.poll(() => hook(page, 'heldGlass')).toBe(3);
  expect((await state(page, '가')).want).toBe(initial);

  // 먼저 최신 밝게, 그다음 맑게, 마지막으로 실패할 첫 밝게를 완료한다.
  const before = await hook(page, 'glassSettled');
  expect(await hook(page, 'releaseGlass', true)).toBe(3);
  await expect.poll(() => hook(page, 'glassSettled')).toBe(before + 3);
  expect(await state(page, '가')).toEqual({ state: 'ready', want: initial, applied: initial });
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('일반 재질로 돌아온 뒤 오래된 글래스 실패 알림 폐기 (DEF-017)', async ({ page }) => {
  await setup(page);
  await failFilterAssignment(page, 1);
  await hook(page, 'holdGlass');
  await material(page).getByRole('button', { name: '글래스' }).click();
  await expect.poll(() => hook(page, 'heldGlass')).toBe(1);
  await material(page).getByRole('button', { name: '일반' }).click();

  const before = await hook(page, 'glassSettled');
  expect(await hook(page, 'releaseGlass')).toBe(1);
  await expect.poll(() => hook(page, 'glassSettled')).toBe(before + 1);
  expect(await state(page, '가')).toEqual({ state: 'none', want: null, applied: null });
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('흐림 생성 실패 → 반투명 채움 + 알림 1줄, 값은 JSON에 그대로, 흐림을 바꾸면 다시 시도', async ({ page }) => {
  await setup(page);
  // 캔버스 흐림 필터를 못 쓰는 환경을 흉내 낸다(필터 설정이 무시됨).
  await page.evaluate(() => {
    const proto = CanvasRenderingContext2D.prototype;
    const d = Object.getOwnPropertyDescriptor(proto, 'filter');
    window.__restoreFilter = () => Object.defineProperty(proto, 'filter', d);
    Object.defineProperty(proto, 'filter', { configurable: true, get: d.get, set() {} });
  });
  await material(page).getByRole('button', { name: '글래스' }).click();
  await expect(page.getByRole('alert')).toContainText(ERROR);
  expect(await state(page, '가')).toMatchObject({ state: 'failed' });
  expect((await node(page, '가')).style.glass).toMatchObject({ blur: 12, tintOpacity: 0.3 });
  // 실패한 키는 다시 요청하지 않는다(채움만 바꿔도 알림이 또 뜨지 않음)
  await page.getByRole('alert').getByRole('button', { name: '닫기' }).click();
  await slider(page, '채움').fill('50');
  expect(await state(page, '가')).toMatchObject({ state: 'failed' });
  await expect(page.getByRole('alert')).toHaveCount(0);
  // 흐림 값을 바꾸면 다시 만든다
  await page.evaluate(() => window.__restoreFilter());
  await slider(page, '흐림').fill('16');
  await ready(page);
  await expect(page.getByRole('alert')).toHaveCount(0);
});
