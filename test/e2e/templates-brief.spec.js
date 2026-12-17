// TPL-2b AI 요청 창(명세 §4.1, V8, 계약 화면계약_TPL_선택함.md): 요청 복사·응답 붙여넣기 검증·실패 시 기존 조합 유지·STALE_REQUEST.
const { test, expect } = require('@playwright/test');

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

const hook = (page, name, ...args) => page.evaluate(([n, a]) => window.__DYH_TEST__[n](...a), [name, args]);
const nav = (p) => p.getByRole('navigation', { name: '작업 공간' });
const check = (p, title) => p.locator('.tpl-card', { hasText: title }).getByRole('checkbox');
const chip = (p) => p.getByRole('button', { name: /^선택함 \d+개$/ });
const dialog = (p) => p.getByRole('dialog', { name: 'AI 요청' });
const clipboard = (p) => p.evaluate(async () => (await navigator.clipboard.readText()).replace(/\r\n/g, '\n'));
const ref = (id, version = 1) => ({ id, version });

async function open(page) {
  await page.goto('/?deviceFiles=1');
  await page.waitForFunction(() => window.__DYH_TEST__);
  await hook(page, 'projectsIdle');
  await nav(page).getByRole('button', { name: '템플릿', exact: true }).click();
  await expect(page.locator('.tpl-card').first()).toBeVisible();
}
/** 주문 목록을 담고 선택함에서 AI 요청 창을 연다 */
async function openAsk(page, titles = ['주문 목록']) {
  await open(page);
  for (const t of titles) await check(page, t).click();
  await chip(page).click();
  await page.getByRole('button', { name: 'AI 요청' }).click();
  await expect(dialog(page)).toBeVisible();
}
async function fill(page, width = '1280px') {
  const d = dialog(page);
  await d.getByLabel('목적').fill('주문 관리 화면을 만든다');
  await d.getByLabel('대상 사용자').fill('운영 담당자');
  await d.getByLabel('주요 행동').fill('주문 검색');
  if (width) await d.getByRole('radio', { name: width }).check();
}
const requestBody = async (page) => {
  const text = await clipboard(page);
  return JSON.parse(text.slice(text.indexOf('{')));
};
const answer = (req, sel = {}, over = {}) => ({
  schema: 'dyh.choice/v1', requestId: req.requestId, phase: req.phase, catalogVersion: req.catalogVersion,
  result: 'selected', reason: '주문 검색과 표가 목적에 맞아요',
  selection: {
    screen: ref('order-list'), preset: req.preset.ref, slots: { search: ref('search-bar'), list: ref('data-table') },
    patterns: [ref('error-retry')], copy: {}, alternatives: [], proposedAdditions: [], ...sel,
  },
  ...over,
});
const paste = async (page, value) => {
  await dialog(page).getByLabel('응답(JSON)').fill(typeof value === 'string' ? value : JSON.stringify(value));
  await dialog(page).getByRole('button', { name: '응답 확인' }).click();
};
const copyBtn = (p) => dialog(p).getByRole('button', { name: /요청 복사$/ });

test('TPL DEF-060 새 복사가 실패한 뒤 도착한 이전 성공은 표시하지 않는다', async ({ page }) => {
  await openAsk(page);
  await fill(page);
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => window.finishFirst
      ? Promise.reject(new Error('denied'))
      : new Promise((resolve) => { window.finishFirst = resolve; });
  });
  await copyBtn(page).click();
  await expect(copyBtn(page)).toBeDisabled();
  await dialog(page).getByLabel('목적').fill('수정한 요청');
  await copyBtn(page).click();
  const failure = dialog(page).getByText('복사하지 못했어요');
  await expect(failure).toBeVisible();
  await page.evaluate(async () => {
    window.finishFirst();
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
  await expect(failure).toBeVisible();
  await expect(dialog(page).getByText('복사했어요. 외부 AI에')).toHaveCount(0);
});

test('TPL DEF-062 요청 복사 전에 외부 자료 회수 제한을 알린다', async ({ page }) => {
  await openAsk(page);
  await expect(dialog(page).getByText(/회수할 수 없/)).toBeVisible();
});

test('TPL V8 입력을 채우고 폭을 고를 때까지 복사할 수 없고, 복사하면 dyh.brief/v1이 클립보드에 담긴다', async ({ page }) => {
  await openAsk(page);
  await expect(copyBtn(page)).toBeDisabled();
  await expect(dialog(page).getByText('폭을 골라 주세요')).toBeVisible();
  await fill(page, null);
  await expect(copyBtn(page)).toBeDisabled(); // 폭이 아직 없다
  await dialog(page).getByRole('radio', { name: '1280px' }).check();
  await expect(copyBtn(page)).toBeEnabled();
  await expect(dialog(page).getByText('테마: Minimal SaaS')).toBeVisible();
  await copyBtn(page).click();
  await expect(dialog(page).getByText('복사했어요. 외부 AI에 붙여 넣고')).toBeVisible();
  const body = await requestBody(page);
  expect(body.schema).toBe('dyh.brief/v1');
  expect(body.phase).toBe('plan');
  expect(body.width).toBe(1280);
  expect(body.goal).toBe('주문 관리 화면을 만든다');
  expect(body.candidates.screens.map((s) => s.ref.id)).toEqual(['order-list']);
  expect(body.preset.ref.id).toBe('minimal-saas');
  expect(body.requestId).toMatch(/^[0-9a-f-]{36}$/);
  await expect(dialog(page).getByLabel('복사한 요청 전문')).toHaveValue(/dyh\.brief\/v1/);
});

