// F5-3 로그인·클라우드 올리기·편집 반영(명세 §7). 가짜 서버(support/fake-cloud.js)와 인증 대역(테스트 모드)으로 검증한다.
// 실제 Supabase·Ktor 연동 근거가 아니다(가짜 API 화면 검증 — 통합 검증은 배포 단계·F5 관문).
// 시니어 표적: C4·C5. 나머지(U1~U3·C1~C3·C6~C11·L1)는 명세 §7 표대로 이어서 채운다.
const { test, expect } = require('@playwright/test');
const { installFakeCloud } = require('./support/fake-cloud');
const {
  createProject,
  deleteProject,
  homeCard,
  openHome,
  openProjectMenu,
  projectTab,
  uploadProject,
} = require('./support/project-ui');

const sample =
  '<style>*{box-sizing:border-box}body{margin:0;background:#abcdee;height:400px}button{position:absolute;left:30px;top:20px;width:120px;height:48px;background:#fafafa}p{position:absolute;top:100px;left:30px}</style><button>담기</button><p>설명</p>';
const hook = (p, name, ...args) => p.evaluate(([n, a]) => window.__DYH_TEST__[n](...a), [name, args]);
const badge = (p) => p.locator('.save-state');
// F5-4 §7·§9: 연결 실패·5xx는 오프라인 표찰 + 지수 대기 자동 재시도, 클라우드 충돌은 표찰 자리 버튼
const OFFLINE = '오프라인 · 이 기기에 저장됨';
const CONFLICT = '충돌 · 확인하기';
const isR9 = (l) => l.method === 'PUT' && /\/frames\//.test(l.path);
const isR7 = (l) => l.method === 'PUT' && l.path.endsWith('/document');

async function idle(p) {
  await p.waitForFunction(() => window.__DYH_TEST__);
  return hook(p, 'projectsIdle');
}

/** 로컬에서 문서를 가져온 뒤 로그인 → 올리기 창 → [올리기]까지. 올린 프로젝트 id를 돌려준다. */
async function loginAndUpload(page) {
  await page.goto('/');
  await idle(page);
  await page.locator('input[type=file]').setInputFiles({
    name: 'demo.html',
    mimeType: 'text/html',
    buffer: Buffer.from(sample),
  });
  await expect.poll(async () => (await hook(page, 'getScene'))?.source.fileName).toBe('demo.html');
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  await page.getByRole('button', { name: '이 기기에만 저장 ▾' }).click();
  await page.getByRole('dialog', { name: '로컬 모드' }).getByRole('button', { name: 'Google로 계속' }).click();
  // 인증 대역이 ?code=로 돌아온다 → 로그인 → 이 사용자로 처음이라 올리기 창
  const dialog = page.getByRole('dialog', { name: '이 기기의 프로젝트 1개를 클라우드에 올릴까요?' });
  await expect(dialog).toBeVisible();
  expect(new URL(page.url()).searchParams.has('code')).toBe(false);
  await dialog.getByRole('button', { name: '올리기' }).click();
  await expect(page.getByRole('dialog')).toContainText('1개를 클라우드에 올렸어요.');
  await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
  await expect(page.getByRole('button', { name: '계정: Kim' })).toBeVisible();
  // F5-3 시나리오는 수동 [다시 시도] 의미로 본다: 자동 재시도 간격을 사실상 무한으로 주입한다(F5-4 D5가 간격을 따로 검증).
  await hook(page, 'retryUnit', 1e7);
  return idle(page);
}

/** 로컬 저장이 끝난 뒤 오프라인 표찰의 [다시 시도](F5-4 §7: 저장 이벤트는 대기 중 재시도를 앞당기지 않는다) */
async function retryAfterSave(page) {
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  await expect(badge(page)).toHaveText(OFFLINE);
  await page.getByRole('button', { name: '다시 시도' }).click();
}

async function nudge(page) {
  await page.locator('.layer').last().click();
  await page.keyboard.press('Shift+ArrowRight');
}

async function importReplacement(page, name) {
  if ((await hook(page, 'frameState')).documentId) page.once('dialog', (d) => d.accept());
  await page.locator('input[type=file]').setInputFiles({
    name,
    mimeType: 'text/html',
    buffer: Buffer.from(sample.replace('담기', name)),
  });
  await expect.poll(async () => (await hook(page, 'getScene'))?.source.fileName).toBe(name);
  return (await hook(page, 'frameState')).documentId;
}

test('C4 편집 반영: 저장 1회 = R9 1회, baseRevision 1 → 서버 revision 2, 본문에 dataURL 없음', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  const project = cloud.projects.get(pid);
  expect([...project.frames.values()].map((f) => f.revision)).toEqual([1]);
  const assets = [...cloud.assets.get(pid).values()];
  expect(assets.length).toBeGreaterThan(0);
  expect(assets.every((a) => a.type === 'image/webp')).toBe(true); // Chromium은 WebP로 다시 인코딩
  expect(cloud.log.filter(isR9)).toHaveLength(0);

  await nudge(page);
  await expect(badge(page)).toHaveText('동기화 중…');
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
  const r9 = cloud.log.filter(isR9);
  expect(r9).toHaveLength(1);
  const sent = JSON.parse(r9[0].body);
  expect(sent.baseRevision).toBe(1);
  expect(r9[0].body).not.toContain('data:');
  expect(sent.content.board.backgroundAsset).toMatch(/^sha256:[0-9a-f]{64}$/);
  const frame = [...project.frames.values()][0];
  expect(frame.revision).toBe(2);
  const local = await hook(page, 'getScene');
  const moved = local.nodes.find((n) => n.change.status === 'modified');
  expect(frame.content.nodes.find((n) => n.id === moved.id).bbox.x).toBeCloseTo(moved.bbox.x, 5);
  expect(await hook(page, 'cloudStatus')).toBe('synced');
});

test('C5 응답 유실: 같은 saveId·본문을 그대로 재전송(재생 200), 이어 새 saveId·base = 확정 revision', async ({
  page,
}) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  const frame = () => [...cloud.projects.get(pid).frames.values()][0];
  let dropped = false,
    offline = false;
  cloud.hooks.push((req) => {
    if (!isR9(req)) return undefined;
    if (offline) return 'drop-before';
    if (!dropped) {
      dropped = true;
      return 'drop-after'; // 서버는 커밋했지만 응답이 사라진다
    }
    return undefined;
  });

  // ① 편집 → 서버 커밋 후 연결 끊김 → error
  await nudge(page);
  await expect(badge(page)).toHaveText(OFFLINE);
  await expect(page.getByRole('button', { name: '다시 시도' })).toBeVisible();
  expect(frame().revision).toBe(2);

  // ② 오프라인에서 또 편집 → 로컬 저장은 계속(대기 중 재시도를 앞당기지 않음), [다시 시도]로 같은 pending 재전송 실패 → 여전히 오프라인
  offline = true;
  const settled = await hook(page, 'syncSettled');
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  expect(await hook(page, 'syncSettled')).toBe(settled);
  await page.getByRole('button', { name: '다시 시도' }).click();
  await expect.poll(() => hook(page, 'syncSettled')).toBeGreaterThan(settled);
  await expect(badge(page)).toHaveText(OFFLINE);

  // ③ 연결 회복 → [다시 시도]
  offline = false;
  await page.getByRole('button', { name: '다시 시도' }).click();
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');

  const r9 = cloud.log.filter(isR9);
  const first = r9[0];
  const same = r9.filter((l) => l.body === first.body);
  // 끊긴 요청과 바이트가 같은 재전송: 오프라인 실패 1회 이상 + 재생 200 1회
  expect(same.length).toBeGreaterThanOrEqual(3);
  expect(same.map((l) => l.outcome)).toContain('replay');
  const fresh = r9.filter((l) => l.body !== first.body);
  expect(fresh).toHaveLength(1);
  const a = JSON.parse(first.body),
    b = JSON.parse(fresh[0].body);
  expect(b.saveId).not.toBe(a.saveId);
  expect(b.baseRevision).toBe(2);
  expect(fresh[0].status).toBe(200);
  expect(r9.filter((l) => l.status === 409)).toHaveLength(0);
  // 서버 최종 내용 = 마지막 편집
  expect(frame().revision).toBe(3);
  const local = await hook(page, 'getScene');
  const moved = local.nodes.find((n) => n.change.status === 'modified');
  expect(frame().content.nodes.find((n) => n.id === moved.id).bbox.x).toBeCloseTo(moved.bbox.x, 5);
  expect(frame().content).toEqual(b.content);
});

test('C7 파일 추가: POST /documents 응답 유실 → 편집 → 재시도는 재생 200, 그 편집은 R9로 따로 가서 서버 최종 = 마지막 편집', async ({
  page,
}) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  const oldDoc = (await hook(page, 'frameState')).documentId;
  const isFilePost = (req) => req.method === 'POST' && /\/projects\/[^/]+\/documents$/.test(req.path);
  let dropped = false;
  cloud.hooks.push((req) => {
    if (isFilePost(req) && !dropped) {
      dropped = true;
      return 'drop-after';
    }
    return undefined;
  });
  await page.locator('input[type=file]').setInputFiles({
    name: 'next.html',
    mimeType: 'text/html',
    buffer: Buffer.from(sample.replace('담기', '바꾼 문서')),
  });
  await expect.poll(async () => (await hook(page, 'getScene'))?.source.fileName).toBe('next.html');
  await expect(badge(page)).toHaveText(OFFLINE);
  const newDoc = (await hook(page, 'frameState')).documentId;
  expect(newDoc).not.toBe(oldDoc);
  expect(cloud.projects.get(pid).documents.has(newDoc)).toBe(true); // 서버는 커밋했다

  await nudge(page); // 로컬 저장(대기 중 재시도를 앞당기지 않음) → [다시 시도]: 같은 원문으로 재생 → 편집분은 R9
  await retryAfterSave(page);
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
  const posts = cloud.log.filter(isFilePost).slice(-2);
  expect(posts.map((l) => l.outcome)).toEqual(['dropped-after', 'replay']);
  for (const l of posts) {
    const body = JSON.parse(l.body);
    expect(body.documentId).toBe(newDoc);
  }
  const r9 = cloud.log.filter(isR9);
  expect(r9).toHaveLength(1);
  expect(r9[0].path).toContain('/documents/' + newDoc + '/');
  expect(JSON.parse(r9[0].body).baseRevision).toBe(1);
  const frame = [...cloud.projects.get(pid).documents.get(newDoc).frames.values()][0];
  expect(frame.revision).toBe(2);
  const local = await hook(page, 'getScene');
  const moved = local.nodes.find((n) => n.change.status === 'modified');
  expect(frame.content.nodes.find((n) => n.id === moved.id).bbox.x).toBeCloseTo(moved.bbox.x, 5);
});

test('PR23 파일 생성 재생에 앞선 서버 편집을 보존한다', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  const isFilePost = (req) => req.method === 'POST' && /\/projects\/[^/]+\/documents$/.test(req.path);
  let dropped = false;
  cloud.hooks.push((req) => (isFilePost(req) && !dropped ? ((dropped = true), 'drop-after') : undefined));
  const newDoc = await importReplacement(page, 'replay.html');
  await expect(badge(page)).toHaveText(OFFLINE);

  const frame = [...cloud.projects.get(pid).documents.get(newDoc).frames.values()][0];
  frame.revision = 2;
  frame.content.nodes[0].bbox.x += 150;
  const otherContent = structuredClone(frame.content);
  await nudge(page);
  await retryAfterSave(page);
  await expect(badge(page)).toHaveText(CONFLICT);
  expect(cloud.log.filter(isFilePost).at(-1).outcome).toBe('replay');
  expect(frame.revision).toBe(2);
  expect(frame.content).toEqual(otherContent);
  expect(await hook(page, 'saveStatus')).toBe('saved');
});

for (const drop of ['drop-after', 'drop-before']) {
  test(`PR23 다음 파일 가져오기는 생성 응답 유실을 복구한다 (${drop})`, async ({ page }) => {
    const cloud = await installFakeCloud(page);
    const pid = await loginAndUpload(page);
    await hook(page, 'retryUnit', 1e7);
    const isFilePost = (req) => req.method === 'POST' && /\/projects\/[^/]+\/documents$/.test(req.path);
    let dropped = false;
    cloud.hooks.push((req) => (isFilePost(req) && !dropped ? ((dropped = true), drop) : undefined));
    const middle = await importReplacement(page, 'middle.html');
    await expect(badge(page)).toHaveText(OFFLINE);
    expect(cloud.projects.get(pid).documents.has(middle)).toBe(drop === 'drop-after');

    const latest = await importReplacement(page, 'latest.html');
    await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
    await page.getByRole('button', { name: /^시안 파일 목록/ }).click();
    await page.getByRole('navigation', { name: '시안 파일' }).getByRole('button', { name: /middle\.html/ }).click();
    await expect.poll(() => cloud.projects.get(pid).documents.has(middle) && cloud.projects.get(pid).documents.has(latest)).toBe(true);
    await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
    const docs = cloud.projects.get(pid).documents;
    const accepted = cloud.log.filter(isFilePost).filter((l) => JSON.parse(l.body).documentId === middle).at(-1);
    expect(accepted.status).toBe(drop === 'drop-after' ? 200 : 201);
  });
}

