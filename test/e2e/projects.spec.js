// F2-1: IndexedDB 프로젝트 저장소 · 프로젝트 생성/전환/삭제 · 자동 저장 새로고침 복구(W-01)
const { test, expect } = require('@playwright/test');
const {
  createProject,
  deleteProject,
  homeCard,
  openHome,
  openProjectMenu,
  projectTab,
  projectTabs,
  renameProject,
} = require('./support/project-ui');
const sample =
  '<style>*{box-sizing:border-box}body{margin:0;background:#abcdee;height:400px}button{position:absolute;left:30px;top:20px;width:120px;height:48px;background:#fafafa}p{position:absolute;top:100px;left:30px}</style><button>담기</button><p>설명</p>';
const input = (p) => p.locator('input[type=file]');
const hook = (p, name) => p.evaluate((n) => window.__DYH_TEST__[n](), name);
const scene = (p) => hook(p, 'getScene');
async function idle(p) {
  await p.waitForFunction(() => window.__DYH_TEST__);
  return hook(p, 'projectsIdle');
}
// 시각에 따라 바뀌는 값을 뺀 장면 비교용 요약
const shape = (s) => s && { source: s.source, nodes: s.nodes, removed: s.removed };
async function saved(p) {
  await expect.poll(() => hook(p, 'saveStatus')).toBe('saved');
  await expect(p.locator('.save-state')).toHaveText('저장됨');
}
async function upload(p, name = 'demo.html', html = sample) {
  await input(p).setInputFiles({ name, mimeType: 'text/html', buffer: Buffer.from(html) });
  await expect.poll(async () => (await scene(p))?.source.fileName).toBe(name);
}
test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('toolbar')).toBeVisible();
  await idle(page);
});

test('편집 내용 자동 저장 후 새로고침 복구', async ({ page }) => {
  await expect(projectTabs(page)).toHaveText(['기본 프로젝트']);
  await expect(projectTab(page, '기본 프로젝트')).toHaveAttribute('aria-selected', 'true');
  await upload(page);
  await page.locator('.layer').last().click();
  await page.keyboard.press('Shift+ArrowRight');
  await expect
    .poll(async () => (await scene(page)).nodes.map((n) => n.change.status))
    .toEqual(['modified', 'unchanged']);
  await saved(page);
  const before = shape(await scene(page));
  expect(before.nodes[0].bbox.x).toBeCloseTo(40, 0);

  await page.reload();
  const id = await idle(page);
  expect(shape(await scene(page))).toEqual(before);
  expect(await page.evaluate(() => localStorage.getItem('dyh:activeProjectId'))).toBe(id);
  // 복구는 실행 취소 기록 없이 시작하고, 편집하지 않은 리프는 원본으로 판정된다.
  await expect(page.getByRole('button', { name: '실행 취소' })).toBeDisabled();
  await expect(page.locator('.save-state')).toHaveText('저장됨');
});

test('프로젝트 생성·전환·이름·삭제', async ({ page }) => {
  const menu = await openProjectMenu(page);
  await expect(menu.getByRole('menuitem', { name: '프로젝트 삭제' })).toHaveAttribute('aria-disabled', 'true'); // 마지막 1개는 삭제할 수 없다.
  await page.keyboard.press('Escape');
  await upload(page);
  await saved(page);
  const first = shape(await scene(page));

  await createProject(page, '두번째');
  await idle(page);
  await expect(projectTab(page, '두번째')).toHaveAttribute('aria-selected', 'true');
  expect(await scene(page)).toBeNull();
  const menu2 = await openProjectMenu(page);
  await expect(menu2.getByRole('menuitem', { name: '프로젝트 삭제' })).not.toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');

  await projectTab(page, '기본 프로젝트').click();
  await idle(page);
  expect(shape(await scene(page))).toEqual(first);

  await renameProject(page, '메인 시안');
  await idle(page);
  await expect(projectTab(page, '메인 시안')).toHaveAttribute('aria-selected', 'true');

  await projectTab(page, '두번째').click();
  await idle(page);
  let question = '';
  page.once('dialog', (d) => {
    question = d.message();
    d.accept();
  });
  await deleteProject(page);
  // 확인창은 파츠 수를 센 뒤에 뜬다: 화면 결과를 먼저 기다린다.
  await expect(projectTabs(page)).toHaveText(['메인 시안']);
  await idle(page);
  expect(question).toContain('파츠 0개와 저장된 작업이 함께 삭제됩니다');
  const menu3 = await openProjectMenu(page);
  await expect(menu3.getByRole('menuitem', { name: '프로젝트 삭제' })).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');

  await page.reload();
  await idle(page);
  await expect(projectTabs(page)).toHaveText(['메인 시안']);
  expect(shape(await scene(page))).toEqual(first);
});

test('가져오는 중 프로젝트 전환은 가져오기를 취소한다', async ({ page }) => {
  // 가져오기 모듈 청크를 붙잡아 두면 전환이 반드시 가져오기 도중에 일어난다.
  let release;
  const gate = new Promise((r) => (release = r));
  await page.route(/\/assets\/read-[^/]+\.js$/, async (route) => {
    await gate;
    await route.continue();
  });
  await createProject(page, '두번째');
  await idle(page);
  await projectTab(page, '기본 프로젝트').click();
  await idle(page);

  const settled = await hook(page, 'importsSettled');
  await input(page).setInputFiles({ name: 'late.html', mimeType: 'text/html', buffer: Buffer.from(sample) });
  await expect(page.getByText('가져오는 중…')).toBeVisible();
  await projectTab(page, '두번째').click();
  await idle(page);
  release();
  await expect.poll(() => hook(page, 'importsSettled')).toBeGreaterThan(settled);
  expect(await scene(page)).toBeNull();
  await expect(page.getByText('HTML 파일을 끌어 놓거나 선택')).toBeVisible();
  await projectTab(page, '기본 프로젝트').click();
  await idle(page);
  expect(await scene(page)).toBeNull();
});

