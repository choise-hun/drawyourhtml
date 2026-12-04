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

async function loginAndUpload(page) {
  await page.goto('/');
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
