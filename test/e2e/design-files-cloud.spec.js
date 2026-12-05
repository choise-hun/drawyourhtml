const { test, expect } = require('@playwright/test');
const { randomUUID } = require('node:crypto');
const { installFakeCloud } = require('./support/fake-cloud');

const api = 'http://cloud.test/api/v1';
const hook = (page, name, ...args) => page.evaluate(([n, a]) => window.__DYH_TEST__[n](...a), [name, args]);
const badge = (page) => page.locator('.save-state');
const picker = (page) => page.getByRole('button', { name: /^시안 파일 목록/ });
const filePost = (entry) => entry.method === 'POST' && /\/projects\/[^/]+\/documents$/.test(entry.path);
const link = (pid, did) => '/?projectId=' + pid + '&documentId=' + did;

async function cloudFor(page) {
  const cloud = await installFakeCloud(page);
  const base = process.env.DYH_F8_REAL_API;
  if (!base) return cloud;
  const url = new URL(base);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.pathname !== '/api/v1')
    throw new Error('F8 fixture requires a local Ktor server');
  cloud.forward = async (entry, search, headers, raw) => {
    const bearer = { u1: process.env.DYH_F8_JWT_U1, u2: process.env.DYH_F8_JWT_U2 }[entry.user];
    if (!bearer) throw new Error('F8 fixture JWT missing');
    const res = await fetch(base + entry.path + search, {
      method: entry.method,
      headers: {
        Authorization: 'Bearer ' + bearer,
        ...(entry.type ? { 'Content-Type': entry.type } : {}),
        ...(headers['x-dyh-documents'] ? { 'X-DYH-Documents': headers['x-dyh-documents'] } : {}),
      },
      body: raw.length ? raw : undefined,
    });
    const type = res.headers.get('Content-Type') ?? '';
    const status = res.status;
    if (type.startsWith('image/')) return { status, type, raw: Buffer.from(await res.arrayBuffer()) };
    return { status, body: status === 204 ? null : await res.json(), replay: filePost(entry) && status === 200 };
  };
  return cloud;
}

async function idle(page) {
  await page.waitForFunction(() => window.__DYH_TEST__);
  await hook(page, 'projectsIdle');
}

async function importFile(page, title, color) {
  await page.locator('input[type=file]').setInputFiles({
    name: title + '.html', mimeType: 'text/html',
    buffer: Buffer.from(`<body style="margin:0;background:${color};height:400px"><button style="position:absolute;left:30px;top:20px">편집 ${title}</button></body>`),
  });
  await expect.poll(async () => (await hook(page, 'getScene'))?.source.fileName).toBe(title + '.html');
  return (await hook(page, 'frameState')).documentId;
}

