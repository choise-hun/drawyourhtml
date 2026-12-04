// F6-1 표적 동작(명세 §6 T1·T2·T5·T6, §4.2 썸네일): 탭 생성·전환·닫기·마지막 탭 → Home, `dyh:openTabs` 복원·손상 키,
// Home 카드 열기(중복 탭 없음), 비활성 프로젝트 이름 수정·삭제(열린 캔버스는 그대로).
const { test, expect } = require('@playwright/test');
const { installFakeCloud } = require('./support/fake-cloud');
const { openProjectMenu, setRenderWidth } = require('./support/project-ui');

const sample =
  '<style>body{margin:0;background:#abcdee;height:300px}button{position:absolute;left:30px;top:20px;width:120px;height:48px}</style><button>담기</button>';
const hook = (p, name, ...args) => p.evaluate(([n, a]) => window.__DYH_TEST__[n](...a), [name, args]);
async function idle(p) {
  await p.waitForFunction(() => window.__DYH_TEST__);
  return hook(p, 'projectsIdle');
}
const tabs = (p) => p.getByRole('tablist', { name: '열린 프로젝트' }).getByRole('tab');
async function create(p, name) {
  await p.locator('header.tabbar').getByRole('button', { name: '새 프로젝트' }).click();
  const dialog = p.getByRole('dialog', { name: '새 프로젝트' });
  await dialog.getByRole('textbox').fill(name);
  await dialog.getByRole('button', { name: '만들기' }).click();
  await expect(p.getByRole('tab', { name, selected: true })).toBeVisible();
  await idle(p);
}
const card = (p, name) => p.locator('.home-card').filter({ has: p.getByText(name, { exact: true }) });

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await idle(page);
});

test('탭 생성·전환·닫기·마지막 탭 Home·새로고침 복원(T1·T2·T5)', async ({ page }) => {
  await expect(tabs(page)).toHaveText(['기본 프로젝트']);
  await page.locator('input[type=file]').setInputFiles({ name: 'a.html', mimeType: 'text/html', buffer: Buffer.from(sample) });
  await expect(page.locator('.layer')).toHaveCount(1);
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  const first = await hook(page, 'activeProject');
  await create(page, '둘째');
  await expect(tabs(page)).toHaveText(['기본 프로젝트', '둘째']);

  // Home: 캔버스는 숨고 카드 2개. 저장된 프로젝트에는 썸네일(앱이 만든 PNG)이 생긴다.
  await page.getByRole('button', { name: '홈' }).click();
  await expect(page.getByRole('heading', { name: '프로젝트' })).toBeVisible();
  await expect(page.getByRole('tab', { selected: true })).toHaveCount(0);
  await expect(page.locator('.home-card')).toHaveCount(2);
  await expect(card(page, '기본 프로젝트').locator('img')).toHaveAttribute('src', /^data:image\/png;base64,/);
  await expect(card(page, '둘째').locator('img')).toHaveCount(0);

  // 이미 열린 프로젝트 카드는 탭을 새로 만들지 않고 활성화만(T5)
  await card(page, '기본 프로젝트').locator('.home-open').click();
  await expect(page.getByRole('tab', { name: '기본 프로젝트', selected: true })).toBeVisible();
  await expect(tabs(page)).toHaveCount(2);
  expect(await hook(page, 'activeProject')).toBe(first);
  await expect(page.locator('.layer')).toHaveCount(1);

  // 새로고침: 열린 탭과 활성 탭 복원(T2)
  await page.reload();
  await idle(page);
  await expect(tabs(page)).toHaveText(['기본 프로젝트', '둘째']);
  await expect(page.getByRole('tab', { name: '기본 프로젝트', selected: true })).toBeVisible();

  // 비활성 탭 닫기: 목록에서만 닫고 데이터는 남는다. 초점은 인접 탭으로.
  await page.getByRole('tab', { name: '둘째' }).hover();
  await page.getByRole('button', { name: '둘째 탭 닫기' }).click();
  await expect(tabs(page)).toHaveText(['기본 프로젝트']);
  await expect(page.getByRole('tab', { name: '기본 프로젝트' })).toBeFocused();
  // 마지막 탭 닫기 → Home, 프로젝트 2개는 그대로(T1)
  await page.getByRole('button', { name: '기본 프로젝트 탭 닫기' }).click();
  await expect(page.getByRole('heading', { name: '프로젝트' })).toBeVisible();
  await expect(page.getByRole('button', { name: '홈' })).toBeFocused();
  await expect(tabs(page)).toHaveCount(0);
  await expect(page.locator('.home-card')).toHaveCount(2);
  expect(await page.evaluate(() => localStorage.getItem('dyh:openTabs'))).toBe('[]');

  // 정상 빈 배열이면 Home으로 시작, 손상된 키면 최근 프로젝트 탭으로 시작
  await page.reload();
  await idle(page);
  await expect(page.getByRole('heading', { name: '프로젝트' })).toBeVisible();
  await page.evaluate(() => localStorage.setItem('dyh:openTabs', '{깨짐'));
  await page.reload();
  await idle(page);
  await expect(tabs(page)).toHaveCount(1);
  await expect(tabs(page).and(page.getByRole('tab', { selected: true }))).toHaveCount(1);
});

