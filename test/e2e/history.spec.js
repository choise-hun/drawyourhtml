// F6-2 버전 이력 보기·복원(명세 §5.1·§7 H7·H8). 가짜 서버(support/fake-cloud.js)와 인증 대역(테스트 모드)으로 본다.
// 실제 Ktor 연동 근거가 아니다(가짜 API 화면 검증 — 서버 계약은 backend HistoryApiTest H1~H6).
const { test, expect } = require('@playwright/test');
const { installFakeCloud } = require('./support/fake-cloud');
const { createProject, openHome, openProjectMenu, projectTab } = require('./support/project-ui');

const sample =
  '<style>*{box-sizing:border-box}body{margin:0;background:#abcdee;height:400px}button{position:absolute;left:30px;top:20px;width:120px;height:48px;background:#fafafa}p{position:absolute;top:100px;left:30px}</style><button>담기</button><p>설명</p>';
const hook = (p, name, ...args) => p.evaluate(([n, a]) => window.__DYH_TEST__[n](...a), [name, args]);
const badge = (p) => p.locator('.save-state');
const SYNCED = '저장됨 · 동기화됨';
const isR9 = (l) => l.method === 'PUT' && /\/frames\/[^/]+\/[^/]+$/.test(l.path);
const isR17 = (l) => l.method === 'GET' && /\/history$/.test(l.path);
const isR19 = (l) => l.method === 'POST' && /\/history\/\d+\/restore$/.test(l.path);
const U1 = '00000000-0000-4000-8000-0000000000a1';

async function idle(p) {
  await p.waitForFunction(() => window.__DYH_TEST__);
  return hook(p, 'projectsIdle');
}

async function importSample(page, name = 'demo.html') {
  await page.locator('input[type=file]').setInputFiles({ name, mimeType: 'text/html', buffer: Buffer.from(sample.replace('담기', name)) });
  await expect.poll(async () => (await hook(page, 'getScene'))?.source.fileName).toBe(name);
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
}

