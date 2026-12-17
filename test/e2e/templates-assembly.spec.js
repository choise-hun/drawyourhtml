// TPL-2c 조립 3분할(명세 §2.1·§6.1, V9, 계약 화면계약_TPL_선택함.md §8): 미리보기 → 요청·응답 → 편집기로 가져오기.
const { test, expect } = require('@playwright/test');

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

const hook = (page, name, ...args) => page.evaluate(([n, a]) => window.__DYH_TEST__[n](...a), [name, args]);
const nav = (p) => p.getByRole('navigation', { name: '작업 공간' });
const check = (p, title) => p.locator('.tpl-card', { hasText: title }).getByRole('checkbox');
const chip = (p) => p.getByRole('button', { name: /^선택함 \d+개$/ });
const dialog = (p) => p.getByRole('dialog', { name: 'AI 요청' });
const target = (p) => p.getByRole('dialog', { name: /어느 프로젝트/ });
const mid = (p) => p.getByRole('region', { name: '조합 미리보기' });
const view = (p, title = '주문 목록') => mid(p).frameLocator(`iframe[title="${title} 미리보기"]`);
const take = (p) => p.getByRole('button', { name: /편집기로 가져오기$/ });
const scene = (p) => hook(p, 'getScene');
const texts = async (p) => (await scene(p)).nodes.map((n) => n.text?.content).filter(Boolean);
const ref = (id, version = 1) => ({ id, version });
const ADD = [{ area: '날짜 필터', description: '날짜로 좁히는 필터', reason: '후보에 없어서' }];

async function start(page) {
  await page.goto('/?deviceFiles=1');
  await page.waitForFunction(() => window.__DYH_TEST__);
  await hook(page, 'projectsIdle');
}
async function addFile(page, title) {
  await page.locator('input[type=file]').setInputFiles({
    name: title + '.html', mimeType: 'text/html',
    buffer: Buffer.from(`<body style="margin:0;height:400px"><button style="position:absolute;left:30px;top:20px">편집 ${title}</button></body>`),
  });
  await expect.poll(async () => (await scene(page))?.source.fileName).toBe(title + '.html');
}
async function bag(page, titles = ['주문 목록']) {
  await nav(page).getByRole('button', { name: '템플릿', exact: true }).click();
  for (const t of titles) await check(page, t).click();
  await chip(page).click();
}
/** 요청을 복사해 본문을 돌려준다. 창은 열어 둔다 */
async function request(page, phase = '기획', width = '1280px') {
  if (!(await dialog(page).count())) await page.getByRole('button', { name: 'AI 요청' }).click();
  const d = dialog(page);
  await d.getByRole('group', { name: '요청 단계' }).getByRole('button', { name: phase }).click();
  await d.getByLabel('목적').fill('예약 내역을 날짜로 찾기');
  await d.getByLabel('대상 사용자').fill('운영 담당자');
  await d.getByLabel('주요 행동').fill('예약 검색');
  if (await d.getByRole('radio', { name: width }).count()) await d.getByRole('radio', { name: width }).check();
  await d.getByRole('button', { name: phase + ' 요청 복사' }).click();
  await expect(d.getByText('복사했어요. 외부 AI에')).toBeVisible();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  return JSON.parse(text.slice(text.indexOf('{')));
}
const answer = (req, sel = {}, over = {}) => ({
  schema: 'dyh.choice/v1', requestId: req.requestId, phase: req.phase, catalogVersion: req.catalogVersion,
  result: 'selected', reason: '표와 검색이 목적에 맞아요',
  selection: {
    screen: ref('order-list'), preset: req.preset.ref, slots: { search: ref('search-bar'), list: ref('data-table') },
    patterns: [ref('error-retry')], copy: {}, alternatives: [], proposedAdditions: [], ...sel,
  },
  ...over,
});
async function paste(page, value) {
  await dialog(page).getByLabel('응답(JSON)').fill(JSON.stringify(value));
  await dialog(page).getByRole('button', { name: '응답 확인' }).click();
}

