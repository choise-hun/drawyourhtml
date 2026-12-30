const { test, expect } = require('@playwright/test');
const { setRenderWidth } = require('./support/project-ui');

test('EDIT-2 V2 그리기·취소·입력·지우개', async ({ page }) => {
  await page.goto('/');
  await setRenderWidth(page, 390);
  await page.locator('input[type=file]').setInputFiles({
    name: 'draw.html',
    mimeType: 'text/html',
    buffer: Buffer.from(
      '<style>body{margin:0;height:500px;background:#aec0d2}</style><button>기준</button>'
    ),
  });
  const layers = page.locator('.layer');
  await expect(layers).toHaveCount(1);
  const click = (name) => page.getByRole('button', { name, exact: true }).click({ timeout: 3000 });
  await click('그리기');
  const b = await page.locator('.upper-canvas').boundingBox();
  let x = b.x + b.width / 2,
    y = b.y + b.height / 2;
  const drag = async (dx, dy) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 5 });
    await page.mouse.up();
  };
  await drag(0, 0);
  await expect(layers).toHaveCount(1);
  await drag(-60, -50);
  await expect(layers).toHaveCount(2);
  const nodes = () => page.evaluate(() => window.__DYH_TEST__.getScene().nodes);
  const choose = async (name) => {
    const palette = page.getByRole('toolbar', { name: '시안에 추가' });
    if (!(await palette.isVisible())) await click('그리기');
    await palette.getByRole('button', { name, exact: true }).click();
  };
  await click('실행 취소');
  await expect(layers).toHaveCount(1);
  await click('다시 실행');
  await expect(layers).toHaveCount(2);
  for (const [name, type, dx, dy] of [
    ['타원', 'ellipse', 80, 40],
    ['직선', 'line', 0, -60],
    ['화살표', 'arrow', 80, 0],
  ]) {
    await choose(name);
    await drag(dx, dy);
    expect((await nodes()).at(-1).drawing.type).toBe(type);
  }
  await choose('펜');
  await drag(0, 0);
  expect((await nodes()).at(-1).drawing.points).toEqual([[0.5, 0.5]]);
  await drag(50, 50);
  await choose('형광펜');
  await drag(40, -40);
  expect((await nodes()).at(-1).style.opacity).toBeLessThan(1);
  await choose('지우개');
  await drag(-30, 0);
  await expect(layers).toHaveCount(5);
  await click('실행 취소');
  await expect(layers).toHaveCount(8);
  await choose('글자');
  await drag(0, 0);
  const input = page.getByRole('textbox', { name: '글 입력' });
  await input.fill('취소');
  await input.press('Escape');
  await expect(layers).toHaveCount(8);
  await drag(0, 0);
  await input.fill('한글');
  await input.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
  await input.press('Enter');
  await page.keyboard.insertText('입력');
  await input.press('Control+Enter');
  expect((await nodes()).at(-1).text.content).toBe('한글\n입력');
  await choose('글자 박스');
  await drag(100, 35);
  await input.fill('문장이 길면 높이가 자동으로 늘어납니다.');
  await page.mouse.click(x - 90, y - 60);
  const box = (await nodes()).at(-1);
  expect(box.bbox.h).toBeGreaterThan(box.drawing.minHeight);
  await page.keyboard.press('Control+d');
  await expect(layers).toHaveCount(11);
  await page.keyboard.press('Delete');
  await expect(layers).toHaveCount(10);
  const before = await nodes();
  const files = ['.png', '.json'].map((ext) =>
    page.waitForEvent('download', (d) => d.suggestedFilename().endsWith(ext))
  );
  await click('내보내기');
  const [png, json] = await Promise.all(files);
  const fs = require('node:fs');
  expect(JSON.parse(fs.readFileSync(await json.path(), 'utf8')).nodes).toEqual(before);
  expect(fs.readFileSync(await png.path()).readUInt32BE(16)).toBe(780);
  await png.saveAs('test-results/edit-2/output.png');
  await expect.poll(() => page.evaluate(() => window.__DYH_TEST__.saveStatus())).toBe('saved');
  await page.reload();
  await expect(layers).toHaveCount(10);
  expect(await nodes()).toEqual(before);
  await click('폭 맞춤');
  for (const value of [25, 100, 400]) {
    await page.locator('button.tb-zoom').click();
    await page.locator('input.tb-zoom').fill(String(value));
    await page.locator('input.tb-zoom').press('Enter');
    await click('이동');
    await drag(5, 5);
    const { zoom, offset } = await page.evaluate(() => window.__DYH_TEST__.viewState());
    expect(zoom).toBe(value / 100);
    const stage = await page.locator('.upper-canvas').boundingBox();
    x = stage.x + offset[0] + 180 * zoom;
    y = stage.y + offset[1] + 180 * zoom;
    const count = (await nodes()).length;
    await choose('사각형');
    await drag(14, 12);
    expect(await nodes()).toHaveLength(count + 1);
    const rect = (await nodes()).at(-1).bbox;
    expect(Math.abs(rect.x * zoom + offset[0] - x + stage.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(rect.y * zoom + offset[1] - y + stage.y)).toBeLessThanOrEqual(1);
  }
});

