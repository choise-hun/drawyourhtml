const { test, expect } = require('@playwright/test');
const fs = require('node:fs/promises');
test('확대·이동·선택 상태에 상관없이 PNG 전체 픽셀이 같다', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .locator('input[type=file]')
    .setInputFiles({
      name: 'view.htm',
      mimeType: 'text/html',
      buffer: Buffer.from(
        '<style>body{height:300px;background:#f0f0f0}</style><button>비교</button>'
      ),
    });
  const save = page.getByRole('button', { name: '내보내기', exact: true });
  async function exportPng() {
    const png = page.waitForEvent('download', (d) =>
      d.suggestedFilename().endsWith('.png')
    );
    const json = page.waitForEvent('download', (d) =>
      d.suggestedFilename().endsWith('.json')
    );
    await save.click();
    await json;
    return fs.readFile(await (await png).path());
  }
  const original = await exportPng();
  await page.locator('.layer').first().click();
  const c = await page.locator('.upper-canvas').boundingBox();
  const position = { x: c.x + 100, y: c.y + 120 };
  await page.mouse.move(position.x, position.y);
  const initial = await page.locator('output').textContent();
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -400);
  await page.keyboard.up('Control');
  await expect(page.locator('output')).not.toHaveText(initial);
  const before = await page.locator('.lower-canvas').screenshot();
  await page.keyboard.down('Space');
  await page.mouse.down();
  await page.mouse.move(position.x + 80, position.y + 40, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  expect(
    (await page.locator('.lower-canvas').screenshot()).equals(before)
  ).toBe(false);
  expect((await exportPng()).equals(original)).toBe(true);
});
test('진행 중 취소는 늦은 파일 읽기를 폐기하고 다시 가져올 수 있다', async ({
  page,
}) => {
  await page.goto('/');
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      if (this.name === 'slow.html')
        await new Promise((r) => (window.finishRead = r));
      return read.call(this);
    };
  });
  const input = page.locator('input[type=file]');
  await input.setInputFiles({
    name: 'slow.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<p>이전 파일</p>'),
  });
  await page.waitForFunction(() => !!window.finishRead);
  await page.getByRole('button', { name: '가져오기 취소' }).click();
  await page.evaluate(() => window.finishRead());
  // 취소한 가져오기가 끝까지 처리된 뒤에 단언한다(DEF-003)
  await expect
    .poll(() => page.evaluate(() => window.__DYH_TEST__.importsSettled()))
    .toBe(1);
  expect(await page.evaluate(() => window.__DYH_TEST__.getScene())).toBeNull();
  await expect(
    page.getByRole('heading', { name: 'HTML 파일을 끌어 놓거나 선택' })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: '내보내기', exact: true })
  ).toBeDisabled();
  await input.setInputFiles({
    name: 'new.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<p>새 파일</p>'),
  });
  await expect(page.locator('.layer')).toHaveText('p · 새 파일');
});
