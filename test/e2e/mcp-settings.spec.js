// F6-3 MCP AI 설정·첫 실행·창 복귀 갱신(F6-2 명세 §5.2·§7 A11·A12). 가짜 서버(support/fake-cloud.js) T1~T4와
// 인증 대역(테스트 모드)으로 본다. 실제 Ktor 연동 근거가 아니다(서버 계약은 backend TokenApiTest·McpApiTest A1~A10).
const { test, expect } = require('@playwright/test');
const { installFakeCloud } = require('./support/fake-cloud');

const sample =
  '<style>*{box-sizing:border-box}body{margin:0;background:#abcdee;height:400px}button{position:absolute;left:30px;top:20px;width:120px;height:48px;background:#fafafa}p{position:absolute;top:100px;left:30px}</style><button>담기</button><p>설명</p>';
const hook = (p, name, ...args) => p.evaluate(([n, a]) => window.__DYH_TEST__[n](...a), [name, args]);
const badge = (p) => p.locator('.save-state');
const SYNCED = '저장됨 · 동기화됨';
const isT4 = (l) => l.method === 'POST' && l.path === '/mcp/setup-tickets';
const isR6 = (l) => l.method === 'GET' && /^\/projects\/[^/]+\/documents\/[^/]+$/.test(l.path);
const isR9 = (l) => l.method === 'PUT' && /\/frames\/[^/]+\/[^/]+$/.test(l.path);
const clip = (p) => p.evaluate(() => navigator.clipboard.readText());

async function idle(p) {
  await p.waitForFunction(() => window.__DYH_TEST__);
  return hook(p, 'projectsIdle');
}

