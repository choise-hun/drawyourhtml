// TPL-1a 작업 공간 이동(명세 §2.2, V1, 계약 화면계약_TPL_작업공간.md): 사이드바·레일·덮개, 저장 실패 때 편집기 유지와 재시도,
// 숨은 캔버스 입력 차단, 같은 파일 복귀, 뒤로/앞으로 한 번 소비.
const { test, expect } = require('@playwright/test');
const { installFakeCloud } = require('./support/fake-cloud');

const hook = (p, name, ...args) => p.evaluate(([n, a]) => window.__DYH_TEST__[n](...a), [name, args]);
const nav = (p) => p.getByRole('navigation', { name: '작업 공간' });
const item = (p, name) => nav(p).getByRole('button', { name, exact: true });
const tabs = (p) => p.getByRole('tablist', { name: '열린 프로젝트' }).getByRole('tab');
const templates = (p) => p.getByRole('heading', { name: '템플릿', exact: true });
const recent = (p) => p.getByRole('heading', { name: '프로젝트', exact: true });
const view = async (p) => (await hook(p, 'homeState')).view;
/** 장면 비교: 내보낸 시각만 뺀다 */
async function scene(p) {
  const { exportedAt, ...rest } = await hook(p, 'getScene');
  return rest;
}
async function idle(p) {
  await p.waitForFunction(() => window.__DYH_TEST__);
  return hook(p, 'projectsIdle');
}
async function importFile(p, title) {
  await p.locator('input[type=file]').setInputFiles({
    name: title + '.html',
    mimeType: 'text/html',
    buffer: Buffer.from(
      '<style>body{margin:0;background:#abcdee;height:300px}button,p{position:absolute;left:30px;margin:0}button{top:20px;width:120px;height:48px}p{top:120px;font-size:72px}</style>' +
        `<button>담기</button><p>${title} 문구</p>`
    ),
  });
  await expect.poll(async () => (await hook(p, 'getScene'))?.source.fileName).toBe(title + '.html');
  await expect.poll(() => hook(p, 'saveStatus')).toBe('saved');
  return (await hook(p, 'frameState')).documentId;
}
async function create(p, name) {
  await p.locator('header.tabbar').getByRole('button', { name: '새 프로젝트' }).click();
  const dialog = p.getByRole('dialog', { name: '새 프로젝트' });
  await dialog.getByRole('textbox').fill(name);
  await dialog.getByRole('button', { name: '만들기' }).click();
  await expect(p.getByRole('tab', { name, selected: true })).toBeVisible();
  await idle(p);
}
/** 저장 대기 중인 편집 하나를 만들고 그 저장을 붙잡는다 */
async function dirtyHeld(p) {
  await hook(p, 'saveDelay', 60000);
  await hook(p, 'holdSave');
  await p.locator('.layer').first().click();
  await p.keyboard.press('Shift+ArrowRight');
}

test.beforeEach(async ({ page }) => {
  await page.goto('/?deviceFiles=1');
  await idle(page);
});