async function loginAndUpload(page, importDocument = importSample) {
  await page.goto('/');
  await idle(page);
  await importDocument(page);
  await page.getByRole('button', { name: '이 기기에만 저장 ▾' }).click();
  await page.getByRole('dialog', { name: '로컬 모드' }).getByRole('button', { name: 'Google로 계속' }).click();
  const dialog = page.getByRole('dialog', { name: '이 기기의 프로젝트 1개를 클라우드에 올릴까요?' });
  await dialog.getByRole('button', { name: '올리기' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
  await expect(badge(page)).toHaveText(SYNCED);
  await hook(page, 'retryUnit', 1e7);
  return idle(page);
}

/** 로컬 편집 1번 → 서버 반영(R9)까지. 가짜 서버는 덮어쓰기마다 직전 본문을 이력으로 남긴다 */
async function nudge(page) {
  const sent = await hook(page, 'syncSettled');
  await page.locator('.layer').last().click();
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  await expect.poll(() => hook(page, 'syncSettled')).toBeGreaterThan(sent);
  await expect(badge(page)).toHaveText(SYNCED);
}

/** 리프 id → x(가로 위치) */
const sceneXs = async (p) => Object.fromEntries((await hook(p, 'getScene')).nodes.map((n) => [n.id, n.bbox.x]));
const contentXs = (content) => Object.fromEntries(content.nodes.map((n) => [n.id, n.bbox.x]));
const frameOf = (cloud, pid) => cloud.projects.get(pid).frames.get('single/default');

async function openHistory(page) {
  const menu = await openProjectMenu(page);
  await menu.getByRole('menuitem', { name: '버전 이력 보기' }).click();
  const panel = page.getByRole('complementary', { name: '버전 이력' });
  await expect(panel).toBeVisible();
  return panel;
}
const row = (panel, rev) => panel.locator('.history-row').filter({ hasText: new RegExp(`REV ${rev}(?!\\d)`) });

/** 다음 한 요청(`match`)의 응답을 붙잡는다. 서버 처리는 끝났고 응답만 늦다 */
function hold(cloud, match) {
  let open;
  const gate = new Promise((r) => (open = r));
  let hit = false;
  const prev = cloud.beforeResponse;
  cloud.beforeResponse = async (e) => {
    if (!hit && match(e)) {
      hit = true;
      await gate;
    } else await prev?.(e);
  };
  return {
    hit: () => hit,
    release: () => {
      cloud.beforeResponse = prev;
      open();
    },
  };
}

test('H7 이력 열기 → 미리보기(편집·저장 0) → 현재로 복귀 → 복원 → 맨 위 현재, 다른 기기도 복원본', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  await nudge(page);
  await nudge(page);
  expect(frameOf(cloud, pid).revision).toBe(3);
  const rev1 = contentXs(frameOf(cloud, pid).history.find((h) => h.revision === 1).content);
  const current = await sceneXs(page);
  expect(current).not.toEqual(rev1);

  const panel = await openHistory(page);
  await expect(panel.locator('.history-row')).toHaveCount(3);
  await expect(panel.locator('.history-row').first()).toContainText('현재');
  await expect(panel.locator('.history-row').first()).toContainText('REV 3');
  await expect(panel.getByRole('button', { name: '이 버전으로 복원' })).toBeDisabled();
  await expect(page.locator('.properties')).toHaveCount(0);

  // 미리보기: 캔버스가 REV 1, 띠, 편집·저장·서버 반영 0
  const r9 = cloud.log.filter(isR9).length;
  await row(panel, 1).click();
  await expect(page.locator('.history-band')).toContainText('REV 1 · 편집 잠금');
  await expect.poll(() => hook(page, 'historyState')).toEqual({ revision: 1 });
  expect(await sceneXs(page)).toEqual(rev1);
  await page.locator('.layer').last().click();
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Delete');
  expect(await sceneXs(page)).toEqual(rev1);
  expect(await hook(page, 'saveStatus')).toBe('saved');
  const menu = await openProjectMenu(page);
  await expect(menu.getByRole('menuitem', { name: 'HTML 가져오기…' })).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape'); // 메뉴만 닫힌다
  await expect(menu).toBeHidden();
  await expect(page.locator('.history-band')).toBeVisible();
  await expect(page.getByRole('button', { name: '내보내기' })).toHaveCount(0); // 속성 패널 자리 = 이력 패널

  // `현재` 행 → 보관한 편집 상태로
  await row(panel, 3).click();
  await expect(page.locator('.history-band')).toHaveCount(0);
  expect(await hook(page, 'historyState')).toBeNull();
  expect(await sceneXs(page)).toEqual(current);
  await idle(page);
  expect(await hook(page, 'saveStatus')).toBe('saved');
  expect(cloud.log.filter(isR9)).toHaveLength(r9);

  // 복원: 확인 창 없이, R19 1번, 새 revision = 4(본문 = REV 1), 직전 상태(REV 3)는 이력에
  await row(panel, 1).click();
  await expect(page.locator('.history-band')).toBeVisible();
  await panel.getByRole('button', { name: '이 버전으로 복원' }).click();
  await expect(panel.getByRole('status').filter({ hasText: '복원했어요. 복원 전 상태는 이력에 남아 있어요.' })).toBeVisible();
  expect(cloud.log.filter(isR19)).toHaveLength(1);
  expect(JSON.parse(cloud.log.find(isR19).body).baseRevision).toBe(3);
  expect(frameOf(cloud, pid).revision).toBe(4);
  expect(contentXs(frameOf(cloud, pid).content)).toEqual(rev1);
  expect(frameOf(cloud, pid).history.map((h) => h.revision)).toContain(3);
  await expect(page.locator('.history-band')).toHaveCount(0);
  await expect.poll(() => sceneXs(page)).toEqual(rev1);
  await expect(panel.locator('.history-row').first()).toContainText('REV 4');
  await expect(panel.locator('.history-row').first()).toContainText('현재');
  await expect(panel.locator('.history-row')).toHaveCount(4);
  await idle(page);
  await expect(badge(page)).toHaveText(SYNCED);
  expect(cloud.log.filter(isR9)).toHaveLength(r9); // 복원은 R9로 다시 올리지 않는다

  // 닫기 → 속성 패널, 복원본을 이어서 편집할 수 있다
  await panel.getByRole('button', { name: '닫기' }).click();
  await expect(page.locator('.properties')).toBeVisible();

  // 다른 기기(같은 계정): 기존 동기화로 복원본을 받는다
  const ctx = await browser.newContext();
  const b = await ctx.newPage();
  await installFakeCloud(b, cloud);
  await b.goto('/');
  await idle(b);
  await b.evaluate(([id]) => localStorage.setItem('dyh:uploadAsked:' + id, '1'), [U1]);
  await b.goto('/?code=fake-google');
  await expect(b.getByRole('button', { name: '계정: Kim' })).toBeVisible();
  await idle(b);
  await openHome(b);
  await b.locator('.home-card').filter({ has: b.locator(`[aria-describedby="home-meta-${pid}"]`) }).locator('.home-open').click();
  await expect.poll(() => hook(b, 'activeProject')).toBe(pid);
  await idle(b);
  await b.getByRole('navigation', { name: '시안 파일' }).locator('.design-file').first().click();
  await expect(b.getByRole('button', { name: /^시안 파일 목록 · / })).toBeVisible();
  await expect.poll(() => sceneXs(b)).toEqual(rev1);
  await ctx.close();
});

test('H8 늦은 목록 버림·응답 유실 재생·로컬 미반영 중 복원 막힘', async ({ page }) => {
  test.setTimeout(90_000);
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  await nudge(page);
  await nudge(page);
  // 두 번째 클라우드 프로젝트 Q(이력 1개)
  await createProject(page, '프로젝트 Q');
  await idle(page);
  await importSample(page, 'q.html');
  await expect(badge(page)).toHaveText(SYNCED);
  const qid = await hook(page, 'activeProject');
  expect(qid).not.toBe(pid);
  await nudge(page);
  expect(frameOf(cloud, qid).revision).toBe(2);

  // ① P의 R17 보류 중 Q로 전환 → Q 목록, 늦게 온 P 목록은 버린다
  await projectTab(page, '기본 프로젝트').click();
  await expect.poll(() => hook(page, 'activeProject')).toBe(pid);
  await idle(page);
  const late = hold(cloud, (e) => isR17(e) && e.path.includes(pid));
  const panel = await openHistory(page);
  await expect.poll(() => late.hit()).toBe(true);
  await expect(panel.getByText('이력을 불러오는 중…')).toBeVisible();
  const cancelled = page.waitForEvent('requestfailed', (req) => req.url().includes(pid) && req.url().endsWith('/history'));
  await projectTab(page, '프로젝트 Q').click();
  await expect.poll(() => hook(page, 'activeProject')).toBe(qid);
  await expect(panel.locator('.history-row')).toHaveCount(2);
  await expect(panel.locator('.history-row').first()).toContainText('REV 2');
  const settled = cloud.log.filter(isR17).length;
  late.release();
  expect((await cancelled).failure()?.errorText).toBe('net::ERR_ABORTED');
  await expect(panel.locator('.history-row')).toHaveCount(2);
  await expect(panel.locator('.history-row').first()).toContainText('REV 2');
  expect(cloud.log.filter(isR17)).toHaveLength(settled);

  // ② R19 응답 유실(서버는 커밋) → 같은 행 다시 → 같은 saveId·base로 재생 200, 서버에는 1번만 적용
  const rev1 = contentXs(frameOf(cloud, qid).history.find((h) => h.revision === 1).content);
  let dropped = false;
  cloud.hooks.push((req) => {
    if (!isR19(req) || dropped) return undefined;
    dropped = true;
    return 'drop-after';
  });
  await row(panel, 1).click();
  await expect(page.locator('.history-band')).toContainText('REV 1');
  await panel.getByRole('button', { name: '이 버전으로 복원' }).click();
  await expect(panel.getByText('복원 결과를 확인하지 못했어요. 다시 누르면 같은 요청으로 확인해요.')).toBeVisible();
  expect(frameOf(cloud, qid).revision).toBe(3);
  await panel.getByRole('button', { name: '이 버전으로 복원' }).click();
  await expect(panel.getByText('복원했어요. 복원 전 상태는 이력에 남아 있어요.')).toBeVisible();
  const sent = cloud.log.filter(isR19);
  expect(sent.map((l) => l.outcome)).toEqual(['dropped-after', 'replay']);
  const [first, again] = sent.map((l) => JSON.parse(l.body));
  expect(again).toEqual(first);
  expect(first.baseRevision).toBe(2);
  expect(frameOf(cloud, qid).revision).toBe(3);
  await expect.poll(() => sceneXs(page)).toEqual(rev1);
  await expect(panel.locator('.history-row').first()).toContainText('REV 3');

  // ③ 로컬 미반영(R9 응답 대기) 중에는 복원 버튼이 막히고, 반영이 끝나면 저절로 풀린다
  await idle(page);
  await expect(badge(page)).toHaveText(SYNCED);
  const r9 = hold(cloud, isR9);
  await page.locator('.layer').last().click();
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => r9.hit()).toBe(true);
  await row(panel, 2).click();
  await expect(page.locator('.history-band')).toContainText('REV 2');
  const restore = panel.getByRole('button', { name: '이 버전으로 복원' });
  await expect(restore).toBeDisabled();
  await expect(panel.getByText('먼저 저장이 끝나야 해요. 잠시만 기다려 주세요.')).toBeVisible();
  const before = cloud.log.filter(isR19).length;
  r9.release();
  await expect(badge(page)).toHaveText(SYNCED);
  await expect(restore).toBeEnabled();
  expect(cloud.log.filter(isR19)).toHaveLength(before);
});

