// F2-3: 좌측 파츠 카드 드래그 앤 드롭 → 캔버스 배치(origin: 'library')·실행 취소·scene/v1·파일 드롭 공존
const { test, expect } = require('@playwright/test');
const { createProject } = require('./support/project-ui');

const sample =
  '<style>*{box-sizing:border-box}body{margin:0;background:#abcdee;height:400px}button{position:absolute;left:30px;top:20px;width:120px;height:48px;background:#fafafa}p{position:absolute;top:100px;left:30px}</style><button>담기</button><p>설명</p>';
const cta =
  '<style>body{margin:0}button{position:absolute;left:50px;top:30px;width:100px;height:40px;background:#fb5102;color:#111;border:0}</style><button>CTA</button>';
const hook = (p, name) => p.evaluate((n) => window.__DYH_TEST__[n](), name);
const scene = (p) => hook(p, 'getScene');
const partsTab = (p) => p.getByRole('tab', { name: /^파츠/ });
const card = (p) => p.getByRole('list', { name: '파츠 목록' }).getByRole('listitem').first();
const upper = (p) => p.locator('.stage .upper-canvas');

/** 파일을 끌어 놓는 것과 같은 drop 이벤트(파츠 MIME 없음) */
async function dropFile(p, name, body) {
  const transfer = await p.evaluateHandle(
    ([n, b]) => {
      const t = new DataTransfer();
      t.items.add(new File([b], n, { type: 'text/html' }));
      return t;
    },
    [name, body]
  );
  await p.locator('.stage').dispatchEvent('drop', { dataTransfer: transfer });
}
/** 실제 HTML5 드래그(dragstart에서 application/x-dyh-part를 싣는다)로 캔버스의 (x, y)에 놓는다. */
async function dragPart(p, target, position) {
  const before = await hook(p, 'dropsSettled');
  await card(p).dragTo(target, position && { targetPosition: position });
  await expect.poll(() => hook(p, 'dropsSettled')).toBeGreaterThan(before);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('toolbar')).toBeVisible();
  await page.waitForFunction(() => window.__DYH_TEST__);
  await hook(page, 'projectsIdle');
  await partsTab(page).click();
  const before = await hook(page, 'partsSettled');
  await page.getByLabel('HTML 파츠 파일').setInputFiles({
    name: 'CTA.html',
    mimeType: 'text/html',
    buffer: Buffer.from(cta),
  });
  await expect.poll(() => hook(page, 'partsSettled')).toBeGreaterThan(before);
  await expect(card(page)).toBeVisible();
});