/** 로그인 + 로컬 프로젝트 1개 올리기. 끝나면 활성 프로젝트 id */
async function loginAndUpload(page) {
  await page.goto('/');
  await idle(page);
  await page.locator('input[type=file]').setInputFiles({ name: 'demo.html', mimeType: 'text/html', buffer: Buffer.from(sample) });
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  await page.getByRole('button', { name: '이 기기에만 저장 ▾' }).click();
  await page.getByRole('dialog', { name: '로컬 모드' }).getByRole('button', { name: 'Google로 계속' }).click();
  const dialog = page.getByRole('dialog', { name: '이 기기의 프로젝트 1개를 클라우드에 올릴까요?' });
  await dialog.getByRole('button', { name: '올리기' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
  await expect(badge(page)).toHaveText(SYNCED);
  await hook(page, 'retryUnit', 1e7);
  return idle(page);
}

async function openSettings(page, account = true) {
  await page.getByRole('button', { name: /^계정:/ }).click();
  await page.getByRole('menuitem', { name: 'MCP AI 설정' }).click();
  const dialog = page.getByRole('dialog', { name: 'MCP AI 설정' });
  await expect(dialog).toBeVisible();
  if (account) await dialog.getByRole('button', { name: '개인 토큰 관리' }).click();
  return dialog;
}

test('A11 계정 메뉴 → 설정 → 복사(만료·연타) → 연결 확인 → 수동 토큰 → 폐기 확인', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const cloud = await installFakeCloud(page);
  await loginAndUpload(page);

  // 메뉴 순서: MCP AI 설정 → 로그아웃
  await page.getByRole('button', { name: /^계정:/ }).click();
  await expect(page.getByRole('menuitem')).toHaveText(['MCP AI 설정', '로그아웃']);
  await page.keyboard.press('Escape');
  const dialog = await openSettings(page);
  await expect(dialog.getByText('이 PC에 연결된 AI 없음')).toBeVisible();
  await expect(dialog.getByText('아직 만든 토큰이 없어요')).toBeVisible();

  // ① 티켓 만료(예외 5): 1.5초짜리 티켓을 복사하고 연결이 없으면 만료 화면
  cloud.ticketTtlMs = 1500;
  await dialog.getByRole('button', { name: 'Copy setup prompt' }).click();
  await expect(dialog.getByRole('status').filter({ hasText: '복사했어요' })).toBeVisible();
  const first = await clip(page);
  expect(first).toBe(
    `drawyourhtml MCP를 연결해 줘. 절차는 http://cloud.test/SKILL.md을 따르고, 연결 티켓은 ${cloud.tickets[0].ticket}(5분 안에 1회만 유효)이야.`
  );
  await expect(dialog.getByRole('alert').filter({ hasText: '프롬프트가 만료됐어요' })).toBeVisible({ timeout: 5000 });
  await expect(dialog.getByRole('button', { name: '토큰을 직접 만들기' })).toBeVisible();
  cloud.ticketTtlMs = 5 * 60 * 1000;
  await dialog.getByRole('button', { name: '새 프롬프트 복사' }).click();
  await expect(dialog.getByText('연결 확인 — 대기 중…')).toBeVisible();
  expect(cloud.log.filter(isT4)).toHaveLength(2);
  const second = cloud.tickets[1].ticket;
  expect(await clip(page)).toContain(second);

  // ② 연타·재클릭: 5분 안에는 새 티켓 0(같은 프롬프트)
  const copyBtn = dialog.getByRole('button', { name: 'Copy setup prompt' });
  await copyBtn.click({ clickCount: 3 });
  await copyBtn.click();
  expect(cloud.log.filter(isT4)).toHaveLength(2);
  expect(await clip(page)).toContain(second);
  // OPEN IN → Codex / Gemini: 같은 티켓 + 대상 클라이언트 한 줄
  await dialog.getByRole('button', { name: 'OPEN IN ▾' }).click();
  await expect(dialog.getByRole('menuitem')).toHaveText(['Claude Code', 'Codex', 'Cursor', 'Gemini', 'View SKILL.md']);
  await dialog.getByRole('menuitem', { name: 'Gemini' }).click();
  await expect(dialog.getByRole('status').filter({ hasText: 'Gemini에 붙여넣으세요' })).toBeVisible();
  expect(await clip(page)).toContain(second);
  expect(await clip(page)).toContain('대상 클라이언트는 Gemini야.');
  await dialog.getByRole('button', { name: 'OPEN IN ▾' }).click();
  await dialog.getByRole('menuitem', { name: 'Codex' }).click();
  await expect(dialog.getByRole('status').filter({ hasText: 'Codex에 붙여넣으세요' })).toBeVisible();
  expect(await clip(page)).toContain(second);
  expect(await clip(page)).toContain('대상 클라이언트는 Codex야.');
  expect(cloud.log.filter(isT4)).toHaveLength(2);

  // ③ 연결 확인: AI가 티켓을 교환하고 MCP를 쓰면 10초 안 T2 재조회로 "연결됨 ✓"
  cloud.connect('u1', 'Claude Code');
  await expect(dialog.getByText('연결됨 ✓')).toBeVisible({ timeout: 15_000 });
  await expect(dialog.getByText(/^Claude Code 연결됨 · /)).toBeVisible();

  // ④ 수동 토큰: 원문 1회 표시
  await dialog.getByRole('button', { name: '토큰 직접 만들기(수동)' }).click();
  await dialog.getByRole('textbox', { name: '토큰 이름' }).fill('수동 토큰');
  await dialog.getByRole('button', { name: '만들기' }).click();
  const raw = dialog.getByRole('textbox', { name: '새 토큰' });
  await expect(raw).toHaveValue(/^dyh_pat_[A-Za-z0-9_-]{43}$/);
  await expect(dialog.getByText(/다시 볼 수 없어요/)).toBeVisible();
  await expect(dialog.getByRole('list', { name: '연결된 토큰' }).getByRole('listitem')).toHaveCount(2);

  // ⑤ 폐기: 확인 창(취소 = 무변경) → 폐기 → 목록 갱신
  await dialog.getByRole('button', { name: '수동 토큰 토큰 폐기' }).click();
  const confirm = page.getByRole('alertdialog', { name: '수동 토큰 토큰을 폐기할까요?' });
  await expect(confirm).toContainText('이 토큰을 쓰는 AI 연결이 끊겨요');
  await confirm.getByRole('button', { name: '취소' }).click();
  expect(cloud.log.filter((l) => l.method === 'DELETE')).toHaveLength(0);
  await dialog.getByRole('button', { name: '수동 토큰 토큰 폐기' }).click();
  await confirm.getByRole('button', { name: '폐기' }).click();
  await expect(dialog.getByRole('list', { name: '연결된 토큰' }).getByRole('listitem')).toHaveCount(1);
  expect(cloud.log.filter((l) => l.method === 'DELETE')).toHaveLength(1);

  // 닫고 다시 열면 원문은 없다(메모리에서 지움)
  await dialog.getByRole('button', { name: '닫기' }).click();
  await expect(dialog).toHaveCount(0);
  const again = await openSettings(page);
  await expect(again.getByRole('textbox', { name: '새 토큰' })).toHaveCount(0);
  await expect(again.getByText(/^Claude Code 연결됨 · /)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(again).toHaveCount(0);
});

test('DEF-035 만료 직전에도 유효한 셋업 티켓을 재사용한다', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const cloud = await installFakeCloud(page);
  await loginAndUpload(page);
  const dialog = await openSettings(page);
  const issued = page.waitForResponse((response) =>
    response.request().method() === 'POST' && response.url().endsWith('/mcp/setup-tickets')
  );
  await dialog.getByRole('button', { name: 'Copy setup prompt' }).click();
  await expect(dialog.getByRole('status').filter({ hasText: '복사했어요' })).toBeVisible();
  const first = await (await issued).json();
  await page.clock.setFixedTime(new Date(Date.parse(first.expiresAt) - 3000));

  await dialog.getByRole('button', { name: 'OPEN IN ▾' }).click();
  await dialog.getByRole('menuitem', { name: 'Codex' }).click();
  await expect(dialog.getByRole('status').filter({ hasText: 'Codex에 붙여넣으세요' })).toBeVisible();
  expect(cloud.log.filter(isT4)).toHaveLength(1);
  expect(await clip(page)).toContain(first.ticket);
});

test('A12 첫 실행 안내: 로그인 뒤 1회·건너뛰면 다시 안 열림·비로그인 0회', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const cloud = await installFakeCloud(page, undefined, { mcpIntro: true });

  // 비로그인: 열리지 않는다
  await page.goto('/');
  await idle(page);
  await expect(page.getByRole('dialog', { name: 'AI와 연결해 볼까요?' })).toHaveCount(0);

  // 로그인 직후(올리기 창이 닫힌 뒤) 1회
  await loginAndUpload(page);
  const intro = page.getByRole('dialog', { name: 'AI와 연결해 볼까요?' });
  await expect(intro).toBeVisible();
  await expect(intro).toContainText('나중에 프로필 아이콘 → MCP AI 설정에서 열 수 있어요.');
  await intro.getByRole('button', { name: '건너뛰기' }).click();
  await expect(intro).toHaveCount(0);

  // 다시 열어도(같은 브라우저·계정) 자동으로 열리지 않는다
  await page.reload();
  await idle(page);
  await expect(badge(page)).toHaveText(SYNCED);
  await expect(intro).toHaveCount(0);
  expect(cloud.log.filter(isT4)).toHaveLength(0);
});

