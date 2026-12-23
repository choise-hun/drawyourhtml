// TPL-3b 파일 출력·복사·설정 저장과 복원(명세 §5.2, V10 나머지·V11, 계약 화면계약_TPL_AI규칙.md §2~3).
// 탭에 보이는 글·복사한 글·압축 전후 계산이 같은 본문인지, 설정을 저장했다 다시 읽으면 같은지, 위험한 파일이 현재 작업을 건드리지 못하는지 본다.
const fs = require('node:fs');
const { test, expect } = require('@playwright/test');

const hook = (page, name, ...args) => page.evaluate(([n, a]) => window.__DYH_TEST__[n](...a), [name, args]);
const nav = (p) => p.getByRole('navigation', { name: '작업 공간' });
const button = (p, name) => p.getByRole('button', { name, exact: true });
// 팩을 고치는 칸에도 모델 체크가 있으므로, 같은 이름이면 왼쪽 칸(먼저 나오는 것)을 가리킨다
const box = (p, name) => p.getByRole('checkbox', { name, exact: true }).first();
const tab = (p, name) => p.getByRole('navigation', { name: '조립' }).getByRole('button', { name });
const fileTab = (p, name) => p.getByRole('tab', { name, exact: true });
const panel = (p) => p.getByRole('tabpanel');
const text = (p) => panel(p).getByRole('textbox');
const problems = (p) => p.getByRole('region', { name: '확인할 점' });
const settings = (p) => p.locator('.rule-config');
const live = (p) => p.locator('.tpl-sr');

async function open(page) {
  await page.goto('/?deviceFiles=1');
  await page.waitForFunction(() => window.__DYH_TEST__);
  await hook(page, 'projectsIdle');
  await nav(page).getByRole('button', { name: '템플릿', exact: true }).click();
  await expect(page.locator('.tpl-card').first()).toBeVisible();
  await page.getByRole('button', { name: /^선택함 \d+개$/ }).click();
  await tab(page, 'AI 규칙').click();
  await expect(page.getByRole('heading', { name: 'AI 규칙', level: 2, exact: true })).toBeFocused();
}
// Windows 클립보드는 줄바꿈을 CRLF로 바꿔 돌려주므로 비교할 때만 LF로 맞춘다(앱이 복사하는 글은 LF)
const clipboard = async (page) => (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');
const openSettings = async (page) => {
  if ((await settings(page).getAttribute('open')) === null) await settings(page).locator('summary').click();
};
const saved = async (page) => {
  await openSettings(page);
  const [download] = await Promise.all([page.waitForEvent('download'), button(page, '설정 저장').click()]);
  expect(download.suggestedFilename()).toBe('builder-config.json');
  return fs.readFileSync(await download.path(), 'utf8');
};
const pick = async (page, name, content) => {
  await openSettings(page);
  await settings(page).locator('input[type=file]').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(content) });
};