test('TPL V1 저장 실패면 편집기를 유지하고 다시 시도하면 이동하며, 숨은 캔버스는 입력을 받지 않고 같은 파일로 돌아온다', async ({ page }) => {
  await importFile(page, '첫 파일');
  const did = await importFile(page, '둘째 파일');
  const before = await scene(page);
  await dirtyHeld(page);
  const edited = await scene(page);
  expect(edited).not.toEqual(before);

  await item(page, '템플릿').click();
  await expect.poll(() => hook(page, 'heldSave')).toBe(1);
  // 이동 중에는 다시 누를 수 없다
  await expect(item(page, '템플릿')).toHaveAttribute('aria-disabled', 'true');
  await hook(page, 'releaseSave', true);
  const alert = page.getByRole('alert').filter({ hasText: '이동하지 않았어요' });
  await expect(alert).toBeVisible();
  expect(await view(page)).toBe('editor');
  await expect(page.locator('.editor-area')).not.toHaveAttribute('inert');
  expect(await scene(page)).toEqual(edited);

  await alert.getByRole('button', { name: '다시 시도' }).click();
  await expect(templates(page)).toBeFocused();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(await view(page)).toBe('templates');
  expect(await hook(page, 'saveStatus')).toBe('saved');
  await expect(item(page, '템플릿')).toHaveAttribute('aria-current', 'page');

  // 숨은 편집기: inert, 단축키·내보내기·드롭이 닿지 않는다
  await expect(page.locator('.editor-area')).toHaveAttribute('inert');
  await expect(page.locator('.editor-area')).toBeHidden();
  let downloads = 0;
  page.on('download', () => downloads++);
  for (const key of ['Delete', 'Backspace', 'ArrowRight', 'Control+z', 'Control+c', 'Control+v', 'Control+d', 'Control+Shift+E']) await page.keyboard.press(key);
  await page.evaluate(() => {
    document.activeElement?.blur();
  });
  for (const key of ['Delete', 'ArrowRight', 'Control+v', 'Control+Shift+E']) await page.keyboard.press(key);
  const settled = await hook(page, 'importsSettled');
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(['<p>새는 파일</p>'], 'leak.html', { type: 'text/html' }));
    document.querySelector('.desktop').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
  });
  await idle(page);
  expect(await hook(page, 'importsSettled')).toBe(settled);
  expect(downloads).toBe(0);
  expect(await scene(page)).toEqual(edited);

  // 편집기: 마지막 파일로 복귀, 탭 중복 없음, 초점은 선택된 탭
  await item(page, '편집기').click();
  await expect(page.getByRole('tab', { name: '기본 프로젝트', selected: true })).toBeFocused();
  await expect(tabs(page)).toHaveCount(1);
  expect((await hook(page, 'frameState')).documentId).toBe(did);
  expect(await scene(page)).toEqual(edited);
  await page.locator('.layer').first().click();
  await page.keyboard.press('ArrowRight');
  expect(await scene(page)).not.toEqual(edited);
});

test('TPL 캔버스 글자 편집 중에 이동해도 편집이 확정되고 이후 입력이 새지 않는다', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await importFile(page, '글자');
  const start = await scene(page);
  const { id, bbox } = start.nodes.find((n) => n.text?.content === '글자 문구');
  // 아트보드는 무대 왼쪽 위 16px에서 시작한다: 글자 가운데를 더블클릭해 캔버스 글자 편집에 들어간다
  const stage = await page.locator('.upper-canvas').boundingBox();
  const { zoom } = await hook(page, 'viewState');
  await page.mouse.dblclick(stage.x + 16 + (bbox.x + bbox.w / 2) * zoom, stage.y + 16 + (bbox.y + bbox.h / 2) * zoom);
  await expect(page.locator('textarea[data-fabric="textarea"]')).toBeFocused();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('changed');
  await item(page, '템플릿').click();
  await expect(templates(page)).toBeVisible();
  await page.keyboard.type('leak');
  const node = (await scene(page)).nodes.find((n) => n.id === id);
  expect(node.text.content).toBe('changed');
  expect(errors).toEqual([]);
  await page.reload();
  await idle(page);
  expect((await scene(page)).nodes.find((n) => n.id === id).text.content).toBe('changed');
});

test('TPL 덮개는 캔버스 좌표를 바꾸지 않고 ×·Esc·바깥 클릭·항목 선택으로 닫힌다', async ({ page }) => {
  await importFile(page, '덮개');
  await create(page, '둘째');
  const measure = () => page.evaluate(() => ({
    stage: document.querySelector('.stage').getBoundingClientRect().toJSON(),
    zoom: window.__DYH_TEST__.viewState().zoom,
  }));
  const before = await measure();
  const open = page.getByRole('button', { name: '작업 공간 펼치기' });
  const menu = page.locator('#workspace-menu');
  await open.click();
  await expect(open).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('button', { name: '작업 공간 닫기' })).toBeFocused();
  expect(await measure()).toEqual(before);
  await expect(menu.getByRole('button', { name: '둘째', exact: true })).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(open).toBeFocused();

  await open.click();
  await page.getByRole('button', { name: '작업 공간 닫기' }).click();
  await expect(menu).toHaveCount(0);
  await expect(open).toBeFocused();

  await open.click();
  await page.mouse.click(before.stage.x + before.stage.width - 40, before.stage.y + 300);
  await expect(menu).toHaveCount(0);

  // 다른 열린 프로젝트로 바로 이동하고, 돌아와도 덮개는 닫혀 있다
  await open.click();
  await menu.getByRole('button', { name: '기본 프로젝트', exact: true }).click();
  await expect(page.getByRole('tab', { name: '기본 프로젝트', selected: true })).toBeFocused();
  await expect(menu).toHaveCount(0);
  await expect(tabs(page)).toHaveCount(2);

  await open.click();
  await menu.getByRole('button', { name: '최근 항목' }).click();
  await expect(recent(page)).toBeFocused();
  await item(page, '편집기').click();
  await expect(page.getByRole('tab', { name: '기본 프로젝트', selected: true })).toBeVisible();
  await expect(menu).toHaveCount(0);
});