test('EDIT-2 V5 v4 documents 보존과 구버전 재진입 거부', async ({ page }) => {
  await page.addInitScript(() => {
    const request = indexedDB.open('drawyourhtml_v1', 4);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('documents', {
        keyPath: ['projectId', 'documentId'],
      });
      store.createIndex('projectId', 'projectId');
      store.put({ projectId: 'fixture', documentId: 'old', name: '보존' });
    };
    request.onsuccess = () => request.result.close();
  });
  await page.goto('/');
  await page.waitForFunction(() => window.__DYH_TEST__);
  await page.evaluate(() => window.__DYH_TEST__.projectsIdle());
  expect(
    await page.evaluate(async () => {
      const wait = (req) =>
        new Promise((resolve, reject) => {
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
      const db = await wait(indexedDB.open('drawyourhtml_v1'));
      const doc = await wait(
        db.transaction('documents').objectStore('documents').get(['fixture', 'old'])
      );
      db.close();
      return [
        db.version,
        doc.name,
        await wait(indexedDB.open('drawyourhtml_v1', 4)).catch((e) => e.name),
      ];
    })
  ).toEqual([6, '보존', 'VersionError']);
});

test('EDIT-2 V2 취소·Shift·끝점·재입력', async ({ page }) => {
  await page.goto('/');
  await setRenderWidth(page, 390);
  await page.locator('input[type=file]').setInputFiles({
    name: 'cancel.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<style>body{height:600px}</style><button>기준</button>'),
  });
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  const nodes = () => page.evaluate(() => window.__DYH_TEST__.getScene().nodes);
  await click('그리기');
  const b = await page.locator('.upper-canvas').boundingBox();
  const x = b.x + b.width / 2,
    y = b.y + b.height / 2;
  const start = async () => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 96, y + 48);
  };
  await start();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await nodes()).toHaveLength(1);
  await start();
  await page
    .locator('.canvas-container')
    .dispatchEvent('pointercancel', { pointerId: 1, isPrimary: true });
  await page.mouse.up();
  expect(await nodes()).toHaveLength(1);
  await page.keyboard.down('Shift');
  await start();
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const square = (await nodes()).at(-1).bbox;
  expect(square.w).toBeGreaterThan(1);
  expect(square.w).toBeCloseTo(square.h);
  await click('그리기');
  await click('화살표');
  await page.mouse.click(x, y);
  expect(await nodes()).toHaveLength(2);
  await start();
  await page.mouse.up();
  await page.getByLabel('끝점 X', { exact: true }).fill('40');
  const arrow = (await nodes()).at(-1);
  expect(arrow.drawing.points[1][0]).toBeLessThan(arrow.drawing.points[0][0]);
  await click('그리기');
  await click('글자');
  const field = page.getByRole('textbox', { name: '글 입력' });
  await page.mouse.click(x - 100, y);
  await field.fill('   ');
  await field.press('Control+Enter');
  expect(await nodes()).toHaveLength(3);
  await page.mouse.click(x - 100, y);
  await field.fill('첫 글자');
  await field.press('Control+Enter');
  await page.mouse.dblclick(x - 90, y + 12);
  await field.fill('수정한 글자');
  await field.press('Control+Enter');
  expect((await nodes()).at(-1).text.content).toBe('수정한 글자');
  await click('실행 취소');
  expect((await nodes()).at(-1).text.content).toBe('첫 글자');
});

test('EDIT-2 V2 글자 박스 재편집 시 최소 높이를 보존한다', async ({ page }) => {
  await page.goto('/');
  await setRenderWidth(page, 390);
  await page.locator('input[type=file]').setInputFiles({
    name: 'textbox-minheight.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<style>body{height:600px}</style><button>기준</button>'),
  });
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  const nodes = () => page.evaluate(() => window.__DYH_TEST__.getScene().nodes);
  await click('그리기');
  await click('글자 박스');
  const b = await page.locator('.upper-canvas').boundingBox();
  const x = b.x + b.width / 2 - 40,
    y = b.y + b.height / 2 - 20;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 140, y + 150);
  await page.mouse.up();
  const field = page.getByRole('textbox', { name: '글 입력' });
  await field.fill('한 줄');
  await field.press('Control+Enter');
  const initial = (await nodes()).at(-1);
  const initialMin = initial.drawing.minHeight;
  expect(initial.bbox.h).toBeCloseTo(initialMin, 1);

  // 더블클릭 재편집으로 여러 줄 확장해도 minHeight는 원래 값을 유지한다.
  await page.mouse.dblclick(x + 20, y + 15);
  await field.fill('1줄\n2줄\n3줄\n4줄\n5줄');
  await field.press('Control+Enter');
  const expanded = (await nodes()).at(-1);
  expect(expanded.bbox.h).toBeGreaterThan(initialMin);
  expect(expanded.drawing.minHeight).toBeCloseTo(initialMin, 1);

  // 다시 한 줄로 줄이면 원래 최소 높이로 돌아온다.
  await page.mouse.dblclick(x + 20, y + 15);
  await field.fill('다시 한 줄');
  await field.press('Control+Enter');
  const shrunk = (await nodes()).at(-1);
  expect(shrunk.drawing.minHeight).toBeCloseTo(initialMin, 1);
  expect(shrunk.bbox.h).toBeCloseTo(initialMin, 1);
});