async function uploadTwo(page) {
  await page.goto('/?deviceFiles=1');
  await idle(page);
  const a = await importFile(page, 'Alpha', '#abcdee');
  const b = await importFile(page, 'Beta', '#ffeaca');
  const pid = await hook(page, 'projectsIdle');
  await page.getByRole('button', { name: '이 기기에만 저장 ▾' }).click();
  await page.getByRole('dialog', { name: '로컬 모드' }).getByRole('button', { name: 'Google로 계속' }).click();
  const offer = page.getByRole('dialog', { name: '이 기기의 프로젝트 1개를 클라우드에 올릴까요?' });
  await expect(offer).toBeVisible();
  await hook(page, 'retryUnit', 1e7);
  await offer.getByRole('button', { name: '올리기' }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: '닫기' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
  return { pid, a, b };
}

async function openLink(page, pid, did, title) {
  await page.goto(link(pid, did));
  const login = page.getByRole('dialog', { name: '로그인하고 시안 파일 열기' });
  await expect(login).toBeVisible();
  await login.getByRole('button', { name: 'Google로 계속' }).click();
  await expect(picker(page)).toHaveAccessibleName('시안 파일 목록 · ' + title + '.html');
  await expect(page).toHaveURL(new RegExp(link(pid, did).slice(1).replace('?', '\\?') + '$'));
}
async function pick(page, title) {
  await picker(page).click();
  await page.getByRole('navigation', { name: '시안 파일' }).getByRole('button', { name: new RegExp('^' + title) }).click();
  await expect(picker(page)).toHaveAccessibleName('시안 파일 목록 · ' + title + '.html');
}
async function nudge(page) {
  await page.locator('.layer').last().click();
  await page.keyboard.press('Shift+ArrowRight');
}
async function frame(page, pid, did, history = '') {
  return page.evaluate(async ({ api, pid, did, history }) => {
    const token = JSON.parse(localStorage.getItem('dyh-auth')).access_token;
    const res = await fetch(`${api}/projects/${pid}/documents/${did}/frames/single/default${history}`, {
      headers: { Authorization: 'Bearer ' + token, 'X-DYH-Documents': '2' },
    });
    if (!res.ok) throw new Error('Frame request failed: ' + res.status);
    return res.json();
  }, { api, pid, did, history });
}

test('부분 업로드 응답 유실은 같은 요청만 재생하고 두 번째 기기는 링크로 선택한 파일과 자산만 읽는다', async ({ page, browser }) => {
  const cloud = await cloudFor(page);
  cloud.documentPageSize = 1;
  let lost = false;
  cloud.hooks.push((req) => {
    if (!lost && filePost(req) && JSON.parse(req.body).title === 'Beta.html') {
      lost = true;
      return 'drop-after';
    }
  });
  const { pid, a, b } = await uploadTwo(page);
  expect(cloud.log.filter(filePost).map((r) => [JSON.parse(r.body).title, r.status, r.outcome])).toEqual([
    ['Beta.html', 201, 'dropped-after'], ['Alpha.html', 201, 'ok'],
  ]);
  await expect(badge(page)).toContainText('오프라인');
  await page.getByRole('button', { name: '다시 시도' }).click();
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
  const posts = cloud.log.filter(filePost);
  const beta = posts.filter((r) => JSON.parse(r.body).documentId === b);
  expect(beta.map((r) => r.status)).toEqual([201, 200]);
  expect(beta[1].body).toBe(beta[0].body);
  expect(posts.filter((r) => JSON.parse(r.body).documentId === a)).toHaveLength(1);

  const device = await browser.newContext();
  try {
    const other = await device.newPage();
    await installFakeCloud(other, cloud);
    const from = cloud.log.length;
    await openLink(other, pid, b, 'Beta');
    expect(cloud.log.slice(from).some((r) => r.path.includes('/assets/') && r.method === 'GET' && r.status === 200)).toBe(true);
    expect(cloud.log.slice(from).filter((r) => r.path.includes(a))).toHaveLength(0);
    await picker(other).click();
    await expect(other.getByRole('navigation', { name: '시안 파일' }).getByRole('button', { name: /^Alpha/ })).toBeVisible();
    expect(cloud.log.slice(from).filter((r) => r.path.includes(a))).toHaveLength(0);
    if (!cloud.forward) expect(cloud.log.slice(from).some((r) => r.search.startsWith('?cursor='))).toBe(true);
    await other.getByRole('navigation', { name: '시안 파일' }).getByRole('button', { name: /^Alpha/ }).click();
    await expect(other).toHaveURL(new RegExp('documentId=' + a + '$'));
    await other.goBack();
    await expect(picker(other)).toHaveAccessibleName('시안 파일 목록 · Beta.html');
    await other.reload();
    await expect(picker(other)).toHaveAccessibleName('시안 파일 목록 · Beta.html');
    await other.goForward();
    await expect(picker(other)).toHaveAccessibleName('시안 파일 목록 · Alpha.html');
    expect(cloud.log.slice(from).filter((r) => r.path.includes('/frames/')).every((r) => r.documentsVersion === '2')).toBe(true);
  } finally {
    await device.close();
  }
});

test('다른 파일의 재시도 대기 중 편집한 파일은 서버 반영 전까지 오프라인으로 표시한다', async ({ page }) => {
  const cloud = await cloudFor(page);
  const { pid, a, b } = await uploadTwo(page);
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
  const beforeBeta = await frame(page, pid, b);
  const writesTo = (req, did) => req.method === 'PUT' && req.path.includes(`/documents/${did}/frames/`);
  let failAlpha = true;
  cloud.hooks.push((req) => {
    if (failAlpha && writesTo(req, a)) return 'drop-before';
  });

  await pick(page, 'Alpha');
  await nudge(page);
  await expect(badge(page)).toHaveText('오프라인 · 이 기기에 저장됨');
  expect(await page.evaluate(() => navigator.onLine)).toBe(true);

  await pick(page, 'Beta');
  // 파일 전환 직후 갱신에서도 Alpha 실패를 유지한다.
  await expect.poll(() => hook(page, 'pendingRetries')).toEqual([{ projectId: pid, attempt: 2 }]);
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
  await nudge(page);
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  expect(cloud.log.filter((req) => writesTo(req, b))).toHaveLength(0);
  await expect(badge(page)).toHaveText('오프라인 · 이 기기에 저장됨');

  failAlpha = false;
  await page.getByRole('button', { name: '다시 시도' }).click();
  await expect.poll(async () => (await frame(page, pid, b)).revision).toBe(beforeBeta.revision + 1);
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
});

test('두 기기의 충돌과 이력은 파일별로 격리되고 다른 계정은 기존 링크를 열 수 없다', async ({ page, browser }) => {
  const cloud = await cloudFor(page);
  const { pid, a, b } = await uploadTwo(page);
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
  const device = await browser.newContext();
  try {
    const other = await device.newPage();
    await installFakeCloud(other, cloud);
    await openLink(other, pid, a, 'Alpha');
    await pick(page, 'Alpha');
    const firstAlpha = await frame(other, pid, a);
    const firstBeta = await frame(other, pid, b);

    await device.setOffline(true);
    await nudge(other);
    await expect.poll(() => hook(other, 'saveStatus')).toBe('saved');
    const localA = await hook(other, 'getScene');
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    cloud.beforeResponse = (req) => req.method === 'PUT' && req.status === 200 && req.path.includes(a) ? held : undefined;
    try {
      await nudge(page);
      await expect.poll(() => cloud.log.some((req) => req.method === 'PUT' && req.status === 200 && req.path.includes(a))).toBe(true);
      await pick(page, 'Beta');
      const unedited = await hook(page, 'getScene');
      release();
      await expect.poll(async () => (await frame(page, pid, a)).revision).toBe(firstAlpha.revision + 1);
      await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
      const after = await hook(page, 'getScene');
      expect(after.source).toEqual(unedited.source);
      expect(after.nodes).toEqual(unedited.nodes);
      expect((await hook(page, 'frameState')).documentId).toBe(b);
    } finally {
      release();
      cloud.beforeResponse = null;
    }

    await device.setOffline(false);
    await expect(badge(other)).toHaveText('충돌 · 확인하기');
    expect((await hook(other, 'getScene')).nodes).toEqual(localA.nodes);
    await pick(other, 'Beta');
    await expect(badge(other)).toHaveText('저장됨 · 동기화됨');
    await nudge(other);
    await expect.poll(async () => (await frame(other, pid, b)).revision).toBe(firstBeta.revision + 1);
    const changedBeta = await frame(other, pid, b);
    await page.clock.setFixedTime(new Date(Date.now() + 6000));
    await page.evaluate(() => window.dispatchEvent(new FocusEvent('focus')));
    const updated = changedBeta.content.nodes.find((node) =>
      firstBeta.content.nodes.some((before) => before.id === node.id && before.bbox.x !== node.bbox.x));
    expect(updated).toBeTruthy();
    await expect.poll(async () => (await hook(page, 'getScene')).nodes.find((node) => node.id === updated.id)?.bbox.x)
      .toBeCloseTo(updated.bbox.x, 5);
    await pick(other, 'Alpha');
    await badge(other).click();
    const conflict = other.getByRole('dialog', { name: '다른 기기에서 먼저 바뀌었어요' });
    await expect(conflict).toContainText('Alpha.html');
    await conflict.getByRole('button', { name: '최신 내용 불러오기 (내 변경은 사본으로 보관)' }).click();
    await expect(conflict).toBeHidden();
    expect(await frame(other, pid, b)).toEqual(changedBeta);
    const history = await frame(other, pid, a, '/history');
    expect(history.current.revision).toBe(firstAlpha.revision + 1);

    await other.getByRole('button', { name: '계정: Kim' }).click();
    await other.getByRole('menuitem', { name: '로그아웃' }).click();
    const login = other.getByRole('dialog', { name: '로그인하고 시안 파일 열기' });
    await expect(login).toBeVisible();
    await other.evaluate(() => localStorage.setItem('dyh-fake-user', 'u2'));
    await login.getByRole('button', { name: 'Google로 계속' }).click();
    await expect(other.getByRole('dialog', { name: '시안 파일을 찾을 수 없어요' })).toBeVisible();
    expect(await other.getByRole('button', { name: /시안 파일 목록/ }).count()).toBe(0);
    const denied = await other.evaluate(async ({ api, pid, a, random }) => {
      const token = JSON.parse(localStorage.getItem('dyh-auth')).access_token;
      return Promise.all([a, random].map(async (id) => {
        const r = await fetch(`${api}/projects/${pid}/documents/${id}`, { headers: { Authorization: 'Bearer ' + token } });
        return [r.status, await r.json()];
      }));
    }, { api, pid, a, random: randomUUID() });
    expect(denied[0][0]).toBe(404);
    expect(denied[0]).toEqual(denied[1]);
    await other.getByRole('button', { name: '홈으로 이동' }).click();
    await other.getByRole('button', { name: '계정: Lee' }).click();
    await other.getByRole('menuitem', { name: '로그아웃' }).click();
    await other.evaluate(() => localStorage.setItem('dyh-fake-user', 'u1'));
    await openLink(other, pid, a, 'Alpha');
  } finally {
    await device.close();
  }
});
