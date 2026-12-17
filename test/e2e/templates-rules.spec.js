// TPL-3a AI 규칙(명세 §2.1·§5.1, V10, 계약 화면계약_TPL_AI규칙.md): 단독 사용, 모델·팩·번들·잠금·충돌, 이동과 계정 교체.
const { test, expect } = require('@playwright/test');
const { installFakeCloud } = require('./support/fake-cloud');

const hook = (page, name, ...args) => page.evaluate(([n, a]) => window.__DYH_TEST__[n](...a), [name, args]);
const nav = (p) => p.getByRole('navigation', { name: '작업 공간' });
const button = (p, name) => p.getByRole('button', { name, exact: true });
const box = (p, name) => p.getByRole('checkbox', { name, exact: true });
const tab = (p, name) => p.getByRole('navigation', { name: '조립' }).getByRole('button', { name });
const title = (p, name) => p.getByRole('heading', { name, level: 2, exact: true });
// 3b부터 파일은 탭이다. file()은 그 파일의 탭, 내용은 탭을 눌러 열린 패널(shown)로 본다
const file = (p, name) => p.getByRole('tab', { name, exact: true });
const shown = async (p, name) => {
  await file(p, name).click();
  return p.getByRole('tabpanel');
};
const problems = (p) => p.getByRole('region', { name: '확인할 점' });

async function templates(page) {
  await page.waitForFunction(() => window.__DYH_TEST__);
  await hook(page, 'projectsIdle');
  await nav(page).getByRole('button', { name: '템플릿', exact: true }).click();
  await expect(page.locator('.tpl-card').first()).toBeVisible();
}
async function rules(page) {
  await page.getByRole('button', { name: /^선택함 \d+개$/ }).click();
  await tab(page, 'AI 규칙').click();
  await expect(title(page, 'AI 규칙')).toBeFocused();
}
async function open(page) {
  await page.goto('/?deviceFiles=1');
  await templates(page);
  await rules(page);
}

test('TPL V10 후보·테마 없이 모델과 팩만 골라도 모델별 규칙이 나온다', async ({ page }) => {
  await open(page);
  await expect(problems(page)).toContainText('모델을 하나 이상 골라 주세요');
  await box(page, 'Claude').check();
  await box(page, 'Local').check();
  await expect(problems(page)).toHaveCount(0);
  await box(page, '골디락스 단계 크기').check();
  await expect(await shown(page, 'CLAUDE.md')).toContainText('규칙 10개');
  await expect(await shown(page, 'CLAUDE.md')).toContainText('파일 7개 · diff 700줄');
  await expect(await shown(page, 'LOCAL_LLM_RULES.md')).toContainText('파일 3개 · diff 300줄');
  await expect(file(page, 'AGENTS.md')).toHaveCount(0);
  await box(page, 'Claude').uncheck();
  await expect(file(page, 'CLAUDE.md')).toHaveCount(0);
});

test('TPL V10 잠긴 고정 규칙은 볼 수만 있고 조작할 것이 없다', async ({ page }) => {
  await open(page);
  const fixed = page.locator('.rule-fixed');
  await expect(fixed.locator('summary')).toHaveText('잠긴 고정 규칙 8개');
  await fixed.locator('summary').click();
  await expect(fixed).toContainText('단언과 테스트 보전');
  await expect(fixed.locator('input, button, textarea, select')).toHaveCount(0);
  await box(page, '디자인 규격').check();
  await expect(fixed.locator('summary')).toHaveText('잠긴 고정 규칙 14개');
});

