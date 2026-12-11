// MCP-2 계정 단위 단일 MCP 서버(`drawyourhtml`) 설정 창 E2E(명세 §7.2 E1~E9·E11 + 창 복귀 갱신).
// 가짜 서버(support/fake-cloud.js) T1~T3와 인증 대역으로 검증한다.
const { test, expect } = require('@playwright/test');
const { installFakeCloud } = require('./support/fake-cloud');

const sample =
  '<style>*{box-sizing:border-box}body{margin:0;background:#abcdee;height:400px}button{position:absolute;left:30px;top:20px;width:120px;height:48px;background:#fafafa}p{position:absolute;top:100px;left:30px}</style><button>담기</button><p>설명</p>';
const hook = (p, name, ...args) => p.evaluate(([n, a]) => window.__DYH_TEST__[n](...a), [name, args]);
const badge = (p) => p.locator('.save-state');
const SYNCED = '저장됨 · 동기화됨';
const isR6 = (l) => l.method === 'GET' && /^\/projects\/[^/]+\/documents\/[^/]+$/.test(l.path);
const isR9 = (l) => l.method === 'PUT' && /\/frames\/[^/]+\/[^/]+$/.test(l.path);
const isT1 = (l) => l.method === 'POST' && l.path === '/mcp/tokens';
const isT2 = (l) => l.method === 'GET' && l.path === '/mcp/tokens';
const isT3 = (l) => l.method === 'DELETE' && l.path.startsWith('/mcp/tokens/');
const isAllowedMcpPath = (p) => p === '/mcp/tokens' || p.startsWith('/mcp/tokens/');
const clip = (p) => p.evaluate(() => navigator.clipboard.readText()).then((t) => t.replace(/\r\n/g, '\n'));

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

