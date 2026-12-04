// F5-3 로그인·클라우드 올리기·편집 반영(명세 §7). 가짜 서버(support/fake-cloud.js)와 인증 대역(테스트 모드)으로 검증한다.
// 실제 Supabase·Ktor 연동 근거가 아니다(가짜 API 화면 검증 — 통합 검증은 배포 단계·F5 관문).
// 시니어 표적: C4·C5. 나머지(U1~U3·C1~C3·C6~C11·L1)는 명세 §7 표대로 이어서 채운다.
const { test, expect } = require('@playwright/test');
const { installFakeCloud } = require('./support/fake-cloud');

const sample =
  '<style>*{box-sizing:border-box}body{margin:0;background:#abcdee;height:400px}button{position:absolute;left:30px;top:20px;width:120px;height:48px;background:#fafafa}p{position:absolute;top:100px;left:30px}</style><button>담기</button><p>설명</p>';
const hook = (p, name, ...args) => p.evaluate(([n, a]) => window.__DYH_TEST__[n](...a), [name, args]);
const badge = (p) => p.locator('.save-state');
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
  return idle(page);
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
  await expect(badge(page)).toHaveText('동기화하지 못했어요');
  await expect(page.getByRole('button', { name: '다시 시도' })).toBeVisible();
  expect(frame().revision).toBe(2);

  // ② 오프라인에서 또 편집 → 로컬 저장은 계속, 같은 pending 재전송 실패 → 여전히 error
  offline = true;
  const settled = await hook(page, 'syncSettled');
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  await expect.poll(() => hook(page, 'syncSettled')).toBeGreaterThan(settled);
  await expect(badge(page)).toHaveText('동기화하지 못했어요');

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

test('C7 문서 교체: R7 응답 유실 → 편집 → 재시도는 재생 200, 그 편집은 R9로 따로 가서 서버 최종 = 마지막 편집', async ({
  page,
}) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  const oldDoc = cloud.projects.get(pid).documentId;
  let dropped = false;
  cloud.hooks.push((req) => {
    if (isR7(req) && !dropped) {
      dropped = true;
      return 'drop-after';
    }
    return undefined;
  });
  page.once('dialog', (d) => d.accept()); // 현재 편집 내용이 사라집니다
  await page.locator('input[type=file]').setInputFiles({
    name: 'next.html',
    mimeType: 'text/html',
    buffer: Buffer.from(sample.replace('담기', '바꾼 문서')),
  });
  await expect.poll(async () => (await hook(page, 'getScene'))?.source.fileName).toBe('next.html');
  await expect(badge(page)).toHaveText('동기화하지 못했어요');
  const newDoc = (await hook(page, 'frameState')).documentId;
  expect(newDoc).not.toBe(oldDoc);
  expect(cloud.projects.get(pid).documentId).toBe(newDoc); // 서버는 커밋했다

  await nudge(page); // 로컬 저장 → 반영 줄: 같은 대응표로 R7 재시도(재생) → 편집분은 R9
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
  const r7 = cloud.log.filter(isR7).slice(-2);
  expect(r7.map((l) => l.outcome)).toEqual(['dropped-after', 'replay']);
  for (const l of r7) {
    const body = JSON.parse(l.body);
    expect(body.documentId).toBe(newDoc);
    expect(body.expectedDocumentId).toBe(oldDoc);
  }
  const r9 = cloud.log.filter(isR9);
  expect(r9).toHaveLength(1);
  expect(r9[0].path).toContain('/documents/' + newDoc + '/');
  expect(JSON.parse(r9[0].body).baseRevision).toBe(1);
  const frame = [...cloud.projects.get(pid).frames.values()][0];
  expect(frame.revision).toBe(2);
  const local = await hook(page, 'getScene');
  const moved = local.nodes.find((n) => n.change.status === 'modified');
  expect(frame.content.nodes.find((n) => n.id === moved.id).bbox.x).toBeCloseTo(moved.bbox.x, 5);
});