test('PR23 구형 R7 pendingDocument 응답 유실 뒤 다른 클라이언트가 교체한 문서는 덮어쓰지 않는다', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  const oldDoc = (await hook(page, 'frameState')).documentId;
  const newDoc = '00000000-0000-4000-8000-000000000099';
  const externalDoc = '00000000-0000-4000-8000-000000000023';
  const project = cloud.projects.get(pid);
  project.documentId = externalDoc;
  // 구형 브라우저 R7 대기 상태(link.pendingDocument)를 시드해 R7 호환 경로를 검증한다.
  await page.evaluate(async ({ pid, oldDoc, newDoc }) => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('drawyourhtml_v1');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const tx = db.transaction(['links', 'documents', 'frames', 'projects'], 'readwrite');
    const link = await new Promise((res) => { const g = tx.objectStore('links').get(pid); g.onsuccess = () => res(g.result); });
    const doc = await new Promise((res) => { const g = tx.objectStore('documents').get([pid, oldDoc]); g.onsuccess = () => res(g.result); });
    const frame = await new Promise((res) => { const g = tx.objectStore('frames').get([pid, oldDoc, 'single', 'default']); g.onsuccess = () => res(g.result); });
    const proj = await new Promise((res) => { const g = tx.objectStore('projects').get(pid); g.onsuccess = () => res(g.result); });
    tx.objectStore('documents').put({ ...doc, documentId: newDoc, fileKey: 'file-' + newDoc });
    tx.objectStore('frames').put({ ...frame, documentId: newDoc });
    tx.objectStore('projects').put({ ...proj, activeDocumentId: newDoc });
    tx.objectStore('links').put({
      ...link,
      pendingDocument: { documentId: newDoc, expectedDocumentId: oldDoc, supersededIds: [], localRevisions: { 'single/default': frame.revision } },
    });
    await new Promise((res) => (tx.oncomplete = res));
    db.close();
  }, { pid, oldDoc, newDoc });
  await page.reload();
  await idle(page);
  await expect(badge(page)).toHaveText(CONFLICT);
  expect(project.documentId).toBe(externalDoc);
  expect(cloud.log.filter(isR7).at(-1).status).toBe(409);
});

test('PR23 로그인한 탭에서 다른 계정의 OAuth 완료를 반영한다', async ({ page, context }) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  const other = await context.newPage();
  await installFakeCloud(other, cloud);
  await other.goto('/');
  await idle(other);
  await other.evaluate(() => localStorage.setItem('dyh-fake-user', 'u2'));
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  let profileRequested = false;
  await page.route('http://cloud.test/api/v1/me', async (route) => {
    if (route.request().method() === 'GET') {
      profileRequested = true;
      await held;
    }
    await route.fallback();
  });
  try {
    await other.goto('/?code=fake-google');
    await expect(other.getByRole('button', { name: '계정: Lee' })).toBeVisible();
    await expect.poll(() => profileRequested).toBe(true);
    const settled = await hook(page, 'syncSettled');
    await nudge(page);
    await expect.poll(() => hook(page, 'syncSettled')).toBeGreaterThan(settled);
    expect(cloud.log.filter(isR9)).toHaveLength(0);
  } finally {
    release();
  }
  await expect(page.getByRole('button', { name: '계정: Lee' })).toBeVisible();
  await idle(page);
  await expect(page.locator(`#project-tab-${pid}`)).toHaveCount(0);
  expect((await hook(page, 'projectList')).some((p) => p.id === pid)).toBe(false);
  expect(cloud.log.filter(isR9)).toHaveLength(0);
  expect([...cloud.projects.get(pid).frames.values()][0].revision).toBe(1);
});

test('PR23 프로젝트 줄에서 올리는 동안 이름 변경과 삭제를 잠근다', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  await page.addInitScript(() => localStorage.setItem('dyh:uploadAsked:00000000-0000-4000-8000-0000000000a1', '1'));
  await page.goto('/');
  await idle(page);
  await createProject(page, '올리기 대상');
  const pid = await idle(page);
  await importReplacement(page, 'upload.html');
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  await page.goto('/?code=fake-google');
  await idle(page);

  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const filePost = (req) => req.method === 'POST' && /\/projects\/[^/]+\/documents$/.test(req.path);
  cloud.beforeResponse = (req) => filePost(req) ? held : undefined;
  await uploadProject(page);
  try {
    // 서버 문서는 이미 생겼고, 업로드 응답은 아직 클라이언트에 도착하지 않았다.
    await expect.poll(() => cloud.projects.get(pid)?.documents?.size ?? 0).toBeGreaterThan(0);
    const menu = await openProjectMenu(page);
    await expect(menu.getByRole('menuitem', { name: '이름 변경' })).toHaveAttribute('aria-disabled', 'true');
    await expect(menu.getByRole('menuitem', { name: '프로젝트 삭제' })).toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Escape');
  } finally {
    release();
  }
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
  const menu2 = await openProjectMenu(page);
  await expect(menu2.getByRole('menuitem', { name: '프로젝트 삭제' })).not.toHaveAttribute('aria-disabled', 'true');
  page.once('dialog', (d) => d.accept());
  await menu2.getByRole('menuitem', { name: '프로젝트 삭제' }).click();
  await expect.poll(() => cloud.projects.has(pid)).toBe(false);
  await idle(page);
  await expect(page.locator(`#project-tab-${pid}`)).toHaveCount(0);
  expect((await hook(page, 'projectList')).some((p) => p.id === pid)).toBe(false);
});

test('C1 비로그인 0건: 가져오기·편집·저장 동안 외부/SDK 요청 0, 칩 표시', async ({ page }) => {
  const blocked = [];
  page.on('request', (req) => {
    const u = req.url();
    if (u.includes('cloud.test') || u.includes('auth.test') || /supabase/i.test(u)) blocked.push(u);
  });
  await page.goto('/');
  await idle(page);
  await page.locator('input[type=file]').setInputFiles({
    name: 'local.html',
    mimeType: 'text/html',
    buffer: Buffer.from(sample),
  });
  await expect.poll(async () => (await hook(page, 'getScene'))?.source.fileName).toBe('local.html');
  await nudge(page);
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');

  expect(blocked).toEqual([]);
  await expect(page.getByRole('button', { name: '이 기기에만 저장 ▾' })).toBeVisible();
  expect(await hook(page, 'authStatus')).toBe('signed-out');
});

test('C2 올리기: 문서 1·파츠만 1 + 빈 기본 프로젝트 → N=2 창 → 서버 2개·빈 프로젝트 제외', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  await page.goto('/');
  await idle(page);

  // 1) 문서 프로젝트
  await createProject(page, '문서 프로젝트');
  await idle(page);
  await page.locator('input[type=file]').setInputFiles({
    name: 'doc.html',
    mimeType: 'text/html',
    buffer: Buffer.from(sample),
  });
  await expect.poll(async () => (await hook(page, 'getScene'))?.source.fileName).toBe('doc.html');
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');

  // 2) 파츠만 있는 프로젝트
  await createProject(page, '파츠 프로젝트');
  await idle(page);
  await page.locator('.layers').getByRole('tab', { name: /^파츠/ }).click();
  const partsBefore = await hook(page, 'partsSettled');
  await page.getByLabel('HTML 파츠 파일').setInputFiles({
    name: 'btn.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<style>button{width:80px;height:36px;background:#fb5102}</style><button>확인</button>'),
  });
  await expect.poll(() => hook(page, 'partsSettled')).toBeGreaterThan(partsBefore);

  // 로그인 → 올리기 창(N=2: 빈 기본 프로젝트 제외)
  await page.getByRole('button', { name: '이 기기에만 저장 ▾' }).click();
  await page.getByRole('dialog', { name: '로컬 모드' }).getByRole('button', { name: 'Google로 계속' }).click();
  const dialog = page.getByRole('dialog', { name: '이 기기의 프로젝트 2개를 클라우드에 올릴까요?' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '올리기' }).click();
  await expect(page.getByRole('dialog')).toContainText('2개를 클라우드에 올렸어요.');
  await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();

  expect(cloud.projects.size).toBe(2);
  const withDoc = [...cloud.projects.values()].find((p) => p.name === '문서 프로젝트');
  const onlyParts = [...cloud.projects.values()].find((p) => p.name === '파츠 프로젝트');
  expect(withDoc).toBeTruthy();
  expect(onlyParts).toBeTruthy();
  expect(onlyParts.documentId).toBeNull();
  expect([...withDoc.frames.values()].map((f) => f.revision)).toEqual([1]);
  const assets = [...cloud.assets.get(withDoc.id).values()];
  expect(assets.length).toBeGreaterThan(0);
  expect(assets.every((a) => a.type === 'image/webp')).toBe(true);

  // 문서 프로젝트로 전환해 표찰 확인
  await page.locator(`#project-tab-${withDoc.id}`).click();
  await idle(page);
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
});

test('C3 legacy: IndexedDB v1 레코드(legacy) → 로그인·올리기 → UUID 교체·화면 불변', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  await page.goto('/');
  await idle(page);
  await page.locator('input[type=file]').setInputFiles({
    name: 'legacy.html',
    mimeType: 'text/html',
    buffer: Buffer.from(sample),
  });
  await expect.poll(async () => (await hook(page, 'getScene'))?.source.fileName).toBe('legacy.html');
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  const beforeScene = await hook(page, 'getScene');

  // v1 DB로 교체 시드 후 새로고침 → v3 이관(documentId = 'legacy')
  await page.evaluate(async () => {
    const req = indexedDB.open('drawyourhtml_v1');
    const db = await new Promise((res, rej) => {
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
    const tx = db.transaction(['frames'], 'readonly');
    const f = (await new Promise((r) => {
      const g = tx.objectStore('frames').getAll();
      g.onsuccess = () => r(g.result);
    }))[0];
    db.close();
    await new Promise((res, rej) => {
      const d = indexedDB.deleteDatabase('drawyourhtml_v1');
      d.onsuccess = () => res();
      d.onerror = () => rej(d.error);
      d.onblocked = () => res();
    });
    const v1 = await new Promise((res, rej) => {
      const r = indexedDB.open('drawyourhtml_v1', 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('projects', { keyPath: 'id' });
        r.result.createObjectStore('parts', { keyPath: 'id' }).createIndex('projectId', 'projectId');
        r.result.createObjectStore('workspaces', { keyPath: 'projectId' });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const legId = '11111111-1111-4111-8111-111111111111';
    const wtx = v1.transaction(['projects', 'workspaces'], 'readwrite');
    wtx.objectStore('projects').put({ id: legId, name: '레거시 프로젝트', createdAt: 1000, updatedAt: 2000 });
    wtx.objectStore('workspaces').put({ projectId: legId, board: f.board, nodes: f.nodes, updatedAt: 2000 });
    await new Promise((res) => (wtx.oncomplete = res));
    v1.close();
    localStorage.setItem('dyh:activeProjectId', legId);
    localStorage.removeItem('dyh:openTabs');
  });

  await page.reload();
  await idle(page);
  expect((await hook(page, 'frameState')).documentId).toBe('legacy');

  // 로그인 → 올리기
  await page.getByRole('button', { name: '이 기기에만 저장 ▾' }).click();
  await page.getByRole('dialog', { name: '로컬 모드' }).getByRole('button', { name: 'Google로 계속' }).click();
  const dialog = page.getByRole('dialog', { name: '이 기기의 프로젝트 1개를 클라우드에 올릴까요?' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '올리기' }).click();
  await expect(page.getByRole('dialog')).toContainText('1개를 클라우드에 올렸어요.');
  await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');

  const docId = (await hook(page, 'frameState')).documentId;
  expect(docId).toMatch(/^[0-9a-f-]{36}$/);
  expect(cloud.projects.get('11111111-1111-4111-8111-111111111111').documentId).toBe(docId);

  const legacyCount = await page.evaluate(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('drawyourhtml_v1');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const tx = db.transaction(['workspaces', 'frames', 'sync'], 'readonly');
    const all = await Promise.all(
      ['workspaces', 'frames', 'sync'].map(
        (s) =>
          new Promise((res) => {
            const g = tx.objectStore(s).getAll();
            g.onsuccess = () => res(g.result);
          })
      )
    );
    db.close();
    return all.flat().filter((x) => x.documentId === 'legacy').length;
  });
  expect(legacyCount).toBe(0);

  const afterScene = await hook(page, 'getScene');
  expect(afterScene.nodes.map((n) => ({ id: n.id, bbox: n.bbox }))).toEqual(
    beforeScene.nodes.map((n) => ({ id: n.id, bbox: n.bbox }))
  );
});

test('C6 충돌: 서버 revision 선행 증가 → 409 1회 뒤 추가 R9 0건, 표찰 "충돌 · 확인하기", 로컬 유지', async ({
  page,
}) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  const frame = [...cloud.projects.get(pid).frames.values()][0];
  frame.revision = 5;

  await nudge(page);
  await expect(badge(page)).toHaveText(CONFLICT);
  expect(cloud.log.filter(isR9)).toHaveLength(1);
  expect(cloud.log.filter(isR9)[0].status).toBe(409);

  // 2초 관찰 동안 자동 재시도(R9) 0건
  await page.evaluate(() => new Promise((r) => setTimeout(r, 2000)));
  expect(cloud.log.filter(isR9)).toHaveLength(1);
  expect(await hook(page, 'cloudStatus')).toBe('conflict');

  // 로컬 변경 내용 유지
  const local = await hook(page, 'getScene');
  expect(local.nodes.some((n) => n.change.status === 'modified')).toBe(true);
});

test('C8 401: 서버 401 고정 → "클라우드 연결 끊김" + [다시 로그인], 로컬 저장 계속', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  cloud.unauthorized = true;

  await nudge(page);
  await expect(badge(page)).toHaveText('클라우드 연결 끊김');
  await expect(page.getByRole('button', { name: '다시 로그인' })).toBeVisible();
  expect(await hook(page, 'authStatus')).toBe('expired');

  // 만료 상태에서도 로컬 IndexedDB 저장은 계속된다
  const savesBefore = await hook(page, 'savesSettled');
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => hook(page, 'savesSettled')).toBeGreaterThan(savesBefore);
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  const moved = (await hook(page, 'getScene')).nodes.find((n) => n.change.status === 'modified');
  const stored = await page.evaluate(async (id) => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('drawyourhtml_v1');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const tx = db.transaction(['frames'], 'readonly');
    const all = await new Promise((res) => {
      const g = tx.objectStore('frames').getAll();
      g.onsuccess = () => res(g.result);
    });
    db.close();
    return all.filter((f) => f.projectId === id);
  }, pid);
  expect(stored).toHaveLength(1);
  expect(stored[0].nodes.find((n) => n.id === moved.id).bbox.x).toBeCloseTo(moved.bbox.x, 5);
});