test('저장 공간 부족(QuotaExceededError) 시 저장 실패 표찰을 보여 주고 전환·생성으로 미저장 편집을 잃지 않는다(DEF-010)', async ({ page }) => {
  await createProject(page, '두번째');
  await idle(page);
  await projectTab(page, '기본 프로젝트').click();
  await idle(page);

  await upload(page);
  // F4-2: 자동 저장은 `frames` 스토어에 쓴다. 가져오기(문서 교체)는 성공시킨 뒤 자동 저장만 실패시킨다.
  await page.evaluate(() => {
    const origPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'frames') {
        const tx = this.transaction;
        Object.defineProperty(tx, 'error', {
          configurable: true,
          value: new DOMException('Quota exceeded', 'QuotaExceededError'),
        });
        tx.abort();
        return origPut.apply(this, args);
      }
      return origPut.apply(this, args);
    };
  });
  await page.locator('.layer').last().click();
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => hook(page, 'saveStatus')).toBe('error');
  await expect(page.locator('.save-state')).toHaveText('저장 실패');
  await expect(
    page.getByText('저장 공간이 부족해요. 쓰지 않는 파츠나 프로젝트를 지운 뒤 다시 시도해 주세요.')
  ).toBeVisible();

  // 선행 flush 실패 시 전환·새 프로젝트 생성을 중단해 현재 편집과 실패 상태를 지킨다(DEF-010).
  await projectTab(page, '두번째').click();
  await idle(page);
  await expect(projectTab(page, '기본 프로젝트')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.save-state')).toHaveText('저장 실패');
  expect((await scene(page)).nodes[0].bbox.x).toBeCloseTo(40, 0);

  await createProject(page, '세번째');
  await idle(page);
  await expect(page.getByRole('dialog', { name: '새 프로젝트' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(projectTabs(page)).toHaveText(['기본 프로젝트', '두번째']);
  expect((await scene(page)).nodes[0].bbox.x).toBeCloseTo(40, 0);
});

// ───────────────────────── F4-2: IndexedDB v2 · 프레임 저장 · 후보/상태 전환 (명세 S1~S4) ─────────────────────────
const DB = 'drawyourhtml_v1';
const QUOTA = '저장 공간이 부족해요. 쓰지 않는 파츠나 프로젝트를 지운 뒤 다시 시도해 주세요.';
const CONFLICT = '다른 탭에서 이 화면을 먼저 저장했어요. 새로고침하면 그 내용을 불러와요.';
const frameState = (p) => hook(p, 'frameState');
const setDelay = (p, ms) => p.evaluate((v) => window.__DYH_TEST__.saveDelay(v), ms);
const pixel = (p, x, y) => p.evaluate(([a, b]) => window.__DYH_TEST__.boardPixel(a, b), [x, y]);
const near = (got, want, tol = 6) => got && want.every((v, i) => Math.abs(got[i] - v) <= tol);
const tab = (p, id) => p.getByRole('tab', { name: new RegExp('^' + id + ' ·') });
const stateSelect = (p) => p.getByRole('combobox', { name: '상태' });
const button = (p) => p.locator('.layer', { hasText: '삭제' });
/** A(추천)·B·C 표준 문서. A의 modal은 default 위 반투명 오버레이(40% 검정) */
function specDoc({ bLabel = '목록형', duplicateRec = false } = {}) {
  const st = (id, label, body, extra = '') =>
    '<div data-dyh-state="' + id + '" data-dyh-state-label="' + label + '"' + extra + '>' + body + '</div>';
  const red =
    '<button style="position:absolute;left:20px;top:100px;width:100px;height:40px;margin:0;border:0;background:#ff0000">삭제</button>';
  const sec = (id, label, rec, states) =>
    '<section data-dyh-variant="' + id + '" data-dyh-label="' + label + '"' + (rec ? ' data-dyh-recommended' : '') + '>' + states + '</section>';
  return (
    '<!doctype html><html><head><style>body{margin:0;padding:48px;display:flex;flex-direction:column;gap:48px;background:#F2F2F0}' +
    '[data-dyh-state]{position:relative;width:390px;min-height:844px;overflow:hidden;background:#FFFFFF}' +
    '[data-dyh-kind="overlay"]{background:transparent}</style></head>' +
    '<body data-dyh-spec="1" data-dyh-width="390">' +
    sec('A', '카드형', true,
      st('default', '기본', red) +
      st('modal', '삭제 확인',
        '<div style="position:absolute;left:0;top:0;width:390px;height:844px;background:rgba(0,0,0,0.4)"></div>',
        ' data-dyh-kind="overlay" data-dyh-base="default"')) +
    sec('B', bLabel, duplicateRec,
      st('default', '기본', '<button style="position:absolute;left:200px;top:300px;width:80px;height:40px;margin:0">B</button>')) +
    sec('C', '타일형', false,
      st('default', '기본', '<button style="position:absolute;left:100px;top:500px;width:80px;height:40px;margin:0">C</button>')) +
    '</body></html>'
  );
}
async function uploadSpec(p, html = specDoc(), name = 'spec.html') {
  await input(p).setInputFiles({ name, mimeType: 'text/html', buffer: Buffer.from(html) });
}
async function openSpec(p) {
  await uploadSpec(p);
  await expect.poll(async () => (await frameState(p)).kind).toBe('spec');
  await idle(p);
}
/** 저장소 전체를 읽는다(무거운 그림 값은 요약). 앱 연결과 같은 버전으로 열고 바로 닫는다. */
function dump(p) {
  return p.evaluate(async (name) => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open(name);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const all = (store) =>
      new Promise((res, rej) => {
        if (!db.objectStoreNames.contains(store)) return res(null);
        const r = db.transaction(store).objectStore(store).getAll();
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
    const out = {
      version: db.version,
      projects: await all('projects'),
      workspaces: await all('workspaces'),
      frames: await all('frames'),
      parts: await all('parts'),
    };
    db.close();
    const leaves = (nodes) => nodes.map((n) => ({ id: n.id, x: n.bbox.x, y: n.bbox.y }));
    for (const f of out.frames || []) {
      f.board = f.board && { fileName: f.board.source.fileName };
      f.nodes = leaves(f.nodes);
    }
    for (const w of out.workspaces || [])
      if ('board' in w) {
        w.board = w.board && { fileName: w.board.source.fileName };
        w.nodes = leaves(w.nodes);
      }
    return out;
  }, DB);
}
const frameOf = (d, v, s) => d.frames.find((f) => f.variantId === v && f.stateId === s);

test('S1 실제 v1 DB를 v4로 한 번만 이관하고, 이관 중단 시 v1 원본을 보존한 채 다음 열기에서 재시도한다', async ({ page }) => {
  // v1 레코드에 넣을 실제 직렬화 보드: 지금 앱에서 가져와 수정·저장한 프레임을 쓴다.
  await upload(page);
  await page.locator('.layer').last().click();
  await page.keyboard.press('Shift+ArrowRight');
  await saved(page);
  const record = await page.evaluate(
    (name) =>
      new Promise((res, rej) => {
        const r = indexedDB.open(name);
        r.onsuccess = () => {
          const q = r.result.transaction('frames').objectStore('frames').getAll();
          q.onsuccess = () => {
            r.result.close();
            res(q.result[0]);
          };
        };
        r.onerror = () => rej(r.error);
      }),
    DB
  );
  expect(record.nodes[0].bbox.x).toBeCloseTo(40, 0);
  // 앱 연결은 versionchange로 닫힌다. 그 뒤 v1 스키마와 레거시 레코드를 만든다(groups 필드 없음).
  await page.evaluate(
    async ([name, board, nodes]) => {
      await new Promise((res, rej) => {
        const r = indexedDB.deleteDatabase(name);
        r.onsuccess = res;
        r.onerror = () => rej(r.error);
      });
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open(name, 1);
        r.onupgradeneeded = () => {
          const d = r.result;
          d.createObjectStore('projects', { keyPath: 'id' }).createIndex('updatedAt', 'updatedAt');
          const parts = d.createObjectStore('parts', { keyPath: 'id' });
          parts.createIndex('projectId', 'projectId', { unique: false });
          parts.createIndex('updatedAt', 'updatedAt');
          d.createObjectStore('workspaces', { keyPath: 'projectId' });
        };
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const tx = db.transaction(['projects', 'parts', 'workspaces'], 'readwrite');
      const projects = tx.objectStore('projects');
      projects.put({ id: 'p1', name: '레거시', createdAt: 1000, updatedAt: 2000 });
      projects.put({ id: 'p2', name: '빈 보드', createdAt: 1001, updatedAt: 1500 });
      projects.put({ id: 'p3', name: '작업 없음', createdAt: 1002, updatedAt: 1200 });
      tx.objectStore('workspaces').put({ projectId: 'p1', board, nodes, updatedAt: 2000 });
      tx.objectStore('workspaces').put({ projectId: 'p2', board: null, nodes: [], updatedAt: 1500 });
      tx.objectStore('parts').put({
        id: 'part1', projectId: 'p1', name: '파츠', sourceKind: 'selection', thumbnailDataUrl: '',
        width: 10, height: 10, nodes: [], createdAt: 1, updatedAt: 1,
      });
      await new Promise((res) => (tx.oncomplete = res));
      db.close();
      localStorage.setItem('dyh:activeProjectId', 'p1');
      sessionStorage.setItem('dyh-break-upgrade', '1');
    },
    [DB, record.board, record.nodes]
  );
  // 이관 중단 변형: 업그레이드 트랜잭션 안의 frames 쓰기를 한 번 실패시킨다(다음 탐색에서는 풀림).
  await page.addInitScript(() => {
    if (sessionStorage.getItem('dyh-break-upgrade') !== '1') return;
    sessionStorage.removeItem('dyh-break-upgrade');
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'frames' && this.transaction.mode === 'versionchange')
        throw new DOMException('이관 중단 시험', 'AbortError');
      return put.apply(this, args);
    };
  });
  await page.reload();
  await idle(page);
  await expect(page.getByText(/자동 저장 없이 편집해요/)).toBeVisible();
  let d = await dump(page);
  expect(d.version).toBe(1);
  expect(d.frames).toBeNull();
  expect(d.workspaces.find((w) => w.projectId === 'p1')).toEqual({
    projectId: 'p1', board: { fileName: 'demo.html' }, nodes: record.nodes.map((n) => ({ id: n.id, x: n.bbox.x, y: n.bbox.y })), updatedAt: 2000,
  });

  // 재시도: 다음 열기에서 v2로 이관한다.
  await page.reload();
  const id = await idle(page);
  expect(id).toBe('p1');
  expect((await scene(page)).nodes[0].bbox.x).toBeCloseTo(40, 0);
  expect(await frameState(page)).toMatchObject({
    kind: 'single', documentId: 'legacy', active: { variantId: 'single', stateId: 'default' }, revision: 0,
  });
  await expect(page.locator('.frames')).toHaveCount(0); // 일반 HTML은 전환 줄 없음
  d = await dump(page);
  expect(d.version).toBe(4); // F8-2: v1 프레임 이관과 파일 목록 등록을 같은 업그레이드에서 수행한다.
  expect(d.projects.map((x) => [x.id, x.updatedAt])).toEqual([['p1', 2000], ['p2', 1500], ['p3', 1200]]);
  expect(d.parts.map((x) => x.id)).toEqual(['part1']);
  expect(d.workspaces).toEqual([
    { projectId: 'p1', documentId: 'legacy', kind: 'single', specVersion: null, variants: [], activeFrame: { variantId: 'single', stateId: 'default' }, updatedAt: 2000 },
    { projectId: 'p2', documentId: 'legacy', kind: 'single', specVersion: null, variants: [], activeFrame: { variantId: 'single', stateId: 'default' }, updatedAt: 1500 },
  ]);
  expect(d.frames).toHaveLength(2);
  expect(frameOf(d, 'single', 'default')).toBeTruthy();
  const p1 = d.frames.find((f) => f.projectId === 'p1'),
    p2 = d.frames.find((f) => f.projectId === 'p2');
  expect(p1).toMatchObject({ documentId: 'legacy', label: '', kind: 'screen', baseStateId: null, actions: [], groups: [], revision: 0, updatedAt: 2000, board: { fileName: 'demo.html' } });
  expect(p1.nodes[0].x).toBeCloseTo(40, 0);
  expect(p2).toMatchObject({ board: null, nodes: [], groups: [], revision: 0, updatedAt: 1500 });

  // v4 재열기는 이관을 반복하지 않는다(같은 레코드 그대로).
  await page.reload();
  await idle(page);
  expect(await dump(page)).toEqual(d);
  await openHome(page);
  await homeCard(page, '빈 보드').locator('.home-open').click();
  await idle(page);
  expect(await scene(page)).toBeNull();
  await openHome(page);
  await homeCard(page, '작업 없음').locator('.home-open').click();
  await idle(page);
  expect(await scene(page)).toBeNull();
  expect(await frameState(page)).toMatchObject({ kind: null, active: null });
});

test('S2 후보·상태별 편집과 이력을 분리하고, 오버레이는 재진입 때 수정된 base 위에 합성하며, 새로고침은 저장분·활성 키를 복구한다', async ({ page }) => {
  await openSpec(page);
  await setDelay(page, 60000); // 디바운스 전에 전환: 저장은 전환의 flush로만 일어난다.
  expect(await frameState(page)).toMatchObject({ kind: 'spec', active: { variantId: 'A', stateId: 'default' }, revision: 0 });
  await expect(page.locator('.layers, .candidates').getByRole('tab')).toHaveCount(5); // 좌측 패널 탭 2 + 후보 3
  await expect(tab(page, 'A')).toHaveAttribute('aria-selected', 'true');
  await expect(stateSelect(page).locator('option')).toHaveText(['기본', '삭제 확인']);

  await button(page).click();
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(async () => (await scene(page)).nodes[0].bbox.x).toBeCloseTo(30, 0);
  expect(await hook(page, 'saveStatus')).toBe('pending');
  await tab(page, 'B').click();
  await idle(page);
  expect((await frameState(page)).active).toEqual({ variantId: 'B', stateId: 'default' });
  await expect(tab(page, 'B')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel', { name: /^B ·/ })).toBeVisible();
  expect((await scene(page)).nodes.map((n) => n.name)).toEqual(['button · B']);
  await expect(page.getByRole('button', { name: '실행 취소' })).toBeDisabled();
  await page.locator('.layer', { hasText: 'B' }).click();
  await page.keyboard.press('Shift+ArrowDown');

  await tab(page, 'A').click();
  await idle(page);
  expect((await scene(page)).nodes[0].bbox.x).toBeCloseTo(30, 0);
  // A의 이력만 돌아온다(B 편집은 섞이지 않음).
  await page.getByRole('button', { name: '실행 취소' }).click();
  expect((await scene(page)).nodes[0].bbox.x).toBeCloseTo(20, 0);
  await expect(page.getByRole('button', { name: '실행 취소' })).toBeDisabled();
  await page.getByRole('button', { name: '다시 실행' }).click();
  expect((await scene(page)).nodes[0].bbox.x).toBeCloseTo(30, 0);

  // 오버레이: 참조 화면의 현재 수정본(30~130) 위에 합성. 125는 빨강×0.6, 135는 흰색×0.6
  await stateSelect(page).selectOption('modal');
  await idle(page);
  expect((await frameState(page)).active).toEqual({ variantId: 'A', stateId: 'modal' });
  expect(near(await pixel(page, 125, 120), [153, 0, 0, 255])).toBe(true);
  expect(near(await pixel(page, 135, 120), [153, 153, 153, 255])).toBe(true);
  await stateSelect(page).selectOption('default');
  await idle(page);
  await button(page).click();
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await stateSelect(page).selectOption('modal');
  await idle(page);
  expect(near(await pixel(page, 135, 120), [153, 0, 0, 255])).toBe(true);

  // 활성 키 저장은 리비전·프로젝트 updatedAt을 바꾸지 않는다(R10).
  let d = await dump(page);
  const before = { project: d.projects[0].updatedAt, revisions: d.frames.map((f) => f.revision) };
  expect(frameOf(d, 'A', 'default').nodes[0].x).toBeCloseTo(50, 0);
  expect(frameOf(d, 'B', 'default').nodes[0].y).toBeCloseTo(310, 0);
  expect(frameOf(d, 'A', 'modal').revision).toBe(0);
  await tab(page, 'C').click();
  await idle(page);
  await tab(page, 'A').click();
  await idle(page);
  d = await dump(page);
  expect({ project: d.projects[0].updatedAt, revisions: d.frames.map((f) => f.revision) }).toEqual(before);
  expect(d.workspaces[0].activeFrame).toEqual({ variantId: 'A', stateId: 'default' });

  await stateSelect(page).selectOption('modal');
  await idle(page);
  await page.reload();
  await idle(page);
  expect((await frameState(page)).active).toEqual({ variantId: 'A', stateId: 'modal' });
  await expect(stateSelect(page)).toHaveValue('modal');
  expect(near(await pixel(page, 135, 120), [153, 0, 0, 255])).toBe(true);
  await expect(page.getByRole('button', { name: '실행 취소' })).toBeDisabled();
  await stateSelect(page).selectOption('default');
  await idle(page);
  expect((await scene(page)).nodes[0].bbox.x).toBeCloseTo(50, 0);
  await tab(page, 'B').click();
  await idle(page);
  expect((await scene(page)).nodes[0].bbox.y).toBeCloseTo(310, 0);
});

test('S2 현재 후보 재선택(클릭·Home)은 무동작이라 비기본 상태(A/modal)를 유지한다 (PR #13 P2)', async ({ page }) => {
  await openSpec(page);
  await stateSelect(page).selectOption('modal');
  await idle(page);
  expect((await frameState(page)).active).toEqual({ variantId: 'A', stateId: 'modal' });

  await tab(page, 'A').click(); // 현재 후보 탭 클릭
  await idle(page);
  expect((await frameState(page)).active).toEqual({ variantId: 'A', stateId: 'modal' });
  await expect(stateSelect(page)).toHaveValue('modal');

  await tab(page, 'A').focus();
  await page.keyboard.press('Home'); // A가 첫 후보 → 같은 후보
  await idle(page);
  expect((await frameState(page)).active).toEqual({ variantId: 'A', stateId: 'modal' });
  await expect(stateSelect(page)).toHaveValue('modal');

  // 다른 후보로 가면 여전히 그 후보의 default를 연다(기존 동작 유지).
  await tab(page, 'B').click();
  await idle(page);
  expect((await frameState(page)).active).toEqual({ variantId: 'B', stateId: 'default' });
});

test('DEF-018 활성 키 저장 중단 시 후보 전환과 미리보기 편집 복귀를 확정하지 않는다', async ({ page }) => {
  await openSpec(page);
  const abortNextActiveWrite = () => page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      if (this.name === 'workspaces' && args[0].activeFrame.variantId === 'B') {
        IDBObjectStore.prototype.put = put;
        this.transaction.abort();
      }
      return request;
    };
  });
  const active = async () => (await frameState(page)).active.variantId;
  const persisted = async () => (await dump(page)).workspaces[0].activeFrame.variantId;
  const error = page.getByText('저장소 오류: 트랜잭션 중단', { exact: false });
  const views = page.getByRole('group', { name: '보기 도구' });

  await abortNextActiveWrite();
  await tab(page, 'B').click();
  await idle(page);
  expect(await active()).toBe('A');
  expect(await persisted()).toBe('A');
  await expect(tab(page, 'A')).toHaveAttribute('aria-selected', 'true');
  await expect(error).toBeVisible();
  await page.getByRole('button', { name: '닫기', exact: true }).click();

  await views.getByRole('button', { name: '미리보기' }).click();
  await tab(page, 'B').click();
  await idle(page);
  expect(await active()).toBe('B');
  expect(await persisted()).toBe('A');

  await abortNextActiveWrite();
  await views.getByRole('button', { name: '편집', exact: true }).click();
  await idle(page);
  await expect(views.getByRole('button', { name: '미리보기' })).toHaveAttribute('aria-pressed', 'true');
  expect(await active()).toBe('B');
  expect(await persisted()).toBe('A');
  await expect(error).toBeVisible();

  await views.getByRole('button', { name: '편집', exact: true }).click();
  await expect(views.getByRole('button', { name: '편집', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await persisted()).toBe('B');
  await page.reload();
  await idle(page);
  expect(await active()).toBe('B');
});

test('S3 전환 전 저장이 실패하면 지금 프레임·수정분을 유지하고, 다시 시도는 저장만 하고 자동으로 옮기지 않는다', async ({ page }) => {
  await openSpec(page);
  await setDelay(page, 60000);
  await button(page).click();
  await page.keyboard.press('Shift+ArrowRight');
  await hook(page, 'holdSave');
  await tab(page, 'B').click();
  await expect(page.locator('.frame-status')).toHaveText('저장 중…');
  await expect(tab(page, 'B')).toHaveAttribute('aria-disabled', 'true');
  await expect.poll(() => hook(page, 'heldSave')).toBe(1);
  // 잠긴 동안 키 편집·중복 전환은 무시된다.
  await page.keyboard.press('Shift+ArrowRight');
  expect(await page.evaluate(() => window.__DYH_TEST__.frameState().switching)).toMatchObject({ phase: 'saving' });
  await page.evaluate(() => window.__DYH_TEST__.releaseSave(true));
  await idle(page);
  expect(await frameState(page)).toMatchObject({ active: { variantId: 'A', stateId: 'default' }, status: 'error', switching: null });
  await expect(tab(page, 'A')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('저장하지 못했어요')).toBeVisible();
  expect((await scene(page)).nodes[0].bbox.x).toBeCloseTo(30, 0);
  await expect(page.getByRole('button', { name: '실행 취소' })).toBeEnabled();

  await page.getByRole('button', { name: '다시 시도' }).click();
  await saved(page);
  expect((await frameState(page)).active).toEqual({ variantId: 'A', stateId: 'default' });
  expect(frameOf(await dump(page), 'A', 'default')).toMatchObject({ revision: 1 });
  await expect(page.getByText('저장하지 못했어요')).toHaveCount(0);

  // 저장 중 추가 편집: 완료 뒤 상태는 pending이고 다음 flush가 최신 값을 쓴다(리비전 2).
  await hook(page, 'holdSave');
  await page.keyboard.press('Shift+ArrowRight');
  const flushing = page.evaluate(() => window.__DYH_TEST__.projectsIdle());
  await tab(page, 'C').click();
  await expect.poll(() => hook(page, 'heldSave')).toBe(1);
  await page.evaluate(() => window.__DYH_TEST__.releaseSave());
  await flushing;
  await idle(page);
  expect((await frameState(page)).active).toEqual({ variantId: 'C', stateId: 'default' });
  expect(frameOf(await dump(page), 'A', 'default')).toMatchObject({ revision: 2, nodes: [{ x: 40 }] });
});

test('S4 같은 리비전의 다른 탭 저장은 충돌로 거절되고 수정분·내보내기는 남는다', async ({ page, context }) => {
  await openSpec(page);
  const other = await context.newPage();
  await other.goto('/');
  await idle(other);
  expect((await frameState(other)).documentId).toBe((await frameState(page)).documentId);
  for (const p of [page, other]) await setDelay(p, 60000);
  await button(page).click();
  await page.keyboard.press('Shift+ArrowRight');
  await tab(page, 'B').click();
  await idle(page);
  expect(frameOf(await dump(page), 'A', 'default').revision).toBe(1);

  await button(other).click();
  await other.keyboard.press('Shift+ArrowDown');
  await tab(other, 'B').click();
  await idle(other);
  expect(await frameState(other)).toMatchObject({ status: 'conflict', active: { variantId: 'A', stateId: 'default' } });
  await expect(other.getByText(CONFLICT)).toBeVisible();
  await expect(other.locator('.save-state')).toHaveText('저장 충돌');
  await expect(other.getByRole('button', { name: '다시 시도' })).toHaveCount(0);
  await expect(other.getByRole('button', { name: '내보내기' })).toBeEnabled();
  expect((await scene(other)).nodes[0].bbox.y).toBeCloseTo(110, 0);
  // 상대 탭 저장분은 덮어쓰이지 않았다.
  expect(frameOf(await dump(page), 'A', 'default')).toMatchObject({ revision: 1, nodes: [{ x: 30, y: 100 }] });
  await other.close();
});

test('S4 디바운스 대기 중 문서 교체가 실패하면 기존 프레임을 보존하고 보류분을 다시 저장한다 · 손상·취소 입력은 문서를 바꾸지 않는다', async ({ page }) => {
  page.on('dialog', (d) => d.accept());
  await upload(page);
  await saved(page);
  const first = await frameState(page);
  await setDelay(page, 1500);
  await page.locator('.layer').last().click();
  await page.keyboard.press('Shift+ArrowRight');
  expect(await hook(page, 'saveStatus')).toBe('pending');
  // 교체 트랜잭션(작업 공간 메타 쓰기)을 용량 초과로 실패시킨다.
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    window.__restorePut = () => (IDBObjectStore.prototype.put = put);
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'workspaces') {
        const tx = this.transaction;
        Object.defineProperty(tx, 'error', { configurable: true, value: new DOMException('Quota exceeded', 'QuotaExceededError') });
        tx.abort();
      }
      return put.apply(this, args);
    };
  });
  const settled = await hook(page, 'importsSettled');
  await uploadSpec(page);
  await expect.poll(() => hook(page, 'importsSettled')).toBeGreaterThan(settled);
  await expect(page.getByText(QUOTA)).toBeVisible();
  expect(await frameState(page)).toMatchObject({ kind: 'single', documentId: first.documentId });
  expect((await scene(page)).source.fileName).toBe('demo.html');
  await page.evaluate(() => window.__restorePut());
  await saved(page);
  let d = await dump(page);
  expect(d.frames).toHaveLength(1);
  expect(d.frames[0]).toMatchObject({ documentId: first.documentId, revision: 1, nodes: [{}, {}] });
  expect(d.frames[0].nodes[0].x).toBeCloseTo(40, 0); // 레이어 목록 맨 아래 행 = 첫 리프(버튼)

  // 손상된 v1(추천 2개)은 가져오기 오류이며 문서를 바꾸지 않는다.
  await uploadSpec(page, specDoc({ duplicateRec: true }), 'bad.html');
  await expect(page.getByText(/가져오기에 실패했어요/)).toBeVisible();
  // 가져오기 취소: 프레임 촬영을 붙잡은 동안 취소한다.
  await hook(page, 'holdDocument');
  await uploadSpec(page);
  await expect.poll(() => hook(page, 'heldDocument')).toBe(1);
  await page.getByRole('button', { name: '가져오기 취소' }).click();
  await page.evaluate(() => window.__DYH_TEST__.releaseDocument());
  await idle(page);
  expect(await frameState(page)).toMatchObject({ kind: 'single', documentId: first.documentId });
  d = await dump(page);
  expect(d.frames.map((f) => f.documentId)).toEqual([first.documentId]);

  // 정상 교체: 새 문서 프레임 전체 + 메타, 이전 문서 프레임 삭제.
  await uploadSpec(page);
  await expect.poll(async () => (await frameState(page)).kind).toBe('spec');
  d = await dump(page);
  expect(d.frames.map((f) => f.variantId + '/' + f.stateId).sort()).toEqual(['A/default', 'A/modal', 'B/default', 'C/default']);
  expect(new Set(d.frames.map((f) => f.documentId))).toEqual(new Set([d.workspaces[0].documentId]));
  expect(d.workspaces[0]).toMatchObject({
    kind: 'spec', specVersion: 1, activeFrame: { variantId: 'A', stateId: 'default' },
    variants: [
      { id: 'A', label: '카드형', recommended: true, stateIds: ['default', 'modal'], stateLabels: ['기본', '삭제 확인'] },
      { id: 'B', label: '목록형', recommended: false, stateIds: ['default'], stateLabels: ['기본'] },
      { id: 'C', label: '타일형', recommended: false, stateIds: ['default'], stateLabels: ['기본'] },
    ],
  });
  expect(frameOf(d, 'A', 'modal')).toMatchObject({ kind: 'overlay', baseStateId: 'default', label: '삭제 확인' });
});

