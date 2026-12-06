const { test, expect } = require('@playwright/test');
const { randomUUID } = require('node:crypto');
const { installFakeCloud } = require('../support/fake-cloud');

const api = process.env.VITE_DYH_API_BASE || 'http://cloud.test/api/v1';
const secure = api === 'https://cloud.test/api/v1';

test('F7 공유 창 정렬과 닫힌 창에 도착하는 이전 응답', async ({ page, browser }, info) => {
  const cloud = await installFakeCloud(page, undefined, { base: api });
  const ids = [randomUUID(), randomUUID()];
  for (const [i, id] of ids.entries()) cloud.handle('POST', '/projects', cloud.users.u1, { id, name: ['컬렉션 A', '컬렉션 B'][i] });
  const roleChanges = [];
  const newInvitations = [];
  const member = { userId: cloud.users.u2.id, displayName: 'Lee', role: 'viewer', version: randomUUID() };
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  let firstRequested = false;
  await page.route(api + '/projects/*/sharing', async (route) => {
    const first = route.request().url().includes(ids[0]);
    if (first) {
      firstRequested = true;
      await wait;
    }
    await route.fulfill({ json: {
      members: [{ userId: cloud.users.u1.id, displayName: first ? '이전 응답' : 'Kim', role: 'owner', version: randomUUID() },
        member],
      invites: [{ invitationId: randomUUID(), email: 'long-address-for-the-sharing-dialog@example.com', role: 'viewer', status: 'failed' },
        ...newInvitations.map((row) => ({ ...row, status: 'queued' }))],
    } }).catch(() => {});
  });
  await page.route(api + '/projects/*/invitations', async (route) => {
    newInvitations.push(route.request().postDataJSON());
    await route.fulfill({ status: 201, json: { invite: newInvitations.at(-1) } });
  });
  await page.route(api + '/projects/*/members/*', async (route) => {
    roleChanges.push(route.request().postDataJSON());
    member.role = roleChanges.at(-1).role;
    await route.fulfill({ json: { member } });
  });
  await page.setViewportSize({ width: 1150, height: 900 });
  await page.goto('/');
  await page.getByRole('button', { name: '이 기기에만 저장 ▾' }).click();
  await page.getByRole('button', { name: 'Google로 계속' }).click();
  await page.getByRole('button', { name: '홈' }).click();

  const open = async (name) => {
    await page.getByRole('button', { name: name + ' 메뉴' }).click();
    await page.getByRole('menuitem', { name: '공유…' }).click({ timeout: 2500 });
  };
  await open('컬렉션 A');
  await expect.poll(() => firstRequested).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '컬렉션 A 메뉴' })).toBeFocused();
  await open('컬렉션 B');
  release();
  const share = page.getByRole('dialog', { name: '프로젝트 공유' });
  await expect(share.getByText('Kim', { exact: true })).toBeVisible();
  await expect(share.getByText('이전 응답')).toHaveCount(0);
  await expect(share.getByRole('heading', { name: '프로젝트 공유' })).toBeFocused();
  for (const width of [1150, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect((await share.boundingBox()).width).toBe(480);
    for (const group of ['shareHead', 'inviteRow', 'memberRow']) {
      const centers = await share.locator('[data-align-group*="' + group + '"]').evaluateAll((nodes) =>
        nodes.map((node) => { const rect = node.getBoundingClientRect(); return rect.y + rect.height / 2; }));
      expect(centers.length).toBeGreaterThan(1);
      if (group !== 'memberRow') expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1);
      else {
        expect(Math.abs(centers[0] - centers[1])).toBeLessThanOrEqual(1);
        expect(Math.max(...centers.slice(2)) - Math.min(...centers.slice(2))).toBeLessThanOrEqual(1);
      }
    }
    if (process.env.LAYOUT_SHOTS) await share.screenshot({ path: info.outputPath('sharing-' + width + '.png') });
  }
  await share.getByRole('textbox', { name: '초대할 이메일' }).fill(' New@Example.com ');
  await share.getByRole('button', { name: '초대', exact: true }).click();
  await expect(share.getByText('초대를 등록했어요.')).toBeVisible();
  await expect(share.getByText('new@example.com')).toBeVisible();
  expect(newInvitations).toHaveLength(1);
  expect(newInvitations[0]).toMatchObject({ email: 'new@example.com', role: 'viewer' });
  await share.getByRole('combobox', { name: 'Lee의 역할' }).selectOption('editor');
  await expect(share.getByRole('combobox', { name: 'Lee의 역할' })).toHaveValue('editor');
  expect(roleChanges).toEqual([{ role: 'editor', expectedVersion: member.version }]);
  await share.getByRole('button', { name: '제거' }).click();
  await expect(share.getByText('Lee의 접근 권한을 제거할까요?')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('.home-open[title="컬렉션 B"]').click();
  await page.getByRole('button', { name: '프로젝트 메뉴', exact: true }).click();
  await page.getByRole('menuitem', { name: '공유…' }).click();
  await expect(share.getByText('컬렉션 B')).toBeVisible();
  await share.getByRole('button', { name: '공유 창 닫기' }).click();
  for (const width of [768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByText('데스크톱(폭 1150px 이상)에서 열어 주세요')).toBeVisible();
    if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: info.outputPath('sharing-' + width + '.png') });
  }

  const recipient = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await installFakeCloud(recipient, cloud, { base: api });
    await recipient.addInitScript(() => localStorage.setItem('dyh-fake-user', 'u2'));
    const accepted = [];
    const invitation = randomUUID() + '.' + 'A'.repeat(43);
    const sharedId = randomUUID();
    await recipient.route(api + '/invitations/accept', async (route) => {
      accepted.push({ auth: route.request().headers().authorization, ...route.request().postDataJSON() });
      cloud.handle('POST', '/projects', cloud.users.u2, { id: sharedId, name: '받은 프로젝트' });
      cloud.projects.get(sharedId).role = 'viewer';
      await route.fulfill({ json: { projectId: sharedId, role: 'viewer' } });
    });
    await recipient.goto(page.url().split('?')[0] + '#invite=' + invitation);
    const accept = recipient.getByRole('dialog', { name: '프로젝트 초대' });
    await expect(accept).toBeVisible();
    expect(new URL(recipient.url()).hash).toBe('');
    await accept.getByRole('button', { name: '로그인', exact: true }).click();
    await accept.getByRole('button', { name: 'Google로 계속' }).click();
    await expect(accept.getByRole('button', { name: '수락' })).toBeVisible();
    expect(accepted).toHaveLength(0);
    await accept.getByRole('button', { name: '수락' }).click();
    await expect(recipient.getByRole('button', { name: '받은 프로젝트 메뉴' })).toBeVisible();
    await expect(accept).toHaveCount(0);
    expect(accepted).toEqual([{ auth: 'Bearer fake:u2:1', token: invitation }]);
    expect(await recipient.evaluate(() => sessionStorage.getItem('dyh:invitation'))).toBeNull();
  } finally {
    await recipient.close();
  }

});