async function openSettings(page) {
  await page.getByRole('button', { name: /^계정:/ }).click();
  await page.getByRole('menuitem', { name: 'MCP AI 설정' }).click();
  const dialog = page.getByRole('dialog', { name: 'MCP AI 설정' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('E1·E2·E4·E6·E9 단일 설정 창, 상태 줄 3종, 탭 4종 스니펫 문자 일치, 원문 소멸, 폐기, 삭제 경로 0회', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const cloud = await installFakeCloud(page);
  await loginAndUpload(page);

  // 메뉴 순서: MCP AI 설정 → 로그아웃
  await page.getByRole('button', { name: /^계정:/ }).click();
  await expect(page.getByRole('menuitem')).toHaveText(['MCP AI 설정', '로그아웃']);
  await page.keyboard.press('Escape');

  // E1: 프로젝트 선택 화면 없이 단일 창, 토큰 0개 상태 줄
  const dialog = await openSettings(page);
  await expect(dialog.getByRole('heading', { name: 'MCP AI 설정' })).toBeFocused();
  await expect(dialog.getByText('연결된 AI 클라이언트가 없어요')).toBeVisible();
  await expect(dialog.getByText('발급한 토큰이 없어요')).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'SKILL.md 보기' })).toHaveAttribute('href', 'http://cloud.test/SKILL.md');
  await expect(dialog.getByText('프로젝트 AI 연결')).toHaveCount(0);

  // E2: 토큰 만들기 → 상태 줄(미사용) + 탭 4종 스니펫 문자 단위 일치
  const createdRes = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/mcp/tokens'));
  await dialog.getByRole('textbox', { name: '토큰 이름' }).fill('노트북 작업용');
  await dialog.getByRole('button', { name: '토큰 만들기' }).click();
  const created = await (await createdRes).json();
  const token = created.token;
  expect(token).toMatch(/^dyh_pat_[A-Za-z0-9_-]{43}$/);
  const mcpUrl = 'http://cloud.test/mcp';

  await expect(dialog.getByText('토큰 발급됨 · 클라이언트에서 첫 호출 대기 중')).toBeVisible();
  await expect(dialog.getByRole('list', { name: '발급한 토큰' }).getByRole('listitem')).toHaveCount(1);
  await expect(dialog.getByText(`dyh_pat_${created.tokenHint}…`)).toBeVisible();
  await expect(dialog.getByText(/아직 사용 안 함/)).toBeVisible();

  const tablist = dialog.getByRole('tablist', { name: 'AI 클라이언트' });
  const tabs = tablist.getByRole('tab');
  await expect(tabs).toHaveText(['Claude Code', 'Codex', 'Antigravity', 'Cursor']);

  const expectedSnippets = {
    'Claude Code': `claude mcp add --transport http --scope user drawyourhtml ${mcpUrl} --header "Authorization: Bearer ${token}"`,
    Codex: `[mcp_servers.drawyourhtml]\nurl = "${mcpUrl}"\nhttp_headers = { "Authorization" = "Bearer ${token}" }`,
    Antigravity: `agy mcp add --type http -H "Authorization: Bearer ${token}" drawyourhtml ${mcpUrl}`,
    Cursor: `"drawyourhtml": {\n  "url": "${mcpUrl}",\n  "headers": {\n    "Authorization": "Bearer ${token}"\n  }\n}`,
  };
  const expectedAgyJson = `"drawyourhtml": {\n  "serverUrl": "${mcpUrl}",\n  "headers": {\n    "Authorization": "Bearer ${token}"\n  }\n}`;

  // Claude Code 기본 선택 확인 + 복사
  const panel = dialog.getByRole('tabpanel');
  await expect(panel.locator('pre code').first()).toHaveText(expectedSnippets['Claude Code']);
  await panel.getByRole('button', { name: '복사', exact: true }).click();
  expect(await clip(page)).toBe(expectedSnippets['Claude Code']);

  // 화살표 키로 Codex → Antigravity → Cursor 순회하며 문자 단위 일치 확인
  await tabs.nth(0).focus();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.nth(1)).toBeFocused();
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(panel.locator('pre code').first()).toHaveText(expectedSnippets.Codex);
  await panel.getByRole('button', { name: '복사', exact: true }).click();
  expect(await clip(page)).toBe(expectedSnippets.Codex);

  await tabs.nth(1).focus();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.nth(2)).toBeFocused();
  await expect(panel.locator('pre code').nth(0)).toHaveText(expectedSnippets.Antigravity);
  await expect(panel.locator('pre code').nth(1)).toHaveText(expectedAgyJson);
  await panel.getByRole('button', { name: '복사', exact: true }).click();
  expect(await clip(page)).toBe(expectedSnippets.Antigravity);
  await panel.getByRole('button', { name: 'JSON 복사' }).click();
  expect(await clip(page)).toBe(expectedAgyJson);

  await tabs.nth(2).focus();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.nth(3)).toBeFocused();
  await expect(panel.locator('pre code').first()).toHaveText(expectedSnippets.Cursor);
  await panel.getByRole('button', { name: '복사', exact: true }).click();
  expect(await clip(page)).toBe(expectedSnippets.Cursor);

  // 토큰만 따로 복사
  await panel.getByRole('button', { name: '토큰만 따로 복사' }).click();
  expect(await clip(page)).toBe(token);

  // E1(3번째 상태 줄) + focus 복귀 갱신(C10): 토큰 사용 이력 생기면 window focus 시 재조회
  cloud.tokens[0].lastUsedAt = new Date().toISOString();
  const t2Before = cloud.log.filter(isT2).length;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => cloud.log.filter(isT2).length).toBeGreaterThan(t2Before);
  await expect(dialog.getByText(/^연결됨 · 노트북 작업용 \(/)).toBeVisible();

  // E4: 닫고 다시 열면 DOM 어디에도 원문 없음 + 발급 전 폼
  await dialog.getByRole('button', { name: '닫기' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^계정:/ })).toBeFocused();

  const reopened = await openSettings(page);
  expect(await reopened.textContent()).not.toContain(token);
  await expect(reopened.getByRole('button', { name: '토큰 만들기' })).toBeVisible();
  await expect(reopened.getByRole('tablist')).toHaveCount(0);
  await expect(reopened.getByText(/^연결됨 · 노트북 작업용 \(/)).toBeVisible();

  // E6: 폐기 → 취소(목록 유지) / 폐기 → 확인(목록 제거·상태 줄 갱신)
  await reopened.getByRole('button', { name: '노트북 작업용 토큰 폐기' }).click();
  const confirm = page.getByRole('alertdialog', { name: '노트북 작업용 토큰을 폐기할까요?' });
  await expect(confirm).toContainText('이 토큰으로 등록한 AI는 바로 연결이 끊겨요.');
  await confirm.getByRole('button', { name: '취소' }).click();
  await expect(confirm).toHaveCount(0);
  expect(cloud.log.filter(isT3)).toHaveLength(0);
  await expect(reopened.getByRole('list', { name: '발급한 토큰' }).getByRole('listitem')).toHaveCount(1);

  await reopened.getByRole('button', { name: '노트북 작업용 토큰 폐기' }).click();
  await confirm.getByRole('button', { name: '폐기' }).click();
  await expect(reopened.getByText('발급한 토큰이 없어요')).toBeVisible();
  await expect(reopened.getByText('연결된 AI 클라이언트가 없어요')).toBeVisible();
  expect(cloud.log.filter(isT3)).toHaveLength(1);

  // E9: 전체 시나리오 동안 /mcp/tokens 외 삭제된 MCP 경로 호출 0회 + 가짜 서버 미등록 경로 404
  expect(cloud.log.filter((l) => l.path.startsWith('/mcp/') && !isAllowedMcpPath(l.path))).toHaveLength(0);
  expect(cloud.handle('POST', '/mcp/removed-endpoint', cloud.users.u1, {}).status).toBe(404);

  await page.keyboard.press('Escape');
  await expect(reopened).toHaveCount(0);
});