test('TPL V8 유효 조합이 0개인 폭은 요청을 만들지 않고 이유를 보여 준다', async ({ page }) => {
  await openAsk(page);
  await fill(page, '390px');
  await expect(copyBtn(page)).toBeDisabled();
  await expect(dialog(page).getByRole('status', { name: '요청을 만들 수 없는 이유' })).toContainText('390px · Minimal SaaS로 만들 수 있는 조합이 없어요');
  await expect(dialog(page).getByRole('status', { name: '요청을 만들 수 없는 이유' })).toContainText('데이터 표: 390px 폭을 지원하지 않아요');
  await dialog(page).getByRole('radio', { name: '1280px' }).check();
  await expect(copyBtn(page)).toBeEnabled();
});

test('TPL V8 정상 응답은 통과해 선택함에 표시되고, 실패한 응답은 기존에 통과한 조합을 지우지 않는다', async ({ page }) => {
  await openAsk(page);
  await fill(page);
  await copyBtn(page).click();
  const req = await requestBody(page);
  await paste(page, answer(req));
  await expect(dialog(page).getByText('응답이 통과했어요')).toBeVisible();
  await expect(dialog(page).locator('.choice-ok')).toContainText('화면: 주문 목록');
  await expect(dialog(page).locator('.choice-ok')).toContainText('슬롯 list: 데이터 표');
  // 이어서 후보 밖 ID·깨진 JSON을 붙여도 통과한 조합은 그대로다
  await paste(page, answer(req, { screen: ref('shadow-list') }));
  const fail = dialog(page).locator('.choice-fail');
  await expect(fail).toHaveAttribute('data-code', 'OUTSIDE_SET');
  await expect(fail).toContainText('selection.screen: 받은 shadow-list@v1');
  await expect(fail).toContainText('허용: order-list@v1');
  await expect(fail).toContainText('기존에 통과한 조합은 그대로 두었어요');
  await paste(page, '{"schema":');
  await expect(dialog(page).locator('.choice-fail')).toHaveAttribute('data-code', 'INVALID_RESPONSE');
  await expect(dialog(page).getByText('응답 형식을 확인해 주세요')).toBeVisible();
  await expect(dialog(page).getByText('통과한 기획 조합이 있어요 · 주문 목록')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('[data-accepted=plan]')).toContainText('기획 응답 통과 · 주문 목록');
});

test('TPL V8 partial_fit는 AI가 임시로 보완한 항목을 확인 문구와 함께 보여 주고, no_fit은 후보 부족을 안내한다', async ({ page }) => {
  await openAsk(page);
  await fill(page);
  await copyBtn(page).click();
  const req = await requestBody(page);
  const add = [{ area: '푸터', description: '후보에 없는 푸터 문구', reason: '하단 안내가 필요해서' }];
  await paste(page, answer(req, { proposedAdditions: add }, { result: 'partial_fit' }));
  await expect(dialog(page).getByText('적재 목록에 없는 항목이 있어 AI가 임시로 보완했어요 — 괜찮으신가요?')).toBeVisible();
  await expect(dialog(page).locator('.choice-ok')).toContainText('푸터: 후보에 없는 푸터 문구');
  await expect(dialog(page).locator('.choice-ok li').filter({ hasText: '화면: 주문 목록' })).toBeVisible(); // 1순위 적재 조합 유지
  await paste(page, answer(req, null, { result: 'no_fit', reason: '결제 폼이 없어요', selection: null }));
  await expect(dialog(page).getByText('조건에 맞는 후보가 없어요')).toBeVisible();
  await expect(dialog(page).locator('.choice-fail')).toContainText('결제 폼이 없어요');
  // no_fit은 새 조합을 만들지 않는다 — 앞서 통과한 partial_fit 조합이 남아 있다
  await expect(dialog(page).getByText('통과한 기획 조합이 있어요')).toBeVisible();
});