const hook = (page, name, ...args) => page.evaluate(([key, values]) => window.__DYH_TEST__[key](...values), [name, args]);

test('F7 편집 중 강등·저장 알림·철회 이후 큐와 화면 격리', async ({ page }, info) => {
  const cloud = await installFakeCloud(page, undefined, { base: api });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/?deviceFiles=1');
  await page.waitForFunction(() => window.__DYH_TEST__);
  await hook(page, 'projectsIdle');
  await page.locator('input[type=file]').setInputFiles({
    name: '협업.html', mimeType: 'text/html',
    buffer: Buffer.from('<body style="margin:0;height:400px"><button style="position:absolute;left:40px;top:50px">공유 시안</button></body>'),
  });
  await expect.poll(async () => (await hook(page, 'getScene'))?.source.fileName).toBe('협업.html');
  const pid = await hook(page, 'activeProject');
  await page.getByRole('button', { name: '이 기기에만 저장 ▾' }).click();
  await page.getByRole('button', { name: 'Google로 계속' }).click();
  const offer = page.getByRole('dialog', { name: '이 기기의 프로젝트 1개를 클라우드에 올릴까요?' });
  await offer.getByRole('button', { name: '올리기' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
  await expect.poll(() => cloud.projects.get(pid)?.documentId).toBeTruthy();
  const server = cloud.projects.get(pid);
  const did = server.documentId;
  const frame = () => server.frames.get('single/default');
  const serverX = () => frame().content.nodes[0].bbox.x;
  const sceneX = async () => (await hook(page, 'getScene'))?.nodes[0].bbox.x;
  const focusWindow = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));
  let socket;
  if (secure) {
    await page.route(api + '/projects/*/realtime-ticket', (route) =>
      route.fulfill({ status: 201, json: { ticket: 'local-fake-ticket', expiresAt: new Date(Date.now() + 30000).toISOString() } }));
    await page.routeWebSocket('wss://cloud.test/api/v1/realtime', (ws) => {
      ws.onMessage((raw) => {
        expect(JSON.parse(raw.toString())).toEqual({ type: 'auth', ticket: 'local-fake-ticket' });
        ws.send(JSON.stringify({ type: 'ready', projectId: pid, role: 'editor', expiresAt: new Date(Date.now() + 300000).toISOString() }));
        ws.send(JSON.stringify({ type: 'presence', projectId: pid, onlineUserIds: [cloud.users.u1.id] }));
        socket = ws;
      });
    });
  }
  const invalidate = async () => {
    if (secure) {
      await expect.poll(() => !!socket).toBe(true);
      socket.send(JSON.stringify({ type: 'invalidate', projectId: pid }));
    } else await focusWindow();
  };
  server.role = 'editor';

  // Installed project must confirm the current server role before opening.
  await page.getByRole('button', { name: '홈' }).click();
  await page.locator('.home-open[title="기본 프로젝트"]').click();
  await expect(page.locator('.stage canvas').first()).toBeVisible();
  const writes = () => cloud.log.filter((entry) => entry.method === 'PUT' && entry.path.includes('/frames/'));
  const initialWrites = writes().length;
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  let responseHeld = false;
  cloud.beforeResponse = async (entry) => {
    if (!responseHeld && entry.method === 'PUT' && entry.path.includes('/frames/')) {
      responseHeld = true;
      await held;
    }
  };
  const nudge = async () => {
    await page.locator('.layer').last().click();
    await page.keyboard.press('Shift+ArrowRight');
  };
  await nudge();
  await expect.poll(() => responseHeld).toBe(true);
  const committed = serverX();
  await nudge();
  await expect.poll(sceneX).toBeGreaterThan(committed);

  server.role = 'viewer';
  await invalidate();
  await expect(page.locator('.tabbar')).toContainText('보기 전용이에요');
  await expect.poll(sceneX).toBe(committed);
  release();
  await expect(page.getByRole('button', { name: '마스킹' })).toBeDisabled();
  await expect(page.getByRole('button', { name: '실행 취소' })).toBeDisabled();
  await page.keyboard.press('Shift+ArrowRight');
  await page.locator('input[type=file]').setInputFiles({
    name: '차단.html', mimeType: 'text/html', buffer: Buffer.from('<body>차단</body>'),
  });
  await expect.poll(sceneX).toBe(committed);
  expect(writes()).toHaveLength(initialWrites + 1);

  cloud.bump(pid, 'single/default', 55);
  await invalidate();
  const newer = page.getByRole('button', { name: '새 내용 보기' });
  await expect(newer).toBeVisible();
  await expect.poll(sceneX).toBe(committed);
  for (const width of [1280, 1150]) {
    await page.setViewportSize({ width, height: 900 });
    const stage = await page.locator('.stage').boundingBox();
    const band = await page.locator('.collaboration-band').boundingBox();
    expect(Math.abs(band.x - stage.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(band.width - stage.width)).toBeLessThanOrEqual(1);
    if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: info.outputPath('viewer-' + width + '.png') });
  }
  await newer.click();
  await expect.poll(sceneX).toBe(serverX());
  await expect(newer).toHaveCount(0);

  const stored = (store, key) => page.evaluate(async ({ store, key }) => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('drawyourhtml_v1');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return new Promise((resolve, reject) => {
      const req = db.transaction(store).objectStore(store).get(key);
      req.onsuccess = () => { db.close(); resolve(req.result); };
      req.onerror = () => reject(req.error);
    });
  }, { store, key });
  const storedLink = () => stored('links', pid);
  const activeKey = [pid, did, 'single', 'default'];
  await expect.poll(async () => (await storedLink())?.collaborationAccess).toBe('write-held');
  const reconciled = await stored('sync', activeKey);
  expect(reconciled.pending).toBeNull();
  expect(reconciled.serverRevision).toBe(frame().revision - 1);
  expect((await stored('frames', activeKey)).revision).toBeGreaterThan(reconciled.syncedLocalRevision);
  await page.context().setOffline(true);
  await expect(page.getByText('프로젝트 연결이 끊겼어요')).toBeVisible();
  await expect(page.locator('.stage canvas').first()).toBeHidden();
  await page.context().setOffline(false);
  await expect.poll(sceneX).toBe(serverX());
  await expect(page.locator('.stage canvas').first()).toBeVisible();

  cloud.projects.delete(pid);
  if (secure) await socket.close({ code: 4404 });
  else await focusWindow();
  await expect(page.getByText('찾을 수 없는 프로젝트예요')).toBeVisible();
  await expect(page.getByRole('tab', { name: '기본 프로젝트', exact: true })).toHaveCount(0);
  await expect.poll(async () => (await storedLink())?.collaborationAccess).toBe('revoked');
  await page.goto('/?deviceFiles=1');
  await page.waitForFunction(() => window.__DYH_TEST__?.authStatus() === 'signed-in');
  await hook(page, 'projectsIdle');
  await expect.poll(async () => (await hook(page, 'listing')).some((row) => row.id === pid)).toBe(false);
  expect(writes()).toHaveLength(initialWrites + 1);
  expect(did).toBeTruthy();
});