test.describe('파일 출력', () => {
  test.beforeEach(async ({ context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  });

  test('TPL V10 모델마다 탭이 있고 탭에 보이는 글과 복사한 글이 같다', async ({ page }) => {
    await open(page);
    await expect(page.getByRole('tablist', { name: '출력 파일' })).toHaveCount(0);
    await box(page, 'Claude').check();
    await box(page, 'Local').check();
    await box(page, '골디락스 단계 크기').check();
    const tabs = page.getByRole('tablist', { name: '출력 파일' }).getByRole('tab');
    await expect(tabs).toHaveText(['CLAUDE.md', 'LOCAL_LLM_RULES.md']);
    await expect(fileTab(page, 'CLAUDE.md')).toHaveAttribute('aria-selected', 'true');
    await expect(panel(page)).toContainText('규칙 10개');
    await expect(panel(page)).toContainText('파일 7개 · diff 700줄');
    await expect(text(page)).toHaveValue(/^# CLAUDE\.md\n/);
    await expect(text(page)).toHaveValue(/한 단계에 바꾸는 파일 7개 이하, diff 700줄 이하/);
    const claude = await text(page).inputValue();
    expect(claude).not.toContain('\r');
    await button(page, '선택 파일 복사').click();
    await expect(page.getByRole('status').filter({ hasText: '복사했어요' })).toHaveText('CLAUDE.md를 복사했어요');
    expect(await clipboard(page)).toBe(claude);

    await fileTab(page, 'LOCAL_LLM_RULES.md').click();
    await expect(fileTab(page, 'LOCAL_LLM_RULES.md')).toHaveAttribute('aria-selected', 'true');
    await expect(panel(page)).toContainText('파일 3개 · diff 300줄');
    await expect(text(page)).toHaveValue(/한 단계에 바꾸는 파일 3개 이하, diff 300줄 이하/);
    await expect(text(page)).not.toHaveValue(/700줄/);
    await expect(page.getByRole('status').filter({ hasText: '복사했어요' })).toHaveCount(0);
    const local = await text(page).inputValue();
    await button(page, '선택 파일 복사').click();
    await expect(page.getByRole('status').filter({ hasText: '복사했어요' })).toHaveText('LOCAL_LLM_RULES.md를 복사했어요');
    expect(await clipboard(page)).toBe(local);
    expect(local).not.toBe(claude);

    await box(page, 'Local').uncheck();
    await expect(fileTab(page, 'CLAUDE.md')).toHaveAttribute('aria-selected', 'true');
    await expect(fileTab(page, 'LOCAL_LLM_RULES.md')).toHaveCount(0);
  });

  test('TPL V10 탭은 화살표·Home·End로 옮기고 한 칸만 탭 순서에 든다', async ({ page }) => {
    await open(page);
    for (const m of ['Claude', 'GPT/Codex', 'Gemini']) await box(page, m).check();
    await fileTab(page, 'CLAUDE.md').focus();
    await page.keyboard.press('ArrowRight');
    await expect(fileTab(page, 'AGENTS.md')).toBeFocused();
    await expect(fileTab(page, 'AGENTS.md')).toHaveAttribute('aria-selected', 'true');
    await expect(fileTab(page, 'CLAUDE.md')).toHaveAttribute('tabindex', '-1');
    await page.keyboard.press('End');
    await expect(fileTab(page, 'GEMINI.md')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(fileTab(page, 'CLAUDE.md')).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(fileTab(page, 'GEMINI.md')).toBeFocused();
    await page.keyboard.press('Home');
    await expect(fileTab(page, 'CLAUDE.md')).toBeFocused();
    await expect(panel(page)).toHaveAttribute('aria-labelledby', await fileTab(page, 'CLAUDE.md').getAttribute('id'));
  });

  test('TPL V10 짧게 쓰기는 글을 줄이고 압축 전후를 같이 보인다. 고정 규칙은 그대로다', async ({ page }) => {
    await open(page);
    await box(page, 'Claude').check();
    for (const p of ['골디락스 단계 크기', '시니어·주니어 4단계']) await box(page, p).check();
    const meta = panel(page).locator('.rule-meta');
    const tokens = async () => Number((await meta.textContent()).match(/약 (\d+) 토큰/)[1]);
    await expect(meta).toContainText('실제 토크나이저와 다른 추정치예요');
    const bytes = Buffer.byteLength(await text(page).inputValue());
    expect(await tokens()).toBe(Math.ceil(bytes / 3));
    const before = await tokens();
    const long = await text(page).inputValue();
    await expect(meta).toContainText(new RegExp(`짧게 쓰기 전 ${before} → 후 \\d+`));
    await box(page, '짧게 쓰기').check();
    await expect.poll(tokens).toBeLessThan(before);
    const short = await text(page).inputValue();
    expect(short.length).toBeLessThan(long.length);
    await expect(meta).toContainText(`짧게 쓰기 전 ${before} →`);
    expect(Buffer.byteLength(short)).toBeGreaterThan(0);
    await expect(text(page)).toHaveValue(/\[필수\] 실제 실행 증거: 실행한 명령과 실제 출력만 결과로 적는다\./);
    await expect(text(page)).toHaveValue(/\[권장\] 골디락스 단계 크기:/);
    await button(page, '선택 파일 복사').click();
    await expect(page.getByRole('status').filter({ hasText: '복사했어요' })).toBeVisible();
    expect(await clipboard(page)).toBe(short);
    await box(page, '짧게 쓰기').uncheck();
    await expect(text(page)).toHaveValue(long);
  });

  test('TPL V10 Local 예산을 넘으면 압축 전후와 함께 알리고, 잘못된 예산은 받지 않는다', async ({ page }) => {
    await open(page);
    await box(page, 'Local').check();
    await box(page, 'Claude').check();
    await expect(page.getByRole('spinbutton', { name: 'Local 토큰 예산' })).toHaveValue('3000');
    await box(page, '문서 6종 역할 분리').check();
    await expect(problems(page)).toHaveCount(0);
    const budget = page.getByRole('spinbutton', { name: 'Local 토큰 예산' });
    await budget.fill('200');
    await expect(problems(page)).toContainText('LOCAL_LLM_RULES.md이(가) 예상');
    await expect(problems(page)).toContainText('예산 200을 넘어요 · 짧게 쓰기 전');
    await expect(problems(page)).not.toContainText('CLAUDE.md');
    await expect(fileTab(page, 'LOCAL_LLM_RULES.md')).toBeVisible();
    await expect(page.locator('.tpl-sr')).not.toContainText('막힌 선택');
    await budget.fill('0');
    await expect(budget).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('.rule-error')).toContainText('정수로 적어 주세요');
    await expect(problems(page)).toContainText('예산 200을 넘어요');
    await budget.fill('1.5');
    await expect(budget).toHaveAttribute('aria-invalid', 'true');
    await budget.fill('100000');
    await expect(budget).not.toHaveAttribute('aria-invalid', 'true');
    await expect(problems(page)).toHaveCount(0);
    await budget.fill('');
    await budget.blur();
    await expect(budget).toHaveValue('100000');
    await box(page, 'Local').uncheck();
    await expect(page.getByRole('spinbutton', { name: 'Local 토큰 예산' })).toHaveCount(0);
  });

  test('TPL V10 세션 단계를 고르면 파일에 멘트가 들어가고, 필요한 팩이 없으면 파일을 만들지 않는다', async ({ page }) => {
    await open(page);
    await box(page, 'GPT/Codex').check();
    await page.getByRole('combobox', { name: '세션 단계' }).selectOption('3-P');
    await expect(fileTab(page, 'AGENTS.md')).toHaveCount(0);
    await box(page, '특정 리뷰만 처리 (3-P)').check();
    await expect(text(page)).toHaveValue(/## 세션 멘트 · 3-P · 특정 리뷰\n/);
    await expect(text(page)).toHaveValue(/- 모델: GPT\/Codex · effort: \{effort\}/);
    await expect(text(page)).toHaveValue(/- 통과 근거: \{통과한 검사\}\n- 대상 파일·줄: \{경로:줄\}/);
    await page.getByRole('combobox', { name: '세션 단계' }).selectOption('');
    await expect(text(page)).not.toHaveValue(/세션 멘트/);
  });

  test('TPL V11 복사가 막히면 원문을 선택해 두고 직접 복사하라고 알린다. 늦게 끝난 복사는 최신 글을 덮지 않는다', async ({ page }) => {
    await open(page);
    await box(page, 'Claude').check();
    await box(page, 'Gemini').check();
    await page.evaluate(() => {
      navigator.clipboard.writeText = () => Promise.reject(new DOMException('거부', 'NotAllowedError'));
    });
    await button(page, '선택 파일 복사').click();
    await expect(page.getByRole('alert')).toContainText('복사하지 못했어요');
    await expect(page.getByRole('alert')).toContainText('직접');
    const selected = await text(page).evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd) === el.value && el.value.length > 0);
    expect(selected).toBe(true);
    await expect(text(page)).toBeFocused();
    // 느린 복사를 일부러 늦게 끝낸다
    await page.evaluate(() => {
      window.__slow = null;
      navigator.clipboard.writeText = () => new Promise((resolve) => { window.__slow = resolve; });
    });
    await button(page, '선택 파일 복사').click();
    await fileTab(page, 'GEMINI.md').click();
    await page.evaluate(() => window.__slow());
    await expect(page.getByRole('status').filter({ hasText: '복사했어요' })).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    // 같은 파일에서 먼저 시작한 복사가 나중 복사의 실패를 덮지 않는다
    await fileTab(page, 'CLAUDE.md').click();
    await page.evaluate(() => {
      navigator.clipboard.writeText = () => new Promise((resolve) => { window.__slow = resolve; });
    });
    await button(page, '선택 파일 복사').click();
    await page.evaluate(() => {
      navigator.clipboard.writeText = () => Promise.reject(new DOMException('거부', 'NotAllowedError'));
    });
    await button(page, '선택 파일 복사').click();
    await expect(page.getByRole('alert')).toContainText('복사하지 못했어요');
    await page.evaluate(() => window.__slow());
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await expect(page.getByRole('alert')).toContainText('복사하지 못했어요');
    await expect(page.getByRole('status').filter({ hasText: '복사했어요' })).toHaveCount(0);
  });

  test('본문이 이미 바뀌었다면 이전 복사 실패가 편집 초점을 뺏지 않는다', async ({ page }) => {
    await open(page);
    await box(page, 'Claude').check();
    await page.evaluate(() => {
      navigator.clipboard.writeText = () => new Promise((_, reject) => { window.__rejectCopy = reject; });
    });
    const before = await text(page).inputValue();
    await button(page, '선택 파일 복사').click();
    const compact = box(page, '짧게 쓰기');
    await compact.focus();
    await compact.press('Space');
    await expect(compact).toBeChecked();
    await expect(text(page)).not.toHaveValue(before);
    await page.evaluate(async () => {
      window.__rejectCopy(new DOMException('거부', 'NotAllowedError'));
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
    await expect(compact).toBeFocused();
    await expect(page.getByRole('alert')).toHaveCount(0);
  });
});

test.describe('설정 저장과 복원', () => {
  test('TPL V11 저장한 설정을 다시 가져오면 같은 선택이 된다', async ({ page }) => {
    await open(page);
    await box(page, 'GPT/Codex').check();
    await box(page, 'Gemini').check();
    await box(page, '디자인 규격').check();
    await page.getByRole('combobox', { name: '테마' }).selectOption({ label: 'Warm Editorial' });
    await box(page, '결함 등급과 규칙 승격').check();
    await button(page, '결함 등급과 규칙 승격 고치기').click();
    await page.getByRole('textbox', { name: '본문' }).fill('결함마다 번호를 붙인다. 직접 고친 문안이다.');
    await box(page, '짧게 쓰기').check();
    await page.getByRole('combobox', { name: '세션 단계' }).selectOption('2');
    await box(page, '시니어·주니어 4단계').check();
    await openSettings(page);
    await expect(settings(page)).toContainText('고친 본문 1개');
    await expect(settings(page)).toContainText('요청·로그인·프로젝트 정보는 들어가지 않아요');
    const text1 = await saved(page);
    await expect(live(page)).toContainText('내려받기를 요청했어요');
    const config = JSON.parse(text1);
    expect(config).toMatchObject({ schema: 'dyh.builder/v1', catalogVersion: 1, tracks: ['A', 'B'], targets: ['gpt', 'gemini'], compact: true, stage: '2', selection: null, custom: [], budget: 3000 });
    expect(config.preset).toEqual({ id: 'warm-editorial', version: 1 });
    expect(config.packs.find((p) => p.ref.id === 'pack-defects').body).toBe('결함마다 번호를 붙인다. 직접 고친 문안이다.');
    expect(JSON.stringify(config)).not.toMatch(/requestId|token|project|email/i);

    // 지금 작업을 다 바꾼 뒤 다시 읽는다
    await box(page, 'GPT/Codex').uncheck();
    await box(page, 'Claude').check();
    await box(page, '결함 등급과 규칙 승격').uncheck();
    await box(page, '짧게 쓰기').uncheck();
    await page.getByRole('combobox', { name: '세션 단계' }).selectOption('');
    await page.getByRole('combobox', { name: '테마' }).selectOption({ label: 'Minimal SaaS' });
    await pick(page, 'builder-config.json', text1);
    const review = page.getByRole('group', { name: '가져오기 확인' });
    await expect(review).toContainText('모델: 더함 GPT/Codex · 뺌 Claude');
    await expect(review).toContainText('테마: Minimal SaaS → Warm Editorial');
    await expect(review).toContainText('짧게 쓰기: 켬');
    await expect(box(page, 'Claude')).toBeChecked();
    await review.getByRole('button', { name: '적용' }).click();
    await expect(review).toHaveCount(0);
    await expect(live(page)).toHaveText('설정을 가져왔어요');
    await expect(box(page, 'GPT/Codex')).toBeChecked();
    await expect(box(page, 'Claude')).not.toBeChecked();
    await expect(box(page, '결함 등급과 규칙 승격')).toBeChecked();
    await expect(box(page, '짧게 쓰기')).toBeChecked();
    await expect(page.getByRole('combobox', { name: '테마' })).toHaveValue('warm-editorial');
    await expect(page.getByRole('combobox', { name: '세션 단계' })).toHaveValue('2');
    await expect(fileTab(page, 'AGENTS.md')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'DESIGN.md' })).toBeVisible();
    // 고치기 칸은 팩을 뺐다 다시 넣어도 펼친 채로 남는다
    const edit = page.getByRole('group', { name: '결함 등급과 규칙 승격 고치기' });
    if (!(await edit.isVisible())) await button(page, '결함 등급과 규칙 승격 고치기').click();
    await expect(edit.getByRole('textbox', { name: '본문' })).toHaveValue('결함마다 번호를 붙인다. 직접 고친 문안이다.');
    expect(await saved(page)).toBe(text1);
    await expect(page.getByRole('combobox', { name: '테마' })).toBeVisible();
  });

  test('TPL V11 가져오기는 차이를 먼저 보이고 취소하면 바뀌지 않으며, 같으면 같다고 알린다', async ({ page }) => {
    await open(page);
    await box(page, 'Claude').check();
    await box(page, '골디락스 단계 크기').check();
    const text1 = await saved(page);
    await box(page, 'Claude').uncheck();
    await box(page, 'Gemini').check();
    await pick(page, 'a.json', text1);
    const review = page.getByRole('group', { name: '가져오기 확인' });
    await expect(review).toContainText('모델: 더함 Claude · 뺌 Gemini');
    await review.getByRole('button', { name: '취소' }).click();
    await expect(review).toHaveCount(0);
    await expect(box(page, 'Gemini')).toBeChecked();
    await expect(box(page, 'Claude')).not.toBeChecked();
    await pick(page, 'a.json', text1);
    await expect(review).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(review).toHaveCount(0);
    // 고르기 전에 선택을 바꾸면 이전 차이는 낡은 것이라 버린다
    await pick(page, 'a.json', text1);
    await expect(review).toBeVisible();
    await box(page, 'GPT/Codex').check();
    await expect(review).toHaveCount(0);
    await box(page, 'GPT/Codex').uncheck();
    await box(page, 'Gemini').uncheck();
    await box(page, 'Claude').check();
    await pick(page, 'a.json', text1);
    await expect(review).toContainText('지금 설정과 같아요');
    await expect(review.getByRole('button', { name: '적용' })).toHaveCount(0);
    await review.getByRole('button', { name: '닫기' }).click();
  });

  test('TPL V11 위험한 파일은 이유만 알리고 현재 작업·화면·전역을 바꾸지 않는다', async ({ page }) => {
    await open(page);
    await box(page, 'Claude').check();
    await box(page, '골디락스 단계 크기').check();
    const good = JSON.parse(await saved(page));
    const body = (patch) => JSON.stringify({ ...good, ...patch });
    const expectRejected = async (name, content, reason) => {
      await pick(page, name, content);
      const alert = settings(page).getByRole('alert');
      await expect(alert).toContainText('가져오지 못했어요');
      await expect(alert).toContainText('지금 설정은 그대로예요');
      await expect(alert).toContainText(reason);
      await expect(page.getByRole('group', { name: '가져오기 확인' })).toHaveCount(0);
      await expect(box(page, 'Claude')).toBeChecked();
      await expect(box(page, '골디락스 단계 크기')).toBeChecked();
      await expect(fileTab(page, 'CLAUDE.md')).toBeVisible();
    };
    await expectRejected('x.json', '{', 'JSON 형식이 아니에요');
    await expectRejected('x.json', body({ catalogVersion: 2 }), '카탈로그 v2용 설정이에요');
    await expectRejected('x.json', body({ schema: 'dyh.builder/v0' }), '지원하지 않는 설정 형식');
    await expectRejected('x.json', body({ packs: [{ ...good.packs[0], body: '<img src=x onerror=alert(1)>' }] }), '주소·태그 없는 글');
    await expectRejected('x.json', body({ packs: [{ ...good.packs[0], body: 'https://evil.test/a.js' }] }), '주소·태그 없는 글');
    await expectRejected('x.json', body({ packs: [{ ...good.packs[0], ref: { id: 'base-tests', version: 1 } }] }), '잠긴 규칙');
    await expectRejected('x.json', body({ packs: [{ ...good.packs[0], ref: { id: 'pack-ghost', version: 1 } }] }), '지금 목록에 없어요');
    await expectRejected('x.json', JSON.stringify(good).replace(/^\{/, '{"__proto__":{"polluted":true},'), '허용하지 않는 이름');
    await expectRejected('x.json', body({ custom: [{ id: 'user-x' }] }), '내 규칙이 올바르지 않아요');
    await expectRejected('big.json', ' '.repeat(2 * 1024 * 1024 + 1), '2MiB');
    expect(await page.evaluate(() => ({}).polluted)).toBeUndefined();
    // 실행문이 들어 있어도 글자일 뿐이다
    await page.evaluate(() => { window.__ran = 0; });
    const dialogs = [];
    page.on('dialog', (d) => { dialogs.push(d.message()); void d.dismiss(); });
    await expectRejected('x.json', body({ packs: [{ ...good.packs[0], body: '<script>window.__ran=1</script>' }] }), '주소·태그 없는 글');
    expect(await page.evaluate(() => window.__ran)).toBe(0);
    expect(dialogs).toEqual([]);
    // 다음에 올바른 파일을 고르면 이전 오류는 지워진다
    await pick(page, 'good.json', JSON.stringify(good));
    await expect(settings(page).getByRole('alert')).toHaveCount(0);
    await expect(page.getByRole('group', { name: '가져오기 확인' })).toContainText('지금 설정과 같아요');
  });

  test('파일 읽기에 실패해도 같은 설정 파일을 다시 선택할 수 있다', async ({ page }) => {
    await open(page);
    const good = await saved(page);
    await page.evaluate(() => {
      const read = File.prototype.text;
      File.prototype.text = function readOnce() {
        File.prototype.text = read;
        return Promise.reject(new DOMException('읽기 실패', 'NotReadableError'));
      };
    });
    await pick(page, 'builder-config.json', good);
    await expect(settings(page).getByRole('alert')).toContainText('파일을 읽지 못했어요');
    await expect(settings(page).locator('input[type=file]')).toHaveValue('');
    await pick(page, 'builder-config.json', good);
    await expect(page.getByRole('group', { name: '가져오기 확인' })).toContainText('지금 설정과 같아요');
  });

  test('TPL V11 오래 걸린 읽기는 새로 고른 파일을 덮지 않는다', async ({ page }) => {
    await open(page);
    await box(page, 'Claude').check();
    const good = JSON.parse(await saved(page));
    await box(page, 'Claude').uncheck();
    // 먼저 고른 파일의 읽기를 붙잡아 두었다가 새 파일의 확인이 뜬 뒤에 끝낸다
    await page.evaluate(() => {
      const real = File.prototype.text;
      let first = true;
      window.__oldDone = false;
      File.prototype.text = function held() {
        if (!first) return real.call(this);
        first = false;
        return new Promise((resolve) => {
          window.__release = () => real.call(this).then((v) => { resolve(v); window.__oldDone = true; });
        });
      };
    });
    await pick(page, 'old.json', JSON.stringify({ ...good, targets: ['gpt'] }));
    await pick(page, 'new.json', JSON.stringify({ ...good, targets: ['gemini'] }));
    const review = page.getByRole('group', { name: '가져오기 확인' });
    await expect(review).toContainText('더함 Gemini');
    await page.evaluate(() => window.__release());
    await page.waitForFunction(() => window.__oldDone);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await expect(review).toContainText('더함 Gemini');
    await expect(review).not.toContainText('GPT/Codex');
  });
});