test('A12 첫 실행 안내에서 복사하면 설정 화면으로 이어진다, 토큰이 이미 있으면 열리지 않는다', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const cloud = await installFakeCloud(page, undefined, { mcpIntro: true });
  await loginAndUpload(page);
  const intro = page.getByRole('dialog', { name: 'AI와 연결해 볼까요?' });
  await intro.getByRole('button', { name: 'Copy setup prompt' }).click();
  const settings = page.getByRole('dialog', { name: 'MCP AI 설정' });
  await expect(settings).toBeVisible();
  await expect(settings.getByText('연결 확인 — 대기 중…')).toBeVisible();
  expect(await clip(page)).toContain(cloud.tickets[0].ticket);

  // 다른 계정 흉내 대신: 플래그를 지워도 토큰이 있으면 열리지 않는다
  cloud.connect('u1', 'Codex');
  await settings.getByRole('button', { name: '닫기' }).click();
  await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('dyh:mcpIntro:')).forEach((k) => localStorage.removeItem(k)));
  await page.reload();
  await idle(page);
  await expect(badge(page)).toHaveText(SYNCED);
  await expect.poll(() => cloud.log.filter((l) => l.method === 'GET' && l.path === '/mcp/tokens').length).toBeGreaterThan(0);
  await expect(intro).toHaveCount(0);
});