test('Home 카드 메뉴: 비활성 프로젝트 이름 수정·삭제(T6)', async ({ page }) => {
  await create(page, '둘째');
  const second = await hook(page, 'activeProject');
  await page.getByRole('button', { name: '홈' }).click();
  await expect(page.locator('.home-card')).toHaveCount(2);

  // 이름 수정: 창은 입력 전체 선택으로 열리고, 공백만이면 막는다. 바꾸면 카드·탭 이름이 함께 바뀐다.
  await page.getByRole('button', { name: '기본 프로젝트 메뉴' }).click();
  await page.getByRole('menuitem', { name: '이름 수정' }).click();
  const dialog = page.getByRole('dialog', { name: '이름 변경' });
  const field = dialog.getByRole('textbox');
  await expect(field).toBeFocused();
  await field.fill('   ');
  await field.press('Enter');
  await expect(dialog.getByRole('alert')).toHaveText('이름을 입력해 주세요.');
  await field.fill('첫째');
  await field.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: '기본 프로젝트 메뉴' })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: '첫째' })).toBeVisible();
  expect(await hook(page, 'activeProject')).toBe(second);

  // 삭제: 그 카드·탭만 사라지고 Home 유지, 열려 있던 프로젝트는 그대로
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: '첫째 메뉴' }).click();
  await page.getByRole('menuitem', { name: '삭제' }).click();
  await expect(page.locator('.home-card')).toHaveCount(1);
  await expect(page.getByRole('tab', { name: '첫째' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '프로젝트' })).toBeVisible();
  expect(await hook(page, 'activeProject')).toBe(second);
  // 마지막 1개는 삭제할 수 없다
  await page.getByRole('button', { name: '둘째 메뉴' }).click();
  await expect(page.getByRole('menuitem', { name: '삭제' })).toHaveAttribute('aria-disabled', 'true');
});