test('TPL V8 선택이 바뀌면 복사본의 유효 표시가 풀리고 이전 응답은 STALE_REQUEST로 막힌다', async ({ page }) => {
  await openAsk(page, ['주문 목록', '예약 목록']);
  await fill(page);
  await copyBtn(page).click();
  const req = await requestBody(page);
  await paste(page, answer(req));
  await expect(dialog(page).getByText('응답이 통과했어요')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('[data-accepted=plan]')).toBeVisible();
  // 예약 목록을 뺀다 → 선택이 바뀐다
  await page.getByRole('button', { name: '예약 목록 후보에서 빼기' }).click();
  await expect(page.locator('[data-accepted=plan]')).toHaveCount(0); // 이전 조합의 유효 표시도 풀린다
  await page.getByRole('button', { name: 'AI 요청' }).click();
  await expect(dialog(page).getByText('선택이 바뀌었어요. 요청을 다시 복사해 주세요')).toBeVisible();
  await expect(dialog(page).getByLabel('복사한 요청 전문')).toHaveCount(0);
  await paste(page, answer(req));
  const fail = dialog(page).locator('.choice-fail');
  await expect(fail).toHaveAttribute('data-code', 'STALE_REQUEST');
  await expect(dialog(page).getByText('선택이 바뀌었어요. 요청을 다시 복사해 주세요').first()).toBeVisible();
  // 다시 복사하면 새 요청ID의 응답만 통과한다. 이전 요청ID는 계속 막힌다
  await copyBtn(page).click();
  const again = await requestBody(page);
  expect(again.requestId).not.toBe(req.requestId);
  await paste(page, answer(req));
  await expect(dialog(page).locator('.choice-fail')).toHaveAttribute('data-code', 'STALE_REQUEST');
  await paste(page, answer(again));
  await expect(dialog(page).getByText('응답이 통과했어요')).toBeVisible();
});

test('TPL V8 폭을 바꾸면 이전 복사본은 무효이고, 초안은 확정한 기획을 고정해 요청한다', async ({ page }) => {
  await openAsk(page, ['주문 목록', '모바일 결제']);
  await fill(page);
  await copyBtn(page).click();
  const plan = await requestBody(page);
  const stale = answer(plan);
  await paste(page, stale);
  await expect(dialog(page).getByText('응답이 통과했어요')).toBeVisible();
  await dialog(page).getByRole('radio', { name: '390px' }).check();
  await expect(dialog(page).getByLabel('복사한 요청 전문')).toHaveCount(0);
  // 1280px에서 확정한 기획은 390px 초안에 잠기지 않는다(390px에서는 다른 화면이 가능)
  await dialog(page).getByRole('group', { name: '요청 단계' }).getByRole('button', { name: '초안' }).click();
  await expect(dialog(page).getByText('확정한 기획이 없어서 같은 선택 검사를 먼저 해요')).toBeVisible();
  await dialog(page).getByRole('group', { name: '요청 단계' }).getByRole('button', { name: '기획' }).click();
  await dialog(page).getByRole('radio', { name: '1280px' }).check();
  // 폭이 복사한 때와 같아지면 같은 요청이라 다시 유효하다(선택 rev는 되돌아가지 않으므로 선택 변경은 되살리지 못한다)
  await expect(dialog(page).getByLabel('복사한 요청 전문')).toHaveValue(new RegExp(plan.requestId));
  // 초안으로 넘어가면 확정한 기획이 요청에 잠긴다
  await dialog(page).getByRole('group', { name: '요청 단계' }).getByRole('button', { name: '초안' }).click();
  await expect(dialog(page).getByText('확정한 기획(order-list)을 고정해서 요청해요')).toBeVisible();
  await copyBtn(page).click();
  const draft = await requestBody(page);
  expect(draft.phase).toBe('draft');
  expect(draft.lockedSelection.screen).toEqual(ref('order-list'));
  await paste(page, answer(draft, { slots: { search: ref('search-bar'), list: ref('data-table') }, patterns: [ref('error-retry')], copy: { 'page-title': '주문 관리' } }, { phase: 'draft' }));
  await expect(dialog(page).getByText('응답이 통과했어요')).toBeVisible();
});

test('TPL V8 Esc는 창만 닫고 누른 버튼으로 초점이 돌아온다. 입력은 탭 메모리에 남는다', async ({ page }) => {
  await openAsk(page);
  await expect(dialog(page).getByLabel('목적')).toBeFocused();
  await fill(page);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'AI 요청' })).toBeFocused();
  await expect(page.locator('.tpl-bag')).toBeVisible();
  await page.getByRole('button', { name: 'AI 요청' }).click();
  await expect(dialog(page).getByLabel('목적')).toHaveValue('주문 관리 화면을 만든다');
  await expect(dialog(page).getByRole('radio', { name: '1280px' })).toBeChecked();
});

test('TPL V8 빈 선택함에는 AI 요청 버튼이 없다', async ({ page }) => {
  await open(page);
  await chip(page).click();
  await expect(page.getByText('아직 담은 후보가 없어요')).toBeVisible();
  await expect(page.getByRole('button', { name: 'AI 요청' })).toHaveCount(0);
});