test('A12 E5 창 복귀: AI가 쓴 revision을 반영, 로컬 편집이 남아 있으면 덮어쓰지 않고 충돌', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  const xs = async () => (await hook(page, 'getScene')).nodes.map((n) => n.bbox.x);
  const before = await xs();

  // AI 쓰기(다른 곳) → 창 복귀(focus)로 R6 → 새 revision 반영
  cloud.bump(pid, 'single/default', 40, 'ai');
  const r6 = cloud.log.filter(isR6).length;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => cloud.log.filter(isR6).length).toBeGreaterThan(r6);
  await expect.poll(async () => (await xs())[0]).toBe(before[0] + 40);
  await idle(page);

  // 5초 안 두 번째 복귀는 갱신하지 않는다(최소 간격)
  const r6b = cloud.log.filter(isR6).length;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.evaluate(() => new Promise((r) => setTimeout(r, 500)));
  expect(cloud.log.filter(isR6).length).toBe(r6b);

  // 로컬 편집이 서버에 못 올라간 채(R9 끊김) AI가 또 쓰고 창 복귀 → 로컬 편집 보존
  cloud.hooks.push((l) => (isR9(l) ? 'drop-before' : undefined));
  const sent = cloud.log.filter(isR9).length;
  await page.locator('.layer').last().click();
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  await expect.poll(() => cloud.log.filter(isR9).length).toBeGreaterThan(sent);
  const local = await xs();
  cloud.bump(pid, 'single/default', 40, 'ai');
  await page.evaluate(() => new Promise((r) => setTimeout(r, 5100)));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.evaluate(() => new Promise((r) => setTimeout(r, 1000)));
  expect(await xs()).toEqual(local);

  // 연결이 돌아온 뒤 다음 복귀: 내 변경을 보내다 409 → 충돌 표찰(자동 덮어쓰기 없음), 로컬 유지
  cloud.hooks.length = 0;
  await page.evaluate(() => new Promise((r) => setTimeout(r, 5100)));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(badge(page)).toHaveText('충돌 · 확인하기');
  expect(await xs()).toEqual(local);
});

test('PR32 리뷰: 초기 토큰 목록 로딩 중 복사해도 기존 사용 토큰을 새 연결로 오판하지 않는다', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const cloud = await installFakeCloud(page);
  cloud.connect('u1', '기존 에이전트');
  await loginAndUpload(page);

  let releaseTokens;
  const gate = new Promise((r) => {
    releaseTokens = r;
  });
  let delayedOnce = false;
  await page.route('http://cloud.test/api/v1/mcp/tokens', async (route) => {
    if (!delayedOnce && route.request().method() === 'GET') {
      delayedOnce = true;
      await gate;
    }
    await route.fallback();
  });

  const dlg = await openSettings(page);

  await dlg.getByRole('button', { name: 'Copy setup prompt' }).click();
  releaseTokens();

  await expect(dlg.getByText('연결 확인 — 대기 중…')).toBeVisible();
  await expect(dlg.getByText('연결됨 ✓')).toHaveCount(0);
});