test('파츠 드롭: 드롭 지점 배치·library/added·실행 취소/다시 실행·새로고침 유지', async ({ page }) => {
  // 보드가 없으면 놓지 않고 고칠 방법을 알린다.
  await dragPart(page, page.locator('.stage'));
  await expect(page.getByRole('alert')).toContainText('파츠를 놓으려면 먼저 HTML 파일을 가져와 주세요.');
  await page.getByRole('alert').getByRole('button', { name: '닫기' }).click();

  // 파일 드롭은 그대로 가져오기다(파츠 드롭과 공존).
  await dropFile(page, 'demo.html', sample);
  await expect.poll(async () => (await scene(page))?.source.fileName).toBe('demo.html');
  const base = await scene(page);
  expect(base.nodes).toHaveLength(2);

  // 캔버스 안쪽 (300, 120)에 놓는다. 기대 좌표는 화면 맞춤 변환 [z,0,0,z,16,16]으로 따로 계산한다.
  const target = { x: 300, y: 120 };
  await dragPart(page, upper(page), target);
  const box = await upper(page).boundingBox();
  const z = (box.width - 32) / base.artboard.width;
  const at = { x: (target.x - 16) / z, y: (target.y - 16) / z };
  const placed = await scene(page);
  expect(placed.nodes).toHaveLength(3);
  const added = placed.nodes[2];
  expect(added).toMatchObject({
    kind: 'button',
    origin: 'library',
    source: null,
    z: 2,
    change: { status: 'added' },
  });
  expect(added.id).not.toBe('n1');
  expect(added.bbox.w).toBe(100);
  expect(added.bbox.h).toBe(40);
  // 묶음 가운데가 드롭 지점(정수 반올림 ±1 css px)
  expect(Math.abs(added.bbox.x + 50 - at.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(added.bbox.y + 20 - at.y)).toBeLessThanOrEqual(1);
  expect(placed.nodes.slice(0, 2).map((n) => n.change.status)).toEqual(['unchanged', 'unchanged']);
  expect(placed.removed).toEqual([]);
  // 놓은 요소가 선택된다.
  await expect(page.getByRole('button', { name: '실행 취소' })).toBeEnabled();

  // 같은 파츠를 또 놓으면 새 id로 하나 더 생긴다.
  await dragPart(page, upper(page), { x: 360, y: 200 });
  const twice = await scene(page);
  expect(twice.nodes).toHaveLength(4);
  expect(new Set(twice.nodes.map((n) => n.id)).size).toBe(4);

  // 실행 취소는 드롭 한 번씩 되돌리고, 다시 실행은 같은 리프를 되살린다.
  await page.getByRole('button', { name: '실행 취소' }).click();
  expect((await scene(page)).nodes.map((n) => n.id)).toEqual(placed.nodes.map((n) => n.id));
  await page.getByRole('button', { name: '실행 취소' }).click();
  const undone = await scene(page);
  expect(undone.nodes.map((n) => n.change.status)).toEqual(['unchanged', 'unchanged']);
  await page.getByRole('button', { name: '다시 실행' }).click();
  expect((await scene(page)).nodes[2]).toMatchObject({ id: added.id, origin: 'library', bbox: added.bbox });

  // 파츠 목록 위에 놓으면 처리하지 않는다(캔버스 위에서만 놓는다, drop 처리는 동기).
  const ignored = await hook(page, 'dropsSettled');
  await card(page).dragTo(page.locator('.layers').getByRole('tabpanel'));
  expect(await hook(page, 'dropsSettled')).toBe(ignored);
  expect((await scene(page)).nodes).toHaveLength(3);

  // 자동 저장 → 새로고침 뒤에도 library 리프와 판정이 유지된다.
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  await page.reload();
  await page.waitForFunction(() => window.__DYH_TEST__);
  await hook(page, 'projectsIdle');
  const restored = await scene(page);
  expect(restored.nodes[2]).toMatchObject({
    id: added.id,
    origin: 'library',
    source: null,
    change: { status: 'added' },
  });
  expect(restored.nodes.slice(0, 2).map((n) => n.change.status)).toEqual(['unchanged', 'unchanged']);
});

test('드롭 처리 중 보드가 바뀌면 늦게 끝난 파츠를 새 보드에 넣지 않는다', async ({ page }) => {
  // 이미지가 든 파츠: 배치 때 이미지 해석(img.decode)을 기다린다.
  const pixel =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
  const before = await hook(page, 'partsSettled');
  await page.getByLabel('HTML 파츠 파일').setInputFiles({
    name: 'logo.html',
    mimeType: 'text/html',
    buffer: Buffer.from(
      `<style>body{margin:0}img{position:absolute;left:10px;top:10px;width:40px;height:40px}</style><img src="${pixel}" alt="logo">`
    ),
  });
  await expect.poll(() => hook(page, 'partsSettled')).toBeGreaterThan(before);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await dropFile(page, 'demo.html', sample);
  await expect.poll(async () => (await scene(page))?.source.fileName).toBe('demo.html');

  // 다음 이미지 해석 한 번만 붙잡는다(뒤이은 가져오기는 그대로 진행).
  await page.evaluate(() => {
    const decode = HTMLImageElement.prototype.decode;
    let held = false;
    HTMLImageElement.prototype.decode = function () {
      if (held) return decode.call(this);
      held = true;
      return new Promise((resolve) => {
        window.__releaseDecode = () => resolve(decode.call(this));
      });
    };
  });
  const settled = await hook(page, 'dropsSettled');
  await card(page).dragTo(upper(page), { targetPosition: { x: 300, y: 120 } });
  await page.waitForFunction(() => window.__releaseDecode);
  expect(await hook(page, 'dropsSettled')).toBe(settled);

  // 드롭이 끝나기 전에 다른 파일을 가져와 보드를 바꾼다.
  page.once('dialog', (d) => d.accept());
  await dropFile(page, 'other.html', sample.replace('담기', '바꿈'));
  await expect.poll(async () => (await scene(page))?.source.fileName).toBe('other.html');
  await page.evaluate(() => window.__releaseDecode());
  await expect.poll(() => hook(page, 'dropsSettled')).toBeGreaterThan(settled);
  const after = await scene(page);
  expect(after.source.fileName).toBe('other.html');
  expect(after.nodes.map((n) => n.origin)).toEqual(['imported', 'imported']);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('드롭 이미지 해석 실패가 프로젝트 전환 뒤에 도착해도 새 프로젝트에 오류를 띄우지 않는다(DEF-013)', async ({ page }) => {
  const pixel =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
  const before = await hook(page, 'partsSettled');
  await page.getByLabel('HTML 파츠 파일').setInputFiles({
    name: 'logo.html',
    mimeType: 'text/html',
    buffer: Buffer.from(
      `<style>body{margin:0}img{position:absolute;left:10px;top:10px;width:40px;height:40px}</style><img src="${pixel}" alt="logo">`
    ),
  });
  await expect.poll(() => hook(page, 'partsSettled')).toBeGreaterThan(before);
  await dropFile(page, 'demo.html', sample);
  await expect.poll(async () => (await scene(page))?.source.fileName).toBe('demo.html');

  await page.evaluate(() => {
    const decode = HTMLImageElement.prototype.decode;
    let held = false;
    HTMLImageElement.prototype.decode = function () {
      if (held) return decode.call(this);
      held = true;
      return new Promise((_, reject) => {
        window.__rejectDecode = () => reject(new DOMException('Decode failed', 'EncodingError'));
      });
    };
  });

  const settled = await hook(page, 'dropsSettled');
  await card(page).dragTo(upper(page), { targetPosition: { x: 240, y: 120 } });
  await page.waitForFunction(() => window.__rejectDecode);

  await createProject(page, '두번째');
  await hook(page, 'projectsIdle');
  await page.evaluate(() => window.__rejectDecode());
  await expect.poll(() => hook(page, 'dropsSettled')).toBeGreaterThan(settled);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(await scene(page)).toBeNull();
});