test('E3 클립보드 거부 시 읽기 전용 textarea 표시 및 내용 동일', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator.clipboard, 'writeText', {
      value: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')),
    })
  );
  await installFakeCloud(page);
  await loginAndUpload(page);

  const dialog = await openSettings(page);
  const createdRes = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/mcp/tokens'));
  await dialog.getByRole('textbox', { name: '토큰 이름' }).fill('폴백 확인');
  await dialog.getByRole('button', { name: '토큰 만들기' }).click();
  const created = await (await createdRes).json();

  await dialog.getByRole('button', { name: '복사', exact: true }).click();
  const fallback = dialog.getByRole('textbox', { name: '직접 복사할 내용' });
  await expect(fallback).toBeVisible();
  await expect(fallback).toHaveAttribute('readonly', '');
  await expect(fallback).toHaveValue(
    `claude mcp add --transport http --scope user drawyourhtml http://cloud.test/mcp --header "Authorization: Bearer ${created.token}"`
  );
});

test('E5 가짜 서버 TOKEN_LIMIT 시 제한 문구 표시', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  for (let i = 1; i <= 10; i++) cloud.connect('u1', `토큰 ${i}`);
  await loginAndUpload(page);

  const dialog = await openSettings(page);
  await expect(dialog.getByRole('list', { name: '발급한 토큰' }).getByRole('listitem')).toHaveCount(10);
  await dialog.getByRole('textbox', { name: '토큰 이름' }).fill('11번째 토큰');
  await dialog.getByRole('button', { name: '토큰 만들기' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('토큰은 10개까지 만들 수 있어요. 안 쓰는 토큰을 폐기해 주세요.');
});

test('발급 중과 발급 직후에도 키보드 포커스가 설정 창에 남는다', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  await loginAndUpload(page);
  const dialog = await openSettings(page);
  let entered;
  let release;
  const pending = new Promise((resolve) => { entered = resolve; });
  const held = new Promise((resolve) => { release = resolve; });
  cloud.beforeResponse = async (entry) => {
    if (!isT1(entry)) return;
    entered();
    await held;
  };

  const input = dialog.getByRole('textbox', { name: '토큰 이름' });
  await input.fill('키보드 발급');
  await input.press('Enter');
  await pending;
  try {
    await expect(dialog.locator(':focus')).toHaveCount(1);
  } finally {
    release();
  }
  await expect(dialog.getByRole('tablist')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('폐기 확인은 포커스를 가두고 폐기 뒤 늦은 클립보드 실패를 버린다', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', {
      value: () => new Promise((_, reject) => {
        window.rejectMcpCopy = () => reject(new DOMException('Denied', 'NotAllowedError'));
      }),
    });
  });
  await installFakeCloud(page);
  await loginAndUpload(page);
  const dialog = await openSettings(page);
  await dialog.getByRole('textbox', { name: '토큰 이름' }).fill('폐기할 토큰');
  await dialog.getByRole('button', { name: '토큰 만들기' }).click();
  await dialog.getByRole('button', { name: '토큰만 따로 복사' }).click();
  await dialog.getByRole('button', { name: '폐기할 토큰 토큰 폐기' }).click();
  const confirm = dialog.getByRole('alertdialog');
  await expect(confirm).toBeVisible();
  // 한 바퀴를 돌면 확인창 밖 요소도 포커스 순서에 끼어드는지 알 수 있다.
  const focused = [];
  for (let step = 0; step < 3; step++) {
    await page.keyboard.press('Tab');
    focused.push(await confirm.locator(':focus').count());
  }
  await confirm.getByRole('button', { name: '폐기' }).click();
  await expect(dialog.getByText('발급한 토큰이 없어요')).toBeVisible();
  await page.evaluate(async () => {
    window.rejectMcpCopy();
    // 복사 실패 처리와 React 렌더가 끝난 다음 화면을 읽는다.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  expect(await dialog.getByRole('textbox', { name: '직접 복사할 내용' }).count(), '폐기한 원문이 다시 나타남').toBe(0);
  expect(focused, '확인창의 Tab 포커스 범위').toEqual([1, 1, 1]);
});

