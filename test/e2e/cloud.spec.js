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
  const isR7 = (l) => l.method === 'PUT' && l.path.endsWith('/document');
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
