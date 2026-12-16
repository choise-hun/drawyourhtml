// F3-1: 스냅 맞춤선(FR-SNP-01) · 정렬·분산(FR-ALN-01)
const { test, expect } = require('@playwright/test');
const { setRenderWidth } = require('./support/project-ui');
const source =
  '<style>body{margin:0;height:390px;background:#aec0d2}button{position:absolute;margin:0}</style>' +
  '<button style="left:40px;top:40px;width:120px;height:60px">가</button>' +
  '<button style="left:200px;top:150px;width:80px;height:40px">나</button>' +
  '<button style="left:300px;top:260px;width:60px;height:30px">다</button>';
const read = (p) => p.evaluate(() => window.__DYH_TEST__.getScene());
const box = async (p, i) => (await read(p)).nodes[i].bbox;
/** 뷰포트 1316px(레일 44 + 패널 460) → 무대 812px, 390px 보드 폭 맞춤 = (812 - 32) / 390 = 정확히 2배. */
async function setup(page) {
  await page.setViewportSize({ width: 1316, height: 800 });
  await page.goto('/');
  await setRenderWidth(page, 390);
  await page.locator('input[type=file]').setInputFiles({
    name: 'snap.html',
    mimeType: 'text/html',
    buffer: Buffer.from(source),
  });
  await expect
    .poll(async () => (await read(page))?.nodes.length)
    .toBe(3);
  await expect(page.locator('output')).toHaveText('200%');
  const stage = await page.locator('.upper-canvas').boundingBox();
  return (x, y) => ({ x: stage.x + 16 + x * 2, y: stage.y + 16 + y * 2 });
}
/** 맞춤선 색(--accent #FB5102) 픽셀 수. 맞춤선은 위 캔버스에 그려진다. */
const guidePixels = (p) =>
  p.evaluate(() => {
    const c = document.querySelector('.upper-canvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4)
      if (d[i] > 230 && d[i + 1] > 60 && d[i + 1] < 110 && d[i + 2] < 40) n++;
    return n;
  });
async function drag(page, from, dx, dy, during) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 });
  if (during) await during();
  await page.mouse.up();
}

test('확대 2배에서 화면 4px 안이면 맞춤선과 함께 붙고, 밖이면 붙지 않는다', async ({
  page,
}) => {
  const point = await setup(page);
  const a = await box(page, 0),
    b = await box(page, 1);
  const grab = point(b.x + b.w / 2, b.y + b.h / 2);
  // 나의 왼쪽 끝을 가의 왼쪽 끝에서 씬 1.5px(= 화면 3px) 떨어진 곳으로 끈다.
  await drag(page, grab, (a.x + 1.5 - b.x) * 2, 0, async () => {
    await expect.poll(() => guidePixels(page)).toBeGreaterThan(0);
  });
  await expect.poll(() => guidePixels(page)).toBe(0);
  expect((await box(page, 1)).x).toBeCloseTo(a.x, 5);
  expect((await box(page, 1)).y).toBeCloseTo(b.y, 5);
  // 놓기 한 번 = 실행 취소 한 단계
  await page.keyboard.press('Control+z');
  expect((await box(page, 1)).x).toBeCloseTo(b.x, 5);
  // 씬 3px(= 화면 6px)이면 4 화면px 밖이라 붙지 않는다.
  await drag(page, grab, (a.x + 3 - b.x) * 2, 0, async () => {
    expect(await guidePixels(page)).toBe(0);
  });
  expect((await box(page, 1)).x).toBeCloseTo(a.x + 3, 5);
});

test('아트보드 가운데에도 붙는다', async ({ page }) => {
  const point = await setup(page);
  const b = await box(page, 1);
  // 나의 가운데(240)를 아트보드 가운데(195)에서 씬 1px 옆으로 끈다.
  await drag(
    page,
    point(b.x + b.w / 2, b.y + b.h / 2),
    (195 + 1 - (b.x + b.w / 2)) * 2,
    0
  );
  expect((await box(page, 1)).x + b.w / 2).toBeCloseTo(195, 5);
});