test('TPL V9 기획을 고정한 초안은 문구만 반영하고 화면 교체는 거절하며, 본 그대로 새 파일로 가져온다', async ({ page }) => {
  await start(page);
  await addFile(page, 'Alpha');
  const alpha = await scene(page);
  await bag(page, ['주문 목록', '예약 목록']);
  await expect(view(page).getByRole('heading', { name: '주문 목록' })).toBeVisible();
  await expect(take(page)).toHaveCount(0); // 응답이 통과하기 전에는 가져오기가 없다

  const plan = await request(page);
  await paste(page, answer(plan, { patterns: [ref('error-retry')] }));
  await expect(dialog(page).getByText('응답이 통과했어요')).toBeVisible();

  const draft = await request(page, '초안');
  expect(draft.candidates.screens[0].copy.find((c) => c.key === 'page-title').text).toBe('주문 목록');
  // 화면을 바꾼 초안은 막고, 확정한 기획은 그대로다
  await paste(page, answer(draft, { screen: ref('reservation-list'), patterns: [ref('empty-result')], copy: { 'page-title': '몰래 바꿈' } }));
  await expect(dialog(page).locator('.choice-fail')).toHaveAttribute('data-code', 'LOCKED_CHOICE');
  await expect(page.locator('[data-accepted=draft]')).toHaveCount(0);
  // 화면에 없는 문구 키도 막는다
  await paste(page, answer(draft, { copy: { subtitle: '부제' } }));
  await expect(dialog(page).locator('.choice-fail')).toContainText('selection.copy.subtitle: 이 화면에 없는 문구 키');

  await paste(page, answer(draft, { copy: { 'page-title': '예약 관리', 'search-placeholder': '예약자 이름' } }));
  await expect(dialog(page).getByText('응답이 통과했어요')).toBeVisible();
  await dialog(page).getByRole('button', { name: '조합 미리보기' }).click();
  await expect(dialog(page)).toHaveCount(0);

  await expect(view(page).getByRole('heading', { name: '예약 관리' })).toBeVisible();
  await expect(view(page).getByPlaceholder('예약자 이름')).toBeVisible();
  await expect(view(page).getByRole('button', { name: '주문 등록' })).toBeVisible(); // 바꾸지 않은 글은 원문
  const frame = mid(page).locator('iframe');
  expect(await frame.evaluate((el) => el.clientWidth)).toBe(1280);
  await expect(frame).toHaveAttribute('sandbox', '');
  await expect(mid(page).getByRole('group', { name: '미리보기 폭' })).toHaveCount(0); // 통과한 폭으로 고정

  await take(page).click();
  await expect(target(page)).toContainText('1280px');
  await target(page).getByRole('list', { name: '편집 가능한 프로젝트' }).getByRole('button').first().click();
  await expect(target(page)).toHaveCount(0);
  await expect.poll(async () => (await scene(page))?.source.fileName).toBe('주문 목록.html');
  const now = await scene(page);
  expect(now.source.viewportWidth).toBe(1280);
  const link = await hook(page, 'activeTemplateLink');
  expect(link).toMatchObject({
    projectId: await hook(page, 'projectsIdle'), mode: 'light',
    choice: { screen: ref('order-list'), patterns: [ref('error-retry')], copy: { 'page-title': '예약 관리' } },
  });
  const got = await texts(page);
  for (const t of ['예약 관리', '예약자 이름', '주문 등록', 'A-1042']) expect(got).toContain(t);
  for (const t of ['주문 목록', '몰래 바꿈', '다시 시도']) expect(got).not.toContain(t);
  // 테마가 들어갔다: 대표 버튼은 Minimal SaaS의 강조색
  const main = now.nodes.find((n) => n.text?.content === '주문 등록');
  expect(main.style.fill.toLowerCase()).toBe('#2563eb');
  // 기존 파일은 그대로다
  await page.getByRole('button', { name: /^시안 파일 목록/ }).click();
  const files = page.getByRole('navigation', { name: '시안 파일' }).getByRole('button').filter({ hasText: '.html' });
  await expect(files).toHaveCount(2);
  await files.filter({ hasText: 'Alpha.html' }).click();
  await expect.poll(async () => (await scene(page))?.source.fileName).toBe('Alpha.html');
  expect((await scene(page)).nodes).toEqual(alpha.nodes);
  expect(await hook(page, 'activeTemplateLink')).toBeNull();
  await page.getByRole('button', { name: /^시안 파일 목록/ }).click();
  await files.filter({ hasText: '주문 목록.html' }).click();
  await expect.poll(() => hook(page, 'activeTemplateLink')).toEqual(link);
  const fileId = (await hook(page, 'frameState')).documentId;
  await page.reload();
  await page.waitForFunction(() => window.__DYH_TEST__);
  await hook(page, 'projectsIdle');
  await page.getByRole('button', { name: /^시안 파일 목록/ }).click();
  await files.filter({ hasText: '주문 목록.html' }).click();
  await expect.poll(async () => (await hook(page, 'frameState'))?.documentId).toBe(fileId);
  expect(await hook(page, 'activeTemplateLink')).toBeNull();
});

