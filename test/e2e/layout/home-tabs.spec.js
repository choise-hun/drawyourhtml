// F6-1 배치 약속(명세 §3.6, 시안 `#align`): 상단 탭 바·사이드바 프로젝트 헤더·접힘 플로팅·내보내기 자리·Home 그리드/리스트·
// 메뉴·이름 변경 창. 기준 폭 390·768·1150·1280(높이 900) + 탭 8개는 1440·1920도 본다(T8).
const { test, expect } = require('@playwright/test');
const { checkLayout } = require('../support/layout-check');

const HEIGHT = 900;
const ok = async (page, width) => expect((await checkLayout(page, { width })).fails).toEqual([]);
const LONG = '결제 플로우 v2 — 모바일 체크아웃 시안 최종본';

async function ready(page) {
  await page.waitForFunction(() => window.__DYH_TEST__);
  await page.evaluate(() => window.__DYH_TEST__.projectsIdle());
}
/** 탭 바 `+` → 이름 입력 창 → Enter. 새 탭이 선택되고 편집기가 열릴 때까지 기다린다. */
async function create(page, name) {
  await page.locator('header.tabbar').getByRole('button', { name: '새 프로젝트' }).click();
  const dialog = page.getByRole('dialog', { name: '새 프로젝트' });
  await dialog.getByRole('textbox').fill(name);
  await dialog.getByRole('textbox').press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('tab', { name, selected: true })).toBeVisible();
  await ready(page);
}

