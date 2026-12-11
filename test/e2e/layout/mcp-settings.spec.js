// MCP-2 설정 창 배치 약속 — 명세 §7.2 E10.
// - 창은 가운데 모달, 폭 ≤ 560px(창 폭 - 32px 안).
// - 창 안 글·폼·생성 상자·목록의 왼쪽선이 같다(`mcpBody:left`), 머리줄·생성 상자·토큰 목록은 창 안쪽 전체 폭(`mcpWide:left,right`).
// - 390·768·1150·1280px 4개 폭에서 발급 전·발급 후·목록 0/10개 상태의 G0~G8 통과와 가로 스크롤바 없음을 검증한다.
const { test, expect } = require('@playwright/test');
const { checkLayout } = require('../support/layout-check');
const { installFakeCloud } = require('../support/fake-cloud');

const sample =
  '<style>*{box-sizing:border-box}body{margin:0;background:#abcdee;height:400px}button{position:absolute;left:30px;top:20px;width:120px;height:48px;background:#fafafa}p{position:absolute;top:100px;left:30px}</style><button>담기</button><p>설명</p>';
const hook = (p, name, ...args) => p.evaluate(([n, a]) => window.__DYH_TEST__[n](...a), [name, args]);

async function loginAndUpload(page, path = '/') {
  await page.goto(path);
  await page.waitForFunction(() => window.__DYH_TEST__);
  await hook(page, 'projectsIdle');
  await page.locator('input[type=file]').setInputFiles({ name: 'demo.html', mimeType: 'text/html', buffer: Buffer.from(sample) });
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  await page.getByRole('button', { name: '이 기기에만 저장 ▾' }).click();
  await page.getByRole('dialog', { name: '로컬 모드' }).getByRole('button', { name: 'Google로 계속' }).click();
  const dialog = page.getByRole('dialog', { name: '이 기기의 프로젝트 1개를 클라우드에 올릴까요?' });
  await dialog.getByRole('button', { name: '올리기' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
  await expect(page.locator('.save-state')).toHaveText('저장됨 · 동기화됨');
  return hook(page, 'projectsIdle');
}

// 프로필 메뉴는 아바타 오른쪽에 맞춘 한 열. 시안 파일 줄과 겹치는 영역에서도 메뉴가 위에 온다.
for (const width of [390, 768, 1150, 1280]) {
  test('프로필 메뉴 레이어와 행 배치 ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 800 });
    if (width < 1150) {
      await page.goto('/');
      await expect(page.getByText('데스크톱(폭 1150px 이상)에서 열어 주세요')).toBeVisible();
    } else {
      await installFakeCloud(page);
      await loginAndUpload(page, '/?deviceFiles=1');
      const fileBar = page.locator('.design-bar');
      await expect(fileBar).toBeVisible();
      const avatar = page.getByRole('button', { name: /^계정:/ });
      await avatar.click();
      const menu = page.getByRole('menu', { name: '계정' });
      const account = await avatar.boundingBox();
      const popup = await menu.boundingBox();
      expect(popup.x + popup.width).toBeCloseTo(account.x + account.width, 0);
      const files = await fileBar.boundingBox();
      const overlapTop = Math.max(popup.y, files.y);
      const overlapBottom = Math.min(popup.y + popup.height, files.y + files.height);
      expect(overlapBottom).toBeGreaterThan(overlapTop);
      const hit = await menu.evaluate((element, { x, y }) => element.contains(document.elementFromPoint(x, y)),
        { x: popup.x + popup.width / 2, y: (overlapTop + overlapBottom) / 2 });
      expect(hit).toBe(true);

      const settings = menu.getByRole('menuitem', { name: 'MCP AI 설정' });
      const logout = menu.getByRole('menuitem', { name: '로그아웃' });
      await expect(settings).toHaveCSS('border-top-width', '0px');
      await expect(logout).toHaveCSS('border-top-width', '0px');
      await expect(logout).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await logout.hover();
      await expect(logout).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(settings).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      expect((await checkLayout(page, { width })).fails).toEqual([]);
      if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: info.outputPath('account-menu.png') });
      await settings.press('ArrowDown');
      await expect(logout).toBeFocused();
      await logout.press('Escape');
      await expect(menu).toBeHidden();
      await expect(avatar).toBeFocused();
      return;
    }
    if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: info.outputPath('account-menu-desktop-notice.png') });
  });
}

async function centered(dialog, width) {
  const box = await dialog.boundingBox();
  expect(box.width).toBeLessThanOrEqual(560);
  expect(box.width).toBe(Math.min(560, width - 32));
  expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThanOrEqual(1);
}

for (const width of [390, 768, 1150, 1280]) {
  test('E10 MCP AI 설정 배치 (발급 전·발급 후·목록 0/10개) ' + width, async ({ page, context }, info) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const cloud = await installFakeCloud(page);
    await loginAndUpload(page);

    await page.getByRole('button', { name: /^계정:/ }).click();
    await page.getByRole('menuitem', { name: 'MCP AI 설정' }).click();
    const dialog = page.getByRole('dialog', { name: 'MCP AI 설정' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('발급한 토큰이 없어요')).toBeVisible();

    // 1. 발급 전 · 목록 0개
    await page.setViewportSize({ width, height: 800 });
    await centered(dialog, width);
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: info.outputPath(`mcp-before-0-${width}.png`) });

    // 2. 발급 직후 (탭 4개 + 스니펫)
    await dialog.getByRole('textbox', { name: '토큰 이름' }).fill('Claude Code · 노트북');
    await dialog.getByRole('button', { name: '토큰 만들기' }).click();
    await expect(dialog.getByRole('tablist', { name: 'AI 클라이언트' })).toBeVisible();
    await centered(dialog, width);
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: info.outputPath(`mcp-created-${width}.png`) });
    if (width === 390) {
      const next = dialog.getByRole('button', { name: '다음 클라이언트' });
      await next.focus();
      await page.keyboard.press('Enter');
      await expect(next).toHaveAttribute('aria-disabled', 'true');
      await expect(next).toBeFocused();
      const tabs = dialog.getByRole('tablist');
      const cursor = tabs.getByRole('tab', { name: 'Cursor' });
      const rail = await tabs.boundingBox();
      const tab = await cursor.boundingBox();
      expect(tab.x + tab.width).toBeLessThanOrEqual(rail.x + rail.width + 1);
      const previous = dialog.getByRole('button', { name: '이전 클라이언트' });
      await previous.focus();
      await page.keyboard.press('Enter');
      await expect(previous).toHaveAttribute('aria-disabled', 'true');
      await expect(previous).toBeFocused();
    }

    // 3. 발급 전 · 목록 10개
    for (let i = 2; i <= 10; i++) cloud.connect('u1', `AI 클라이언트 토큰 ${i}`);
    await dialog.getByRole('button', { name: '닫기' }).click();
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByRole('button', { name: /^계정:/ }).click();
    await page.getByRole('menuitem', { name: 'MCP AI 설정' }).click();
    await expect(dialog.getByRole('list', { name: '발급한 토큰' }).getByRole('listitem')).toHaveCount(10);
    await page.setViewportSize({ width, height: 800 });
    await centered(dialog, width);
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: info.outputPath(`mcp-list-10-${width}.png`) });
  });
}