test('TPL V9 미리보기와 편집기의 글자 위치가 같고, 어둡게 본 것은 어둡게 가져온다', async ({ page }) => {
  await start(page);
  await bag(page);
  const req = await request(page);
  await paste(page, answer(req));
  await page.keyboard.press('Escape');
  await mid(page).getByRole('group', { name: '밝기' }).getByRole('button', { name: '어둡게' }).click();
  await expect(view(page).getByRole('button', { name: '주문 등록' })).toHaveCSS('background-color', 'rgb(96, 165, 250)');
  // 격리된 미리보기 문서 안의 위치(CSS px)를 편집기 객체와 견준다
  const seen = {};
  for (const name of ['주문 등록', '검색']) {
    seen[name] = await view(page).getByRole('button', { name, exact: true }).evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    });
  }
  await take(page).click();
  await target(page).getByRole('list', { name: '편집 가능한 프로젝트' }).getByRole('button').first().click();
  await expect.poll(async () => (await scene(page))?.source.fileName).toBe('주문 목록.html');
  const { nodes, artboard } = await scene(page);
  for (const [name, at] of Object.entries(seen)) {
    const node = nodes.find((n) => n.text?.content === name);
    for (const k of ['x', 'y', 'w', 'h']) expect(Math.abs(node.bbox[k] - at[k]), name + ' ' + k).toBeLessThan(1);
  }
  expect(nodes.find((n) => n.text?.content === '주문 등록').style.fill.toLowerCase()).toBe('#60a5fa');
  expect(artboard.background.toLowerCase()).toBe('#111827');
});

test('TPL V9 부분 적합은 보완 항목을 확인한 뒤 가져오고, 보완 항목은 화면에 몰래 넣지 않는다', async ({ page }) => {
  await start(page);
  await bag(page);
  const req = await request(page);
  await paste(page, answer(req, { proposedAdditions: ADD }, { result: 'partial_fit' }));
  await page.keyboard.press('Escape');
  await expect(mid(page).getByRole('note')).toContainText('AI가 임시로 보완했어요 — 괜찮으신가요?');
  await expect(mid(page).getByRole('note')).toContainText('날짜 필터: 날짜로 좁히는 필터');
  await page.getByRole('button', { name: '확인 후 편집기로 가져오기' }).click();
  await target(page).getByRole('list', { name: '편집 가능한 프로젝트' }).getByRole('button').first().click();
  await expect.poll(async () => (await scene(page))?.source.fileName).toBe('주문 목록.html');
  expect((await texts(page)).join()).not.toContain('날짜');
});

test('TPL V8 선택·테마가 바뀌면 통과한 조합과 가져오기가 사라지고 미리보기는 새 테마를 따른다', async ({ page }) => {
  await start(page);
  await bag(page);
  const req = await request(page);
  await paste(page, answer(req));
  await page.keyboard.press('Escape');
  await expect(take(page)).toBeEnabled();
  await page.getByRole('radio', { name: /Cool Mineral/ }).check();
  await expect(take(page)).toHaveCount(0);
  await expect(page.locator('[data-accepted=plan]')).toHaveCount(0);
  await expect(view(page).getByRole('button', { name: '주문 등록' })).toHaveCSS('background-color', 'rgb(15, 118, 110)');
  await expect(page.getByRole('complementary', { name: '출력' })).toContainText('#0f766e');
  await expect(page.getByRole('complementary', { name: '출력' })).toContainText('선택이 바뀌었어요. 요청을 다시 복사해 주세요');
});

test('TPL 응답 전 미리보기: 담은 화면·폭·상태를 바꾸고, 만들 수 없는 폭은 이유를 보여 준다', async ({ page }) => {
  await start(page);
  await bag(page, ['주문 목록', '서비스 소개']);
  await expect(view(page).getByRole('heading', { name: '주문 목록' })).toBeVisible();
  await mid(page).getByRole('group', { name: '미리보기 상태' }).getByRole('button', { name: '오류' }).click();
  await expect(view(page).getByText('주문을 불러오지 못했어요')).toBeVisible();
  // 밝기를 바꿔도 보던 상태는 그대로다
  await mid(page).getByRole('button', { name: '어둡게' }).click();
  await expect(view(page).getByText('주문을 불러오지 못했어요')).toBeVisible();
  await mid(page).getByRole('button', { name: '390px' }).click();
  await expect(mid(page).getByRole('status')).toContainText('390px로 만들 수 없어요 · 함께 필요한 데이터 표');
  await mid(page).getByRole('combobox', { name: '미리 볼 화면' }).selectOption({ label: '서비스 소개' });
  await expect(view(page, '서비스 소개').getByRole('heading', { name: '예약 관리를 한 화면에서' })).toBeVisible();
  // 미리보기를 바꿔도 기록이 쌓이지 않아 뒤로 한 번에 목록이다
  await page.goBack();
  await expect(page.getByRole('list', { name: '템플릿 목록' })).toBeVisible();
});