test('사이드바 ▾ 메뉴(가져오기·렌더 폭·내보내기·이름·삭제·올리기)와 단축키(T3)', async ({ page }) => {
  await installFakeCloud(page);
  await page.goto('/');
  await idle(page);

  // 비로그인에서는 '클라우드에 올리기'가 보이지 않고, 마지막 1개는 '프로젝트 삭제'가 비활성이다.
  let menu = await openProjectMenu(page);
  await expect(menu.getByRole('menuitem', { name: '클라우드에 올리기' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: '프로젝트 삭제' })).toHaveAttribute('aria-disabled', 'true');
  await expect(menu.getByRole('menuitem', { name: /내보내기/ })).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');

  // 렌더 폭을 390px로 바꾼 뒤 메뉴의 'HTML 가져오기…'로 가져오면 390px 보드가 된다.
  await setRenderWidth(page, 390);
  menu = await openProjectMenu(page);
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    menu.getByRole('menuitem', { name: /HTML 가져오기/ }).click(),
  ]);
  await chooser.setFiles({ name: 'menu-import.html', mimeType: 'text/html', buffer: Buffer.from(sample) });
  await expect.poll(async () => (await hook(page, 'getScene'))?.artboard?.width).toBe(390);

  // Ctrl+Shift+E 단축키 및 메뉴 '내보내기…'로 내보내기 동작
  const [dlKey] = await Promise.all([
    page.waitForEvent('download'),
    page.keyboard.press('Control+Shift+E'),
  ]);
  expect(dlKey.suggestedFilename()).toMatch(/\.png$/);

  menu = await openProjectMenu(page);
  const [dlMenu] = await Promise.all([
    page.waitForEvent('download'),
    menu.getByRole('menuitem', { name: /내보내기/ }).click(),
  ]);
  expect(dlMenu.suggestedFilename()).toMatch(/\.png$/);

  // 로그인하면 '클라우드에 올리기'가 메뉴에 표시된다.
  await page.getByRole('button', { name: '이 기기에만 저장 ▾' }).click();
  await page.getByRole('dialog', { name: '로컬 모드' }).getByRole('button', { name: 'Google로 계속' }).click();
  const uploadDialog = page.getByRole('dialog', { name: '이 기기의 프로젝트 1개를 클라우드에 올릴까요?' });
  await expect(uploadDialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(uploadDialog).toHaveCount(0);
  menu = await openProjectMenu(page);
  await expect(menu.getByRole('menuitem', { name: '클라우드에 올리기' })).toBeVisible();
});

test('프로젝트 메뉴의 Delete·Backspace는 레이어를 보존하고 Space는 항목을 실행한다', async ({ page }) => {
  await page.locator('input[type=file]').setInputFiles({ name: 'menu-keys.html', mimeType: 'text/html', buffer: Buffer.from(sample) });
  const layer = page.locator('.layer');
  await layer.click();
  await expect(layer).toHaveAttribute('aria-pressed', 'true');
  const before = (await hook(page, 'getScene')).nodes;
  const menu = await openProjectMenu(page);
  const rename = menu.getByRole('menuitem', { name: '이름 변경' });
  await rename.focus();

  for (const key of ['Delete', 'Backspace']) {
    await page.keyboard.press(key);
    expect.soft((await hook(page, 'getScene')).nodes).toEqual(before);
  }
  await page.keyboard.press('Space');
  await expect(page.getByRole('dialog', { name: '이름 변경' })).toBeVisible();
});

test('사이드바 접힘 플로팅 복귀 버튼에서 메뉴·HTML 가져오기·패널 재열기(T4)', async ({ page }) => {
  await page.getByRole('button', { name: '좌측 패널' }).click();
  await expect(page.locator('.layers')).toHaveCount(0);

  const floatMenuBtn = page.getByRole('button', { name: /^프로젝트 메뉴/ });
  await expect(floatMenuBtn).toBeVisible();
  await floatMenuBtn.click();
  const menu = page.getByRole('menu', { name: '프로젝트 메뉴' });
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    menu.getByRole('menuitem', { name: /HTML 가져오기/ }).click(),
  ]);
  await chooser.setFiles({ name: 'float-import.html', mimeType: 'text/html', buffer: Buffer.from(sample) });
  await expect.poll(async () => (await hook(page, 'getScene'))?.source.fileName).toBe('float-import.html');

  await page.getByRole('button', { name: '좌측 패널' }).click();
  await expect(page.locator('.layers')).toBeVisible();
  await expect(page.locator('.layer')).toHaveCount(1);
});