test('S4 저장 중 프로젝트를 지우면 늦은 저장이 레코드를 되살리지 않는다', async ({ page }) => {
  await createProject(page, '두번째');
  await idle(page);
  await openSpec(page);
  const doomed = await idle(page);
  await setDelay(page, 0);
  await hook(page, 'holdSave');
  await button(page).click();
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => hook(page, 'heldSave')).toBe(1);
  page.once('dialog', (d) => d.accept());
  await deleteProject(page);
  await page.evaluate(() => window.__DYH_TEST__.releaseSave());
  await expect(projectTabs(page)).toHaveText(['기본 프로젝트']);
  await expect.poll(() => hook(page, 'savesSettled')).toBeGreaterThan(0);
  await idle(page);
  const d = await dump(page);
  expect(d.projects.map((x) => x.id)).not.toContain(doomed);
  expect(d.frames.filter((f) => f.projectId === doomed)).toEqual([]);
  expect(d.workspaces.filter((w) => w.projectId === doomed)).toEqual([]);
});

test('F8-2 v3 파일과 대기 작업을 보존하고 파일 추가·저장 실패·전환·취소·재시작을 격리한다', async ({ page }) => {
  await openSpec(page);
  await page.getByRole('combobox', { name: '상태' }).selectOption('modal');
  await expect.poll(async () => (await frameState(page)).active.stateId).toBe('modal');
  const projectId = await idle(page);
  const original = await frameState(page);
  const owner = 'other-account';
  const shadowId = 'hidden-project';
  const v3 = await page.evaluate(async ({ name, projectId, shadowId, owner }) => {
    const wait = (req) => new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const current = await wait(indexedDB.open(name));
    const legacyStores = ['projects', 'workspaces', 'frames', 'parts', 'links', 'sync'];
    const read = current.transaction(legacyStores);
    const rows = Object.fromEntries(await Promise.all(legacyStores.map(async (name) =>
      [name, await wait(read.objectStore(name).getAll())])));
    current.close();
    delete rows.projects[0].activeDocumentId;
    rows.projects.push({ ...rows.projects[0], id: shadowId, name: '숨긴 프로젝트' });
    rows.workspaces.push({ ...rows.workspaces[0], projectId: shadowId });
    rows.frames.push(...rows.frames.map((frame) => ({ ...frame, projectId: shadowId })));
    const meta = rows.workspaces[0];
    rows.links.push({
      projectId: shadowId, userId: owner, hiddenAt: Date.now(), serverDocumentId: meta.documentId,
      role: 'owner', pendingDocument: null, blocked: null,
    });
    rows.sync.push({
      projectId: shadowId, documentId: meta.documentId, variantId: 'A', stateId: 'modal',
      serverRevision: 3, syncedLocalRevision: 0, blocked: null,
      pending: { saveId: 'retained-operation', baseRevision: 3, localRevision: 1, body: '{}' },
    });
    rows.parts.push({ id: 'old-part', projectId, name: '이관 파츠', nodes: [] });
    await wait(indexedDB.deleteDatabase(name));
    const open = indexedDB.open(name, 3);
    open.onupgradeneeded = () => {
      const db = open.result;
      db.createObjectStore('projects', { keyPath: 'id' }).createIndex('updatedAt', 'updatedAt');
      db.createObjectStore('workspaces', { keyPath: 'projectId' });
      const parts = db.createObjectStore('parts', { keyPath: 'id' });
      parts.createIndex('projectId', 'projectId');
      parts.createIndex('updatedAt', 'updatedAt');
      db.createObjectStore('links', { keyPath: 'projectId' }).createIndex('userId', 'userId');
      for (const store of ['frames', 'sync']) {
        db.createObjectStore(store, { keyPath: ['projectId', 'documentId', 'variantId', 'stateId'] })
          .createIndex('projectId', 'projectId');
      }
      for (const store of legacyStores)
        for (const row of rows[store]) open.transaction.objectStore(store).put(row);
    };
    (await wait(open)).close();
    return Object.fromEntries(Object.entries(rows).filter(([store]) => store !== 'projects'));
  }, { name: DB, projectId, owner, shadowId });

  await page.goto('/?deviceFiles=1');
  await idle(page);
  expect(await frameState(page)).toMatchObject({ documentId: original.documentId, active: original.active });
  const migrated = await page.evaluate(async ({ name, stores }) => {
    const wait = (request) => new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const db = await wait(indexedDB.open(name));
    const tx = db.transaction(stores);
    const result = Object.fromEntries(await Promise.all(stores.map(async (store) =>
      [store, await wait(tx.objectStore(store).getAll())])));
    db.close();
    return { version: db.version, ...result };
  }, { name: DB, stores: ['projects', 'documents', ...Object.keys(v3)] });
  expect(migrated.version).toBe(4);
  for (const [store, rows] of Object.entries(v3)) {
    expect(migrated[store]).toHaveLength(rows.length);
    expect(migrated[store]).toEqual(expect.arrayContaining(rows));
  }
  expect(migrated.documents).toHaveLength(2);
  expect(migrated.projects).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: projectId, activeDocumentId: original.documentId }),
    expect.objectContaining({ id: shadowId, activeDocumentId: original.documentId }),
  ]));

  const trigger = page.getByRole('button', { name: /^시안 파일 목록/ });
  const files = page.getByRole('navigation', { name: '시안 파일' });
  const first = files.getByRole('button', { name: /기본 프로젝트/ });
  const second = files.getByRole('button', { name: /두번째.html/ });
  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(first).toHaveAttribute('aria-current', 'true');
  await expect(files.getByText('숨긴 프로젝트')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();

  await upload(page, '두번째.html');
  const added = (await frameState(page)).documentId;
  expect(added).not.toBe(original.documentId);
  await setDelay(page, 60000);
  await page.locator('.layer').last().click();
  await page.keyboard.press('Shift+ArrowRight');
  const edited = shape(await scene(page));
  expect(edited.nodes[0].bbox.x).toBeCloseTo(40, 0);
  await hook(page, 'holdSave');
  await trigger.click();
  await first.click();
  await expect.poll(() => hook(page, 'heldSave')).toBe(1);
  expect((await frameState(page)).documentId).toBe(added);
  await page.evaluate(() => window.__DYH_TEST__.releaseSave(true));
  await expect(files.getByRole('alert')).toBeVisible();
  await expect(second).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('button', { name: '실행 취소' })).toBeEnabled();
  expect(shape(await scene(page))).toEqual(edited);
  expect((await dump(page)).frames.find((frame) => frame.documentId === added).revision).toBe(0);

  await first.click();
  await expect(trigger).toBeFocused();
  await expect.poll(() => frameState(page)).toMatchObject({
    documentId: original.documentId, active: original.active, revision: original.revision,
  });
  await trigger.click();
  await second.click();
  await expect.poll(async () => shape(await scene(page))).toEqual(edited);
  await expect(page.getByRole('button', { name: '실행 취소' })).toBeEnabled();

  await hook(page, 'holdDocument');
  const settled = await hook(page, 'importsSettled');
  await uploadSpec(page, specDoc(), '취소할 시안.html');
  await expect.poll(() => hook(page, 'heldDocument')).toBe(1);
  await page.getByRole('button', { name: '가져오기 취소' }).click();
  await hook(page, 'releaseDocument');
  await expect.poll(() => hook(page, 'importsSettled')).toBeGreaterThan(settled);
  // 문서 행을 예약한 뒤, 트랜잭션이 끝나기 전에 실제 취소 버튼을 누른다.
  await page.evaluate(() => {
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (row) {
      const request = add.call(this, row);
      if (this.name === 'documents' && row.title === '커밋 전 취소.html') {
        IDBObjectStore.prototype.add = add;
        queueMicrotask(() => {
          document.querySelector('.empty button').click();
          sessionStorage.setItem('dyh-cancel-insert', 'yes');
        });
      }
      return request;
    };
  });
  const beforeInsert = await hook(page, 'importsSettled');
  await uploadSpec(page, specDoc(), '커밋 전 취소.html');
  await expect.poll(() => hook(page, 'importsSettled')).toBeGreaterThan(beforeInsert);
  expect(await page.evaluate(() => sessionStorage.getItem('dyh-cancel-insert'))).toBe('yes');
  await page.reload();
  await idle(page);
  expect(shape(await scene(page))).toEqual(edited);
  await trigger.click();
  await expect(second).toHaveAttribute('aria-current', 'true');
  await expect(files.getByRole('button')).toHaveCount(3); // 파일 두 건과 가져오기
  await expect(files.getByText('취소할 시안.html')).toHaveCount(0);
  const final = await dump(page);
  expect(new Set(final.frames.filter((f) => f.projectId === projectId).map((f) => f.documentId)))
    .toEqual(new Set([original.documentId, added]));

  // 다른 탭이 프로젝트의 활성 파일을 A로 바꿔도 늦은 B 저장은 B에만 커밋된다.
  const other = await page.context().newPage();
  await other.goto('/?deviceFiles=1');
  await idle(other);
  await setDelay(page, 0);
  await hook(page, 'holdSave');
  await page.locator('.layer').last().click();
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => hook(page, 'heldSave')).toBe(1);
  await other.getByRole('button', { name: /^시안 파일 목록/ }).click();
  await other.getByRole('navigation', { name: '시안 파일' }).getByRole('button', { name: /기본 프로젝트/ }).click();
  await expect.poll(() => frameState(other)).toMatchObject({ documentId: original.documentId, revision: original.revision });
  await hook(page, 'releaseSave');
  await saved(page);
  const writes = (await dump(page)).frames;
  expect(writes.find((f) => f.projectId === projectId && f.documentId === added).revision).toBe(2);
  expect(writes.filter((f) => f.projectId === projectId && f.documentId === original.documentId))
    .toEqual(final.frames.filter((f) => f.projectId === projectId && f.documentId === original.documentId));
  await page.reload();
  await idle(page);
  expect((await frameState(page)).documentId).toBe(original.documentId);
});
