// F6-2 §5.1 버전 이력 패널(시안 후보 A) 배치 약속 — 명세 §7 L1.
// - 이력 패널(`aside.history`)은 속성 패널 자리(오른쪽 기둥): 폭 288px, 윗선 = 왼쪽 패널(`panels:top`),
//   왼쪽 경계 = 캔버스 오른쪽 끝, 오른쪽 경계 = 창 끝, 높이 = 편집 영역. 행은 패널 전체 폭(`histRow:left,right`),
//   행 글자와 발 버튼은 같은 안쪽 왼쪽선(`histText:left`, 16px).
// - 미리보기 띠(`.history-band`)는 캔버스 폭 전체(`stageCol:left,right`), 윗선 = 캔버스 윗선.
// - 390·768은 기존 데스크톱 안내(F6-1 DEF-026).
// 가짜 서버(support/fake-cloud.js) 화면 검증이다.
const { test, expect } = require('@playwright/test');
const { checkLayout } = require('../support/layout-check');
const { installFakeCloud } = require('../support/fake-cloud');
const { openProjectMenu } = require('../support/project-ui');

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

for (const width of [390, 768, 1150, 1280, 1440, 1920]) {
  test('버전 이력 패널 배치 ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 800 });
    if (width < 1150) {
      await page.goto('/');
      await expect(page.getByText('데스크톱(폭 1150px 이상)에서 열어 주세요')).toBeVisible();
      expect((await checkLayout(page, { width })).fails).toEqual([]);
      await page.screenshot({ path: info.outputPath('history-mobile.png') });
      return;
    }
    const cloud = await installFakeCloud(page);
    const pid = await loginAndUpload(page);
    // 다른 기기(사람·AI)의 편집 3번 → 이력 3개 + 현재
    cloud.bump(pid, 'single/default', 40);
    cloud.bump(pid, 'single/default', 40, 'ai');
    cloud.bump(pid, 'single/default', 40);

    const menu = await openProjectMenu(page);
    await menu.getByRole('menuitem', { name: '버전 이력 보기' }).click();
    const panel = page.locator('aside.history');
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('heading', { name: '버전 이력' })).toBeVisible();
    await expect(panel.locator('.history-row')).toHaveCount(4);
    await expect(page.locator('.properties')).toHaveCount(0);

    const stage = await page.locator('.stage').boundingBox();
    const left = await page.locator('.layers').boundingBox();
    const box = await panel.boundingBox();
    expect(box.width).toBe(288);
    expect(box.y).toBe(left.y);
    expect(box.height).toBe(left.height);
    expect(box.x).toBe(stage.x + stage.width);
    expect(box.x + box.width).toBe(width);
    const foot = await panel.locator('.history-foot').boundingBox();
    expect(foot.y + foot.height).toBe(box.y + box.height);
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    await page.screenshot({ path: info.outputPath('history-list.png') });

    // 행을 고르면 캔버스 위 미리보기 띠(캔버스 폭 전체)
    await panel.locator('.history-row').nth(2).click();
    const band = page.locator('.history-band');
    await expect(band).toBeVisible();
    await expect(band).toContainText('편집 잠금');
    const b = await band.boundingBox();
    expect(b.x).toBe(stage.x);
    expect(b.width).toBe(stage.width);
    expect(b.y).toBe(stage.y);
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    await page.screenshot({ path: info.outputPath('history-preview.png') });

    // 닫으면 속성 패널 복귀
    await panel.getByRole('button', { name: '닫기' }).click();
    await expect(page.locator('aside.history')).toHaveCount(0);
    expect((await page.locator('.properties').boundingBox()).width).toBe(256);
  });
}