test('Home 전환 전 flush() 보장: 저장 실패 시 Home 이동 중단(T7)', async ({ page }) => {
  await page.locator('input[type=file]').setInputFiles({ name: 't7.html', mimeType: 'text/html', buffer: Buffer.from(sample) });
  await expect(page.locator('.layer')).toHaveCount(1);
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');

  await hook(page, 'saveDelay', 60000);
  await hook(page, 'holdSave');
  await page.locator('.layer').first().click();
  await page.keyboard.press('Shift+ArrowRight');

  await page.getByRole('button', { name: '홈' }).click();
  await expect.poll(() => hook(page, 'heldSave')).toBe(1);
  await hook(page, 'releaseSave', true);
  await expect(page.locator('.save-state')).toHaveText('저장 실패');
  await expect(page.getByRole('heading', { name: '프로젝트' })).toHaveCount(0);
  expect((await hook(page, 'homeState')).view).toBe('editor');

  // 다시 편집·정상 저장 후에는 Home으로 이동한다.
  await hook(page, 'saveDelay', 50);
  await page.locator('.layer').first().click();
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  await page.getByRole('button', { name: '홈' }).click();
  await expect(page.getByRole('heading', { name: '프로젝트' })).toBeVisible();
});

test('탭 수동 활성화(←/→/Home/End·Enter/Space·Delete) 및 내보내기 키 충돌(T8)', async ({ page }) => {
  await create(page, '둘째');
  await create(page, '셋째');
  const firstTab = page.getByRole('tab', { name: '기본 프로젝트' });
  const secondTab = page.getByRole('tab', { name: '둘째' });
  const thirdTab = page.getByRole('tab', { name: '셋째' });

  // ←/→/Home/End는 초점만 이동하고 활성 탭은 바꾸지 않는다(수동 활성화).
  await expect(page.locator('header.tabbar').getByRole('button', { name: '새 프로젝트' })).toBeFocused();
  await thirdTab.focus();
  await expect(thirdTab).toBeFocused();
  await thirdTab.press('ArrowLeft');
  await expect(secondTab).toBeFocused();
  await expect(thirdTab).toHaveAttribute('aria-selected', 'true');
  await secondTab.press('Home');
  await expect(firstTab).toBeFocused();
  await expect(thirdTab).toHaveAttribute('aria-selected', 'true');
  await firstTab.press('End');
  await expect(thirdTab).toBeFocused();
  await thirdTab.press('Home');
  await firstTab.press('Enter');
  await expect(firstTab).toHaveAttribute('aria-selected', 'true');

  // Space로도 활성화, Delete로 탭 닫기
  await firstTab.press('ArrowRight');
  await secondTab.press('Space');
  await expect(secondTab).toHaveAttribute('aria-selected', 'true');
  await secondTab.press('Delete');
  await expect(tabs(page)).toHaveText(['기본 프로젝트', '셋째']);

  // 메뉴·모달·텍스트 입력란에서는 Ctrl+Shift+E가 내보내기를 실행하지 않는다.
  await page.locator('input[type=file]').setInputFiles({ name: 't8.html', mimeType: 'text/html', buffer: Buffer.from(sample) });
  await expect(page.locator('.layer')).toHaveCount(1);
  let downloads = 0;
  page.on('download', () => downloads++);

  // 1) 프로젝트 메뉴 열림 중
  await openProjectMenu(page);
  await page.keyboard.press('Control+Shift+E');
  await page.keyboard.press('Escape');
  expect(downloads).toBe(0);

  // 2) 이름 변경 모달 열림 중
  const menu = await openProjectMenu(page);
  await menu.getByRole('menuitem', { name: '이름 변경' }).click();
  await expect(page.getByRole('dialog', { name: '이름 변경' })).toBeVisible();
  await page.keyboard.press('Control+Shift+E');
  await page.keyboard.press('Escape');
  expect(downloads).toBe(0);

  // 3) 텍스트 입력란(속성 패널 input) 포커스 중
  await page.locator('.layer').first().click();
  await page.locator('.properties input').first().focus();
  await page.keyboard.press('Control+Shift+E');
  expect(downloads).toBe(0);
});