test('창 복귀 T2가 앞선 조회를 취소하고 최신 상태만 표시한다', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  await loginAndUpload(page);
  let entered;
  let release;
  const pending = new Promise((resolve) => { entered = resolve; });
  const held = new Promise((resolve) => { release = resolve; });
  let first = true;
  cloud.beforeResponse = async (entry) => {
    if (!isT2(entry) || !first) return;
    first = false;
    entered();
    await held;
  };
  const cancelled = page.waitForEvent('requestfailed', { predicate: request =>
    request.method() === 'GET' && request.url().endsWith('/mcp/tokens'),
    timeout: 2500,
  });
  const dialog = await openSettings(page);
  await pending;
  try {
    cloud.connect('u1', '최신 클라이언트');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(dialog.getByText(/^연결됨 · 최신 클라이언트/)).toBeVisible();
    expect((await cancelled).failure()?.errorText).toBe('net::ERR_ABORTED');
    await expect(dialog.getByText(/^연결됨 · 최신 클라이언트/)).toBeVisible();
  } finally {
    release();
  }
});

test('E7 T2 응답 붙잡기 → 창 닫기 → 응답 풀기 시 오류·상태 변화 없음 + 비로그인 안내', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  await loginAndUpload(page);

  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  let entered;
  let release;
  const received = new Promise((r) => { entered = r; });
  const held = new Promise((r) => { release = r; });
  let heldOnce = false;
  cloud.beforeResponse = async ({ method, path }) => {
    if (!heldOnce && method === 'GET' && path === '/mcp/tokens') {
      heldOnce = true;
      entered();
      await held;
    }
  };

  const dialog = await openSettings(page);
  await received;
  await expect(dialog.getByText('불러오는 중…')).toBeVisible();
  const cancelled = page.waitForEvent('requestfailed', { predicate: request =>
    request.method() === 'GET' && request.url().endsWith('/mcp/tokens'),
  });
  await dialog.getByRole('button', { name: '닫기' }).click();
  await expect(dialog).toHaveCount(0);

  cloud.beforeResponse = null;
  release();
  expect((await cancelled).failure()?.errorText).toBe('net::ERR_ABORTED');
  expect(errors).toEqual([]);
  await expect(page.getByRole('dialog', { name: 'MCP AI 설정' })).toHaveCount(0);

  // 창이 열린 상태에서 계정 전환(다른 계정) → 비로그인 안내 화면
  const reopened = await openSettings(page);
  await page.evaluate(() => {
    localStorage.setItem(
      'dyh-auth',
      JSON.stringify({ access_token: 'fake:u2:1', refresh_token: 'refresh:u2:1', n: 1, user: { id: 'u2' } })
    );
    window.dispatchEvent(new StorageEvent('storage', { key: 'dyh-auth' }));
  });
  await expect(reopened.getByText('로그인하면 AI 클라이언트를 연결할 수 있어요')).toBeVisible();
  await reopened.getByRole('button', { name: '닫기', exact: true }).last().click();
  await expect(reopened).toHaveCount(0);
});