test('옆면 크기 조절에 맞춤선 표시, 방향키로는 붙지 않음 (DEF-016)', async ({
  page,
}, info) => {
  const point = await setup(page);
  const a = await box(page, 0);
  const b = await box(page, 1);
  await page.locator('.layer').filter({ hasText: '가' }).click();
  const right = a.x + a.w;
  const handle = point(right, a.y + a.h / 2);
  await drag(page, handle, (b.x - right - 1.5) * 2, 0, async () => {
    // 두 물체는 세로로 멀리 떨어져 있다. 작은 X만 있으면 이 픽셀 수를 넘지 못한다.
    await expect.poll(() => guidePixels(page)).toBeGreaterThan(60);
    if (process.env.LAYOUT_SHOTS)
      await page.screenshot({ path: info.outputPath('snap-resize.png') });
  });
  const resized = await box(page, 0);
  expect(resized.x + resized.w).toBeCloseTo(b.x, 5);
  await expect.poll(() => guidePixels(page)).toBe(0);
  await page.keyboard.press('ArrowRight');
  expect(await box(page, 0)).toEqual({ ...resized, x: resized.x + 1 });
  expect(await guidePixels(page)).toBe(0);
  await page.keyboard.press('Control+z');
  expect(await box(page, 0)).toEqual(resized);
  await page.keyboard.press('Control+z');
  expect(await box(page, 0)).toEqual(a);
});

test('다중 선택 정렬 줄: 정렬·분산·같은 결과 미기록·실행 취소 1단계', async ({
  page,
}) => {
  const point = await setup(page);
  const before = (await read(page)).nodes.map((n) => n.bbox);
  const panel = page.locator('.properties');
  // 1개 선택: 정렬 줄 비활성 + 안내
  await page.locator('.layer').nth(2).click();
  await expect(panel.getByRole('button', { name: '왼쪽 정렬' })).toBeDisabled();
  await expect(panel.getByText('2개 이상 선택하면 정렬할 수 있어요')).toBeVisible();
  // 2개 선택: 정렬만 활성, 분산 비활성
  const center = (b) => point(b.x + b.w / 2, b.y + b.h / 2);
  await page.mouse.click(center(before[0]).x, center(before[0]).y);
  await page.keyboard.down('Shift');
  await page.mouse.click(center(before[1]).x, center(before[1]).y);
  await page.keyboard.up('Shift');
  await expect(panel.getByText('2개 선택')).toBeVisible();
  await expect(panel.getByRole('button', { name: '위 정렬' })).toBeEnabled();
  await expect(panel.getByRole('button', { name: '가로 간격 같게' })).toBeDisabled();
  // 3개 선택 → 위 정렬, 연타는 기록하지 않음
  await page.keyboard.down('Shift');
  await page.mouse.click(center(before[2]).x, center(before[2]).y);
  await page.keyboard.up('Shift');
  await expect(panel.getByText('3개 선택')).toBeVisible();
  const top = panel.getByRole('button', { name: '위 정렬' });
  await top.click();
  await top.click();
  let nodes = (await read(page)).nodes;
  expect(nodes.map((n) => n.bbox.y)).toEqual([40, 40, 40]);
  expect(nodes.map((n) => n.bbox.x)).toEqual(before.map((b) => b.x));
  // 가로 간격 같게: 범위 40~360, 폭 합 260 → 간격 30
  await panel.getByRole('button', { name: '가로 간격 같게' }).click();
  nodes = (await read(page)).nodes;
  expect(nodes.map((n) => n.bbox.x)).toEqual([40, 190, 300]);
  await expect(panel.getByText('3개 선택')).toBeVisible();
  // 실행 취소 두 번(분산 → 위 정렬 1회분)이면 처음 상태
  await page.keyboard.press('Control+z');
  expect((await read(page)).nodes.map((n) => n.bbox.x)).toEqual(
    before.map((b) => b.x)
  );
  await page.keyboard.press('Control+z');
  expect((await read(page)).nodes.map((n) => n.bbox)).toEqual(before);
});