test('썸네일 렌더 경합(새 저장·문서 교체·이름 변경·삭제·계정 변경) 및 렌더 오류 격리(T11)', async ({ page }) => {
  await page.locator('input[type=file]').setInputFiles({ name: 't11.html', mimeType: 'text/html', buffer: Buffer.from(sample) });
  await expect(page.locator('.layer')).toHaveCount(1);
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  const firstId = await hook(page, 'activeProject');

  // ① toDataURL 오류 시에도 저장 상태와 프로젝트 데이터는 성공으로 유지된다.
  await page.evaluate(() => {
    window.__origToDataURL = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function () {
      throw new Error('thumb render fail');
    };
  });
  const settledBeforeErr = await hook(page, 'thumbsSettled');
  await page.locator('.layer').first().click();
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  await expect.poll(() => hook(page, 'thumbsSettled')).toBeGreaterThan(settledBeforeErr);
  expect((await hook(page, 'projectList')).find((p) => p.id === firstId).thumb).toBe(0);

  // ② 썸네일 렌더를 보류한 채 이름 변경·새 저장이 일어나도 최신 그림만 남고 이름은 유지된다.
  await page.evaluate(() => {
    window.__thumbResolvers = [];
    HTMLCanvasElement.prototype.toDataURL = function (...args) {
      const val = window.__origToDataURL.apply(this, args);
      return new Promise((resolve) => window.__thumbResolvers.push(() => resolve(val)));
    };
  });
  const settledBeforeHold = await hook(page, 'thumbsSettled');
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  await page.waitForFunction(() => window.__thumbResolvers.length >= 1);

  const menu = await openProjectMenu(page);
  await menu.getByRole('menuitem', { name: '이름 변경' }).click();
  const dlg = page.getByRole('dialog', { name: '이름 변경' });
  await dlg.getByRole('textbox').fill('새 이름 유지');
  await dlg.getByRole('button', { name: '변경' }).click();
  await expect(dlg).toHaveCount(0);

  await page.evaluate(() => {
    HTMLCanvasElement.prototype.toDataURL = window.__origToDataURL;
    while (window.__thumbResolvers.length) window.__thumbResolvers.shift()();
  });
  await expect.poll(() => hook(page, 'thumbsSettled')).toBeGreaterThan(settledBeforeHold);
  const infoAfterRename = (await hook(page, 'projectList')).find((p) => p.id === firstId);
  expect(infoAfterRename.name).toBe('새 이름 유지');
  expect(infoAfterRename.thumb).toBeGreaterThan(0);

  // ③ 썸네일 렌더 보류 중 프로젝트를 삭제하면 늦은 썸네일이 삭제된 행을 되살리지 않는다.
  await create(page, '지울 프로젝트');
  const doomedId = await hook(page, 'activeProject');
  await page.locator('input[type=file]').setInputFiles({ name: 'doomed.html', mimeType: 'text/html', buffer: Buffer.from(sample) });
  await expect(page.locator('.layer')).toHaveCount(1);
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  await page.evaluate(() => {
    window.__thumbResolvers = [];
    HTMLCanvasElement.prototype.toDataURL = function (...args) {
      const val = window.__origToDataURL.apply(this, args);
      return new Promise((resolve) => window.__thumbResolvers.push(() => resolve(val)));
    };
  });
  await page.locator('.layer').first().click();
  await page.keyboard.press('Shift+ArrowRight');
  await page.waitForFunction(() => window.__thumbResolvers.length >= 1);
  const settledBeforeDel = await hook(page, 'thumbsSettled');
  page.once('dialog', (d) => d.accept());
  const m2 = await openProjectMenu(page);
  await m2.getByRole('menuitem', { name: '프로젝트 삭제' }).click();
  await expect(tabs(page)).toHaveText(['새 이름 유지']);
  await page.evaluate(() => {
    HTMLCanvasElement.prototype.toDataURL = window.__origToDataURL;
    while (window.__thumbResolvers.length) window.__thumbResolvers.shift()();
  });
  await expect.poll(() => hook(page, 'thumbsSettled')).toBeGreaterThan(settledBeforeDel);
  expect((await hook(page, 'projectList')).some((p) => p.id === doomedId)).toBe(false);
});