test('TPL 사이드바 검색은 프로젝트명만 찾고, 열린 프로젝트가 없으면 최근 항목으로 안내한다', async ({ page }) => {
  await create(page, '견적서');
  await item(page, '템플릿').click();
  await expect(templates(page)).toBeFocused();
  // 템플릿에서는 Enter로 최근 항목을 연다. 입력은 유지하고 초점도 검색칸에 남는다
  const search = nav(page).getByRole('searchbox', { name: '프로젝트 검색' });
  await expect(page.getByRole('searchbox', { name: '프로젝트 검색' })).toHaveCount(1);
  await search.fill('견적');
  await expect(templates(page)).toBeVisible();
  await search.press('Enter');
  await expect(recent(page)).toBeVisible();
  await expect(search).toBeFocused();
  await expect(page.locator('.home-card')).toHaveCount(1);
  await search.fill('없는 이름');
  await page.getByRole('button', { name: '검색 초기화' }).click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await expect(page.locator('.home-card')).toHaveCount(2);

  // 편집기에 다녀오면 검색어를 비운다
  await search.fill('견적');
  await item(page, '편집기').click();
  await expect(page.getByRole('tab', { name: '견적서', selected: true })).toBeVisible();
  await item(page, '템플릿').click();
  await expect(search).toHaveValue('');

  for (const name of ['견적서', '기본 프로젝트']) await page.getByRole('tab', { name }).press('Delete');
  await expect(tabs(page)).toHaveCount(0);
  await expect(nav(page).getByText('열린 프로젝트가 없어요')).toBeVisible();
  await item(page, '편집기').click();
  await expect(recent(page)).toBeFocused();
  await expect(item(page, '편집기')).toHaveAttribute('aria-disabled', 'true');
});

test('TPL 게시된 파일에서 템플릿으로 나가면 URL을 풀고 뒤로·앞으로가 한 번씩 되돌린다', async ({ page }) => {
  await installFakeCloud(page);
  await page.goto('/?deviceFiles=1');
  await idle(page);
  await importFile(page, '게시');
  await page.getByRole('button', { name: '이 기기에만 저장 ▾' }).click();
  await page.getByRole('dialog', { name: '로컬 모드' }).getByRole('button', { name: 'Google로 계속' }).click();
  const offer = page.getByRole('dialog', { name: '이 기기의 프로젝트 1개를 클라우드에 올릴까요?' });
  await offer.getByRole('button', { name: '올리기' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
  await expect(page.locator('.save-state')).toHaveText('저장됨 · 동기화됨');

  await item(page, '템플릿').click();
  await expect(templates(page)).toBeVisible();
  await item(page, '편집기').click();
  await expect(page).toHaveURL(/projectId=.+documentId=/);
  const linked = page.url();
  await item(page, '템플릿').click();
  await expect(templates(page)).toBeVisible();
  await expect(page).not.toHaveURL(/projectId=/);

  await page.goBack();
  await expect(page).toHaveURL(linked);
  await expect(page.getByRole('tab', { name: '기본 프로젝트', selected: true })).toBeVisible();
  await page.goForward();
  await expect(templates(page)).toBeVisible();
  await expect(page).not.toHaveURL(/projectId=/);

  // 같은 주소에서 최근 항목으로 옮긴 뒤에는 앞으로 가도 최근 항목이다
  await item(page, '최근 항목').click();
  await expect(recent(page)).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('tab', { name: '기본 프로젝트', selected: true })).toBeVisible();
  await page.goForward();
  await expect(recent(page)).toBeVisible();
});
