// F6-3 §5.2 MCP AI 설정 창·첫 실행 안내 배치 약속 — 명세 §7 L2(F5 시안 5-D·예외 7).
// - 창은 가운데 모달, 폭 ≤ 520px(창 폭 - 32px 안).
// - 창 안 글·버튼 묶음·단계·목록의 왼쪽선이 같다(`mcpBody:left`), 머리줄·토큰 목록·새 토큰 상자는 창 안쪽 전체 폭(`mcpWide:left,right`).
// - 390·768은 기존 데스크톱 안내(F6-1 DEF-026).
// 가짜 서버(support/fake-cloud.js) 화면 검증이다.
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
// 390·768px는 데스크톱 안내, 1150·1280px는 테두리 없는 메뉴 행과 호버 표시를 검증한다.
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

async function centered(page, dialog, width) {
  const box = await dialog.boundingBox();
  expect(box.width).toBeLessThanOrEqual(520);
  expect(box.width).toBe(Math.min(520, width - 32));
  expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThanOrEqual(1);
}

for (const width of [390, 768, 1150, 1280, 1440, 1920]) {
  test('MCP AI 설정 배치 ' + width, async ({ page, context }, info) => {
    await page.setViewportSize({ width, height: 800 });
    if (width < 1150) {
      await page.goto('/');
      await expect(page.getByText('데스크톱(폭 1150px 이상)에서 열어 주세요')).toBeVisible();
      expect((await checkLayout(page, { width })).fails).toEqual([]);
      await page.screenshot({ path: info.outputPath('mcp-mobile.png') });
      return;
    }
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const cloud = await installFakeCloud(page, undefined, { mcpIntro: true });
    await loginAndUpload(page);

    // 첫 실행 안내(예외 7)
    const intro = page.getByRole('dialog', { name: 'AI와 연결해 볼까요?' });
    await expect(intro).toBeVisible();
    await centered(page, intro, width);
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    await page.screenshot({ path: info.outputPath('mcp-intro.png') });
    await intro.getByRole('button', { name: '건너뛰기' }).click();

    // 설정 창: 토큰 2개 + 복사 후 대기 + 수동 토큰 원문 상자
    cloud.connect('u1', 'Claude Code · 노트북');
    cloud.connect('u1', 'Cursor · 회사 PC');
    await page.getByRole('button', { name: /^계정:/ }).click();
    await page.getByRole('menuitem', { name: 'MCP AI 설정' }).click();
    const dialog = page.getByRole('dialog', { name: 'MCP AI 설정' });
    await dialog.getByRole('button', { name: '개인 토큰 관리' }).click();
    await expect(dialog.getByRole('list', { name: '연결된 토큰' }).getByRole('listitem')).toHaveCount(2);
    await dialog.getByRole('button', { name: 'Copy setup prompt' }).click();
    await expect(dialog.getByText('연결 확인 — 대기 중…')).toBeVisible();
    await dialog.getByRole('button', { name: '토큰 직접 만들기(수동)' }).click();
    await dialog.getByRole('textbox', { name: '토큰 이름' }).fill('수동');
    await dialog.getByRole('button', { name: '만들기' }).click();
    await expect(dialog.getByRole('textbox', { name: '새 토큰' })).toBeVisible();
    await centered(page, dialog, width);
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    await page.screenshot({ path: info.outputPath('mcp-settings.png') });

    // OPEN IN 메뉴가 열린 상태
    await dialog.getByRole('button', { name: 'OPEN IN ▾' }).click();
    await expect(dialog.getByRole('menu', { name: 'OPEN IN' })).toBeVisible();
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    await page.screenshot({ path: info.outputPath('mcp-openin.png') });
  });
}