test('TPL V10 팩의 강도·모델·본문을 고치고 원문으로 되돌린다', async ({ page }) => {
  await open(page);
  await box(page, 'Claude').check();
  await box(page, 'Gemini').check();
  const name = '문서 6종 역할 분리';
  await expect(button(page, name + ' 고치기')).toHaveCount(0);
  await box(page, name).check();
  await button(page, name + ' 고치기').click();
  const edit = page.getByRole('group', { name: name + ' 고치기' });
  await edit.getByRole('combobox', { name: '강도' }).selectOption('필수');
  await edit.getByRole('checkbox', { name: 'Gemini' }).uncheck();
  await expect(await shown(page, 'CLAUDE.md')).toContainText('규칙 10개');
  await expect(await shown(page, 'GEMINI.md')).toContainText('규칙 9개');
  const body = edit.getByRole('textbox', { name: '본문' });
  const original = await body.inputValue();
  await body.fill('<b>굵게</b>');
  await expect(body).toHaveAttribute('aria-invalid', 'true');
  await expect(problems(page)).toContainText('본문은 주소·태그 없는 글 1~8000자여야 해요');
  await expect(file(page, 'CLAUDE.md')).toHaveCount(0);
  await expect(body).toHaveValue('<b>굵게</b>');
  await body.fill('우리 팀 문서는 세 가지만 쓴다.');
  await expect(problems(page)).toHaveCount(0);
  await file(page, 'CLAUDE.md').click();
  await expect(page.getByRole('tabpanel').getByRole('textbox')).toHaveValue(/우리 팀 문서는 세 가지만 쓴다\./);
  await edit.getByRole('button', { name: '원문으로' }).click();
  await expect(body).toHaveValue(original);
  await expect(body).toBeFocused();
});

test('TPL V10 0단계와 명세 분리의 충돌을 알리고, 풀면 다시 나온다', async ({ page }) => {
  await open(page);
  await box(page, 'Claude').check();
  await box(page, '명세와 구현 분리').check();
  const stage = page.getByRole('combobox', { name: '세션 단계' });
  await stage.selectOption('0');
  await expect(problems(page)).toContainText('0단계는 바로 구현해서 명세와 구현 분리 팩과 함께 쓸 수 없어요');
  await expect(page.locator('.tpl-sr')).toContainText('막힌 선택 1개');
  await expect(file(page, 'CLAUDE.md')).toHaveCount(0);
  await stage.selectOption('3-P');
  await expect(problems(page)).toContainText('특정 리뷰만 처리 (3-P) 팩이 필요해요');
  await box(page, '특정 리뷰만 처리 (3-P)').check();
  await expect(problems(page)).toHaveCount(0);
  await expect(file(page, 'CLAUDE.md')).toBeVisible();
});

test('TPL V10 빠른 시작은 차이를 먼저 보이고, 취소하면 그대로, 적용하면 한 번에 바뀐다', async ({ page }) => {
  await open(page);
  await box(page, 'GPT/Codex').check();
  await box(page, '주니어 PR 점검').check();
  const solo = button(page, '솔로 절약형');
  await solo.click();
  const diff = page.getByRole('group', { name: '솔로 절약형을 적용하면' });
  await expect(diff).toContainText('뺌 주니어 PR 점검');
  await expect(diff).toContainText('없음 → Minimal SaaS');
  await expect(box(page, '주니어 PR 점검')).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(diff).toHaveCount(0);
  await expect(solo).toBeFocused();
  await expect(box(page, '주니어 PR 점검')).toBeChecked();

  await solo.click();
  await diff.getByRole('button', { name: '취소' }).click();
  await expect(solo).toBeFocused();
  await expect(box(page, '주니어 PR 점검')).toBeChecked();
  await expect(box(page, '디자인 규격')).not.toBeChecked();

  await solo.click();
  await diff.getByRole('button', { name: '적용' }).click();
  await expect(solo).toBeFocused();
  await expect(page.locator('.tpl-sr')).toHaveText('솔로 절약형을 적용했어요');
  await expect(box(page, '주니어 PR 점검')).not.toBeChecked();
  for (const name of ['골디락스 단계 크기', '마무리 위임', '특정 리뷰만 처리 (3-P)', 'GPT/Codex', '디자인 규격']) await expect(box(page, name)).toBeChecked();
  await solo.click();
  await expect(diff).toContainText('이미 적용돼 있어요');
  await tab(page, '디자인 조립').click();
  await expect(title(page, '선택함')).toBeFocused();
});