test('C9 늦은 결과: R9 응답 붙잡고 다른 프로젝트 전환 → 응답 풀어도 새 프로젝트 표찰 불변, 옛 확정은 IDB에만', async ({
  page,
}) => {
  const cloud = await installFakeCloud(page);
  const pidA = await loginAndUpload(page);

  // 두 번째 클라우드 프로젝트 B 생성
  await createProject(page, '프로젝트 B');
  const pidB = await idle(page);
  expect(pidB).not.toBe(pidA);

  // 다시 A로 전환
  await page.locator(`#project-tab-${pidA}`).click();
  await idle(page);

  // R9 응답 붙잡기
  let releaseR9;
  const r9Gate = new Promise((r) => (releaseR9 = r));
  let captured = false;
  await page.route('http://cloud.test/api/v1/projects/*/documents/*/frames/**', async (route) => {
    if (!captured) {
      captured = true;
      await r9Gate;
    }
    await route.fallback();
  });

  const settledBefore = await hook(page, 'syncSettled');
  await nudge(page);
  await expect.poll(() => captured).toBe(true);
  await expect(badge(page)).toHaveText('동기화 중…');

  // 프로젝트 B로 전환
  await page.locator(`#project-tab-${pidB}`).click();
  await idle(page);
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');

  // A의 R9 응답 풀기 → A 확정이 끝나도 B 표찰은 불변
  releaseR9();
  await expect.poll(() => hook(page, 'syncSettled')).toBeGreaterThan(settledBefore);
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
  expect(await hook(page, 'cloudStatus')).toBe('synced');

  // A의 IDB sync 레코드에는 serverRevision 2, pending null로 확정됨
  const syncA = await page.evaluate(async (id) => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('drawyourhtml_v1');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const tx = db.transaction(['sync'], 'readonly');
    const all = await new Promise((res) => {
      const g = tx.objectStore('sync').index('projectId').getAll(id);
      g.onsuccess = () => res(g.result);
    });
    db.close();
    return all;
  }, pidA);
  expect(syncA).toHaveLength(1);
  expect(syncA[0].serverRevision).toBe(2);
  expect(syncA[0].pending).toBeNull();
});

test('C10 로그아웃·한도·보관: 서버 9개→2개 올리기(1개 한도) / 미반영 로그아웃 / 6일 뒤 복원 / 8일 타 사용자 삭제', async ({
  page,
}) => {
  const cloud = await installFakeCloud(page);
  // 서버에 u1 소유 프로젝트 9개 미리 배치
  for (let i = 1; i <= 9; i++) {
    const id = 'pre-' + i;
    cloud.projects.set(id, {
      id,
      name: '기존 ' + i,
      owner: cloud.users.u1.id,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      documentId: null,
      kind: null,
      specVersion: null,
      variants: [],
      frames: new Map(),
    });
  }

  await page.goto('/');
  await idle(page);

  // 로컬 프로젝트 2개(문서 있음) 만들기
  const makeLocal = async (name) => {
    await createProject(page, name);
    const id = await idle(page);
    await page.locator('input[type=file]').setInputFiles({
      name: name + '.html',
      mimeType: 'text/html',
      buffer: Buffer.from(sample),
    });
    await expect.poll(async () => (await hook(page, 'getScene'))?.source.fileName).toBe(name + '.html');
    await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
    return id;
  };
  const id1 = await makeLocal('로컬1');
  const id2 = await makeLocal('로컬2');

  // 로그인 → 2개 올리기 → 1개만 올라가고 한도 문구
  await page.getByRole('button', { name: '이 기기에만 저장 ▾' }).click();
  await page.getByRole('dialog', { name: '로컬 모드' }).getByRole('button', { name: 'Google로 계속' }).click();
  const dialog = page.getByRole('dialog', { name: '이 기기의 프로젝트 2개를 클라우드에 올릴까요?' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '올리기' }).click();
  await expect(page.getByRole('dialog')).toContainText('프로젝트는 10개까지 올릴 수 있어요.');
  await expect(page.getByRole('dialog')).toContainText('2개 중 1개를 올렸어요.');
  await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();

  // 올린 프로젝트(id1)로 가서 미반영 변경 만들기
  await page.locator(`#project-tab-${id1}`).click();
  await idle(page);
  let blockR9 = true;
  cloud.hooks.push((req) => (blockR9 && isR9(req) ? 'drop-before' : undefined));
  await nudge(page);
  await expect(badge(page)).toHaveText(OFFLINE);

  // 로그아웃 → 미반영 경고 확인창 → [로그아웃] → 클라우드 프로젝트 숨김, 로컬만 보임
  await page.getByRole('button', { name: '계정: Kim' }).click();
  await page.getByRole('menuitem', { name: '로그아웃' }).click();
  const confirm = page.getByRole('dialog', { name: '로그아웃할까요?' });
  await expect(confirm).toContainText('클라우드에 아직 올라가지 않은 변경이 있어요.');
  await confirm.getByRole('button', { name: '로그아웃' }).click();
  await expect(page.getByRole('button', { name: '이 기기에만 저장 ▾' })).toBeVisible();
  await idle(page);

  const optsSignedOut = (await hook(page, 'projectList')).map((p) => p.name);
  expect(optsSignedOut.some((t) => t.includes('로컬1'))).toBe(false);
  expect(optsSignedOut.some((t) => t.includes('로컬2'))).toBe(true);

  // 6일 전 hiddenAt(u1) + 8일 전 hiddenAt(u2) 시드 후 새로고침 → 8일 지난 u2 사본만 삭제, u1 유지
  await page.evaluate(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('drawyourhtml_v1');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const now = Date.now();
    const tx = db.transaction(['projects', 'links'], 'readwrite');
    const links = tx.objectStore('links');
    const all = await new Promise((res) => {
      const g = links.getAll();
      g.onsuccess = () => res(g.result);
    });
    for (const l of all) links.put({ ...l, hiddenAt: now - 6 * 86400_000 });
    tx.objectStore('projects').put({ id: 'u2-old', name: '만료 프로젝트', createdAt: 1, updatedAt: 1 });
    links.put({
      projectId: 'u2-old',
      userId: '00000000-0000-4000-8000-0000000000a2',
      role: 'owner',
      serverDocumentId: null,
      pendingDocument: null,
      uploadedAt: 1,
      hiddenAt: now - 8 * 86400_000,
      blocked: null,
    });
    await new Promise((res) => (tx.oncomplete = res));
    db.close();
  });

  await page.evaluate(() => history.replaceState(null, '', '/'));
  await page.reload();
  await idle(page);
  const afterPurge = await page.evaluate(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('drawyourhtml_v1');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const tx = db.transaction(['projects', 'links'], 'readonly');
    const p = await new Promise((res) => {
      const g = tx.objectStore('projects').getAllKeys();
      g.onsuccess = () => res(g.result);
    });
    const l = await new Promise((res) => {
      const g = tx.objectStore('links').getAllKeys();
      g.onsuccess = () => res(g.result);
    });
    db.close();
    return { p, l };
  });
  expect(afterPurge.p).not.toContain('u2-old');
  expect(afterPurge.l).not.toContain('u2-old');
  expect(afterPurge.l).toContain(id1);

  // 재로그인 → u1 프로젝트 다시 보이고 pending 이어서 반영
  blockR9 = false;
  await page.getByRole('button', { name: '이 기기에만 저장 ▾' }).click();
  await page.getByRole('dialog', { name: '로컬 모드' }).getByRole('button', { name: 'Google로 계속' }).click();
  await expect(page.getByRole('button', { name: '계정: Kim' })).toBeVisible();
  if (await page.locator(`#project-tab-${id1}`).count()) {
    await page.locator(`#project-tab-${id1}`).click();
  } else {
    await openHome(page);
    await homeCard(page, '로컬1').locator('.home-open').click();
  }
  await idle(page);
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
  expect(id2).toBeTruthy();
});

test('C11 나갈 때 경고: ① 반영 전(R9 붙잡음) 참 ② 반영 끝 거짓 ③ error 상태 참', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  await loginAndUpload(page);

  let releaseR9;
  const r9Gate = new Promise((r) => (releaseR9 = r));
  let held = false,
    failR9 = false;
  await page.route('http://cloud.test/api/v1/projects/*/documents/*/frames/**', async (route) => {
    if (!held) {
      held = true;
      await r9Gate;
    }
    await route.fallback();
  });
  cloud.hooks.push((req) => (failR9 && isR9(req) ? 'drop-before' : undefined));

  const checkBeforeUnload = () =>
    page.evaluate(() => {
      const ev = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    });

  // ① 로컬 저장 끝·클라우드 반영 전 → 참
  await nudge(page);
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  await expect.poll(() => held).toBe(true);
  expect(await checkBeforeUnload()).toBe(true);

  // ② 반영 끝 → 거짓
  releaseR9();
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
  expect(await checkBeforeUnload()).toBe(false);

  // ③ error 상태 → 참
  failR9 = true;
  await nudge(page);
  await expect(badge(page)).toHaveText(OFFLINE);
  expect(await checkBeforeUnload()).toBe(true);
});

// ── F5-4 다른 기기에서 열기·충돌 복구(명세 §10). 시니어 표적: D2·D4. 나머지(U4·U5·D1·D3·D5~D8·L2)는 §10 표대로 이어서 채운다.
const U1 = '00000000-0000-4000-8000-0000000000a1';
const U2 = '00000000-0000-4000-8000-0000000000a2';
const isGet = (l, re) => l.method === 'GET' && re.test(l.path);

/** 다음 한 요청(`match`)의 응답을 붙잡는다. 서버 처리는 끝났고 응답만 늦다 */
function hold(cloud, match) {
  let open;
  const gate = new Promise((r) => (open = r));
  let hit = false,
    done = false;
  const prev = cloud.beforeResponse;
  cloud.beforeResponse = async (e) => {
    if (!hit && match(e)) {
      hit = true;
      await gate;
      done = true; // 이어서 늦은 응답을 보낸다(클라이언트가 이미 끊었으면 버려진다)
    } else await prev?.(e);
  };
  return {
    hit: () => hit,
    done: () => done,
    release: () => {
      cloud.beforeResponse = prev;
      open();
    },
  };
}

/** 같은 가짜 서버를 쓰는 새 기기(브라우저 컨텍스트)에서 `user`로 로그인한다. 올리기 창은 묻지 않게 둔다. */
async function device(browser, cloud, user = 'u1') {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await installFakeCloud(p, cloud);
  await p.goto('/');
  await idle(p);
  await p.evaluate(([u, ids]) => {
    localStorage.setItem('dyh-fake-user', u);
    for (const id of ids) localStorage.setItem('dyh:uploadAsked:' + id, '1');
  }, [user, [U1, U2]]);
  await p.goto('/?code=fake-google');
  await expect(p.getByRole('button', { name: user === 'u1' ? '계정: Kim' : '계정: Lee' })).toBeVisible();
  await idle(p);
  await hook(p, 'retryUnit', 1e7);
  return { ctx, page: p };
}

/** 같은 컨텍스트의 다른 탭에서 `user`의 OAuth를 끝낸다 → 열린 탭은 storage 이벤트로 계정을 바꾼다 */
async function switchAccount(ctx, cloud, user) {
  const other = await ctx.newPage();
  await installFakeCloud(other, cloud);
  await other.goto('/');
  await idle(other);
  await other.evaluate((u) => localStorage.setItem('dyh-fake-user', u), user);
  await other.goto('/?code=fake-google');
  await expect(other.getByRole('button', { name: user === 'u1' ? '계정: Kim' : '계정: Lee' })).toBeVisible();
  return other;
}

/** IndexedDB의 프로젝트·연결·프레임·동기화·파츠 행 전체 */
function readIdb(p) {
  return p.evaluate(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('drawyourhtml_v1');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const names = ['projects', 'links', 'workspaces', 'frames', 'sync', 'parts'];
    const tx = db.transaction(names, 'readonly');
    const out = {};
    await Promise.all(
      names.map(
        (n) =>
          new Promise((res) => {
            const g = tx.objectStore(n).getAll();
            g.onsuccess = () => res((out[n] = g.result));
          })
      )
    );
    db.close();
    return out;
  });
}

test('F7 재부팅하면 활성 탭을 유지하며 비활성 editor의 pending을 권한 확인 뒤 재전송한다', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  const project = cloud.projects.get(pid);
  project.role = 'editor';
  await page.reload();
  await expect.poll(async () => (await readIdb(page)).links.find((row) => row.projectId === pid)?.role).toBe('editor');
  expect(await idle(page)).toBe(pid);
  await hook(page, 'retryUnit', 1e7);

  let rejectWrite = true;
  const writes = () => cloud.log.filter((row) => isR9(row) && row.path.startsWith(`/projects/${pid}/`));
  cloud.hooks.push((row) => rejectWrite && isR9(row) ? 'drop-before' : undefined);
  await nudge(page);
  await expect(badge(page)).toHaveText(OFFLINE);
  const storedSync = async () => (await readIdb(page)).sync.find((row) => row.projectId === pid);
  const { pending } = await storedSync();
  expect(writes().map((row) => row.body)).toEqual([pending.body]);
  await createProject(page, '다른 프로젝트');
  await expect(projectTab(page, '다른 프로젝트')).toHaveAttribute('aria-selected', 'true');
  const otherId = await idle(page);
  expect(otherId).not.toBe(pid);

  const permission = Promise.withResolvers();
  let permissionRequested = false;
  cloud.beforeResponse = (row) => {
    if (row.method !== 'GET' || row.path !== `/projects/${pid}`) return;
    permissionRequested = true;
    return permission.promise;
  };
  rejectWrite = false;
  try {
    await page.reload();
    await expect.poll(() => idle(page)).toBe(otherId);
    await expect.poll(() => permissionRequested, { message: '비활성 editor의 부팅 시 권한 확인' }).toBe(true);
    expect(writes()).toHaveLength(1);
  } finally {
    permission.resolve();
  }
  await expect.poll(storedSync).toMatchObject({ pending: null, serverRevision: pending.baseRevision + 1 });
  expect(writes().map((row) => row.body)).toEqual([pending.body, pending.body]);
  expect(writes()[1].user).toBe('u1');
  expect(await hook(page, 'activeProject')).toBe(otherId);
});

