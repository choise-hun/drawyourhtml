// TPL-3c 내 규칙·내 테마·DESIGN.md 탭·통합 내보내기(명세 §5.2, V10~V11, 화면계약 §9).
// 저장은 탭 메모리와 내려받는 파일뿐이다. 계정이 바뀌면 사용자 항목이 남지 않는지 함께 본다.
const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const { installFakeCloud } = require('./support/fake-cloud');

const hook = (page, name, ...args) => page.evaluate(([n, a]) => window.__DYH_TEST__[n](...a), [name, args]);
const nav = (p) => p.getByRole('navigation', { name: '작업 공간' });
const button = (p, name) => p.getByRole('button', { name, exact: true });
const tab = (p, name) => p.getByRole('navigation', { name: '조립' }).getByRole('button', { name, exact: true });
const chip = (p) => p.getByRole('button', { name: /^선택함 \d+개$/ });
const box = (p, name) => p.getByRole('checkbox', { name, exact: true }).first();
const ruleDialog = (p) => p.getByRole('dialog', { name: /^내 규칙 (추가|고치기)$/ });
const output = (p) => p.getByRole('complementary', { name: '출력' });
const kitTabs = (p) => p.getByRole('tablist', { name: '패키지 파일' }).getByRole('tab');
const kitTab = (p, name) => p.getByRole('tablist', { name: '패키지 파일' }).getByRole('tab', { name, exact: true });
const themeColor = (p, name) => p.getByRole('textbox', { name: name + ' 값', exact: true });
const clipboard = async (page) => (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

async function open(page, titles = ['주문 목록'], path = '/?deviceFiles=1') {
  await page.goto(path);
  await page.waitForFunction(() => window.__DYH_TEST__);
  await hook(page, 'projectsIdle');
  await nav(page).getByRole('button', { name: '템플릿', exact: true }).click();
  await expect(page.locator('.tpl-card').first()).toBeVisible();
  for (const t of titles) await page.locator('.tpl-card', { hasText: t }).getByRole('checkbox').click();
  await chip(page).click();
}
async function addRule(page, title, body) {
  await button(page, '+ 규칙 추가').click();
  const d = ruleDialog(page);
  await d.getByLabel('제목').fill(title);
  await d.getByLabel('본문').fill(body);
  await d.getByRole('button', { name: '추가', exact: true }).click();
  await expect(d).toHaveCount(0);
}
async function download(page, trigger) {
  const [file] = await Promise.all([page.waitForEvent('download'), trigger.click()]);
  return { name: file.suggestedFilename(), bytes: fs.readFileSync(await file.path()) };
}
/** store 방식 ZIP의 지역 헤더를 차례로 읽는다 */
function entries(bytes) {
  const out = new Map();
  for (let at = 0; bytes.readUInt32LE(at) === 0x04034b50;) {
    const size = bytes.readUInt32LE(at + 18), len = bytes.readUInt16LE(at + 26);
    const name = bytes.toString('utf8', at + 30, at + 30 + len);
    out.set(name, bytes.toString('utf8', at + 30 + len, at + 30 + len + size));
    at += 30 + len + size;
  }
  return out;
}

test('TPL V10 내 규칙은 창에서 추가·고치고, 잘못된 값은 남긴 채 알리며, 지우기는 한 번 더 묻는다', async ({ page }) => {
  await open(page);
  await tab(page, 'AI 규칙').click();
  await box(page, 'Claude').check();
  await button(page, '+ 규칙 추가').click();
  const d = ruleDialog(page);
  await expect(d.getByLabel('제목')).toBeFocused();
  await d.getByRole('button', { name: '추가', exact: true }).click();
  await expect(d.getByLabel('제목')).toHaveAttribute('aria-invalid', 'true');
  await expect(d).toContainText('1~60자');
  await d.getByLabel('제목').fill('커밋 메시지 형식');
  await d.getByLabel('본문').fill('https://example.com 을 읽어라');
  await d.getByRole('button', { name: '추가', exact: true }).click();
  await expect(d.getByLabel('본문')).toBeFocused();
  await expect(d.getByLabel('본문')).toHaveValue('https://example.com 을 읽어라');
  // Esc는 입력을 버리고 누른 버튼으로 돌아간다
  await page.keyboard.press('Escape');
  await expect(d).toHaveCount(0);
  await expect(button(page, '+ 규칙 추가')).toBeFocused();
  await expect(page.getByRole('heading', { name: '내 규칙 0개' })).toBeVisible();

  await addRule(page, '커밋 메시지 형식', 'type(scope): 요약 형식으로 쓴다.');
  await expect(page.getByRole('heading', { name: '내 규칙 1개' })).toBeVisible();
  const text = page.getByRole('tabpanel').getByRole('textbox');
  await expect(text).toHaveValue(/## 내 규칙\n\n### 커밋 메시지 형식 \(필수\)\n\ntype\(scope\)/);

  await button(page, '커밋 메시지 형식 고치기').click();
  await d.getByLabel('본문').fill('제목은 50자 이내.');
  await d.getByRole('button', { name: '저장', exact: true }).click();
  await expect(text).toHaveValue(/제목은 50자 이내\./);

  await button(page, '커밋 메시지 형식 고치기').click();
  await d.getByRole('button', { name: '지우기', exact: true }).click();
  await d.getByRole('button', { name: '남기기' }).click();
  await expect(d.getByLabel('본문')).toBeVisible();
  await d.getByRole('button', { name: '지우기', exact: true }).click();
  await d.getByRole('group', { name: '지우기 확인' }).getByRole('button', { name: '지우기', exact: true }).click();
  await expect(d).toHaveCount(0);
  await expect(text).not.toHaveValue(/내 규칙/);
  await expect(button(page, '+ 규칙 추가')).toBeFocused();
});

test('TPL V10 내 테마는 복사해 고치면 바로 반영되고, DESIGN.md 탭의 본문과 복사가 같다', async ({ page }) => {
  await open(page);
  const frame = page.getByRole('region', { name: '조합 미리보기' }).frameLocator('iframe[title="주문 목록 미리보기"]');
  await expect(frame.getByRole('heading', { name: '주문 목록' })).toBeVisible();
  await expect(output(page).getByRole('tab', { name: '요청' })).toHaveAttribute('aria-selected', 'true');
  await output(page).getByRole('tab', { name: 'DESIGN.md' }).click();
  const design = output(page).getByRole('textbox', { name: 'DESIGN.md 내용' });
  await expect(design).toHaveValue(/\| accent \| #2563eb \| #60a5fa \|/);

  await button(page, '복사해 고치기').click();
  await expect(page.getByRole('radio', { name: 'Minimal SaaS 복사본' })).toBeChecked();
  await expect(page.getByRole('textbox', { name: '이름' })).toBeFocused();
  // 내 테마도 화면이 지원한다
  await expect(page.locator('.tpl-bag-warn')).toHaveCount(0);
  await themeColor(page, '강조 밝게').fill('#aa0000');
  await expect(design).toHaveValue(/\| accent \| #aa0000 \| #60a5fa \|/);
  await expect.poll(() => frame.locator('style[data-tpl-css="theme"]').evaluate((el) => el.textContent)).toContain('--tpl-accent:#aa0000');
  // 잘못된 값은 입력만 남고 반영하지 않는다
  await themeColor(page, '강조 밝게').fill('red');
  await expect(themeColor(page, '강조 밝게')).toHaveAttribute('aria-invalid', 'true');
  await expect(design).toHaveValue(/#aa0000/);

  await output(page).getByRole('button', { name: '선택 파일 복사' }).click();
  await expect(output(page).getByRole('status')).toHaveText('DESIGN.md를 복사했어요');
  expect(await clipboard(page)).toBe(await design.inputValue());
  // 원본 테마는 그대로다
  await page.getByRole('radio', { name: 'Minimal SaaS', exact: true }).check();
  await expect(design).toHaveValue(/\| accent \| #2563eb /);
  await page.getByRole('radio', { name: 'Minimal SaaS 복사본' }).check();
  await button(page, '고치기').click();
  await button(page, '내 테마 지우기').click();
  await page.getByRole('group', { name: '지우기 확인' }).getByRole('button', { name: '지우기', exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Minimal SaaS', exact: true })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Minimal SaaS 복사본' })).toHaveCount(0);
  await expect(button(page, '복사해 고치기')).toBeFocused();
});

test('TPL V10 내 테마로도 AI 요청·응답이 통과하고, 값을 고치면 그 전 조합은 버려진다', async ({ page }) => {
  await open(page);
  await button(page, '복사해 고치기').click();
  await themeColor(page, '강조 밝게').fill('#aa0000');
  await button(page, 'AI 요청').click();
  const d = page.getByRole('dialog', { name: 'AI 요청' });
  await d.getByLabel('목적').fill('예약 내역을 날짜로 찾기');
  await d.getByLabel('대상 사용자').fill('운영 담당자');
  await d.getByLabel('주요 행동').fill('예약 검색');
  await d.getByRole('radio', { name: '1280px' }).check();
  await d.getByRole('button', { name: '기획 요청 복사' }).click();
  await expect(d.getByText('복사했어요. 외부 AI에')).toBeVisible();
  const text = await clipboard(page);
  const req = JSON.parse(text.slice(text.indexOf('{')));
  expect(req.preset.ref).toEqual({ id: 'user-theme-1', version: 1 });
  const ref = (id) => ({ id, version: 1 });
  await d.getByLabel('응답(JSON)').fill(JSON.stringify({
    schema: 'dyh.choice/v1', requestId: req.requestId, phase: req.phase, catalogVersion: req.catalogVersion,
    result: 'selected', reason: '표와 검색이 목적에 맞아요',
    selection: {
      screen: ref('order-list'), preset: req.preset.ref, slots: { search: ref('search-bar'), list: ref('data-table') },
      patterns: [ref('error-retry')], copy: {}, alternatives: [], proposedAdditions: [],
    },
  }));
  await d.getByRole('button', { name: '응답 확인' }).click();
  await expect(d.getByText('응답이 통과했어요')).toBeVisible();
  await page.keyboard.press('Escape');
  const take = page.getByRole('button', { name: /편집기로 가져오기$/ });
  await expect(take).toBeEnabled();
  await themeColor(page, '강조 밝게').fill('#bb0000');
  await expect(take).toHaveCount(0);
  await expect(output(page)).toContainText('선택이 바뀌었어요. 요청을 다시 복사해 주세요');
});

test('TPL V10 통합 내보내기의 파일·ZIP·복사·개별 저장이 같은 본문이고 내 항목이 설정에 담긴다', async ({ page }) => {
  await open(page);
  await button(page, '복사해 고치기').click();
  await themeColor(page, '강조 밝게').fill('#aa0000');
  await tab(page, 'AI 규칙').click();
  await box(page, 'Claude').check();
  await box(page, 'Local').check();
  await box(page, '디자인 규격').check();
  await addRule(page, '커밋 메시지 형식', 'type(scope): 요약 형식으로 쓴다.');
  const claude = await page.getByRole('tabpanel').getByRole('textbox').inputValue();

  await tab(page, '통합 내보내기').click();
  await expect(page.getByRole('heading', { name: '통합 내보내기', level: 2 })).toBeFocused();
  await expect(kitTabs(page)).toHaveText([
    'CLAUDE.md', 'LOCAL_LLM_RULES.md', 'harness-base.md', 'workflow-packs.md', 'prompt-templates.md',
    'DESIGN.md', 'active-preset.md', '01-structure.md', '02-components.md', '03-ux-patterns.md', 'builder-config.json',
  ]);
  const body = page.getByRole('tabpanel').getByRole('textbox');
  await expect(body).toHaveValue(claude);
  await kitTab(page, 'CLAUDE.md').focus();
  await page.keyboard.press('ArrowDown');
  await expect(kitTab(page, 'LOCAL_LLM_RULES.md')).toBeFocused();
  await expect(body).toHaveValue(/^# LOCAL_LLM_RULES\.md/);
  await page.keyboard.press('End');
  await expect(body).toHaveValue(/"kind": "preset"/);
  await expect(body).toHaveValue(/"kind": "rule"/);

  const zip = await download(page, button(page, '패키지 다운로드'));
  expect(zip.name).toBe('my-ai-workspace-kit.zip');
  const files = entries(zip.bytes);
  expect([...files.keys()]).toHaveLength(11);
  expect(files.get('my-ai-workspace-kit/CLAUDE.md')).toBe(claude);
  expect(files.get('my-ai-workspace-kit/docs/design-system/DESIGN.md')).toContain('#aa0000');
  expect(files.get('my-ai-workspace-kit/builder-config.json')).toBe(await body.inputValue());
  await expect(page.locator('.tpl-sr')).toContainText('내려받기를 요청했어요');

  await kitTab(page, 'harness-base.md').click();
  const base = await body.inputValue();
  expect(base).toBe(files.get('my-ai-workspace-kit/docs/rules/harness-base.md'));
  await button(page, '선택 파일 복사').click();
  await expect(page.getByRole('status').filter({ hasText: '복사했어요' })).toHaveText('harness-base.md를 복사했어요');
  expect(await clipboard(page)).toBe(base);
  const one = await download(page, button(page, '이 파일 저장'));
  expect([one.name, one.bytes.toString('utf8')]).toEqual(['harness-base.md', base]);

  // 저장한 설정을 새 탭 메모리에 가져오면 내 규칙·내 테마가 돌아온다
  const config = files.get('my-ai-workspace-kit/builder-config.json');
  await open(page, []);
  await tab(page, 'AI 규칙').click();
  await expect(page.getByRole('heading', { name: '내 규칙 0개' })).toBeVisible();
  await page.locator('.rule-config summary').click();
  await page.locator('.rule-config input[type=file]').setInputFiles({ name: 'builder-config.json', mimeType: 'application/json', buffer: Buffer.from(config) });
  await expect(page.getByRole('group', { name: '가져오기 확인' })).toContainText('내 테마: 더함 Minimal SaaS 복사본');
  await button(page, '적용').click();
  await expect(page.getByRole('heading', { name: '내 규칙 1개' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: '테마' })).toHaveValue('user-theme-1');
  await tab(page, '통합 내보내기').click();
  await kitTab(page, 'CLAUDE.md').click();
  await expect(body).toHaveValue(claude);
});

test('TPL V11 막힌 트랙이면 다운로드를 끄고 이유를 보여 주며, ZIP 실패에도 파일별 저장이 남는다', async ({ page }) => {
  await open(page, []);
  await tab(page, '통합 내보내기').click();
  await expect(button(page, '패키지 다운로드')).toBeDisabled();
  await expect(page.locator('.asm-left')).toContainText('모델을 하나 이상 골라 주세요');
  await expect(kitTabs(page)).toHaveText(['builder-config.json']);

  await tab(page, 'AI 규칙').click();
  await box(page, 'Claude').check();
  await tab(page, '통합 내보내기').click();
  await expect(button(page, '패키지 다운로드')).toBeEnabled();
  await page.evaluate(() => {
    const real = URL.createObjectURL;
    URL.createObjectURL = (blob) => {
      if (blob.type === 'application/zip') throw new Error('blocked');
      return real(blob);
    };
  });
  await button(page, '패키지 다운로드').click();
  await expect(page.getByRole('alert')).toContainText('패키지를 만들지 못했어요');
  const one = await download(page, button(page, '이 파일 저장'));
  expect(one.name).toBe('CLAUDE.md');
});

test('TPL V7 계정이 바뀌면 이전 계정의 내 규칙·내 테마가 남지 않는다', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  await page.goto('/?deviceFiles=1');
  await page.waitForFunction(() => window.__DYH_TEST__);
  await page.evaluate((id) => {
    localStorage.setItem('dyh-fake-user', 'u1');
    localStorage.setItem('dyh:uploadAsked:' + id, '1');
  }, cloud.users.u1.id);
  await open(page, ['주문 목록'], '/?code=fake-google');
  await expect(page.getByRole('button', { name: /^계정: / })).toBeVisible();
  await button(page, '복사해 고치기').click();
  await tab(page, 'AI 규칙').click();
  await box(page, 'Claude').check();
  await addRule(page, '계정 A 규칙', '계정 A만 보는 문장.');
  await page.getByRole('button', { name: /^계정: / }).click();
  await page.getByRole('menuitem', { name: '로그아웃' }).click();
  const confirm = page.getByRole('dialog', { name: '로그아웃할까요?' });
  if (await confirm.count()) await confirm.getByRole('button', { name: '로그아웃' }).click();
  await expect(page.getByRole('button', { name: /^계정: / })).toHaveCount(0);
  await expect(chip(page)).toHaveAccessibleName('선택함 0개');
  await expect(page.getByText('계정 A 규칙')).toHaveCount(0);
  await chip(page).click();
  await tab(page, 'AI 규칙').click();
  await expect(page.getByRole('heading', { name: '내 규칙 0개' })).toBeVisible();
  await tab(page, '통합 내보내기').click();
  await expect(page.locator('.asm-out')).not.toContainText('계정 A');
});

test('TPL V11 DEF-067 설정이 2MiB를 넘으면 저장·내보내기 전에 다시 가져올 수 없다고 알린다', async ({ page }) => {
  await open(page, []);
  await tab(page, 'AI 규칙').click();
  await box(page, 'Claude').check();
  const settings = page.locator('.rule-config'), warn = '2MiB를 넘어 다시 가져올 수 없어요';
  await settings.locator('summary').click();
  await expect(settings).not.toContainText(warn);
  // 보통 글자로는 개수 한도까지 채워도 2MiB를 넘지 않는다. JSON에서 6바이트가 되는 짝없는 대리 문자로 43개를 채우고 화면에서 하나 더해 넘긴다
  const [file] = await Promise.all([page.waitForEvent('download'), button(page, '설정 저장').click()]);
  const config = JSON.parse(fs.readFileSync(await file.path(), 'utf8'));
  config.custom = Array.from({ length: 43 }, (_, n) => ({
    kind: 'rule', id: 'user-rule-' + (n + 1), title: '규칙 ' + (n + 1), body: '\ud800'.repeat(8000), strength: '필수', targets: ['claude'],
  }));
  await settings.locator('input[type=file]').setInputFiles({ name: 'a.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(config, null, 2)) });
  await button(page, '적용').click();
  await expect(page.getByRole('heading', { name: '내 규칙 43개' })).toBeVisible();
  await expect(settings).not.toContainText(warn);
  await addRule(page, '넘치는 규칙', '😀'.repeat(8000));
  await expect(settings).toContainText(warn);
  await tab(page, '통합 내보내기').click();
  await expect(page.locator('.asm-left')).toContainText(warn);
  await expect(button(page, '패키지 다운로드')).toBeEnabled();
});

test('TPL V11 가져온 내 규칙·내 테마가 서로의 이름 자리를 써도 새 항목의 id가 겹치지 않아 다시 가져올 수 있다', async ({ page }) => {
  await open(page);
  await button(page, '복사해 고치기').click();
  await tab(page, 'AI 규칙').click();
  await box(page, 'Claude').check();
  await addRule(page, '먼저 만든 규칙', '가져오기 전 본문.');
  const settings = page.locator('.rule-config');
  const save = async () => JSON.parse((await download(page, button(page, '설정 저장'))).bytes.toString('utf8'));
  await settings.locator('summary').click();
  const config = await save();
  // 규칙은 테마 자리의 다음 번호를, 테마는 규칙 자리의 첫 번호를 쓴다
  config.custom.find((c) => c.kind === 'rule').id = 'user-theme-1';
  config.custom.find((c) => c.kind === 'preset').id = 'user-rule-1';
  config.preset = { id: 'user-rule-1', version: 1 };
  await settings.locator('input[type=file]').setInputFiles({ name: 'a.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(config)) });
  await button(page, '적용').click();
  await addRule(page, '새 규칙', '가져온 뒤 본문.');
  await tab(page, '디자인 조립').click();
  await page.getByRole('radio', { name: 'Minimal SaaS', exact: true }).check();
  await button(page, '복사해 고치기').click();
  await tab(page, 'AI 규칙').click();
  await settings.locator('summary').click();
  const ids = (await save()).custom.map((c) => c.id);
  expect(ids).toHaveLength(4);
  expect(new Set(ids).size).toBe(4);
});
