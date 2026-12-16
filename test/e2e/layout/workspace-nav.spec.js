// TPL-1a 배치 약속(계약 화면계약_TPL_작업공간.md §4): 탐색 사이드바 224px(1150대 192px), 편집기 레일 44px + 덮개 224px.
// 레이어 204px·속성 256px은 그대로이고 덮개는 캔버스를 밀지 않는다. 390·768은 진입 안내.
const { test, expect } = require('@playwright/test');
const { checkLayout } = require('../support/layout-check');

const HEIGHT = 900;
const LONG = '결제 플로우 v2 — 모바일 체크아웃 시안 최종본';
const box = (page, sel) => page.locator(sel).first().boundingBox();

for (const width of [390, 768, 1150, 1280, 1413]) {
  test('TPL 작업 공간 배치 ' + width, async ({ page }, info) => {
    const ok = async (name) => {
      expect((await checkLayout(page, { width })).fails, name).toEqual([]);
      await page.screenshot({ path: info.outputPath(name + '.png') });
    };
    await page.setViewportSize({ width, height: HEIGHT });
    await page.goto('/?deviceFiles=1');
    const nav = page.getByRole('navigation', { name: '작업 공간' });
    if (width < 1150) {
      await expect(page.getByText('데스크톱(폭 1150px 이상)에서 열어 주세요')).toBeVisible();
      await expect(nav).toBeHidden();
      await ok('mobile');
      return;
    }
    await page.waitForFunction(() => window.__DYH_TEST__);
    await page.evaluate(() => window.__DYH_TEST__.projectsIdle());

    // 편집기: 레일 44 + 레이어 204 + 캔버스 + 속성 256
    expect(await nav.boundingBox()).toEqual({ x: 0, y: 40, width: 44, height: HEIGHT - 40 });
    const layers = await box(page, '.layers'), stage = await box(page, '.stage'), props = await box(page, '.properties');
    expect([layers.x, layers.width, props.width, props.x + props.width]).toEqual([44, 204, 256, width]);
    await ok('editor');
    await page.getByRole('button', { name: '작업 공간 펼치기' }).click();
    const over = await box(page, '#workspace-menu');
    expect([over.x, over.y, over.width, over.y + over.height]).toEqual([44, 40, 224, HEIGHT]);
    expect(await box(page, '.stage')).toEqual(stage);
    await ok('overlay');
    await page.keyboard.press('Escape');

    await page.locator('header.tabbar').getByRole('button', { name: '새 프로젝트' }).click();
    const dialog = page.getByRole('dialog', { name: '새 프로젝트' });
    await dialog.getByRole('textbox').fill(LONG);
    await dialog.getByRole('button', { name: '만들기' }).click();
    await expect(page.getByRole('tab', { name: LONG, selected: true })).toBeVisible();

    // 탐색: 사이드바 고정, 본문은 그 오른쪽 전부
    const side = width < 1280 ? 192 : 224;
    await nav.getByRole('button', { name: '템플릿', exact: true }).click();
    await expect(page.getByRole('heading', { name: '템플릿', exact: true })).toBeVisible();
    expect(await nav.boundingBox()).toEqual({ x: 0, y: 40, width: side, height: HEIGHT - 40 });
    const body = await box(page, '.templates');
    expect([body.x, body.y, body.width]).toEqual([side, 40, width - side]);
    await ok('templates');
    await nav.getByRole('button', { name: '최근 항목' }).click();
    const home = await box(page, 'section.home');
    expect([home.x, home.y, home.width]).toEqual([side, 40, width - side]);
    await ok('home');
    // 숨은 편집기는 가로 자리를 유지하고, 돌아오면 무대가 그대로다
    const hidden = await box(page, '.stage');
    expect([hidden.x, hidden.width]).toEqual([stage.x, stage.width]);
    await nav.getByRole('button', { name: '편집기', exact: true }).click();
    await expect(page.getByRole('tab', { name: LONG, selected: true })).toBeFocused();
    expect(await box(page, '.stage')).toEqual(stage);
  });
}