test('H8 DEF-037 같은 프로젝트의 프레임 전환 후 늦게 읽은 R17 본문을 버린다', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page, async (p) => {
    const html = `<!doctype html><html><head><style>
      [data-dyh-state]{position:relative;width:390px;min-height:844px;background:white}
      button{position:absolute;left:20px;top:20px;width:80px;height:40px}
      </style></head><body data-dyh-spec="1" data-dyh-width="390">
      <section data-dyh-variant="A" data-dyh-label="기본" data-dyh-recommended>
      <div data-dyh-state="default" data-dyh-state-label="기본"><button>기본</button></div>
      <div data-dyh-state="empty" data-dyh-state-label="빈 상태"><button>빈 상태</button></div>
      </section>
      <section data-dyh-variant="B" data-dyh-label="대안">
      <div data-dyh-state="default" data-dyh-state-label="기본"><button>대안</button></div></section>
      <section data-dyh-variant="C" data-dyh-label="셋째">
      <div data-dyh-state="default" data-dyh-state-label="기본"><button>셋째</button></div></section>
      </body></html>`;
    await p.locator('input[type=file]').setInputFiles({ name: 'history.html', mimeType: 'text/html', buffer: Buffer.from(html) });
    await expect.poll(async () => (await hook(p, 'frameState'))?.kind).toBe('spec');
  });
  await nudge(page);
  await nudge(page);
  const first = cloud.projects.get(pid).frames.get('A/default');
  expect(first.revision).toBe(3);
  const target = { variantId: 'A', stateId: 'empty' };
  const latePath = `/frames/A/default/history`;

  // HTTP 본문 수신 후 앱에 JSON을 전달하는 시점만 늦춘다. 따라서 abort 이후에도 응답 값이 도착한다.
  await page.evaluate((path) => {
    const originalFetch = window.fetch;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const late = (window.__historyLate = { release, ready: false, delivered: null });
    window.fetch = async (url, init) => {
      const response = await originalFetch(url, init);
      if (!new URL(url).pathname.endsWith(path)) return response;
      const originalJson = response.json.bind(response);
      response.json = async () => {
        const body = await originalJson();
        late.ready = true;
        await gate;
        window.fetch = originalFetch;
        // 앱의 Promise 연쇄가 끝난 다음 태스크에서 전달 결과를 관측한다.
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          late.delivered = { revision: body.current.revision, aborted: init.signal.aborted };
          channel.port1.close();
          channel.port2.close();
        };
        channel.port2.postMessage(null);
        return body;
      };
      return response;
    };
  }, latePath);

  const panel = await openHistory(page);
  await page.waitForFunction(() => window.__historyLate.ready);
  await expect(panel.getByText('이력을 불러오는 중…')).toBeVisible();
  await page.getByLabel('상태').selectOption(target.stateId);
  await expect.poll(async () => (await hook(page, 'frameState')).active).toEqual(target);
  const rows = panel.locator('.history-row');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('REV 1');
  const currentScene = await sceneXs(page);
  await page.evaluate(() => window.__historyLate.release());
  await expect.poll(() => page.evaluate(() => window.__historyLate.delivered)).toEqual({ revision: 3, aborted: true });
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('REV 1');
  await expect(rows.first()).toHaveAttribute('aria-current', 'true');
  expect(await hook(page, 'activeProject')).toBe(pid);
  expect((await hook(page, 'frameState')).active).toEqual(target);
  expect(await sceneXs(page)).toEqual(currentScene);
  expect(cloud.log.filter(isR17).map((entry) => entry.path.split('/frames/')[1])).toEqual([
    'A/default/history', 'A/empty/history',
  ]);
});