// F9-1 A안: 데스크톱 프로필에서 열고 모달이 열린 상태에서 각 폭으로 전환한다.
for (const width of [390, 768, 1150, 1280]) {
  test('F9-1 프로젝트 연결 배치 ' + width, async ({ page, context }, info) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const cloud = await installFakeCloud(page);
    await loginAndUpload(page);
    const title = '길어서 여러 줄에 표시되는 프로젝트 이름 · '.repeat(4).trim();
    cloud.projects.values().next().value.name = title;
    await page.getByRole('button', { name: /^계정:/ }).click();
    await page.getByRole('menuitem', { name: 'MCP AI 설정' }).click();
    await page.getByRole('dialog', { name: 'MCP AI 설정' }).getByRole('button', { name: title }).click({ timeout: 3000 });
    await page.setViewportSize({ width, height: 800 });
    const dialog = page.getByRole('dialog', { name: '프로젝트에 AI 연결' });
    await expect(dialog.getByText(title.trim(), { exact: true })).toBeVisible();
    await expect(dialog.getByRole('heading')).toBeFocused();
    expect((await dialog.boundingBox()).width).toBe(Math.min(480, width - 32));
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    if (width < 1150) expect((await dialog.getByRole('button', { name: '뒤로' }).boundingBox()).height).toBeGreaterThanOrEqual(44);
    if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: info.outputPath('project-mcp-setup.png') });
    await page.keyboard.press('Shift+Tab');
    await expect(dialog.getByRole('button', { name: '뒤로' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dialog.getByLabel('AI 클라이언트')).toBeFocused();

    const response = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/mcp/project-setup-tickets'));
    await dialog.getByRole('button', { name: '셋업 프롬프트 복사' }).click();
    const ticket = await (await response).json();
    const waiting = page.getByRole('dialog', { name: '클라이언트에서 연결하기' });
    await expect(waiting.getByRole('heading')).toBeFocused();
    await expect(waiting.getByText('로컬 터미널에 입력할 티켓 보기')).toBeVisible();
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: info.outputPath('codex-project-mcp-waiting.png') });
    const clientName = '긴 클라이언트 표시 이름 · '.repeat(4).trim();
    cloud.bindProject(ticket.connectionId, clientName, true);
    await waiting.getByRole('button', { name: '연결 확인' }).click();
    const connected = page.getByRole('dialog', { name: '프로젝트 AI 연결' });
    await connected.getByRole('button', { name: clientName + ' 연결 폐기' }).click();
    const confirm = page.getByRole('dialog', { name: '연결을 폐기할까요?' });
    await expect(confirm.getByRole('heading')).toBeFocused();
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: info.outputPath('project-mcp-revoke.png') });
  });
}

for (const width of [390, 768, 1150, 1280]) {
  test('F9-2 새 프로젝트 첫 행과 이름 입력 ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const cloud = await installFakeCloud(page);
    await loginAndUpload(page);
    await page.getByRole('button', { name: /^계정:/ }).click();
    await page.getByRole('menuitem', { name: 'MCP AI 설정' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('listitem').first()).toContainText('새 프로젝트 연결', {timeout: 2000});
    await dialog.getByRole('button', { name: '+ 새 프로젝트 연결' }).click();
    await page.setViewportSize({ width, height: 800 });
    await dialog.getByRole('button', { name: '셋업 프롬프트 복사' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('프로젝트 이름을 입력하세요.');
    const name = '긴 이름'.repeat(20);
    await dialog.getByRole('textbox', { name: '프로젝트 이름' }).fill(' ' + name + ' ');
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    await page.screenshot({ path: info.outputPath('f9-2-new.png') });
    const initialStatus = page.waitForResponse(r => r.request().method() === 'GET' && r.url().includes('/mcp/project-setup-tickets/'));
    const issued = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/mcp/project-setup-tickets'));
    await dialog.getByRole('button', { name: '셋업 프롬프트 복사' }).click();
    const response = await issued;
    expect(response.request().postDataJSON()).toEqual({ mode: 'new', projectName: name });
    const { connectionId } = await response.json();
    expect((await (await initialStatus).json()).state).toBe('pending');
    cloud.bindProject(connectionId, 'Codex', true);
    await dialog.getByRole('button', { name: '연결 확인' }).click();
    await expect(dialog.getByText('첫 시안 게시 대기', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Codex 연결 폐기' }).click();
    await dialog.getByRole('button', { name: '폐기 확인' }).click();
    await expect(dialog.getByRole('heading')).toHaveText('연결을 폐기했어요');
  });
}
