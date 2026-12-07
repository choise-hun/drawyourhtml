const { test, expect } = require('@playwright/test');
const fs = require('node:fs/promises');
const path = require('node:path');

test('로그인 없이 루트 시안을 선택하고 편집한 프레임을 PNG로 내보낸다', async ({ page }) => {
  const remoteRequests = [];
  await page.route('http://cloud.test/**', async (route) => {
    remoteRequests.push(route.request().url());
    await route.abort();
  });
  await page.goto('/?deviceFiles=1');
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'HTML 파일 선택', exact: true }).click(),
  ]);
  await chooser.setFiles(path.join(__dirname, '../../local-design-example.html'));

  for (const label of ['A · 목록형', 'B · 카드형', 'C · 보드형']) {
    await expect(page.getByRole('tab', { name: new RegExp('^' + label) })).toBeVisible();
  }
  await page.getByRole('combobox', { name: '상태' }).selectOption('archive');
  const heading = page.locator('.layer').filter({ hasText: 'h1 · 보관함' });
  await expect(heading).toBeVisible();

  async function exportPng() {
    const png = page.waitForEvent('download', (d) => d.suggestedFilename().endsWith('.png'));
    const json = page.waitForEvent('download', (d) => d.suggestedFilename().endsWith('.json'));
    await page.getByRole('button', { name: '내보내기', exact: true }).click();
    const download = await png;
    await json;
    expect(download.suggestedFilename()).toMatch(/^local-design-example_edit_\d{8}-\d{4}_A-archive\.png$/);
    const bytes = await fs.readFile(await download.path());
    expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    return bytes;
  }

  const original = await exportPng();
  await heading.click();
  await page.keyboard.press('Shift+ArrowRight');
  const edited = await exportPng();
  expect(edited.equals(original)).toBe(false);
  await fs.writeFile(test.info().outputPath('edited.png'), edited);
  expect(remoteRequests).toEqual([]);
});