for (const width of [390, 768, 1150, 1280]) {
  test('편집기 탭 바·사이드바 헤더·내보내기 자리 ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: HEIGHT });
    await page.goto('/');
    if (width < 1150) {
      await expect(page.getByText('데스크톱(폭 1150px 이상)에서 열어 주세요')).toBeVisible();
      await expect(page.getByRole('tablist', { name: '열린 프로젝트' })).toBeHidden();
      await ok(page, width);
      await page.screenshot({ path: info.outputPath('mobile.png') });
      return;
    }
    await ready(page);
    const bar = page.locator('header.tabbar');
    expect((await bar.boundingBox()).height).toBe(40);
    await expect(page.getByRole('tab', { name: '기본 프로젝트', selected: true })).toBeVisible();
    // D10: 48px 주 버튼은 속성 패널 머리(전폭 224)
    const exp = page.getByRole('button', { name: '내보내기' });
    const eb = await exp.boundingBox();
    const props = await page.locator('.properties').boundingBox();
    expect(eb.height).toBe(48);
    expect(Math.abs(eb.width - 224)).toBeLessThanOrEqual(1); // 256 − 테두리 1 − 좌우 16
    expect(eb.x).toBeGreaterThanOrEqual(props.x);
    expect(bar.getByRole('button', { name: '내보내기' })).toHaveCount(0);
    await ok(page, width);
    await page.screenshot({ path: info.outputPath('editor.png') });

    // 프로젝트 메뉴 + 렌더 폭 서브메뉴
    await page.getByRole('button', { name: '프로젝트 메뉴' }).click();
    const menu = page.getByRole('menu', { name: '프로젝트 메뉴' });
    await expect(menu.getByRole('menuitem', { name: /HTML 가져오기/ })).toBeFocused();
    await menu.getByRole('menuitem', { name: /렌더 폭/ }).click();
    await expect(page.getByRole('menuitemradio', { name: '1440px', checked: true })).toBeFocused();
    await ok(page, width);
    await page.screenshot({ path: info.outputPath('menu-width.png') });
    await page.keyboard.press('Escape');
    await expect(menu.getByRole('menuitem', { name: /렌더 폭/ })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(page.getByRole('button', { name: '프로젝트 메뉴' })).toBeFocused();

    // 이름 변경 창(360px, 입력 36px)
    await page.getByRole('button', { name: '프로젝트 메뉴' }).click();
    await page.getByRole('menuitem', { name: '이름 변경' }).click();
    const dialog = page.getByRole('dialog', { name: '이름 변경' });
    await expect(dialog.getByRole('textbox')).toBeFocused();
    expect(Math.round((await dialog.boundingBox()).width)).toBe(360);
    expect((await dialog.getByRole('textbox').boundingBox()).height).toBe(36);
    await ok(page, width);
    await page.screenshot({ path: info.outputPath('rename.png') });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // D7: 사이드바 접힘 → 캔버스 좌상단 플로팅 [◧] [프로젝트명 ▾]
    await page.getByRole('button', { name: '좌측 패널' }).click();
    await expect(page.locator('.layers')).toHaveCount(0);
    const float = page.getByRole('button', { name: /^프로젝트 메뉴/ });
    await expect(float).toContainText('기본 프로젝트');
    const fb = await float.boundingBox();
    const stage = await page.locator('.stage').boundingBox();
    expect(fb.y - stage.y).toBe(12);
    expect(fb.height).toBe(32);
    await ok(page, width);
    await page.screenshot({ path: info.outputPath('collapsed.png') });
    await float.click();
    await expect(page.getByRole('menu', { name: '프로젝트 메뉴' })).toBeVisible();
    await ok(page, width);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '좌측 패널' }).click();
    await expect(page.locator('.layers')).toBeVisible();

    // D10: 미리보기 모드에서는 속성 패널이 숨고 48px `내보내기`가 캔버스 우상단(우 16·위 12)에 플로팅된다.
    await page.locator('input[type=file]').setInputFiles({
      name: 'preview-pos.html',
      mimeType: 'text/html',
      buffer: Buffer.from(
        '<!doctype html><html><head><style>body{margin:0;padding:48px;display:flex;flex-direction:column;gap:48px;background:#F2F2F0}[data-dyh-state]{position:relative;width:390px;min-height:844px;overflow:hidden;background:#FFFFFF}</style></head>' +
          '<body data-dyh-spec="1" data-dyh-width="390">' +
          '<section data-dyh-variant="A" data-dyh-label="기본" data-dyh-recommended><div data-dyh-state="default" data-dyh-state-label="기본"><button style="position:absolute;left:20px;top:100px;width:100px;height:40px;margin:0">확인</button></div></section>' +
          '<section data-dyh-variant="B" data-dyh-label="대안"><div data-dyh-state="default" data-dyh-state-label="기본"><button style="position:absolute;left:120px;top:100px;width:100px;height:40px;margin:0">대안</button></div></section>' +
          '<section data-dyh-variant="C" data-dyh-label="셋째"><div data-dyh-state="default" data-dyh-state-label="기본"><button style="position:absolute;left:220px;top:100px;width:100px;height:40px;margin:0">셋째</button></div></section>' +
          '</body></html>'
      ),
    });
    await expect(page.getByRole('button', { name: '미리보기' })).toBeVisible();
    await page.getByRole('button', { name: '미리보기' }).click();
    await expect(page.locator('.properties')).toHaveCount(0);
    const previewExp = page.getByRole('button', { name: '내보내기' });
    await expect(previewExp).toBeVisible();
    const peb = await previewExp.boundingBox();
    const pStage = await page.locator('.stage').boundingBox();
    expect(peb.height).toBe(48);
    expect(Math.abs(peb.y - pStage.y - 12)).toBeLessThanOrEqual(2);
    expect(Math.abs(pStage.x + pStage.width - (peb.x + peb.width) - 16)).toBeLessThanOrEqual(2);
    await ok(page, width);
    await page.screenshot({ path: info.outputPath('preview-export.png') });
  });
}