test('F9-1 A안은 정확한 연결 ID만 확인하고 선택한 연결만 폐기한다', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator.clipboard, 'writeText', {
    value: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')),
  }));
  const cloud = await installFakeCloud(page);
  await loginAndUpload(page);
  const project = cloud.projects.values().next().value;
  const choose = await openSettings(page, false);
  await choose.getByRole('button', { name: project.name, exact: true }).click();
  const setup = page.getByRole('dialog', { name: '프로젝트에 AI 연결' });
  const select = setup.getByLabel('AI 클라이언트');
  await expect(select).toHaveValue('Codex');
  await select.selectOption('Claude Code');
  await select.selectOption('Gemini');
  await select.selectOption('Cursor');

  const issuePath = '/mcp/project-setup-tickets';
  const statusPath = (id) => issuePath + '/' + id;
  const issued = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(issuePath));
  await setup.getByRole('button', { name: '셋업 프롬프트 복사' }).click({ clickCount: 3 });
  const ticket = await (await issued).json();
  const waiting = page.getByRole('dialog', { name: '클라이언트에서 연결하기' });
  const fallback = waiting.getByRole('textbox');
  await expect(fallback).toHaveValue(/Cursor/);
  const promptText = await fallback.inputValue();
  const shortAlias = 'dyh-' + ticket.connectionId.slice(0, 8).toLowerCase();
  expect(promptText).toContain(ticket.connectionId);
  expect(promptText).toContain(`서버 별칭은 ${shortAlias},`);
  expect(promptText).not.toContain(`drawyourhtml-${ticket.connectionId}`);
  expect(`mcp__${shortAlias}__get_project_context`.length).toBeLessThanOrEqual(64);
  expect(cloud.projectTickets).toHaveLength(1);

  // 다른 탭에서 같은 프로젝트에 발급한 별개의 연결을 먼저 확인한다.
  const other = cloud.handle('POST', issuePath, cloud.users.u1, { mode: 'existing', projectId: project.id }).body;
  const otherRow = cloud.bindProject(other.connectionId, '다른 연결', true);
  const wrongAccount = cloud.handle('GET', statusPath(ticket.connectionId), cloud.users.u2);
  expect(wrongAccount.status).toBe(404);
  async function check() {
    const response = page.waitForResponse((r) => r.url().endsWith(statusPath(ticket.connectionId)));
    await waiting.getByRole('button', { name: '연결 확인' }).click();
    await response;
  }
  await check();
  await expect(waiting.getByText('클라이언트 연결 대기')).toBeVisible();
  await expect(fallback).toBeVisible();

  const row = cloud.bindProject(ticket.connectionId, 'Cursor');
  await check();
  await expect(waiting.getByText('클라이언트 연결을 확인하고 있어요.')).toBeVisible();
  await expect(fallback).toHaveCount(0);
  row.connectedAt = new Date().toISOString();
  await check();
  const connected = page.getByRole('dialog', { name: '프로젝트 AI 연결' });
  await expect(connected.getByText('연결됨', { exact: true })).toBeVisible();
  const revoke = connected.getByRole('button', { name: 'Cursor 연결 폐기' });
  await revoke.click();
  const confirm = page.getByRole('dialog', { name: '연결을 폐기할까요?' });
  await expect(confirm.getByRole('heading')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(revoke).toBeFocused();
  await revoke.click();

  const block = (entry) => entry.method === 'DELETE' ? 'drop-before' : undefined;
  cloud.hooks.push(block);
  await confirm.getByRole('button', { name: '폐기 확인' }).click();
  await expect(confirm.getByRole('alert')).toHaveText('연결을 폐기하지 못했어요. 다시 시도하세요.');
  expect(row.revoked).toBe(false);
  cloud.hooks.pop();
  await confirm.getByRole('button', { name: '폐기 확인' }).click();
  const revoked = page.getByRole('dialog', { name: '연결을 폐기했어요' });
  await expect(revoked.getByRole('button', { name: '새 연결 준비' })).toBeVisible();
  expect(row.revoked).toBe(true);
  expect(otherRow.revoked).toBe(false);
  await revoked.getByRole('button', { name: '닫기' }).click();
  await expect(page.getByRole('button', { name: /^계정:/ })).toBeFocused();

  const reopened = await openSettings(page, false);
  await reopened.getByRole('button', { name: project.name, exact: true }).click();
  await expect(connected.getByRole('button', { name: '다른 연결 연결 폐기' })).toBeVisible();
  await expect(connected.getByRole('button', { name: 'Cursor 연결 폐기' })).toHaveCount(0);
});

for (const mode of ['existing', 'new']) test('F9 계정 전환 후 늦은 티켓 응답 폐기 · ' + mode, async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const cloud = await installFakeCloud(page);
  await loginAndUpload(page);
  const project = cloud.projects.values().next().value;
  await page.evaluate(() => navigator.clipboard.writeText('계정 전환 확인'));
  const choose = await openSettings(page, false);
  await choose.getByRole('button', { name: mode === 'new' ? '+ 새 프로젝트 연결' : project.name, exact: true }).click();
  if (mode === 'new') await page.getByLabel('프로젝트 이름').fill('전환 전 이름');

  let entered;
  let release;
  const received = new Promise((resolve) => { entered = resolve; });
  const held = new Promise((resolve) => { release = resolve; });
  cloud.beforeResponse = async ({ method, path }) => {
    if (method === 'POST' && path === '/mcp/project-setup-tickets') {
      entered();
      await held;
    }
  };
  await page.getByRole('button', { name: '셋업 프롬프트 복사' }).click();
  await received;
  try {
    await page.evaluate(() => {
      localStorage.setItem('dyh-auth', JSON.stringify({
        access_token: 'fake:u2:1', refresh_token: 'refresh:u2:1', n: 1, user: { id: 'u2' },
      }));
      window.dispatchEvent(new StorageEvent('storage', { key: 'dyh-auth' }));
    });
    const login = page.getByRole('dialog', { name: '로그인이 필요해요' });
    await expect(login).toBeVisible();
    await expect(login.getByText(project.name, { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '계정: Lee' })).toBeVisible();
    await login.getByRole('button', { name: '닫기' }).click();
  } finally {
    release();
  }
  const again = await openSettings(page, false);
  await expect(again.getByText('아직 클라우드 프로젝트가 없어요.')).toBeVisible();
  await expect(again.getByRole('textbox')).toHaveCount(0);
  expect(await clip(page)).toBe('계정 전환 확인');
});

