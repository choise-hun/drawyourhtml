const { test, expect } = require('@playwright/test');
const { setRenderWidth } = require('./support/project-ui');
const source =
  '<style>body{margin:0;height:390px;background:#aec0d2}button{position:absolute;left:40px;top:40px;width:120px;height:60px}p{position:absolute;left:200px;top:50px;margin:0}</style><button>버튼</button><p>본문</p>';
const read = (p) => p.evaluate(() => window.__DYH_TEST__.getScene());
async function setup(page, html = source) {
  await page.goto('/');
  await setRenderWidth(page, 390);
  await page
    .locator('input[type=file]')
    .setInputFiles({
      name: 'board.html',
      mimeType: 'text/html',
      buffer: Buffer.from(html),
    });
  await expect
    .poll(async () => (await read(page))?.source.fileName)
    .toBe('board.html');
  const stage = await page.locator('.upper-canvas').boundingBox();
  const zoom = (stage.width - 32) / 390;
  return (x, y) => ({ x: stage.x + 16 + x * zoom, y: stage.y + 16 + y * zoom });
}
test('그룹 더블클릭·캔버스 텍스트 편집·다중 선택·드래그·모서리 리사이즈', async ({
  page,
}) => {
  const point = await setup(page);
  const at = point(90, 65);
  await page.mouse.dblclick(at.x, at.y);
  const field = page.getByRole('textbox', { name: '캔버스 글자' });
  await field.fill('새 버튼');
  await field.press('Enter');
  expect((await read(page)).nodes[0].text.content).toBe('새 버튼');
  const txt = point(210, 58);
  await page.mouse.dblclick(txt.x, txt.y);
  await page.keyboard.press('Control+a');
  await page.keyboard.type('updated');
  await page.mouse.click(at.x, at.y);
  expect((await read(page)).nodes[1].text.content).toBe('updated');
  await page.mouse.click(at.x, at.y);
  await page.keyboard.down('Shift');
  await page.mouse.click(txt.x, txt.y);
  await page.keyboard.up('Shift');
  await page.keyboard.press('ArrowRight');
  let nodes = (await read(page)).nodes;
  expect(nodes.map((n) => n.bbox.x)).toEqual([41, 201]);
  await page.locator('.layer').filter({ hasText: 'button' }).click();
  const before = nodes[0];
  const end = point(161, 100);
  await page.mouse.move(end.x, end.y);
  await page.mouse.down();
  await page.mouse.move(end.x + 42, end.y + 20, { steps: 4 });
  await page.mouse.up();
  nodes = (await read(page)).nodes;
  expect(nodes[0].bbox.w).toBeGreaterThan(before.bbox.w + 10);
  expect(nodes[0].text.fontSize).toBe(before.text.fontSize);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 40, at.y + 24, { steps: 3 });
  await page.mouse.up();
  expect((await read(page)).nodes[0].bbox.x).toBeGreaterThan(50);
});
test('리프 중복 제거·그라데이션·의사 요소·원본 픽셀 샘플', async ({ page }) => {
  const point = await setup(
    page,
    '<style>body{margin:0;height:400px;background:linear-gradient(to right,red,blue)}section:before{content:"";position:absolute;left:10px;top:10px;width:60px;height:60px;background:#13ae57}button{position:absolute;left:10px;top:10px;width:60px;height:60px;background:yellow}</style><section><button>색</button></section>'
  );
  const a = point(30, 30),
    b = point(55, 55);
  await page.keyboard.press('m');
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y);
  await page.mouse.up();
  expect((await read(page)).nodes.at(-1).style.fill).toBe('#13AE57');
  const c = point(360, 100),
    d = point(370, 150);
  await page.keyboard.press('m');
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(d.x, d.y);
  await page.mouse.up();
  const fill = (await read(page)).nodes.at(-1).style.fill;
  expect(parseInt(fill.slice(5, 7), 16)).toBeGreaterThan(220);
  expect(parseInt(fill.slice(1, 3), 16)).toBeLessThan(30);
});
test('글자 객체는 세로로 늘리지 않고 원본 한 줄을 유지한다(DEF-001)', async ({
  page,
}) => {
  await setup(
    page,
    '<style>body{margin:0;height:300px;background:#fff}p{position:absolute;left:20px;margin:0;font-size:20px}</style><p style="top:20px">보통 줄 Ag</p><p style="top:80px;line-height:32px">고정 줄 높이</p><p style="top:140px;width:60px;line-height:24px">줄바꿈 되는 긴 문장입니다</p>'
  );
  const objects = () =>
    page.evaluate(() =>
      window.__DYH_TEST__
        .getCanvasJSON()
        .objects.map((o) => ({ scaleY: o.scaleY, height: o.height, top: o.top }))
    );
  const s = await read(page);
  const [normal, fixed] = s.nodes;
  // line-height: normal은 실제 한 줄 상자 높이로 측정한다
  expect(Math.abs(normal.text.lineHeight * 20 - normal.bbox.h)).toBeLessThanOrEqual(1);
  expect(fixed.text.lineHeight).toBe(1.6);
  let objs = await objects();
  for (const o of objs) expect(o.scaleY).toBe(1);
  // 원본이 한 줄이면 캔버스에서도 한 줄(Fabric 한 줄 높이 = fontSize × 1.13)
  expect(objs[0].height).toBeCloseTo(20 * 1.13, 1);
  expect(objs[1].height).toBeCloseTo(20 * 1.13, 1);
  // 글자는 줄 상자 안 가운데(half-leading)
  expect(objs[1].top).toBeCloseTo(80 + (32 - 20 * 1.13) / 2, 1);
  expect(objs[2].height).toBeGreaterThan(objs[0].height * 1.5);
  await page.locator('.layer').filter({ hasText: '보통 줄' }).click();
  await page.getByLabel('H', { exact: true }).fill('120');
  await expect.poll(async () => (await read(page)).nodes[0].bbox.h).toBe(120);
  objs = await objects();
  expect(objs[0].scaleY).toBe(1);
  expect(objs[0].height).toBeCloseTo(20 * 1.13, 1);
  expect((await read(page)).nodes[0].text.fontSize).toBe(20);
});
test('파일 드롭·2,000개 리프 상한', async ({ page }) => {
  await page.goto('/');
  const transfer = await page.evaluateHandle(() => {
    const t = new DataTransfer();
    t.items.add(
      new File(
        [
          '<style>body{margin:0}p{margin:0;height:12px}</style>' +
            '<p>행</p>'.repeat(2001),
        ],
        'limit.html',
        { type: 'text/html' }
      )
    );
    return t;
  });
  await page
    .locator('.stage')
    .dispatchEvent('drop', { dataTransfer: transfer });
  await expect
    .poll(async () => (await read(page))?.nodes.length, { timeout: 12000 })
    .toBe(2000);
  expect((await read(page)).warnings.join(' ')).toContain('2,000');
});
test('빈 화면 줌·폭 맞춤 비활성', async ({ page }) => {
  await page.goto('/');
  const stage = await page.locator('.upper-canvas').boundingBox();
  const initial = await page.evaluate(() => window.__DYH_TEST__.viewState());
  await page.mouse.move(stage.x + 30, stage.y + 32);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -200);
  await page.keyboard.up('Control');
  await expect(page.locator('output')).toHaveText('—');
  await expect(page.locator('button.tb-zoom')).toBeDisabled();
  await expect(page.getByRole('button', { name: '폭 맞춤' })).toBeDisabled();
  expect(await page.evaluate(() => window.__DYH_TEST__.viewState())).toEqual(initial);
});