for (const width of [1150, 1280, 1440, 1920]) {
  test('탭 8개·긴 이름 균등 축소 ' + width, async ({ page }, info) => {
    test.setTimeout(60000);
    await page.setViewportSize({ width, height: HEIGHT });
    await page.goto('/');
    await ready(page);
    for (let i = 2; i <= 8; i++) await create(page, i === 2 ? LONG : '프로젝트 ' + i);
    const tabs = page.getByRole('tablist', { name: '열린 프로젝트' }).getByRole('tab');
    await expect(tabs).toHaveCount(8);
    const cells = await page.locator('.ptab').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()));
    for (const c of cells) {
      expect(c.width).toBeGreaterThanOrEqual(96);
      expect(c.width).toBeLessThanOrEqual(180);
      expect(Math.abs(c.width - cells[0].width)).toBeLessThanOrEqual(1);
    }
    // `+`는 마지막 탭 바로 뒤(탭 묶음이 남는 폭을 차지하지 않는다)
    const plus = await page.locator('header.tabbar').getByRole('button', { name: '새 프로젝트' }).boundingBox();
    expect(plus.x - (cells[7].x + cells[7].width)).toBeLessThanOrEqual(8);
    await ok(page, width);
    await page.screenshot({ path: info.outputPath('tabs-8.png') });
    // 9번째를 열면 가장 오래 비활성인 탭이 목록에서 닫힌다(D2)
    await create(page, '프로젝트 9');
    await expect(tabs).toHaveCount(8);
    await expect(page.getByRole('tab', { name: '기본 프로젝트' })).toHaveCount(0);
  });
}

for (const width of [1150, 1280]) {
  test('Home 그리드·리스트·카드 메뉴 ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: HEIGHT });
    await page.goto('/');
    await ready(page);
    for (let i = 2; i <= 6; i++) await create(page, i === 2 ? LONG : '프로젝트 ' + i);
    await page.getByRole('button', { name: '홈' }).click();
    await expect(page.getByRole('button', { name: '홈' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { name: '프로젝트' })).toBeVisible();
    await expect(page.getByRole('tab', { selected: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '내보내기' })).toHaveCount(0);
    // 범위 필터는 로그인 때만
    await expect(page.getByRole('group', { name: '범위' })).toHaveCount(0);
    const cards = page.locator('.home-card');
    await expect(cards).toHaveCount(6);
    const boxes = await cards.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()));
    const cols = new Set(boxes.filter((b) => Math.abs(b.top - boxes[0].top) < 1).map((b) => Math.round(b.left))).size;
    // TPL-1a 사이드바(1150: 192px, 1280: 224px)만큼 본문이 줄어 한 열씩 적다
    expect(cols).toBe(width === 1150 ? 3 : 4);
    await ok(page, width);
    await page.screenshot({ path: info.outputPath('home-grid.png') });

    // 카드 ⋯ 메뉴: 열기·이름 수정·삭제, Esc는 ⋯로 복귀
    const kebab = page.getByRole('button', { name: '프로젝트 3 메뉴' });
    await kebab.click();
    const menu = page.getByRole('menu', { name: '프로젝트 카드 메뉴' });
    await expect(menu.getByRole('menuitem')).toHaveText(['열기', '이름 수정', '삭제']);
    await ok(page, width);
    await page.screenshot({ path: info.outputPath('home-menu.png') });
    await page.keyboard.press('Escape');
    await expect(kebab).toBeFocused();

    await page.getByRole('button', { name: '리스트' }).click();
    await expect(page.getByRole('button', { name: '리스트' })).toHaveAttribute('aria-pressed', 'true');
    await ok(page, width);
    await page.screenshot({ path: info.outputPath('home-list.png') });

    await page.getByRole('searchbox', { name: '프로젝트 검색' }).fill('견적서');
    await expect(page.getByText('일치하는 프로젝트가 없어요')).toBeVisible();
    await ok(page, width);
    await page.screenshot({ path: info.outputPath('home-empty.png') });
    await page.getByRole('button', { name: '검색 초기화' }).click();
    await expect(cards).toHaveCount(6);
  });
}