test('R19 성공 후 R8 refresh 실패 시 완료로 보고하지 않고 재시도로 복원한다', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  await nudge(page);
  await nudge(page);
  expect(frameOf(cloud, pid).revision).toBe(3);

  const rev1 = contentXs(frameOf(cloud, pid).history.find((h) => h.revision === 1).content);
  const panel = await openHistory(page);
  await expect(panel.locator('.history-row')).toHaveCount(3);

  let r19Done = false;
  let r8Dropped = false;
  cloud.hooks.push((req) => {
    if (isR19(req)) r19Done = true;
    if (r19Done && !r8Dropped && req.method === 'GET' && /\/frames\/[^/]+\/[^/]+$/.test(req.path)) {
      r8Dropped = true;
      return 'drop-before';
    }
    return undefined;
  });

  await row(panel, 1).click();
  await panel.getByRole('button', { name: '이 버전으로 복원' }).click();
  await expect(panel.getByText('복원 결과를 확인하지 못했어요. 다시 누르면 같은 요청으로 확인해요.')).toBeVisible();
  await expect(panel.getByText('복원했어요. 복원 전 상태는 이력에 남아 있어요.')).toHaveCount(0);

  await panel.getByRole('button', { name: '이 버전으로 복원' }).click();
  await expect(panel.getByText('복원했어요. 복원 전 상태는 이력에 남아 있어요.')).toBeVisible();
  const sent = cloud.log.filter(isR19);
  expect(sent.map((l) => l.outcome)).toEqual(['ok', 'replay']);
  await expect.poll(() => sceneXs(page)).toEqual(rev1);
  await expect(panel.locator('.history-row').first()).toContainText('REV 4');
});
