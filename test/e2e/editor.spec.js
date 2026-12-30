const { test, expect } = require('@playwright/test');
const fs = require('node:fs/promises');
const path = require('node:path');
const golden = path.join(__dirname, '../fixtures/WP_CV4_시안.html');
const sample =
  '<style>*{box-sizing:border-box}body{margin:0;background:#abcdee;height:400px}button{position:absolute;left:30px;top:20px;width:120px;height:48px;background:#fafafa}p{position:absolute;top:100px;left:30px}</style><button>담기</button><p>설명</p>';
const input = (p) => p.locator('input[type=file]');
const scene = (p) => p.evaluate(() => window.__DYH_TEST__.getScene());
async function upload(p, name = 'demo.html', html = sample) {
  await input(p).setInputFiles({
    name,
    mimeType: 'text/html',
    buffer: Buffer.from(html),
  });
  await expect.poll(async () => (await scene(p))?.source.fileName).toBe(name);
}
test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('toolbar')).toBeVisible();
});
test('골든 파일 종류·수·대표 좌표와 배경 래스터', async ({ page }) => {
  const start = Date.now();
  await input(page).setInputFiles(golden);
  await expect
    .poll(async () => (await scene(page))?.source.fileName)
    .toBe(path.basename(golden));
  const s = await scene(page),
    counts = {};
  for (const n of s.nodes) counts[n.kind] = (counts[n.kind] || 0) + 1;
  expect(counts).toEqual({ button: 33, text: 87, group: 7, input: 8, box: 13 });
  expect(s.nodes.filter((n) => n.text?.content === 'VIDEO 16:9')).toHaveLength(
    2
  );
  const title = s.nodes.find((n) => n.source.tag === 'h1');
  for (const [key, value] of Object.entries({
    x: 160,
    y: 24,
    w: 1120,
    h: 49.59375,
  }))
    expect(Math.abs(title.bbox[key] - value)).toBeLessThanOrEqual(1);
  expect(s.warnings.join(' ')).toContain('스크립트');
  expect(s.source.sha256).toMatch(/^[a-f0-9]{64}$/);
  console.log('골든 가져오기', Date.now() - start, 'ms');
  await page.screenshot({ path: test.info().outputPath('golden.png') });
});
test('HTML 필 버튼은 두 축에 같은 곡률을 쓰고 원본 반경을 보존한다', async ({ page }) => {
  await upload(page, 'radius.html', `
    <style>
      button { box-sizing: border-box; width: 120px; height: 48px; border: 2px solid black; }
      .pill { border-radius: 9999px; }
      .block { border-radius: 3px; }
    </style>
    <button class="pill">올리기</button>
    <button class="block">닫기</button>
  `);
  const radii = () => page.evaluate(() =>
    window.__DYH_TEST__.getCanvasJSON().objects.map(({ objects: [rect] }) => [rect.rx, rect.ry])
  );
  expect(await radii()).toEqual([[23, 23], [3, 3]]);

  await page.reload();
  await expect.poll(async () => (await scene(page))?.source.fileName).toBe('radius.html');
  expect((await scene(page)).nodes.map((node) => node.style.radius)).toEqual([9999, 3]);
  expect(await radii()).toEqual([[23, 23], [3, 3]]);
});
for (const standard of [false, true]) {
  test(`가로 버튼의 글자 간격과 실제 개행을 보존한다 (${standard ? '표준' : '일반'} HTML)`, async ({ page }) => {
    const controls = `
      <a class="control row" href="#player"><span aria-hidden="true">▶</span><span>PLAYER</span></a>
      <button class="control row snug"><span>RE</span><span>DO</span></button>
      <button class="control column"><span>첫 줄</span><span>둘째 줄</span></button>
      <button class="control row explicit"><span>앞<br>뒤</span></button>
      <button class="control row wrapped"><span>첫째</span><span>둘째</span></button>
    `;
    const css = `<style>
      body { margin: 0; }
      .control { position: absolute; left: 20px; top: 20px; box-sizing: border-box;
        width: 100px; height: 32px; padding: 4px 10px; border: 1px solid #000;
        border-radius: 6px; background: #fff; color: #0033cc; text-decoration: none;
        font: 14px/1.5 Arial, sans-serif; white-space: nowrap; }
      .row { display: inline-flex; gap: 4px; align-items: center; }
      .snug { top: 60px; gap: 0; }
      .column { top: 100px; height: 58px; display: flex; flex-direction: column; }
      .explicit { top: 164px; height: 58px; }
      .wrapped { top: 224px; height: 62px; flex-wrap: wrap; }
      .wrapped > span { flex: 0 0 100%; }
      [data-dyh-state] { position: relative; width: 390px; height: 300px; }
    </style>`;
    const variants = ['A', 'B', 'C'].map((id) =>
      `<section data-dyh-variant="${id}" data-dyh-label="${id}" ${id === 'A' ? 'data-dyh-recommended' : ''}>
        <div data-dyh-state="default" data-dyh-state-label="기본">${id === 'A' ? controls : '<p>기본 화면</p>'}</div>
      </section>`
    ).join('');
    const html = standard
      ? `<!doctype html><html><head>${css}</head><body data-dyh-spec="1" data-dyh-width="390">${variants}</body></html>`
      : `<!doctype html><html><head>${css}</head><body>${controls}</body></html>`;
    await upload(page, 'flex-labels.html', html);

    const imported = await scene(page);
    expect(imported.nodes.map((node) => node.text.content)).toEqual([
      '▶ PLAYER', 'REDO', '첫 줄\n둘째 줄', '앞\n뒤', '첫째\n둘째',
    ]);
    expect(imported.nodes[0]).toMatchObject({
      source: { text: '▶ PLAYER' },
      bbox: { x: 20, y: 20, w: 100, h: 32 },
      style: { strokeWidth: 1, radius: 6 },
    });
    const [button] = await page.evaluate(() => window.__DYH_TEST__.getCanvasJSON().objects);
    const [, label] = button.objects;
    expect(label.text).toBe('▶ PLAYER');
    expect(label.height).toBeLessThan(22);
    await page.locator('.lower-canvas').screenshot({ path: test.info().outputPath('flex-labels-canvas.png') });

    const pngDownload = page.waitForEvent('download', (file) => file.suggestedFilename().endsWith('.png'));
    const jsonDownload = page.waitForEvent('download', (file) => file.suggestedFilename().endsWith('.json'));
    await page.getByRole('button', { name: '내보내기', exact: true }).click();
    const [file, json] = await Promise.all([pngDownload, jsonDownload]);
    const exported = JSON.parse(await fs.readFile(await json.path(), 'utf8'));
    expect(exported.frame?.variantId ?? null).toBe(standard ? 'A' : null);
    const png = await fs.readFile(await file.path());
    await fs.writeFile(test.info().outputPath('flex-labels-export.png'), png);
    const ink = await page.evaluate(async ([encoded, { width, height }]) => {
      const blob = await (await fetch('data:image/png;base64,' + encoded)).blob();
      const bitmap = await createImageBitmap(blob);
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0, width, height);
      bitmap.close();
      const { data } = ctx.getImageData(20, 20, 100, 42);
      const points = { icon: [], label: [] };
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 2] - data[i] < 80 || data[i + 2] - data[i + 1] < 80) continue;
        const x = (i / 4) % 100;
        const y = Math.floor(i / 4 / 100);
        points[x < 26 ? 'icon' : 'label'].push({ x, y });
      }
      return points;
    }, [png.toString('base64'), exported.artboard]);
    expect(ink.icon.length).toBeGreaterThan(10);
    expect(ink.label.length).toBeGreaterThan(20);
    expect(Math.max(...ink.icon.map(({ x }) => x)) + 2).toBeLessThan(Math.min(...ink.label.map(({ x }) => x)));
    const rows = [...ink.icon, ...ink.label].map(({ y }) => y);
    expect(Math.min(...rows)).toBeGreaterThan(4);
    expect(Math.max(...rows)).toBeLessThan(26);
    expect(Math.max(...rows) - Math.min(...rows)).toBeLessThan(16);
  });
}
test('격리 문서·외부 요청 차단·제한·확인 취소', async ({ page }) => {
  const requests = [];
  page.on('request', (r) => {
    if (r.url().includes('example.org')) requests.push(r.url());
  });
  const html =
    '<script>parent.document.title="changed"</script><style>body{background-image:url(https://example.org/tile.png)}@font-face{font-family:LocalTest;src:url(https://example.org/font.woff)}p{font-family:LocalTest}</style><link rel="stylesheet" href="https://example.org/a.css"><img src="https://example.org/a.png" style="width:40px;height:24px"><p hidden>숨김</p><p>문장 <b>부분</b></p>';
  await upload(page, 'isolated.htm', html);
  expect(await page.title()).toBe('Draw your HTML');
  expect(requests).toEqual([]);
  const s = await scene(page);
  expect(s.nodes.map((n) => n.kind)).toEqual(['image', 'text']);
  expect(s.warnings.join(' ')).toContain('4건');
  expect(s.nodes[1].text.content).toBe('문장 부분');
  await input(page).setInputFiles({
    name: 'bad.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('x'),
  });
  expect(await scene(page)).toEqual(
    expect.objectContaining({ source: s.source })
  );
  page.once('dialog', (d) => d.accept());
  await input(page).setInputFiles({
    name: 'bad.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('x'),
  });
  await expect(page.getByRole('alert')).toContainText('5MB');
  page.once('dialog', (d) => d.accept());
  await input(page).setInputFiles({
    name: 'large.html',
    mimeType: 'text/html',
    buffer: Buffer.alloc(5242881),
  });
  await expect(page.getByRole('alert')).toContainText('5MB');
  expect((await scene(page)).source).toEqual(s.source);
});
test('느린 첫 파일이 두 번째 파일을 덮지 않는다', async ({ page }) => {
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      if (this.name === 'slow.html')
        await new Promise((r) => (window.releaseFirst = r));
      return read.call(this);
    };
  });
  await input(page).setInputFiles({
    name: 'slow.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<p>이전</p>'),
  });
  await page.waitForFunction(() => !!window.releaseFirst);
  await expect(
    page.getByRole('button', { name: '내보내기', exact: true })
  ).toBeDisabled();
  await upload(page, 'latest.html', '<p>최신</p>');
  await page.evaluate(() => window.releaseFirst());
  // 늦은 첫 결과가 끝까지 처리된 뒤에 단언한다(DEF-003)
  await expect
    .poll(() => page.evaluate(() => window.__DYH_TEST__.importsSettled()))
    .toBe(2);
  await expect(page.locator('.layer')).toHaveText('p · 최신');
  expect((await scene(page)).source.fileName).toBe('latest.html');
});
test('선택·속성·키 이동·순서·삭제와 되돌리기', async ({ page }) => {
  await upload(page);
  await page.getByRole('button', { name: 'button · 담기' }).click();
  await page.keyboard.press('Shift+ArrowRight');
  await expect(page.getByLabel('X', { exact: true })).toHaveValue('40');
  await page.getByLabel('W', { exact: true }).fill('180');
  await expect.poll(async () => (await scene(page)).nodes[0].bbox.w).toBe(180);
  expect((await scene(page)).nodes[0].text.fontSize).toBeCloseTo(13.3333, 3);
  const content = page.getByLabel('내용');
  await content.fill('변경');
  await content.press('End');
  await content.press('Delete');
  expect((await scene(page)).nodes).toHaveLength(2);
  await page.locator('.layer').filter({ hasText: 'button' }).click();
  await page.keyboard.press('Control+Shift+]');
  expect((await scene(page)).nodes.at(-1).id).toBe('n1');
  await page.keyboard.press('Control+z');
  expect((await scene(page)).nodes[0].id).toBe('n1');
  await page.keyboard.press('Delete');
  expect((await scene(page)).removed[0].id).toBe('n1');
  await page.keyboard.press('Control+z');
  expect((await scene(page)).removed).toEqual([]);
  await page.keyboard.press('Control+Shift+z');
  expect((await scene(page)).removed).toHaveLength(1);
});
test('50단계 실행 취소 한도와 마스킹 원본 픽셀', async ({ page }) => {
  await upload(page);
  await page.locator('.layer').filter({ hasText: 'button' }).click();
  for (let i = 0; i < 51; i++) await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 51; i++) await page.keyboard.press('Control+z');
  expect((await scene(page)).nodes[0].bbox.x).toBe(31);
  const area = await page.locator('.upper-canvas').boundingBox();
  await page.keyboard.press('m');
  await page.mouse.move(area.x + 160, area.y + 140);
  await page.mouse.down();
  await page.mouse.move(area.x + 220, area.y + 170);
  await page.mouse.up();
  const mask = (await scene(page)).nodes.at(-1);
  expect(mask.kind).toBe('mask');
  expect(mask.style.fill).toBe('#ABCDEE');
  await page.keyboard.press('Control+z');
  expect((await scene(page)).nodes).toHaveLength(2);
});
test('두 다운로드의 이름·실제 PNG 크기·scene/v1', async ({ page }) => {
  await upload(
    page,
    'long.htm',
    '<style>body{margin:0;height:10000px}</style><p>내보내기</p>'
  );
  const downloads = [];
  page.on('download', (file) => downloads.push(file));
  await page.locator('.layer').first().click();
  await page.getByRole('button', { name: '내보내기', exact: true }).click();
  await expect.poll(() => downloads.length).toBe(2);
  const [png, json] = [...downloads].sort((a, b) =>
    b.suggestedFilename().localeCompare(a.suggestedFilename())
  );
  const data = JSON.parse(await fs.readFile(await json.path(), 'utf8')),
    bytes = await fs.readFile(await png.path());
  expect(png.suggestedFilename()).toMatch(/^long_edit_\d{8}-\d{4}\.png$/);
  expect(data.image.fileName).toBe(png.suggestedFilename());
  expect(json.suggestedFilename()).toBe(
    data.image.fileName.replace('.png', '.json')
  );
  expect(data.schema).toBe('drawyourhtml.scene/v1');
  expect(data.image.pixelRatio).toBe(16384 / data.artboard.height);
  expect(bytes.readUInt32BE(16)).toBe(
    Math.floor(data.artboard.width * data.image.pixelRatio)
  );
  expect(bytes.readUInt32BE(20)).toBe(16384);
});