test('PR23 R7 재생에 앞선 서버 편집을 보존한다', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  cloud.hooks.push((req) => isR7(req) && 'drop-after');
  await importReplacement(page, 'replay.html');
  await expect(badge(page)).toHaveText('동기화하지 못했어요');
  cloud.hooks.pop();

  const frame = [...cloud.projects.get(pid).frames.values()][0];
  frame.revision = 2;
  frame.content.nodes[0].bbox.x += 150;
  const otherContent = structuredClone(frame.content);
  await nudge(page);
  await expect(badge(page)).toHaveText('동기화 충돌');
  expect(cloud.log.filter(isR7).at(-1).outcome).toBe('replay');
  expect(frame.revision).toBe(2);
  expect(frame.content).toEqual(otherContent);
  expect(await hook(page, 'saveStatus')).toBe('saved');
});

for (const drop of ['drop-after', 'drop-before']) {
  test(`PR23 다음 가져오기는 R7 응답 유실을 복구한다 (${drop})`, async ({ page }) => {
    const cloud = await installFakeCloud(page);
    const pid = await loginAndUpload(page);
    const original = cloud.projects.get(pid).documentId;
    cloud.hooks.push((req) => isR7(req) && drop);
    const middle = await importReplacement(page, 'middle.html');
    await expect(badge(page)).toHaveText('동기화하지 못했어요');
    expect(cloud.projects.get(pid).documentId).toBe(drop === 'drop-after' ? middle : original);
    cloud.hooks.pop();

    const latest = await importReplacement(page, 'latest.html');
    await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
    const doc = cloud.projects.get(pid);
    expect(doc.documentId).toBe(latest);
    const accepted = cloud.log.filter(isR7).at(-1);
    expect(accepted.status).toBe(200);
    expect(JSON.parse(accepted.body).expectedDocumentId).toBe(drop === 'drop-after' ? middle : original);
  });
}

test('PR23 응답 유실 뒤 다른 클라이언트가 가져온 문서는 덮어쓰지 않는다', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  cloud.hooks.push((req) => isR7(req) && 'drop-after');
  await importReplacement(page, 'middle.html');
  await expect(badge(page)).toHaveText('동기화하지 못했어요');
  cloud.hooks.pop();

  const project = cloud.projects.get(pid);
  const externalDoc = '00000000-0000-4000-8000-000000000023';
  project.documentId = externalDoc;
  const previousRequests = cloud.log.filter(isR7).length;
  const localDoc = await importReplacement(page, 'latest.html');
  await expect(badge(page)).toHaveText('동기화 충돌');
  expect(localDoc).not.toBe(externalDoc);
  expect(project.documentId).toBe(externalDoc);
  expect(cloud.log.filter(isR7).slice(previousRequests).map((req) => req.status)).toEqual([409]);
});

test('PR23 로그인한 탭에서 다른 계정의 OAuth 완료를 반영한다', async ({ page, context }) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  const other = await context.newPage();
  await installFakeCloud(other);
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
  await expect(page.getByRole('combobox', { name: '프로젝트' }).locator(`option[value="${pid}"]`)).toHaveCount(0);
  expect(cloud.log.filter(isR9)).toHaveLength(0);
  expect([...cloud.projects.get(pid).frames.values()][0].revision).toBe(1);
});