test('TPL DEF-061 초안 요청 후 재진입 때 원본 실패 시 응답 검증을 막고 재시도한다', async ({ page }) => {
  await start(page);
  await bag(page);
  const draft = await request(page, '초안');
  await page.keyboard.press('Escape');
  await nav(page).getByRole('button', { name: '최근 항목' }).click();
  await expect(page.locator('.templates')).toHaveCount(0);
  const url = '**/templates/sources/order-list.html';
  await page.route(url, (route) => route.abort());
  await nav(page).getByRole('button', { name: '템플릿', exact: true }).click();
  await expect(mid(page).or(page.locator('.tpl-card').first())).toBeVisible();
  if (await page.locator('.tpl-card').count()) await chip(page).click();
  await expect(mid(page).getByRole('status')).toHaveText('템플릿을 열 수 없어요');
  const ask = page.getByRole('button', { name: 'AI 요청' });
  await ask.click();
  const response = answer(draft, { copy: { 'page-title': '복구 후' } });
  await dialog(page).getByLabel('응답(JSON)').fill(JSON.stringify(response));
  const verify = dialog(page).getByRole('button', { name: '응답 확인' });
  await expect(verify).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.unroute(url);
  await mid(page).getByRole('button', { name: '다시 읽기' }).click();
  await expect(view(page).getByRole('heading', { name: '주문 목록' })).toBeVisible();
  await ask.click();
  await verify.click();
  await expect(dialog(page).getByText('응답이 통과했어요')).toBeVisible();
});

test('TPL 원본을 못 읽으면 미리보기와 요청을 막고, 다시 읽으면 이어진다', async ({ page }) => {
  await start(page);
  const broken = (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body>앱 화면</body>' });
  await page.route('**/templates/sources/data-table.html', broken);
  await bag(page);
  await page.getByRole('button', { name: 'AI 요청' }).click();
  await expect(dialog(page).getByRole('status', { name: '요청을 만들 수 없는 이유' })).toContainText('템플릿을 열 수 없어요: 데이터 표');
  await expect(dialog(page).getByRole('button', { name: '기획 요청 복사' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(mid(page).getByRole('status')).toHaveText('템플릿을 열 수 없어요');
  await page.unroute('**/templates/sources/data-table.html', broken);
  await mid(page).getByRole('button', { name: '다시 읽기' }).click();
  await expect(view(page).getByRole('heading', { name: '주문 목록' })).toBeVisible();
  await page.route('**/templates/sources/order-list.html', broken);
  await page.reload();
  await hook(page, 'projectsIdle');
  await bag(page);
  await expect(mid(page).getByRole('status')).toHaveText('템플릿을 열 수 없어요');
  await page.unroute('**/templates/sources/order-list.html', broken);
  await mid(page).getByRole('button', { name: '다시 읽기' }).click();
  await expect(view(page).getByRole('heading', { name: '주문 목록' })).toBeVisible();
});

test('TPL V4 가져오기를 취소하면 조합이 남고 누른 버튼으로 돌아오며, 바뀐 원본은 가져오지 않는다', async ({ page }) => {
  await start(page);
  await bag(page);
  const req = await request(page);
  await paste(page, answer(req));
  await page.keyboard.press('Escape');
  await take(page).click();
  await target(page).getByRole('button', { name: '취소' }).click();
  await expect(take(page)).toBeFocused();
  await expect(page.locator('[data-accepted=plan]')).toBeVisible();
  await page.route('**/templates/sources/order-list.html', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<html data-dyh-template="order-list@2"><body><button>다른 버전</button></body></html>' }));
  await take(page).click();
  await target(page).getByRole('list', { name: '편집 가능한 프로젝트' }).getByRole('button').first().click();
  await expect(target(page).getByRole('alert')).toContainText('템플릿을 열 수 없어요');
  await target(page).getByRole('button', { name: '취소' }).click();
  await expect(take(page)).toBeEnabled();
});