test('E8 생성 응답 붙잡은 채 버튼 연타 시 T1 호출 1회', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  await loginAndUpload(page);

  let entered;
  let release;
  const received = new Promise((r) => { entered = r; });
  const held = new Promise((r) => { release = r; });
  cloud.beforeResponse = async ({ method, path }) => {
    if (method === 'POST' && path === '/mcp/tokens') {
      entered();
      await held;
    }
  };

  const dialog = await openSettings(page);
  await dialog.getByRole('textbox', { name: '토큰 이름' }).fill('연타 방어');
  const submit = dialog.getByRole('button', { name: '토큰 만들기' });
  await submit.click();
  await received;
  await expect(dialog.getByRole('button', { name: '만드는 중…' })).toBeDisabled();
  // 강제 클릭·Enter 반복에도 T1은 1회만 호출돼야 한다
  await dialog.getByRole('textbox', { name: '토큰 이름' }).press('Enter').catch(() => undefined);

  cloud.beforeResponse = null;
  release();
  await expect(dialog.getByRole('tablist', { name: 'AI 클라이언트' })).toBeVisible();
  expect(cloud.log.filter(isT1)).toHaveLength(1);
});

test('E11 첫 로그인(U1): 별도 안내 없이 MCP AI 설정 창 1회 자동 열림 · 닫으면 재오픈 안 함 · 토큰 있으면 0회', async ({ page }) => {
  const cloud = await installFakeCloud(page, undefined, { mcpIntro: true });

  // 비로그인: 열리지 않는다
  await page.goto('/');
  await idle(page);
  await expect(page.getByRole('dialog', { name: 'MCP AI 설정' })).toHaveCount(0);

  // 로그인 직후(올리기 창이 닫힌 뒤) 같은 MCP AI 설정 창 1회 자동 열림
  await loginAndUpload(page);
  const dialog = page.getByRole('dialog', { name: 'MCP AI 설정' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('연결된 AI 클라이언트가 없어요')).toBeVisible();
  await dialog.getByRole('button', { name: '닫기' }).click();
  await expect(dialog).toHaveCount(0);

  // 다시 열어도(같은 브라우저·계정) 자동으로 열리지 않는다
  await page.reload();
  await idle(page);
  await expect(badge(page)).toHaveText(SYNCED);
  await expect(page.getByRole('dialog', { name: 'MCP AI 설정' })).toHaveCount(0);

  // 플래그를 지워도 토큰이 이미 있으면 자동으로 열리지 않는다
  cloud.connect('u1', 'Claude Code');
  await page.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith('dyh:mcpIntro:'))
      .forEach((k) => localStorage.removeItem(k))
  );
  await page.reload();
  await idle(page);
  await expect(badge(page)).toHaveText(SYNCED);
  await expect.poll(() => cloud.log.filter(isT2).length).toBeGreaterThan(0);
  await expect(page.getByRole('dialog', { name: 'MCP AI 설정' })).toHaveCount(0);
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