test('PR23 프로젝트 줄에서 올리는 동안 이름 변경과 삭제를 잠근다', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  await page.addInitScript(() => localStorage.setItem('dyh:uploadAsked:00000000-0000-4000-8000-0000000000a1', '1'));
  await page.goto('/');
  await idle(page);
  page.once('dialog', (d) => d.accept('올리기 대상'));
  await page.getByRole('button', { name: '새 프로젝트' }).click();
  const pid = await idle(page);
  await importReplacement(page, 'upload.html');
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  await page.goto('/?code=fake-google');
  await idle(page);

  let release;
  const held = new Promise((resolve) => { release = resolve; });
  cloud.beforeResponse = (req) => isR7(req) ? held : undefined;
  await page.getByRole('button', { name: '올리기', exact: true }).click();
  const remove = page.getByRole('button', { name: '삭제', exact: true });
  try {
    // 서버 문서는 이미 생겼고, 업로드 응답은 아직 클라이언트에 도착하지 않았다.
    await expect.poll(() => cloud.projects.get(pid)?.documentId).toBeTruthy();
    await expect(page.getByRole('button', { name: '이름', exact: true })).toBeDisabled({ timeout: 1500 });
    await expect(remove).toBeDisabled();
  } finally {
    release();
  }
  await expect(badge(page)).toHaveText('저장됨 · 동기화됨');
  await expect(remove).toBeEnabled();
  page.once('dialog', (d) => d.accept());
  await remove.click();
  await expect.poll(() => cloud.projects.has(pid)).toBe(false);
  await idle(page);
  await expect(page.getByRole('combobox', { name: '프로젝트' }).locator(`option[value="${pid}"]`)).toHaveCount(0);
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
  page.once('dialog', (d) => d.accept('문서 프로젝트'));
  await page.getByRole('button', { name: '새 프로젝트' }).click();
  await idle(page);
  await page.locator('input[type=file]').setInputFiles({
    name: 'doc.html',
    mimeType: 'text/html',
    buffer: Buffer.from(sample),
  });
  await expect.poll(async () => (await hook(page, 'getScene'))?.source.fileName).toBe('doc.html');
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');

  // 2) 파츠만 있는 프로젝트
  page.once('dialog', (d) => d.accept('파츠 프로젝트'));
  await page.getByRole('button', { name: '새 프로젝트' }).click();
  await idle(page);
  await page.getByRole('tab', { name: /^파츠/ }).click();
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
  await page.getByRole('combobox', { name: '프로젝트' }).selectOption(withDoc.id);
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
    const wtx = v1.transaction(['projects', 'workspaces'], 'readwrite');
    wtx.objectStore('projects').put({ id: 'p-leg', name: '레거시 프로젝트', createdAt: 1000, updatedAt: 2000 });
    wtx.objectStore('workspaces').put({ projectId: 'p-leg', board: f.board, nodes: f.nodes, updatedAt: 2000 });
    await new Promise((res) => (wtx.oncomplete = res));
    v1.close();
    localStorage.setItem('dyh:activeProjectId', 'p-leg');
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
  expect(cloud.projects.get('p-leg').documentId).toBe(docId);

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

test('C6 충돌: 서버 revision 선행 증가 → 409 1회 뒤 추가 R9 0건, 표찰 "동기화 충돌", 로컬 유지', async ({
  page,
}) => {
  const cloud = await installFakeCloud(page);
  const pid = await loginAndUpload(page);
  const frame = [...cloud.projects.get(pid).frames.values()][0];
  frame.revision = 5;

  await nudge(page);
  await expect(badge(page)).toHaveText('동기화 충돌');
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
  page.once('dialog', (d) => d.accept('프로젝트 B'));
  await page.getByRole('button', { name: '새 프로젝트' }).click();
  const pidB = await idle(page);
  expect(pidB).not.toBe(pidA);

  // 다시 A로 전환
  await page.getByRole('combobox', { name: '프로젝트' }).selectOption(pidA);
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
  await page.getByRole('combobox', { name: '프로젝트' }).selectOption(pidB);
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
    page.once('dialog', (d) => d.accept(name));
    await page.getByRole('button', { name: '새 프로젝트' }).click();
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
  await page.getByRole('combobox', { name: '프로젝트' }).selectOption(id1);
  await idle(page);
  let blockR9 = true;
  cloud.hooks.push((req) => (blockR9 && isR9(req) ? 'drop-before' : undefined));
  await nudge(page);
  await expect(badge(page)).toHaveText('동기화하지 못했어요');

  // 로그아웃 → 미반영 경고 확인창 → [로그아웃] → 클라우드 프로젝트 숨김, 로컬만 보임
  await page.getByRole('button', { name: '계정: Kim' }).click();
  await page.getByRole('menuitem', { name: '로그아웃' }).click();
  const confirm = page.getByRole('dialog', { name: '로그아웃할까요?' });
  await expect(confirm).toContainText('클라우드에 아직 올라가지 않은 변경이 있어요.');
  await confirm.getByRole('button', { name: '로그아웃' }).click();
  await expect(page.getByRole('button', { name: '이 기기에만 저장 ▾' })).toBeVisible();
  await idle(page);

  const optsSignedOut = await page.getByRole('combobox', { name: '프로젝트' }).locator('option').allInnerTexts();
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
  await page.getByRole('combobox', { name: '프로젝트' }).selectOption(id1);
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
  await expect(badge(page)).toHaveText('동기화하지 못했어요');
  expect(await checkBeforeUnload()).toBe(true);
});