test('TPL 로컬 경량형은 상태 3종을 후보에 담고, 테마가 없으면 디자인 쪽만 막는다', async ({ page }) => {
  await open(page);
  await button(page, '로컬 경량형').click();
  await page.getByRole('button', { name: '적용', exact: true }).click();
  await expect(box(page, '짧게 쓰기')).toBeChecked();
  await expect(file(page, 'LOCAL_LLM_RULES.md')).toBeVisible();
  await expect(problems(page)).toContainText('디자인 규격을 만들려면 테마를 골라 주세요');
  await expect(page.getByRole('button', { name: '선택함 3개' })).toBeVisible();
  await page.getByRole('combobox', { name: '테마' }).selectOption({ label: 'Warm Editorial' });
  await expect(problems(page)).toHaveCount(0);
  await expect(await shown(page, 'DESIGN.md')).toContainText('Warm Editorial');
  await tab(page, '디자인 조립').click();
  await expect(page.getByRole('radio', { name: /Warm Editorial/ })).toBeChecked();
});

test('TPL V10 후보가 하나도 없어도 디자인 규격만 만들 수 있다', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('combobox', { name: '테마' })).toHaveCount(0);
  await box(page, '디자인 규격').check();
  await box(page, 'AI 규칙').uncheck();
  await page.getByRole('combobox', { name: '테마' }).selectOption({ label: 'Cool Mineral Block' });
  await expect(problems(page)).toHaveCount(0);
  await expect(await shown(page, 'DESIGN.md')).toContainText('Cool Mineral Block · 규칙 6개');
  await expect(page.getByRole('button', { name: '선택함 0개' })).toBeVisible();
});

test('TPL 조립 안 이동은 기록을 하나씩 쌓고 고른 규칙은 탭 안에서 남는다', async ({ page }) => {
  await open(page);
  const url = page.url();
  await box(page, 'Claude').check();
  await page.goBack();
  await expect(title(page, '선택함')).toBeFocused();
  await page.goBack();
  await expect(page.getByRole('list', { name: '템플릿 목록' })).toBeVisible();
  await page.goForward();
  await page.goForward();
  await expect(box(page, 'Claude')).toBeChecked();
  expect(page.url()).toBe(url);
  expect(JSON.stringify(await page.evaluate(() => history.state))).not.toMatch(/claude|pack/);
  // 경로의 `전체`로 나가면 목록이고, 선택함 칩은 늘 디자인 조립을 연다
  await page.getByRole('navigation', { name: '템플릿 경로' }).getByRole('button', { name: '전체' }).click();
  await expect(page.getByRole('list', { name: '템플릿 목록' })).toBeVisible();
  await page.getByRole('button', { name: /^선택함/ }).click();
  await expect(title(page, '선택함')).toBeVisible();
});

test('TPL V7 로그아웃하면 고른 규칙도 버린다', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  await page.goto('/?deviceFiles=1');
  await page.waitForFunction(() => window.__DYH_TEST__);
  await hook(page, 'projectsIdle');
  await page.evaluate((id) => {
    localStorage.setItem('dyh-fake-user', 'u1');
    localStorage.setItem('dyh:uploadAsked:' + id, '1');
  }, cloud.users.u1.id);
  await page.goto('/?code=fake-google');
  await expect(page.getByRole('button', { name: /^계정: / })).toBeVisible();
  await templates(page);
  await rules(page);
  await box(page, 'Claude').check();
  await box(page, '골디락스 단계 크기').check();
  await page.getByRole('button', { name: /^계정: / }).click();
  await page.getByRole('menuitem', { name: '로그아웃' }).click();
  const confirm = page.getByRole('dialog', { name: '로그아웃할까요?' });
  if (await confirm.count()) await confirm.getByRole('button', { name: '로그아웃' }).click();
  await expect(page.getByRole('button', { name: /^계정: / })).toHaveCount(0);
  await expect(page.getByRole('list', { name: '템플릿 목록' })).toBeVisible();
  await rules(page);
  await expect(box(page, 'Claude')).not.toBeChecked();
  await expect(box(page, '골디락스 단계 크기')).not.toBeChecked();
});