test('F9-2 빈 목록에서 발급 실패 뒤 같은 이름으로 재시도하고 재진입해 폐기한다', async ({page, context}) => {
  await context.grantPermissions(['clipboard-read','clipboard-write']);
  const cloud = await installFakeCloud(page);
  await loginAndUpload(page);
  cloud.projects.clear();
  const dialog = page.getByRole('dialog');
  await openSettings(page,false);
  await expect(dialog.getByText('아직 클라우드 프로젝트가 없어요.')).toBeVisible();
  await dialog.getByRole('button',{name:'+ 새 프로젝트 연결'}).click();
  await dialog.getByLabel('프로젝트 이름').fill('새 프로젝트');
  cloud.hooks.push(entry => entry.path === '/mcp/project-setup-tickets' && entry.method === 'POST' ? 'drop-before' : undefined);
  await dialog.getByRole('button',{name:'셋업 프롬프트 복사'}).click();
  await expect(dialog.getByRole('alert')).toContainText('프롬프트를 준비하지 못했어요');
  expect(cloud.projectTickets).toHaveLength(0);
  cloud.hooks.pop();
  const checked = page.waitForResponse(r => r.request().method() === 'GET' && r.url().includes('/mcp/project-setup-tickets/'));
  await dialog.getByRole('button',{name:'다시 시도'}).click();
  await checked;
  const id = cloud.projectTickets[0].connectionId;
  await expect.poll(() => clip(page)).toContain(id);
  const secret = cloud.projectTickets[0].ticket;
  expect((await clip(page)).includes(secret)).toBe(false);
  const disclosure = dialog.locator('summary').filter({ hasText: '로컬 터미널에 입력할 티켓 보기' });
  await expect(disclosure).toBeVisible();
  const privateTicket = dialog.locator('details code');
  await expect(privateTicket).toBeHidden();
  const confirmConnection = dialog.getByRole('button', { name: '연결 확인' });
  await confirmConnection.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(disclosure).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(privateTicket).toBeVisible();
  expect((await privateTicket.textContent()) === secret).toBe(true);
  await page.keyboard.press('Tab');
  await expect(confirmConnection).toBeFocused();
  const pending = cloud.bindProject(id, 'Codex');
  await confirmConnection.click();
  await expect(privateTicket).toHaveCount(0);
  expect(cloud.projectTickets).toHaveLength(1);
  pending.connectedAt = new Date().toISOString();
  const row = pending;
  await page.keyboard.press('Escape');
  await openSettings(page,false);
  await expect(dialog.getByText('새 프로젝트 · 첫 시안 게시 대기')).toBeVisible();
  await dialog.getByRole('button',{name:'Codex 연결 폐기'}).click();
  await dialog.getByRole('button',{name:'폐기 확인'}).click();
  await expect(dialog.getByRole('heading')).toHaveText('연결을 폐기했어요');
  expect(row.revoked).toBe(true);
});