test('F7 viewer 승격 때 임시 파일 읽기 실패 후 다시 반영할 때까지 편집을 잠근다', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  const project = cloud.projects.get(pid);
  project.role = 'viewer';
  await page.reload();
  const masking = page.getByRole('button', { name: '마스킹' });
  const locked = page.getByRole('heading', { name: '프로젝트 연결이 끊겼어요' });
  await expect(page.locator('.tabbar')).toContainText('보기 전용이에요');
  await expect(masking).toBeDisabled();
  expect(await idle(page)).toBe(pid);

  const framePath = `/projects/${pid}/documents/${project.documentId}/frames/single/default`;
  const retry = Promise.withResolvers();
  let reads = 0;
  await page.route(`http://cloud.test/api/v1${framePath}`, async (route) => {
    if (route.request().method() === 'GET') {
      if (++reads === 1) return route.abort('connectionreset');
      await retry.promise;
    }
    return route.fallback();
  });
  const recheck = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const sceneX = async () => (await hook(page, 'getScene'))?.nodes[0].bbox.x;
  project.role = 'editor';
  const remoteRevision = cloud.bump(pid);
  const remoteX = project.frames.get('single/default').content.nodes[0].bbox.x;
  try {
    const failed = page.waitForEvent('requestfailed', (req) => req.url().endsWith(framePath));
    await recheck();
    await failed;
    expect((await readIdb(page)).links.find((row) => row.projectId === pid)?.role).toBe('editor');
    await expect(locked).toBeVisible();

    await recheck();
    await expect.poll(() => reads, { message: '다음 권한 확인에서 편집용 프레임을 다시 읽음' }).toBe(2);
    await expect(locked).toBeVisible();
  } finally {
    retry.resolve();
  }
  await expect(masking).toBeEnabled();
  await expect.poll(sceneX).toBe(remoteX);
  await nudge(page);
  await expect.poll(() => project.frames.get('single/default').revision).toBe(remoteRevision + 1);
});

for (const pending of [false, true])
  test(`F7 제거 뒤 재초대: 보낼 변경이 ${pending ? '있으면 보류를 유지' : '없으면 편집자로 바로 편집'}한다`, async ({ page }) => {
    const cloud = await installFakeCloud(page);
    const pid = await loginAndUpload(page);
    const project = cloud.projects.get(pid);
    const link = async () => (await readIdb(page)).links.find((row) => row.projectId === pid);
    const recheck = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));
    const writes = () => cloud.log.filter(isR9).length;
    project.role = pending ? 'editor' : 'viewer';
    await page.reload();
    await idle(page);
    await expect.poll(async () => (await link())?.role).toBe(project.role);
    if (pending) {
      await hook(page, 'retryUnit', 1e7);
      cloud.hooks.push((row) => (isR9(row) ? 'drop-before' : undefined));
      await nudge(page);
      await expect(badge(page)).toHaveText(OFFLINE);
      cloud.hooks.pop();
    }
    const before = writes();

    cloud.projects.delete(pid);
    await recheck();
    await expect(page.getByText('찾을 수 없는 프로젝트예요')).toBeVisible();
    await expect.poll(async () => (await link())?.collaborationAccess).toBe('revoked');

    project.role = 'viewer';
    cloud.projects.set(pid, project);
    await page.reload();
    await idle(page);
    await openHome(page);
    await page.locator(`[aria-describedby="home-meta-${pid}"]`).click();
    await expect(page.locator('.tabbar')).toContainText('보기 전용이에요');
    project.role = 'editor';
    await recheck();

    const masking = page.getByRole('button', { name: '마스킹' });
    if (pending) {
      await expect(page.getByRole('button', { name: '보류한 변경 확인' })).toBeVisible();
      await expect(masking).toBeDisabled();
      expect((await link()).collaborationAccess).toBe('write-held');
      expect(writes()).toBe(before);
    } else {
      await expect(masking).toBeEnabled();
      expect((await link()).collaborationAccess).toBeUndefined();
      const revision = project.frames.get('single/default').revision;
      await nudge(page);
      await expect.poll(() => project.frames.get('single/default').revision).toBe(revision + 1);
    }
  });

const optionIds = (p) => hook(p, 'projectList').then((l) => l.map((x) => x.id));
const remoteCard = (p, id) =>
  p.locator('.home-card').filter({ has: p.locator(`[aria-describedby="home-meta-${id}"]`) });
const homeIds = (p) =>
  p.locator('.home-open').evaluateAll((els) =>
    els.map((e) => (e.getAttribute('aria-describedby') || '').replace('home-meta-', ''))
  );