test('DEF-039 C1 프로젝트 연결 만료·폴링 장애·대상 변경·보기 권한·사용 불가 전이', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const cloud = await installFakeCloud(page);
  await loginAndUpload(page);
  const p1 = cloud.projects.values().next().value;
  p1.name = '알파 프로젝트';
  const p2Id = '00000000-0000-4000-8000-0000000000b2';
  const p3Id = '00000000-0000-4000-8000-0000000000b3';
  cloud.handle('POST', '/projects', cloud.users.u1, { id: p2Id, name: '베타 프로젝트' });
  cloud.handle('POST', '/projects', cloud.users.u1, { id: p3Id, name: '보기 전용 프로젝트' });
  const p2 = cloud.projects.get(p2Id);
  const p3 = cloud.projects.get(p3Id);
  p3.role = 'viewer';

  const issuePath = '/mcp/project-setup-tickets';
  const statusPath = (id) => issuePath + '/' + id;
  await page.evaluate(() => navigator.clipboard.writeText('초기 클립보드'));

  // 1. 대상 변경 중 지연 발급 응답 폐기 (알파 발급 요청 중 뒤로 → 베타 이동)
  const choose = await openSettings(page, false);
  await choose.getByRole('button', { name: '알파 프로젝트', exact: true }).click();
  let entered;
  let release;
  const received = new Promise((r) => { entered = r; });
  const held = new Promise((r) => { release = r; });
  cloud.beforeResponse = async ({ method, path }) => {
    if (method === 'POST' && path === issuePath) {
      entered();
      await held;
    }
  };
  await page.getByRole('button', { name: '셋업 프롬프트 복사' }).click();
  await received;
  await page.getByRole('button', { name: '뒤로' }).click();
  await page.getByRole('dialog', { name: 'MCP AI 설정' }).getByRole('button', { name: '베타 프로젝트', exact: true }).click();
  cloud.beforeResponse = null;
  release();
  const betaSetup = page.getByRole('dialog', { name: '프로젝트에 AI 연결' });
  await expect(betaSetup.getByText('베타 프로젝트', { exact: true })).toBeVisible();
  expect(await clip(page)).toBe('초기 클립보드');

  // 2. 폴링 네트워크 장애(대기 상태·대상 유지) → 복구 → 티켓 만료 → 새 프롬프트 복사(같은 대상·클라이언트)
  await betaSetup.getByLabel('AI 클라이언트').selectOption('Claude Code');
  const issued1 = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(issuePath));
  const initialPoll1 = page.waitForResponse((r) => r.request().method() === 'GET' && r.url().includes(issuePath + '/'));
  await betaSetup.getByRole('button', { name: '셋업 프롬프트 복사' }).click();
  const t1 = await (await issued1).json();
  await initialPoll1;
  await expect.poll(() => clip(page)).toContain('Claude Code에 연결해 줘');
  expect(await clip(page)).toContain(p2.id);

  const dropPoll = (entry) => entry.method === 'GET' && entry.path === statusPath(t1.connectionId) ? 'drop-before' : undefined;
  cloud.hooks.push(dropPoll);
  await page.getByRole('dialog', { name: '클라이언트에서 연결하기' }).getByRole('button', { name: '연결 확인' }).click();
  const waiting = page.getByRole('dialog', { name: '클라이언트에서 연결하기' });
  await expect(waiting.getByRole('alert')).toHaveText('연결 상태를 확인하지 못했어요. 다시 확인하세요.');
  await expect(waiting.getByText('베타 프로젝트', { exact: true })).toBeVisible();
  cloud.hooks.pop();
  const recoveredPoll = page.waitForResponse((r) => r.url().endsWith(statusPath(t1.connectionId)));
  await waiting.getByRole('button', { name: '연결 확인' }).click();
  await recoveredPoll;
  await expect(waiting.getByRole('alert')).toHaveCount(0);

  cloud.projectTickets.find((x) => x.connectionId === t1.connectionId).expiresAt = new Date(Date.now() - 1000).toISOString();
  const expiredPoll = page.waitForResponse((r) => r.url().endsWith(statusPath(t1.connectionId)));
  await waiting.getByRole('button', { name: '연결 확인' }).click();
  await expiredPoll;
  const expired = page.getByRole('dialog', { name: '프로젝트에 AI 연결' });
  await expect(expired.getByText('셋업 프롬프트가 만료됐어요. 새 프롬프트를 복사하세요.')).toBeVisible();
  await expect(expired.getByLabel('AI 클라이언트')).toHaveValue('Claude Code');
  const issued2 = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(issuePath));
  await expired.getByRole('button', { name: '새 프롬프트 복사' }).click();
  const t2 = await (await issued2).json();
  expect(t2.connectionId).not.toBe(t1.connectionId);
  await expect.poll(() => clip(page)).toContain(t2.connectionId);

  // 3. 대기 중 프로젝트 삭제 → unavailable 화면 → 프로젝트 다시 선택
  cloud.projects.delete(p2.id);
  const unavailPoll = page.waitForResponse((r) => r.url().endsWith(statusPath(t2.connectionId)));
  await page.getByRole('dialog', { name: '클라이언트에서 연결하기' }).getByRole('button', { name: '연결 확인' }).click();
  await unavailPoll;
  const unavailable = page.getByRole('dialog', { name: '연결을 사용할 수 없어요' });
  await expect(unavailable.getByText('프로젝트가 삭제됐거나 접근 권한이 바뀌었어요.')).toBeVisible();
  await unavailable.getByRole('button', { name: '프로젝트 다시 선택' }).click();
  await expect(page.getByRole('dialog', { name: 'MCP AI 설정' })).toBeVisible();

  // 4. viewer 보기 권한: 연결 없을 때 발급 잠금, 기존 연결 있을 때 읽기 범위 표시·폐기 허용, 삭제된 기존 연결의 시작 화면 폐기
  await page.getByRole('dialog', { name: 'MCP AI 설정' }).getByRole('button', { name: '보기 전용 프로젝트', exact: true }).click();
  const viewerSetup = page.getByRole('dialog', { name: '프로젝트에 AI 연결' });
  await expect(viewerSetup.getByText('이 프로젝트의 시안 파일을 읽을 수 있어요.')).toBeVisible();
  await expect(viewerSetup.getByText('시안 보기 권한이 있어요')).toBeVisible();
  await expect(viewerSetup.getByRole('button', { name: '셋업 프롬프트 복사' })).toBeDisabled();
  await viewerSetup.getByRole('button', { name: '뒤로' }).click();

  // 알파에 연결 1개와 이후 삭제될 연결 1개를 준비하고, 알파 역할을 viewer로 강등
  const alphaTicket = cloud.handle('POST', issuePath, cloud.users.u1, { mode: 'existing', projectId: p1.id }).body;
  const alphaConn = cloud.bindProject(alphaTicket.connectionId, 'Codex', true);
  const goneProjectId = '00000000-0000-4000-8000-0000000000b4';
  cloud.handle('POST', '/projects', cloud.users.u1, { id: goneProjectId, name: '삭제될 프로젝트' });
  const goneTicket = cloud.handle('POST', issuePath, cloud.users.u1, { mode: 'existing', projectId: goneProjectId }).body;
  const goneConn = cloud.bindProject(goneTicket.connectionId, '오래된 연결', true);
  cloud.projects.delete(goneProjectId);
  p1.role = 'viewer';

  await page.keyboard.press('Escape');
  const reopened = await openSettings(page, false);
  await expect(reopened.getByText('연결을 사용할 수 없어요')).toBeVisible();
  await reopened.getByRole('button', { name: '오래된 연결 연결 폐기' }).click();
  await page.getByRole('dialog', { name: '연결을 폐기할까요?' }).getByRole('button', { name: '폐기 확인' }).click();
  const goneRevoked = page.getByRole('dialog', { name: '연결을 폐기했어요' });
  await expect(goneRevoked.getByRole('button', { name: '새 연결 준비' })).toHaveCount(0);
  expect(goneConn.revoked).toBe(true);
  await goneRevoked.getByRole('button', { name: '닫기' }).click();

  const viewerReopened = await openSettings(page, false);
  await viewerReopened.getByRole('button', { name: '알파 프로젝트', exact: true }).click();
  const viewerConns = page.getByRole('dialog', { name: '프로젝트 AI 연결' });
  await expect(viewerConns.getByText('이 프로젝트의 시안 파일을 읽을 수 있어요.')).toBeVisible();
  await expect(viewerConns.getByRole('button', { name: '새 연결 준비' })).toHaveCount(0);
  await viewerConns.getByRole('button', { name: 'Codex 연결 폐기' }).click();
  await page.getByRole('dialog', { name: '연결을 폐기할까요?' }).getByRole('button', { name: '폐기 확인' }).click();
  const viewerRevoked = page.getByRole('dialog', { name: '연결을 폐기했어요' });
  await expect(viewerRevoked.getByRole('button', { name: '새 연결 준비' })).toHaveCount(0);
  expect(alphaConn.revoked).toBe(true);
});