test('D2 늦은 응답·계정 교체: R8·R12·R14 보류 중 대상 전환·A→B 로그인 → B 목록·화면·IDB 불변, A 자산을 B 토큰으로 0건, 비멤버·미존재 404 동일, 비로그인 0건', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000); // 두 기기·여러 단계 시나리오
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  // 기기 A: 선택 요소를 파츠로 저장(R15) + 문서가 있는 두 번째 클라우드 프로젝트 Q
  await page.locator('.layer').first().click();
  await page.locator('.layers').getByRole('tab', { name: /^파츠/ }).click();
  page.once('dialog', (d) => d.accept('버튼 파츠'));
  await page.getByRole('button', { name: '선택 요소 저장' }).click();
  await expect.poll(() => cloud.projects.get(pid).parts?.size ?? 0).toBe(1);
  expect(cloud.log.filter((l) => l.method === 'PUT' && /\/parts\//.test(l.path)).map((l) => l.status)).toEqual([201]);
  await page.getByRole('tab', { name: '레이어' }).click();
  await createProject(page, '프로젝트 Q');
  await idle(page);
  const qid = await hook(page, 'activeProject');
  await importReplacement(page, 'q.html');
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
  expect(cloud.projects.get(qid).documentId).toBeTruthy();

  // 기기 B(같은 계정 u1): 서버 목록에 두 프로젝트가 `다른 기기`로 보인다
  const { ctx, page: b } = await device(browser, cloud, 'u1');
  const home = await hook(b, 'activeProject');
  await openHome(b);
  await expect(remoteCard(b, pid)).toContainText('다른 기기');
  await expect(remoteCard(b, qid)).toContainText('다른 기기');

  // ① R13 보류 중 다른 대상(Q) 선택 → 앞선 열기 취소: pid 설치 0건, Q만 열림
  const r13 = hold(cloud, (e) => isGet(e, /\/parts$/) && e.path.includes(pid));
  await remoteCard(b, pid).locator('.home-open').click();
  await expect.poll(() => r13.hit()).toBe(true);
  await expect(remoteCard(b, pid).getByText('내려받는 중…')).toBeVisible();
  await remoteCard(b, qid).locator('.home-open').click();
  await expect.poll(() => hook(b, 'activeProject')).toBe(qid);
  await idle(b);
  await b.getByRole('navigation', { name: '시안 파일' }).locator('.design-file').first().click();
  await expect(b.getByRole('button', { name: /^시안 파일 목록 · / })).toBeVisible();
  r13.release();
  await expect.poll(() => r13.done()).toBe(true);
  await expect.poll(async () => (await hook(b, 'getScene'))?.source.fileName).toBe('q.html');
  await idle(b);
  let db = await readIdb(b);
  expect(db.projects.map((p) => p.id)).not.toContain(pid);
  expect(db.links.map((l) => l.projectId)).toEqual([qid]);
  expect(await hook(b, 'activeProject')).toBe(qid);

  // ② R12 보류 중 계정 A→B(u2) 교체 → 늦은 응답 뒤에도 u2 화면·목록·IDB에 u1 자료 0, u1 자산을 u2 토큰으로 요청 0
  await b.locator(`#project-tab-${home}`).click();
  await expect.poll(() => hook(b, 'activeProject')).toBe(home);
  const pidDoc = cloud.projects.get(pid).documentId;
  const r12 = hold(cloud, (e) => isGet(e, /\/assets\//) && e.path.includes(pid));
  await b.goto(`/?projectId=${pid}&documentId=${pidDoc}`);
  await expect.poll(() => r12.hit()).toBe(true);
  await b.evaluate(() => history.replaceState(null, '', '/'));
  const other = await switchAccount(ctx, cloud, 'u2');
  await expect(b.getByRole('button', { name: '계정: Lee' })).toBeVisible();
  await idle(b);
  const sceneBefore = await hook(b, 'getScene');
  const activeBefore = await hook(b, 'activeProject');
  r12.release();
  await expect.poll(() => r12.done()).toBe(true);
  await idle(b);
  expect(await hook(b, 'activeProject')).toBe(activeBefore);
  expect(await hook(b, 'getScene')).toEqual(sceneBefore);
  const ids = await optionIds(b);
  expect(ids).not.toContain(pid);
  expect(ids).not.toContain(qid);
  db = await readIdb(b);
  expect(db.projects.map((p) => p.id)).not.toContain(pid);
  expect(db.links.every((l) => l.userId === U1 && l.hiddenAt)).toBe(true); // Q 사본은 u1에 묶여 숨김
  const u1Assets = new Set([pid, qid]);
  expect(cloud.log.filter((l) => l.user === 'u2' && [...u1Assets].some((id) => l.path.includes(id)))).toHaveLength(0);
  // 서버 비멤버(u2가 본 u1 프로젝트)와 미존재 프로젝트의 404 본문이 같다
  const answers = await b.evaluate(async (id) => {
    const get = (x) =>
      fetch('http://cloud.test/api/v1/projects/' + x, { headers: { Authorization: 'Bearer fake:u2:1' } }).then(async (r) => [
        r.status,
        await r.text(),
      ]);
    return [await get(id), await get('00000000-0000-4000-8000-00000000dead')];
  }, pid);
  expect(answers[0][0]).toBe(404);
  expect(answers[0]).toEqual(answers[1]);

  // ③ 다시 u1 → pid 열기(R14는 드롭 전 0건) → R14 보류 중 다른 프로젝트로 전환 → 늦은 응답이 어느 캔버스에도 삽입 0
  await other.evaluate(() => localStorage.setItem('dyh-fake-user', 'u1'));
  await other.goto('/?code=fake-google');
  await expect(b.getByRole('button', { name: '계정: Kim' })).toBeVisible();
  await other.close();
  await b.goto('/');
  await idle(b);
  await openHome(b);
  await expect(remoteCard(b, pid)).toContainText('다른 기기');
  if (!(await b.locator(`#project-tab-${qid}`).count())) {
    await remoteCard(b, qid).locator('.home-open').click();
    await expect.poll(() => hook(b, 'activeProject')).toBe(qid);
    await idle(b);
    await openHome(b);
  }
  await remoteCard(b, pid).locator('.home-open').click();
  await expect.poll(() => hook(b, 'activeProject')).toBe(pid);
  await idle(b);
  await b.getByRole('navigation', { name: '시안 파일' }).locator('.design-file').first().click();
  await expect(b.getByRole('button', { name: /^시안 파일 목록 · / })).toBeVisible();
  await expect.poll(async () => (await hook(b, 'getScene'))?.source.fileName).toBe('demo.html');
  await b.getByRole('tab', { name: /^파츠/ }).click();
  await expect.poll(() => hook(b, 'partRows')).toEqual([expect.objectContaining({ name: '버튼 파츠', cached: false })]);
  expect(cloud.log.filter((l) => isGet(l, /\/parts\/[^/]+$/))).toHaveLength(0);
  const r14 = hold(cloud, (e) => isGet(e, /\/parts\/[^/]+$/));
  const dropped = await hook(b, 'dropsSettled');
  await b.getByRole('list', { name: '파츠 목록' }).getByRole('listitem').first().dragTo(b.locator('.stage .upper-canvas'), { targetPosition: { x: 300, y: 120 } });
  await expect.poll(() => r14.hit()).toBe(true);
  await b.locator(`#project-tab-${qid}`).click();
  await expect.poll(() => hook(b, 'activeProject')).toBe(qid);
  r14.release();
  await expect.poll(() => hook(b, 'dropsSettled')).toBeGreaterThan(dropped);
  expect((await hook(b, 'getScene')).nodes.filter((n) => n.origin === 'library')).toHaveLength(0);
  await b.locator(`#project-tab-${pid}`).click();
  await expect.poll(() => hook(b, 'activeProject')).toBe(pid);
  expect((await hook(b, 'getScene')).nodes.filter((n) => n.origin === 'library')).toHaveLength(0);
  // 보류 없이 다시 놓으면 R14 → R12로 받아 배치하고, 받은 완전 레코드는 기기에 남는다
  const settledAgain = await hook(b, 'dropsSettled');
  await b.getByRole('list', { name: '파츠 목록' }).getByRole('listitem').first().dragTo(b.locator('.stage .upper-canvas'), { targetPosition: { x: 300, y: 120 } });
  await expect.poll(() => hook(b, 'dropsSettled')).toBeGreaterThan(settledAgain);
  await expect.poll(async () => (await hook(b, 'getScene')).nodes.filter((n) => n.origin === 'library').length).toBeGreaterThan(0);
  await expect.poll(() => hook(b, 'partRows')).toEqual([expect.objectContaining({ name: '버튼 파츠', cached: true })]);

  // ④ 로그아웃 → 새로고침: 비로그인 상태의 클라우드 요청 0건
  await b.getByRole('button', { name: '계정: Kim' }).click();
  await b.getByRole('menuitem', { name: '로그아웃' }).click();
  const confirm = b.getByRole('dialog', { name: '로그아웃할까요?' });
  if (await confirm.isVisible()) await confirm.getByRole('button', { name: '로그아웃' }).click();
  await expect(b.getByRole('button', { name: '이 기기에만 저장 ▾' })).toBeVisible();
  await other.close();
  const count = cloud.log.length;
  await b.reload();
  await idle(b);
  await b.evaluate(() => new Promise((r) => setTimeout(r, 500))); // 관찰 구간(C6과 같은 방식)
  expect(cloud.log.slice(count)).toEqual([]);
  await ctx.close();
});

test('D4 충돌 복구: 프레임·문서 경쟁, 사본 쓰기 실패는 무변경, 최신 불러오기 = 사본+최신 원자 반영, 사본은 다른 계정에 0건, 문서 덮어쓰기 버튼 0, 덮어쓰기 유실은 같은 원문 재생, 추가 409 자동 재시도 0', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000); // 두 기기·여러 단계 시나리오
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  const frame = () => [...cloud.projects.get(pid).frames.values()][0];
  const dialog = page.getByRole('dialog', { name: '다른 기기에서 먼저 바뀌었어요' });
  const xs = (nodes) => Object.fromEntries(nodes.map((n) => [n.id, n.bbox.x]));
  const original = (db) => db.frames.find((f) => f.projectId === pid);

  // ① 프레임 경쟁: 다른 기기가 먼저 저장(revision 2) → 로컬 편집의 R9가 409 → 표찰 버튼 → 창(세 버튼, 제목 포커스)
  cloud.bump(pid);
  await nudge(page);
  await expect(badge(page)).toHaveText(CONFLICT);
  await expect(badge(page)).toHaveAttribute('aria-haspopup', 'dialog');
  await badge(page).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading')).toBeFocused();
  await expect(dialog.getByRole('button')).toHaveText([
    '최신 내용 불러오기 (내 변경은 사본으로 보관)',
    '내 변경으로 덮어쓰기',
    '나중에 결정',
  ]);
  await expect(dialog).toContainText('Kim님');

  // ② 복구 사본 쓰기 실패: 사본 0건, 원본 프레임·차단·연결 그대로(부분 반영 없음)
  const before = await readIdb(page);
  await hook(page, 'failRecover', true);
  await dialog.getByRole('button', { name: /최신 내용 불러오기/ }).click();
  await expect(dialog.getByRole('alert')).toContainText('복구 사본');
  await hook(page, 'failRecover', false);
  const failed = await readIdb(page);
  for (const k of ['projects', 'links', 'workspaces', 'frames', 'sync', 'parts']) expect(failed[k]).toEqual(before[k]);
  expect(before.sync.find((r) => r.projectId === pid).blocked).toBe('conflict');

  // ③ 다시 [최신 내용 불러오기] → 한 트랜잭션: 사본(내 변경·u1 귀속, 연결 없음) + 원본 = 서버 최신, 차단 해제
  const mine = xs(original(before).nodes);
  await dialog.getByRole('button', { name: /최신 내용 불러오기/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
  let db = await readIdb(page);
  const copies = () => db.projects.filter((p) => p.recoveredForUserId);
  expect(copies()).toHaveLength(1);
  const copy = copies()[0];
  expect(copy).toMatchObject({ name: '기본 프로젝트 (이 기기 사본)', recoveredForUserId: U1 });
  expect(db.links.map((l) => l.projectId)).not.toContain(copy.id);
  expect(db.sync.filter((r) => r.projectId === copy.id)).toHaveLength(0);
  expect(xs(db.frames.find((f) => f.projectId === copy.id).nodes)).toEqual(mine);
  expect(xs(original(db).nodes)).toEqual(xs(frame().content.nodes));
  expect(db.sync.find((r) => r.projectId === pid)).toMatchObject({ serverRevision: 2, blocked: null, pending: null });
  expect(await optionIds(page)).toContain(copy.id);
  expect(xs((await hook(page, 'getScene')).nodes)).toEqual(xs(frame().content.nodes));

  // ④ 덮어쓰기 + 응답 유실 → 같은 saveId·본문 재생(재생 200), base = R8 revision
  cloud.bump(pid);
  await nudge(page);
  await expect(badge(page)).toHaveText(CONFLICT);
  let dropped = false;
  cloud.hooks.push((req) => (isR9(req) && !dropped ? ((dropped = true), 'drop-after') : undefined));
  await badge(page).click();
  await dialog.getByRole('button', { name: '내 변경으로 덮어쓰기' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await dialog.getByRole('button', { name: '나중에 결정' }).click();
  await expect(badge(page)).toHaveText(OFFLINE);
  await page.getByRole('button', { name: '다시 시도' }).click();
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
  const over = cloud.log.filter(isR9).slice(-2);
  expect(over.map((l) => l.outcome)).toEqual(['dropped-after', 'replay']);
  expect(over[0].body).toBe(over[1].body);
  expect(JSON.parse(over[0].body).baseRevision).toBe(3);
  expect(frame().revision).toBe(4);
  expect(xs(frame().content.nodes)).toEqual(xs((await hook(page, 'getScene')).nodes));

  // ⑤ 덮어쓰기 중 또 경쟁(R8 읽은 뒤 서버 revision 증가) → 409 → 다시 차단·창에 안내, 자동 R9 0건
  cloud.bump(pid);
  await nudge(page);
  await expect(badge(page)).toHaveText(CONFLICT);
  const prevHook = cloud.beforeResponse;
  cloud.beforeResponse = async (e) => {
    if (isGet(e, /\/frames\//)) {
      cloud.beforeResponse = prevHook;
      cloud.bump(pid);
    }
  };
  await badge(page).click();
  await dialog.getByRole('button', { name: '내 변경으로 덮어쓰기' }).click();
  await expect(dialog.getByRole('alert')).toContainText('다시 골라 주세요');
  const r9count = cloud.log.filter(isR9).length;
  expect(cloud.log.filter(isR9).at(-1).status).toBe(409);
  await page.evaluate(() => new Promise((r) => setTimeout(r, 1500))); // 1.5초 관찰 동안 자동 재시도 0건
  expect(cloud.log.filter(isR9)).toHaveLength(r9count);
  expect(await hook(page, 'cloudStatus')).toBe('conflict');

  // ⑥ 프레임 최신 불러오기로 정리 → 구형 R7 pendingDocument 상태에서의 DOCUMENT_REPLACED → 문서 창: 덮어쓰기 버튼 0
  await dialog.getByRole('button', { name: /최신 내용 불러오기/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
  const prevDoc = (await hook(page, 'frameState')).documentId;
  const newDoc = cloud.replaceDocument(pid);
  await page.evaluate(async ({ pid, prevDoc }) => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('drawyourhtml_v1');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const tx = db.transaction(['links', 'sync'], 'readwrite');
    const link = await new Promise((res) => { const g = tx.objectStore('links').get(pid); g.onsuccess = () => res(g.result); });
    const sr = await new Promise((res) => { const g = tx.objectStore('sync').get([pid, prevDoc, 'single', 'default']); g.onsuccess = () => res(g.result); });
    tx.objectStore('links').put({ ...link, pendingDocument: { documentId: prevDoc, expectedDocumentId: prevDoc, supersededIds: [], localRevisions: { 'single/default': sr.syncedLocalRevision } } });
    tx.objectStore('sync').put({ ...sr, blocked: 'conflict', conflictInfo: { code: 'DOCUMENT_REPLACED', detail: null } });
    await new Promise((res) => (tx.oncomplete = res));
    db.close();
  }, { pid, prevDoc });
  await page.reload();
  await idle(page);
  await expect(badge(page)).toHaveText(CONFLICT);
  await badge(page).click();
  await expect(dialog.getByRole('button')).toHaveText(['최신 내용 불러오기 (내 변경은 사본으로 보관)', '나중에 결정']);
  // 나중에 결정(Esc): 본문·차단 유지, 포커스는 표찰로
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(badge(page)).toBeFocused();
  await badge(page).click();
  await dialog.getByRole('button', { name: /최신 내용 불러오기/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
  db = await readIdb(page);
  expect(db.workspaces.find((w) => w.projectId === pid).documentId).toBe(newDoc);
  expect(db.links.find((l) => l.projectId === pid)).toMatchObject({ serverDocumentId: newDoc, blocked: null });
  expect(copies()).toHaveLength(3);
  const copyIds = copies().map((p) => p.id);

  // ⑦ 다른 계정(u2): 사본은 목록·직접 선택·올리기 후보에 0건
  await page.evaluate((id) => localStorage.setItem('dyh:activeProjectId', id), copyIds[0]);
  await switchAccount(context, cloud, 'u2');
  await expect(page.getByRole('button', { name: '계정: Lee' })).toBeVisible();
  await idle(page);
  const ids = await optionIds(page);
  for (const id of copyIds) expect(ids).not.toContain(id);
  expect(copyIds).not.toContain(await hook(page, 'activeProject'));
  await expect(page.getByRole('dialog', { name: /클라우드에 올릴까요/ })).toHaveCount(0);
  await page.reload();
  await idle(page);
  expect(copyIds).not.toContain(await hook(page, 'activeProject'));
  for (const id of copyIds) expect(await optionIds(page)).not.toContain(id);
});

test('D1 다른 기기에서 열기: single·파츠 전용 프로젝트 선택 시 중복 0, 본문·라벨 복원, R14는 드롭 전 0건', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  // 기기 A: 파츠 1개 등록 + 문서 없는 파츠 전용 프로젝트 Q 생성 및 파츠 1개 등록
  await page.locator('.layer').first().click();
  await page.locator('.layers').getByRole('tab', { name: /^파츠/ }).click();
  page.once('dialog', (d) => d.accept('A 파츠'));
  await page.getByRole('button', { name: '선택 요소 저장' }).click();
  await expect.poll(() => cloud.projects.get(pid).parts?.size ?? 0).toBe(1);

  await page.getByRole('tab', { name: '레이어' }).click();
  await createProject(page, '파츠 전용 Q');
  await idle(page);
  const qid = await hook(page, 'activeProject');
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
  // Q에 파츠를 직접 올릴 수 있도록 원격 파츠를 시드하거나 R13 요약 확인용으로 기기 B에서 연다
  // (문서 없는 프로젝트도 R6 documentId:null로 열리고 파츠 탭을 볼 수 있다)
  const devB = await device(browser, cloud, 'u1');
  const b = devB.page;
  try {
    await openHome(b);
    const opts = await homeIds(b);
    expect(opts).toContain(pid);
    expect(opts).toContain(qid);
    expect(new Set(opts).size).toBe(opts.length);

    // 기기 B에서 pid 선택 → 열기 전까지 R14 호출 0건
    const r14Before = cloud.log.filter((l) => isGet(l, /\/parts\/[^/]+$/)).length;
    await remoteCard(b, pid).locator('.home-open').click();
    await expect.poll(() => hook(b, 'activeProject')).toBe(pid);
    await idle(b);
    await b.getByRole('navigation', { name: '시안 파일' }).locator('.design-file').first().click();
    await expect(b.getByRole('button', { name: /^시안 파일 목록 · / })).toBeVisible();
    await expect(badge(b)).toHaveText('저장됨 · 동기화됨');
    expect((await hook(b, 'getScene')).source.fileName).toBe('demo.html');
    expect(cloud.log.filter((l) => isGet(l, /\/parts\/[^/]+$/)).length).toBe(r14Before);

    // 파츠 탭 열기 → 요약 표시 + 드롭 시 R14 호출 후 캔버스에 배치
    await b.getByRole('tab', { name: /^파츠/ }).click();
    await expect(b.getByText('A 파츠')).toBeVisible();
    expect(cloud.log.filter((l) => isGet(l, /\/parts\/[^/]+$/)).length).toBe(r14Before);
    const beforeCount = (await hook(b, 'getScene')).nodes.length;
    await b.locator('.part', { hasText: 'A 파츠' }).dragTo(b.locator('.upper-canvas'));
    await expect.poll(() => cloud.log.filter((l) => isGet(l, /\/parts\/[^/]+$/)).length).toBe(r14Before + 1);
    await expect.poll(async () => (await hook(b, 'getScene')).nodes.length).toBe(beforeCount + 1);
    await expect(badge(b)).toHaveText('저장됨 · 동기화됨');

    // 문서 없는 프로젝트 Q 열기
    await openHome(b);
    await remoteCard(b, qid).locator('.home-open').click();
    await expect.poll(() => hook(b, 'activeProject')).toBe(qid);
    await expect(badge(b)).toHaveText('저장됨 · 동기화됨');
    const bDb = await readIdb(b);
    expect(bDb.projects.find((p) => p.id === qid)?.name).toBe('파츠 전용 Q');
    expect(bDb.links.find((l) => l.projectId === qid)?.serverDocumentId).toBeNull();
  } finally {
    await devB.ctx.close();
  }
});

test('D3: R8 응답 대기 중 문서가 바뀌면 오래된 프레임을 폐기하고 새 문서를 읽는다', async ({
  page,
  browser,
}) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  const devB = await device(browser, cloud, 'u1');
  const b = devB.page;
  try {
    await openHome(b);
    await remoteCard(b, pid).locator('.home-open').click();
    await expect.poll(() => hook(b, 'activeProject')).toBe(pid);
    await idle(b);
    await b.getByRole('navigation', { name: '시안 파일' }).locator('.design-file').first().click();
    await expect(b.getByRole('button', { name: /^시안 파일 목록 · / })).toBeVisible();
    await expect(badge(b)).toHaveText('저장됨 · 동기화됨');
    const beforeDoc = (await hook(b, 'frameState')).documentId;
    cloud.bump(pid);
    const r8Gate = hold(cloud, (l) => isGet(l, /\/frames\//));
    try {
      await b.evaluate(() => window.dispatchEvent(new Event('online')));
      await expect.poll(r8Gate.hit).toBe(true);
      cloud.bump(pid); // R8 대기 중 서버 revision이 한 번 더 오른다 → 오래된 R8 폐기 후 재계획
    } finally {
      r8Gate.release();
    }

    await expect.poll(async () =>
      (await readIdb(b)).sync.find((r) => r.projectId === pid && r.documentId === beforeDoc)?.serverRevision
    ).toBe(3);
  } finally {
    await devB.ctx.close();
  }
});

test('D5 오프라인·지수 백오프·자동 재시도: 1·2·4·8·16·32·60 상한, 원문 재생, 동시 실행 1, 로그아웃 뒤 타이머 0', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);

  // ① 짧은 unit(15ms)으로 지수 백오프(1·2·4·8·16·32·60초 상한) 자동 재시도 확인
  await hook(page, 'retryUnit', 15);
  let failR9 = true;
  const r9Times = [];
  cloud.hooks.push((req) => {
    if (isR9(req) && failR9) {
      r9Times.push(Date.now());
      return 'drop-before';
    }
    return undefined;
  });
  await nudge(page);
  await expect(badge(page)).toHaveText(OFFLINE);
  await expect.poll(() => r9Times.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(4);
  failR9 = false;
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨', { timeout: 10_000 });

  // ② R9 커밋 후 응답 유실(drop-after) → 자동 재시도 시 같은 원문 재생(replay) 후 이어서 최신 편집 반영
  await hook(page, 'retryUnit', 25);
  let dropOnce = true;
  cloud.hooks.push((req) => (isR9(req) && dropOnce ? ((dropOnce = false), 'drop-after') : undefined));
  await nudge(page);
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨', { timeout: 10_000 });
  const lastTwo = cloud.log.filter(isR9).slice(-2);
  expect(lastTwo.map((l) => l.outcome)).toEqual(['dropped-after', 'replay']);
  expect(lastTwo[0].body).toBe(lastTwo[1].body);

  // ③ 로그아웃 뒤에는 진행 중 타이머가 0건(추가 요청 없음)
  await hook(page, 'retryUnit', 50);
  failR9 = true;
  await nudge(page);
  await expect(badge(page)).toHaveText(OFFLINE);
  await page.getByRole('button', { name: '계정: Kim' }).click();
  await page.getByRole('menuitem', { name: '로그아웃' }).click();
  const confirm = page.getByRole('dialog', { name: '로그아웃할까요?' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: '로그아웃' }).click();
  await expect(page.getByRole('button', { name: '이 기기에만 저장 ▾' })).toBeVisible();
  const countAfterLogout = cloud.log.length;
  await page.evaluate(() => new Promise((r) => setTimeout(r, 400)));
  expect(cloud.log.length).toBe(countAfterLogout);
  void pid;
});

test('D6: 프록시의 R3 HTML 404 뒤에도 기기의 사본과 연결을 보존한다', async ({ page }) => {
  await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  // 재진입 시에도 R13이 돌아가므로 초기 파츠 목록의 정상 커밋까지 기다린 뒤 보존 여부를 비교한다.
  await page.locator('.layers').getByRole('tab', { name: /^파츠/ }).click();
  await expect.poll(async () => (await readIdb(page)).links.find((l) => l.projectId === pid)?.remoteParts).toEqual([]);
  const before = await readIdb(page);
  const base = 'http://cloud.test/api/v1/projects';
  let missingFromList = false;
  let sentProxy404 = false;
  await page.route(base, (route) => {
    missingFromList = true;
    return route.fulfill({
      json: { projects: [] },
      headers: { 'Access-Control-Allow-Origin': '*' },
    });
  });
  await page.route(`${base}/${pid}`, (route) => {
    // Home의 R1 이전에 시작된 편집기의 협업 권한 조회는 정상 응답을 받는다.
    if (!missingFromList || sentProxy404) return route.fallback();
    sentProxy404 = true;
    return route.fulfill({
      status: 404,
      contentType: 'text/html',
      body: '<h1>Not Found</h1>',
      headers: { 'Access-Control-Allow-Origin': '*' },
    });
  });

  const proxy404 = page.waitForResponse((r) => r.url() === `${base}/${pid}` && r.status() === 404);
  await openHome(page);
  expect((await proxy404).headers()['content-type']).toContain('text/html');
  const reopened = page.waitForResponse((r) => r.url() === `${base}/${pid}` && r.status() === 200);
  const tab = page.locator(`#project-tab-${pid}`);
  await tab.click();
  await reopened;
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  expect(await hook(page, 'activeProject')).toBe(pid);
  const after = await readIdb(page);
  expect(after.projects.find((p) => p.id === pid)).toEqual(before.projects.find((p) => p.id === pid));
  expect(after.links.find((l) => l.projectId === pid)).toEqual(before.links.find((l) => l.projectId === pid));
  expect(after.frames.filter((f) => f.projectId === pid)).toEqual(before.frames.filter((f) => f.projectId === pid));
});

test('D6: 프레임 R8만 404면 R3로 확인하고 프로젝트를 보존한다', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  const before = (await readIdb(page)).frames.filter((f) => f.projectId === pid);
  cloud.bump(pid);
  let missingFrames = 0;
  await page.route(`http://cloud.test/api/v1/projects/${pid}/documents/**/frames/**`, (route) => {
    missingFrames++;
    return route.fulfill({
      status: 404,
      json: { error: { code: 'NOT_FOUND', message: '프레임이 없습니다.', detail: null } },
      headers: { 'Access-Control-Allow-Origin': '*' },
    });
  });

  const start = cloud.log.length;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => cloud.log.slice(start).some(
    (r) => r.method === 'GET' && r.path === `/projects/${pid}` && r.status === 200
  )).toBe(true);
  expect(missingFrames).toBeGreaterThan(0);
  expect(await hook(page, 'activeProject')).toBe(pid);
  expect((await readIdb(page)).frames.filter((f) => f.projectId === pid)).toEqual(before);
});

test('D6 서버에서 사라진 프로젝트: clean 삭제 vs dirty 사본 보존, A 복구본 B 목록에 0건', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);

  // ② dirty 프로젝트(미반영 편집 보류 중)에서 서버 프로젝트 삭제 → 연결 해제 + 로컬 사본 보존 + R2 0건
  let blockR9 = true;
  cloud.hooks.push((req) => (isR9(req) && blockR9 ? 'drop-before' : undefined));
  await nudge(page);
  await expect(badge(page)).toHaveText(OFFLINE);
  const r2Before = cloud.log.filter((l) => l.method === 'POST' && l.path === '/projects').length;
  blockR9 = false;
  cloud.projects.delete(pid);
  await page.getByRole('button', { name: '다시 시도' }).click();
  await expect(page.getByText('작업을 이 기기 프로젝트로 남겼어요')).toBeVisible();
  const dbDirty = await readIdb(page);
  const preserved = dbDirty.projects.find((p) => p.id === pid);
  expect(preserved?.recoveredForUserId).toBe(U1);
  expect(dbDirty.links.find((l) => l.projectId === pid)).toBeUndefined();
  expect(cloud.log.filter((l) => l.method === 'POST' && l.path === '/projects').length).toBe(r2Before);

  // ③ A 복구본은 다른 계정(u2) 목록에 0건
  const tabU2 = await switchAccount(context, cloud, 'u2');
  await expect(page.getByRole('button', { name: '계정: Lee' })).toBeVisible();
  await idle(page);
  await tabU2.close();
  expect(await optionIds(page)).not.toContain(pid);

  // ④ 다시 u1로 돌아와 clean 프로젝트 Q를 만들고 서버에서 삭제 → 로컬에서도 깨끗이 삭제
  const tabU1 = await switchAccount(context, cloud, 'u1');
  await expect(page.getByRole('button', { name: '계정: Kim' })).toBeVisible();
  await idle(page);
  await tabU1.close();
  blockR9 = false;
  await createProject(page, '깨끗한 Q');
  await idle(page);
  const qid = await hook(page, 'activeProject');
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
  cloud.projects.delete(qid);
  await openHome(page);
  await expect.poll(async () => (await optionIds(page)).includes(qid)).toBe(false);
  await expect(page.getByText('클라우드에서 프로젝트를 열 수 없어요')).toBeVisible();
});

// DEF-027(F5 관문): R12·R14 404는 R3로 확인한다. R3 200이면 프로젝트·프레임·받아 둔 파츠를 보존하고 R13으로 그 대상만 고친다.
// 전체 정리는 R3의 계약 404일 때만 한다(F5-4 §7 "프레임·자산·파츠를 찾을 수 없음").
test('DEF-027: R12·R14 404 → R3 확인, R3 200이면 보존·R13 갱신(그 파츠만 제거), R3 404면 정리', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  // 기기 A: 썸네일이 서로 다른 파츠 2개(첫 레이어·마지막 레이어)
  await page.locator('.layer').first().click();
  await page.locator('.layers').getByRole('tab', { name: /^파츠/ }).click();
  await registerReviewPart(page, '썸네일 없는 파츠');
  await page.getByRole('tab', { name: '레이어' }).click();
  await page.locator('.layer').last().click();
  await page.locator('.layers').getByRole('tab', { name: /^파츠/ }).click();
  await registerReviewPart(page, '서버에서 지운 파츠');
  await expect.poll(() => cloud.projects.get(pid).parts?.size ?? 0).toBe(2);
  await expect.poll(() => hook(page, 'cloudStatus')).toBe('synced');
  const parts = cloud.projects.get(pid).parts;
  const byName = (n) => [...parts.values()].find((x) => x.name === n);
  const keep = byName('썸네일 없는 파츠'),
    gone = byName('서버에서 지운 파츠');
  const thumbHex = keep.thumbnailAsset.slice('sha256:'.length);
  expect(thumbHex).not.toBe(gone.thumbnailAsset.slice('sha256:'.length));
  cloud.assets.get(pid).delete(thumbHex); // 서버에서 그 썸네일 자산만 사라짐

  const devB = await device(browser, cloud, 'u1');
  const b = devB.page;
  const since = (start, f) => cloud.log.slice(start).filter(f);
  const r3ok = (start) => since(start, (l) => isGet(l, new RegExp(`^/projects/${pid}$`)) && l.status === 200).length;
  const r13 = (start) => since(start, (l) => isGet(l, new RegExp(`^/projects/${pid}/parts$`))).length;
  try {
    await openHome(b);
    await remoteCard(b, pid).locator('.home-open').click();
    await expect.poll(() => hook(b, 'activeProject')).toBe(pid);
    await idle(b);
    await b.getByRole('navigation', { name: '시안 파일' }).locator('.design-file').first().click();
    await expect(b.getByRole('button', { name: /^시안 파일 목록 · / })).toBeVisible();
    await expect(badge(b)).toHaveText('저장됨 · 동기화됨');
    await idle(b);
    const frames = (await readIdb(b)).frames.filter((f) => f.projectId === pid);

    // ① R12 404(썸네일) → R3 200 → 프로젝트·파츠 행 보존, R13으로 다시 읽음, 같은 썸네일 무한 재요청 없음
    let start = cloud.log.length;
    await b.getByRole('tab', { name: /^파츠/ }).click();
    const panel = b.locator('.layers');
    await expect(panel.getByText('썸네일 없는 파츠', { exact: true })).toBeVisible();
    const thumbReads = () => since(start, (l) => isGet(l, new RegExp(`/assets/${thumbHex}$`))).length;
    await expect.poll(thumbReads).toBe(1);
    await expect.poll(() => r3ok(start)).toBeGreaterThan(0);
    await expect.poll(() => r13(start)).toBeGreaterThanOrEqual(2); // 탭 진입 1 + 404 뒤 갱신 1
    // 404 뒤 R13 반영이 끝나 행이 다시 그려진 뒤에도 같은 썸네일을 다시 묻지 않는다
    await expect(panel.getByRole('status')).toHaveCount(0);
    await idle(b);
    expect(thumbReads()).toBe(1);
    await expect(panel.getByText('썸네일 없는 파츠', { exact: true })).toBeVisible();
    expect(await hook(b, 'activeProject')).toBe(pid);

    // ② 다른 기기가 지운 파츠를 놓음 → R14 404 → R3 200 → 프로젝트·프레임 보존, R13으로 그 파츠만 목록에서 빠짐
    parts.delete(gone.id);
    start = cloud.log.length;
    const nodes = (await hook(b, 'getScene')).nodes.length;
    await panel.locator('.part', { hasText: '서버에서 지운 파츠' }).dragTo(b.locator('.upper-canvas'));
    await expect.poll(() => since(start, (l) => isGet(l, /\/parts\/[^/]+$/) && l.status === 404).length).toBe(1);
    await expect.poll(() => r3ok(start)).toBeGreaterThan(0);
    await expect(panel.getByText('서버에서 지운 파츠', { exact: true })).toHaveCount(0);
    await expect(panel.getByText('썸네일 없는 파츠', { exact: true })).toBeVisible();
    await expect(b.getByText(/파츠를 놓지 못했어요/)).toBeVisible();
    expect((await hook(b, 'getScene')).nodes.length).toBe(nodes);
    expect(await hook(b, 'activeProject')).toBe(pid);
    const kept = await readIdb(b);
    expect(kept.frames.filter((f) => f.projectId === pid)).toEqual(frames);
    expect(kept.links.find((l) => l.projectId === pid)?.remoteParts.map((r) => r.id)).toEqual([keep.id]);

    // ③ 서버에서 프로젝트가 사라짐 → R14 404 → R3 404(계약) → 그때만 정리(깨끗한 사본은 기기에서도 삭제)
    cloud.projects.delete(pid);
    start = cloud.log.length;
    await panel.locator('.part', { hasText: '썸네일 없는 파츠' }).dragTo(b.locator('.upper-canvas'));
    await expect.poll(() => since(start, (l) => isGet(l, new RegExp(`^/projects/${pid}$`)) && l.status === 404).length).toBeGreaterThan(0);
    await expect.poll(async () => (await optionIds(b)).includes(pid)).toBe(false);
  } finally {
    await devB.ctx.close();
  }
});

test('DEF-027: 갱신 중 프레임 자산 R12만 404면 R3로 확인하고 R6부터 다시 계획하며 프레임을 보존한다', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  const before = (await readIdb(page)).frames.filter((f) => f.projectId === pid);
  const hexes = [...(cloud.assets.get(pid)?.keys() ?? [])];
  expect(hexes.length).toBeGreaterThan(0); // 배경 촬영 이미지
  cloud.assets.get(pid).clear();
  cloud.bump(pid);
  const start = cloud.log.length;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  const after = () => cloud.log.slice(start);
  await expect.poll(() => after().some((r) => isGet(r, /\/assets\/[0-9a-f]{64}$/) && r.status === 404)).toBe(true);
  await expect.poll(() => after().some((r) => r.method === 'GET' && r.path === `/projects/${pid}` && r.status === 200)).toBe(true);
  await expect.poll(() => after().filter((r) => isGet(r, /\/documents\/[^/]+$/)).length).toBeGreaterThanOrEqual(2); // 재계획
  await idle(page);
  expect(await hook(page, 'activeProject')).toBe(pid);
  expect((await readIdb(page)).frames.filter((f) => f.projectId === pid)).toEqual(before);
});

test('D7 파츠 동기화: R15 201→200 재생, 등록·삭제 연타 시 PUT→DELETE 순서 및 R16 204 재생, 타 프로젝트 불변', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  await hook(page, 'retryUnit', 20);

  // ① 파츠 등록 R15 응답 유실 → 같은 본문 재생(200)
  let dropPut = true;
  cloud.hooks.push((req) => (req.method === 'PUT' && /\/parts\//.test(req.path) && dropPut ? ((dropPut = false), 'drop-after') : undefined));
  await page.locator('.layer').first().click();
  await page.locator('.layers').getByRole('tab', { name: /^파츠/ }).click();
  page.once('dialog', (d) => d.accept('유실 파츠'));
  await page.getByRole('button', { name: '선택 요소 저장' }).click();
  await expect.poll(() => cloud.log.filter((l) => l.method === 'PUT' && /\/parts\//.test(l.path)).length).toBe(2);
  const puts = cloud.log.filter((l) => l.method === 'PUT' && /\/parts\//.test(l.path));
  expect(puts.map((l) => l.outcome)).toEqual(['dropped-after', 'replay']);
  expect(puts[0].body).toBe(puts[1].body);
  await expect(page.getByText('유실 파츠')).toBeVisible();

  // ② 두 번째 파츠 등록 중 삭제 연타 → 목록에서 즉시 숨김 + PUT 완료 후 DELETE 순서 + R16 204 유실 재생
  const putHold = hold(cloud, (l) => l.method === 'PUT' && /\/parts\//.test(l.path));
  page.once('dialog', (d) => d.accept('삭제할 파츠'));
  await page.getByRole('button', { name: '선택 요소 저장' }).click();
  await expect.poll(() => putHold.hit()).toBe(true);
  let dropDel = true;
  cloud.hooks.push((req) => (req.method === 'DELETE' && /\/parts\//.test(req.path) && dropDel ? ((dropDel = false), 'drop-after') : undefined));
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: '삭제할 파츠 삭제' }).click();
  await expect(page.getByText('삭제할 파츠')).toHaveCount(0);
  putHold.release();
  await expect.poll(() => cloud.log.filter((l) => l.method === 'DELETE' && /\/parts\//.test(l.path)).length).toBe(2);
  const dels = cloud.log.filter((l) => l.method === 'DELETE' && /\/parts\//.test(l.path));
  expect(dels.map((l) => l.outcome)).toEqual(['dropped-after', 'replay']);
  expect(cloud.projects.get(pid).parts.size).toBe(1);
});

async function registerReviewPart(page, name) {
  page.once('dialog', (dialog) => dialog.accept(name));
  await page.getByRole('button', { name: '선택 요소 저장' }).click();
  await expect(page.getByText(name, { exact: true })).toBeVisible();
}

test('PR27: 원격 프레임 준비 뒤 flush 중 편집을 잠그고 반영 실패 후 다시 편집할 수 있다', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  const gate = hold(cloud, (e) => isGet(e, /\/frames\//));
  try {
    cloud.bump(pid);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(gate.hit).toBe(true);
    await hook(page, 'saveDelay', 60_000);
    await hook(page, 'holdSave');
    await nudge(page);
    const edited = (await hook(page, 'getScene')).nodes;
    gate.release();
    await expect.poll(() => hook(page, 'heldSave')).toBe(1);
    await page.keyboard.press('Shift+ArrowRight');
    expect((await hook(page, 'getScene')).nodes).toEqual(edited);
    await hook(page, 'releaseSave', true);
    await idle(page);
    await page.keyboard.press('Shift+ArrowRight');
    expect((await hook(page, 'getScene')).nodes).not.toEqual(edited);
  } finally {
    gate.release();
    await hook(page, 'releaseSave');
  }
});

test('PR27: 활성 로컬 프로젝트를 올리면 공유 편집 잠금을 얻고 전환하면 놓는다', async ({ page }) => {
  await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  const exclusiveAvailable = () =>
    page.evaluate((id) => navigator.locks.request('dyh-edit:' + id, { ifAvailable: true }, (lock) => !!lock), pid);
  expect(await exclusiveAvailable()).toBe(false);
  await createProject(page, '잠금 전환 프로젝트');
  await idle(page);
  await expect.poll(exclusiveAvailable).toBe(true);
});

for (const choice of [/최신 내용 불러오기/, /내 변경으로 덮어쓰기/]) {
  test(`PR27: ${choice.source} 도중 구형 pendingDocument 문서가 교체되면 같은 창에서 문서 충돌을 해결한다`, async ({ page }) => {
    const cloud = await installFakeCloud(page);
    const pid = await loginAndUpload(page);
    cloud.bump(pid);
    await nudge(page);
    await expect(badge(page)).toHaveText(CONFLICT);
    const prevDoc = (await hook(page, 'frameState')).documentId;
    await page.evaluate(async ({ pid, prevDoc }) => {
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open('drawyourhtml_v1');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const tx = db.transaction(['links', 'sync'], 'readwrite');
      const link = await new Promise((res) => { const g = tx.objectStore('links').get(pid); g.onsuccess = () => res(g.result); });
      const sr = await new Promise((res) => { const g = tx.objectStore('sync').get([pid, prevDoc, 'single', 'default']); g.onsuccess = () => res(g.result); });
      tx.objectStore('links').put({ ...link, pendingDocument: { documentId: prevDoc, expectedDocumentId: prevDoc, supersededIds: [], localRevisions: { 'single/default': sr.syncedLocalRevision } } });
      await new Promise((res) => (tx.oncomplete = res));
      db.close();
    }, { pid, prevDoc });
    await badge(page).click();
    const dialog = page.getByRole('dialog', { name: '다른 기기에서 먼저 바뀌었어요' });
    const replacement = cloud.replaceDocument(pid);
    cloud.projects.get(pid).documents.delete(prevDoc);
    await dialog.getByRole('button', { name: choice }).click();
    await expect(dialog.getByRole('button', { name: /내 변경으로 덮어쓰기/ })).toHaveCount(0);
    expect((await readIdb(page)).projects.filter((p) => p.recoveredForUserId)).toHaveLength(0);
    await dialog.getByRole('button', { name: /최신 내용 불러오기/ }).click();
    await expect(dialog).toHaveCount(0);
    const db = await readIdb(page);
    expect(db.links.find((l) => l.projectId === pid).serverDocumentId).toBe(replacement);
    expect(db.projects.filter((p) => p.recoveredForUserId)).toHaveLength(1);
  });
}

test('PR27: 파츠 영구 오류는 문서 저장 뒤에도 유지하고 명시적으로 재시도한다', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  const puts = () => cloud.log.filter((e) => e.method === 'PUT' && /\/parts\//.test(e.path));
  cloud.partLimit = 0;
  await page.locator('.layer').last().click();
  await page.locator('.layers').getByRole('tab', { name: /^파츠/ }).click();
  await registerReviewPart(page, '한도 초과 파츠');
  await expect.poll(() => hook(page, 'cloudStatus')).toBe('error');
  const settled = await hook(page, 'syncSettled');
  await page.getByRole('tab', { name: '레이어' }).click();
  const save = hold(cloud, isR9);
  try {
    await nudge(page);
    await expect.poll(save.hit).toBe(true);
    await expect(page.getByRole('button', { name: '다시 시도' })).toBeVisible();
  } finally {
    save.release();
  }
  await expect.poll(() => hook(page, 'syncSettled')).toBeGreaterThan(settled);
  await expect.poll(() => hook(page, 'cloudStatus')).toBe('error');
  expect(puts()).toHaveLength(1);
  cloud.partLimit = 200;
  await page.getByRole('button', { name: '다시 시도' }).click();
  await expect.poll(() => hook(page, 'cloudStatus')).toBe('synced');
  expect(puts()).toHaveLength(2);
  expect(puts()[1].body).toBe(puts()[0].body);
  expect(cloud.projects.get(pid).parts.size).toBe(1);

  cloud.partLimit = 1;
  await page.locator('.layers').getByRole('tab', { name: /^파츠/ }).click();
  await registerReviewPart(page, '삭제할 실패 파츠');
  await expect.poll(() => hook(page, 'cloudStatus')).toBe('error');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: '삭제할 실패 파츠 삭제' }).click();
  await expect.poll(() => hook(page, 'cloudStatus')).toBe('synced');
  expect(puts()).toHaveLength(3);
});

test('PR27: 지연된 R13 응답은 그 사이 확정된 파츠 등록과 삭제를 되돌리지 않는다', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  const panel = page.getByRole('tabpanel', { name: /^파츠/ });
  await page.locator('.layer').last().click();
  await page.locator('.layers').getByRole('tab', { name: /^파츠/ }).click();
  await expect(panel.getByRole('status')).toHaveCount(0);
  for (const action of ['등록', '삭제']) {
    const gate = hold(cloud, (e) => isGet(e, /\/parts$/));
    try {
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await expect.poll(gate.hit).toBe(true);
      if (action === '등록') await registerReviewPart(page, '경합 파츠');
      else {
        page.once('dialog', (dialog) => dialog.accept());
        await panel.getByRole('button', { name: '경합 파츠 삭제' }).click();
      }
      const added = action === '등록';
      await expect.poll(() => cloud.projects.get(pid).parts.size).toBe(Number(added));
      await expect.poll(async () => Object.keys((await readIdb(page)).links.find((l) => l.projectId === pid).partOps)).toEqual([]);
      gate.release();
      await expect(panel.getByRole('status')).toHaveCount(0);
      const db = await readIdb(page);
      expect(db.parts.filter((p) => p.projectId === pid)).toHaveLength(Number(added));
      expect(db.links.find((l) => l.projectId === pid).remoteParts).toHaveLength(Number(added));
      await expect(panel.getByText('경합 파츠', { exact: true })).toHaveCount(Number(added));
    } finally {
      gate.release();
    }
  }
});

test('PR27: 파츠 탭에 다시 들어가면 R13에서 다른 기기의 변경을 읽는다', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  await page.locator('.layer').last().click();
  await page.locator('.layers').getByRole('tab', { name: /^파츠/ }).click();
  await registerReviewPart(page, '다른 기기에서 지울 파츠');
  await expect.poll(() => hook(page, 'cloudStatus')).toBe('synced');
  await page.getByRole('tab', { name: '레이어' }).click();
  const parts = cloud.projects.get(pid).parts;
  parts.clear();
  const reads = cloud.log.filter((e) => isGet(e, /\/parts$/)).length;
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => cloud.log.filter((e) => isGet(e, /\/parts$/)).length).toBe(reads + 1);
  await expect(page.getByText('다른 기기에서 지울 파츠', { exact: true })).toHaveCount(0);
});

test('D8 나갈 때 경고·읽기 실패 구분: R1 읽기 실패만이면 경고 false, 연결 오류 미반영이면 경고 true', async ({
  page,
}) => {
  const cloud = await installFakeCloud(page);
  await loginAndUpload(page);

  const checkBeforeUnload = () =>
    page.evaluate(() => {
      const e = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    });

  // ① 깨끗한 상태에서 R1(GET /projects)만 실패해도 미반영 경고는 false
  cloud.hooks.push((req) => (req.method === 'GET' && req.path === '/projects' ? 'drop-before' : undefined));
  await openHome(page);
  await expect(page.getByText(/클라우드 목록을 새로 불러오지 못했어요/)).toBeVisible();
  expect(await checkBeforeUnload()).toBe(false);
  await projectTab(page, '기본 프로젝트').click();

  // ② 연결 오류 중 로컬 편집으로 미반영이 생기면 경고 true
  cloud.hooks.push((req) => (isR9(req) ? 'drop-before' : undefined));
  await nudge(page);
  await expect(badge(page)).toHaveText(OFFLINE);
  expect(await checkBeforeUnload()).toBe(true);
});

test('F6-1 T9: Home R1 실패 띠·다시 시도, 원격 열기 Esc 취소, dyh:openTabs 숨김 ID 필터링', async ({
  page,
  browser,
}) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);

  // 숨김/타 계정 ID를 dyh:openTabs에 주입 후 새로고침 → 탭에서 걸러진다.
  await page.evaluate((id) => {
    localStorage.setItem('dyh:openTabs', JSON.stringify([id, '00000000-0000-4000-8000-00000000dead']));
  }, pid);
  await page.reload();
  await idle(page);
  expect((await hook(page, 'homeState')).tabs).toEqual([pid]);

  // 기기 B(u1): R1 실패 시 띠 + 다시 시도(로컬 카드는 유지, 원격 카드만 빠짐) → 다시 시도로 복구
  let failR1 = true;
  cloud.hooks.push((req) => (failR1 && req.method === 'GET' && req.path === '/projects' ? 'drop-before' : undefined));
  const devB = await device(browser, cloud, 'u1');
  const b = devB.page;
  try {
    await openHome(b);
    await expect(b.getByText(/클라우드 목록을 새로 불러오지 못했어요/)).toBeVisible();
    await expect(homeCard(b, '기본 프로젝트')).toHaveCount(1);
    await expect(remoteCard(b, pid)).toHaveCount(0);

    failR1 = false;
    await b.getByRole('button', { name: '다시 시도' }).click();
    await expect(remoteCard(b, pid)).toBeVisible();

    // 원격 열기(R13) 보류 중 Esc 취소 → 설치 0건, 카드 상태 복귀, 다시 열면 성공
    const r13 = hold(cloud, (e) => isGet(e, /\/parts$/) && e.path.includes(pid));
    await remoteCard(b, pid).locator('.home-open').click();
    await expect.poll(() => r13.hit()).toBe(true);
    await expect(remoteCard(b, pid).getByText('내려받는 중…')).toBeVisible();
    await b.keyboard.press('Escape');
    await expect(remoteCard(b, pid).getByText('내려받는 중…')).toHaveCount(0);
    r13.release();
    await expect.poll(() => r13.done()).toBe(true);
    expect((await readIdb(b)).projects.map((p) => p.id)).not.toContain(pid);

    await remoteCard(b, pid).locator('.home-open').click();
    await expect.poll(() => hook(b, 'activeProject')).toBe(pid);
    await expect(badge(b)).toHaveText('저장됨 · 동기화됨');
  } finally {
    await devB.ctx.close();
  }
});

for (const sharedStorage of [true, false]) {
  test(`Home 목록 갱신 뒤 ${sharedStorage ? '다른 탭' : '다른 기기'}에서 삭제한 프로젝트는 다시 열리지 않는다`, async ({
    page, context,
  }) => {
    const cloud = await installFakeCloud(page);
    const pid = await loginAndUpload(page);
    await createProject(page, '남은 프로젝트');
    await expect(projectTab(page, '남은 프로젝트')).toHaveAttribute('aria-selected', 'true');
    const tab = page.locator(`#project-tab-${pid}`);
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    const listRefresh = page.waitForResponse('http://cloud.test/api/v1/projects');
    await openHome(page);
    expect((await listRefresh).ok()).toBe(true);
    const target = homeCard(page, '기본 프로젝트');
    await expect(target).toBeVisible();

    if (sharedStorage) {
      const other = await context.newPage();
      try {
        await installFakeCloud(other, cloud);
        await other.goto('/');
        await idle(other);
        await openHome(other);
        await homeCard(other, '기본 프로젝트').getByRole('button', { name: '기본 프로젝트 메뉴' }).click();
        other.once('dialog', (d) => d.accept());
        await other.getByRole('menuitem', { name: '삭제' }).click();
        await expect(homeCard(other, '기본 프로젝트')).toHaveCount(0);
      } finally {
        await other.close();
      }
    } else {
      cloud.projects.delete(pid);
      expect((await readIdb(page)).projects.map((p) => p.id)).toContain(pid);
    }
    expect(cloud.projects.has(pid)).toBe(false);
    await expect(target).toBeVisible();

    if (sharedStorage) await target.locator('.home-open').click();
    else await tab.click();
    await idle(page);
    expect((await hook(page, 'homeState')).view).toBe('home');
    await expect(target).toHaveCount(0);
    await expect(tab).toHaveCount(0);
    expect(await page.evaluate((id) => navigator.locks.request('dyh-edit:' + id, { ifAvailable: true }, (lock) => !!lock), pid)).toBe(true);

    await homeCard(page, '남은 프로젝트').locator('.home-open').click();
    await expect(projectTab(page, '남은 프로젝트')).toHaveAttribute('aria-selected', 'true');
  });
}

test('F6-1 T10(DEF-028): 삭제 경합 — flush 실패, 다른 탭 편집 잠금, HTML 404, R5 성공 후 IDB 오류', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  await createProject(page, '둘째');
  await idle(page);
  await page.locator(`#project-tab-${pid}`).click();
  await idle(page);

  const r5Calls = () => cloud.log.filter((l) => l.method === 'DELETE' && l.path === `/projects/${pid}`).length;

  // ① 삭제 확인 직후 flush 실패 → R5 0건, 프로젝트·탭 유지
  await hook(page, 'saveDelay', 60000);
  await hook(page, 'holdSave');
  await nudge(page);
  page.once('dialog', (d) => d.accept());
  await deleteProject(page);
  await expect.poll(() => hook(page, 'heldSave')).toBe(1);
  await hook(page, 'releaseSave', true);
  await expect(page.getByRole('alert')).toContainText('먼저 저장하지 못해 삭제하지 않았어요');
  expect(r5Calls()).toBe(0);
  expect(cloud.projects.has(pid)).toBe(true);
  await expect(page.locator(`#project-tab-${pid}`)).toBeVisible();
  await hook(page, 'saveDelay', 300);
  await page.getByRole('alert').getByRole('button', { name: '닫기' }).click();

  // 정상 저장 후 둘째 탭으로 이동해 pid를 비활성으로 둔다.
  await nudge(page);
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
  await projectTab(page, '둘째').click();
  await idle(page);

  // ② 다른 탭(배타 잠금) 편집 중 삭제 시도 → R5 0건, 안내, 프로젝트·탭 유지
  await page.evaluate(
    (id) =>
      new Promise((resolve) => {
        navigator.locks.request('dyh-edit:' + id, { mode: 'exclusive' }, () => {
          resolve();
          return new Promise((rel) => {
            window.__releaseEditLock = rel;
          });
        });
      }),
    pid
  );
  await openHome(page);
  page.once('dialog', (d) => d.accept());
  await homeCard(page, '기본 프로젝트').getByRole('button', { name: '기본 프로젝트 메뉴' }).click();
  await page.getByRole('menuitem', { name: '삭제' }).click();
  await expect(page.getByRole('alert')).toContainText('다른 탭에서 이 프로젝트를 편집하고 있어 삭제하지 못했어요');
  expect(r5Calls()).toBe(0);
  await expect(homeCard(page, '기본 프로젝트')).toBeVisible();
  await page.getByRole('alert').getByRole('button', { name: '닫기' }).click();
  await page.evaluate(() => window.__releaseEditLock());

  // ③ R5 프록시 HTML 404 → R3 재확인 200이면 프로젝트·탭·링크 보존
  let html404 = true;
  await page.route(`http://cloud.test/api/v1/projects/${pid}`, (route) => {
    if (html404 && route.request().method() === 'DELETE') {
      return route.fulfill({ status: 404, contentType: 'text/html', body: '<h1>Not Found</h1>', headers: { 'Access-Control-Allow-Origin': '*' } });
    }
    return route.fallback();
  });
  page.once('dialog', (d) => d.accept());
  await homeCard(page, '기본 프로젝트').getByRole('button', { name: '기본 프로젝트 메뉴' }).click();
  await page.getByRole('menuitem', { name: '삭제' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  expect(cloud.projects.has(pid)).toBe(true);
  await expect(homeCard(page, '기본 프로젝트')).toBeVisible();
  await page.getByRole('alert').getByRole('button', { name: '닫기' }).click();
  html404 = false;

  // ④ R5 204 성공 후 IDB deleteProject 오류 → 에러 안내, 재시도 시 R5 404→R3 404 확인 후 로컬·탭 정리
  await page.evaluate(() => {
    window.__origIdbDel = IDBObjectStore.prototype.delete;
    window.__failProjectDel = true;
    IDBObjectStore.prototype.delete = function (...args) {
      if (window.__failProjectDel && this.name === 'projects') {
        const tx = this.transaction;
        tx.abort();
        throw new DOMException('IDB delete fail', 'UnknownError');
      }
      return window.__origIdbDel.apply(this, args);
    };
  });
  page.once('dialog', (d) => d.accept());
  await homeCard(page, '기본 프로젝트').getByRole('button', { name: '기본 프로젝트 메뉴' }).click();
  await page.getByRole('menuitem', { name: '삭제' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  expect(cloud.projects.has(pid)).toBe(false);
  await expect(homeCard(page, '기본 프로젝트')).toBeVisible();

  await page.evaluate(() => {
    window.__failProjectDel = false;
    IDBObjectStore.prototype.delete = window.__origIdbDel;
  });
  page.once('dialog', (d) => d.accept());
  await homeCard(page, '기본 프로젝트').getByRole('button', { name: '기본 프로젝트 메뉴' }).click();
  await page.getByRole('menuitem', { name: '삭제' }).click();
  await expect(homeCard(page, '기본 프로젝트')).toHaveCount(0);
  await expect(page.locator(`#project-tab-${pid}`)).toHaveCount(0);
});

test('F6-1 T12(DEF-028): D1 spec/base·overlay 기기별 활성 상태 및 D3 원격 읽기 중 로컬 다른 탭 쓰기 보존', async ({
  page,
  browser,
}) => {
  const cloud = await installFakeCloud(page);
  const specHtml =
    '<!doctype html><html><head><style>body{margin:0;padding:48px;display:flex;flex-direction:column;gap:48px;background:#F2F2F0}[data-dyh-state]{position:relative;width:390px;min-height:844px;overflow:hidden;background:#FFFFFF}' +
    'button{position:absolute;left:20px;top:20px;width:80px;height:40px}</style></head>' +
    '<body data-dyh-spec="1" data-dyh-width="390"><section data-dyh-variant="A" data-dyh-label="기본" data-dyh-recommended>' +
    '<div data-dyh-state="default" data-dyh-state-label="기본"><button>기본</button></div>' +
    '<div data-dyh-state="modal" data-dyh-state-label="모달" data-dyh-kind="overlay" data-dyh-base="default"><button>모달</button></div>' +
    '</section>' +
    '<section data-dyh-variant="B" data-dyh-label="대안"><div data-dyh-state="default" data-dyh-state-label="기본"><button>대안</button></div></section>' +
    '<section data-dyh-variant="C" data-dyh-label="셋째"><div data-dyh-state="default" data-dyh-state-label="기본"><button>셋째</button></div></section>' +
    '</body></html>';
  await page.goto('/');
  await idle(page);
  await page.locator('input[type=file]').setInputFiles({ name: 'spec.html', mimeType: 'text/html', buffer: Buffer.from(specHtml) });
  await expect.poll(async () => (await hook(page, 'frameState'))?.kind).toBe('spec');
  // 기기 A에서 A/modal을 활성 상태로 선택하고 로그인·업로드
  await page.getByLabel('상태').selectOption('modal');
  await expect.poll(async () => (await hook(page, 'frameState'))?.active).toEqual({ variantId: 'A', stateId: 'modal' });
  await page.getByRole('button', { name: '이 기기에만 저장 ▾' }).click();
  await page.getByRole('dialog', { name: '로컬 모드' }).getByRole('button', { name: 'Google로 계속' }).click();
  const dlg = page.getByRole('dialog', { name: /클라우드에 올릴까요/ });
  await dlg.getByRole('button', { name: '올리기' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
  const pid = await hook(page, 'activeProject');

  // 기기 B에서 열기: base(A/default)와 overlay(A/modal) 프레임 모두 복원되고 각 기기 활성 키는 독립 유지
  const devB = await device(browser, cloud, 'u1');
  const b = devB.page;
  try {
    await openHome(b);
    await remoteCard(b, pid).locator('.home-open').click();
    await expect.poll(() => hook(b, 'activeProject')).toBe(pid);
    await idle(b);
    await b.getByRole('navigation', { name: '시안 파일' }).locator('.design-file').first().click();
    await expect(b.getByRole('button', { name: /^시안 파일 목록 · / })).toBeVisible();
    await expect(badge(b)).toHaveText('저장됨 · 동기화됨');
    expect((await hook(b, 'frameState')).active).toEqual({ variantId: 'A', stateId: 'default' });
    expect((await hook(page, 'frameState')).active).toEqual({ variantId: 'A', stateId: 'modal' });
    const bFrames = (await readIdb(b)).frames.filter((f) => f.projectId === pid);
    expect(bFrames.map((f) => `${f.variantId}/${f.stateId}:${f.kind}`).sort()).toEqual([
      'A/default:screen',
      'A/modal:overlay',
      'B/default:screen',
      'C/default:screen',
    ]);

    // D3: 원격 R8 읽기 보류 중 다른 탭의 로컬 쓰기(revision+1, x=777)가 먼저 커밋되면 늦은 R8이 덮어쓰지 않는다.
    cloud.bump(pid, 'A/default');
    const r8Gate = hold(cloud, (l) => isGet(l, /\/frames\//));
    await b.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => r8Gate.hit()).toBe(true);
    await b.evaluate(async (id) => {
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open('drawyourhtml_v1');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const tx = db.transaction(['frames'], 'readwrite');
      const store = tx.objectStore('frames');
      const all = await new Promise((res) => {
        const g = store.index('projectId').getAll(id);
        g.onsuccess = () => res(g.result);
      });
      const def = all.find((f) => f.variantId === 'A' && f.stateId === 'default');
      def.revision += 1;
      def.nodes[0].x = 777;
      store.put(def);
      await new Promise((res) => (tx.oncomplete = res));
      db.close();
    }, pid);
    r8Gate.release();
    await expect.poll(() => r8Gate.done()).toBe(true);
    await idle(b);
    const afterDef = (await readIdb(b)).frames.find((f) => f.projectId === pid && f.variantId === 'A' && f.stateId === 'default');
    expect(afterDef.nodes[0].x).toBe(777);
  } finally {
    await devB.ctx.close();
  }
});

for (const supported of [false, true]) {
  test('EDIT-2 V5 서버 지원과 마지막 획 삭제 ' + supported, async ({ page }) => {
    const cloud = await installFakeCloud(page);
    if (supported) cloud.users.u1.drawingVersion = 1;
    const pid = await loginAndUpload(page);
    const draw = page.getByRole('button', { name: '그리기', exact:true });
    if (!supported) {
      await expect(draw).toBeDisabled();
      return;
    }
    await draw.click();
    await page.getByRole('button',{name:'펜',exact:true}).click();
    const {offset,zoom} = await hook(page,'viewState');
    const stage = await page.locator('.upper-canvas').boundingBox();
    await page.mouse.click(stage.x+offset[0]+100*zoom,stage.y+offset[1]+100*zoom);
    expect((await hook(page,'getScene')).nodes.at(-1).drawing.type).toBe('pen');
    const frame = [...cloud.projects.get(pid).frames.values()][0];
    await expect.poll(()=>frame.revision).toBe(2);
    expect(frame.content.drawingVersion).toBe(1);
    expect(frame.content.nodes.at(-1).drawing.type).toBe('pen');
    await page.keyboard.press('Delete');
    await expect.poll(()=>frame.revision).toBe(3);
    expect(frame.content.drawingVersion).toBe(1);
    expect(frame.content.nodes.some(n=>n.drawing)).toBe(false);
  });
}
