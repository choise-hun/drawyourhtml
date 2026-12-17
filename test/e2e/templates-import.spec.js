// TPL-1c 적재(명세 §6.1·§6.3, V3·V4·V7): 화면·표준 시안·부품을 새 파일·파츠로 더하고, 기존 파일은 그대로 둔다.
// 손상 원본·중복 클릭·저장 실패·취소·권한 철회에서 추가 0건.
const { test, expect } = require('@playwright/test');
const { installFakeCloud } = require('./support/fake-cloud');

const hook = (page, name, ...args) => page.evaluate(([n, a]) => window.__DYH_TEST__[n](...a), [name, args]);
const nav = (p) => p.getByRole('navigation', { name: '작업 공간' });
const picker = (p) => p.getByRole('button', { name: /^시안 파일 목록/ });
const files = (p) => p.getByRole('navigation', { name: '시안 파일' }).getByRole('button').filter({ hasText: '.html' });
const target = (p) => p.getByRole('dialog', { name: /어느 프로젝트/ });
const targets = (p) => target(p).getByRole('list', { name: '편집 가능한 프로젝트' }).getByRole('button');
const importButton = (p) => p.getByRole('button', { name: /^(편집기로 가져오기|파츠로 추가)$/ });
const scene = (p) => hook(p, 'getScene');
const sceneName = async (p) => (await scene(p))?.source.fileName;

async function idle(page) {
  await page.waitForFunction(() => window.__DYH_TEST__);
  return hook(page, 'projectsIdle');
}
async function start(page, query = '/?deviceFiles=1') {
  await page.goto(query);
  await idle(page);
}
async function addFile(page, title) {
  await page.locator('input[type=file]').setInputFiles({
    name: title + '.html', mimeType: 'text/html',
    buffer: Buffer.from(`<body style="margin:0;height:400px"><button style="position:absolute;left:30px;top:20px">편집 ${title}</button></body>`),
  });
  await expect.poll(() => sceneName(page)).toBe(title + '.html');
}
/** 템플릿 상세를 열고 원본을 다 읽을 때까지 기다린다 */
async function detail(page, title) {
  await nav(page).getByRole('button', { name: '템플릿', exact: true }).click();
  const all = page.getByRole('navigation', { name: '템플릿 경로' }).getByRole('button', { name: '전체' });
  await all.click();
  await page.locator('.tpl-card', { hasText: title }).getByRole('button').click();
  await expect(importButton(page)).toBeEnabled();
}
async function importHere(page) {
  await importButton(page).click();
  await targets(page).first().click();
  await expect(target(page)).toHaveCount(0);
}
async function fileNames(page) {
  await picker(page).click();
  await expect(files(page).first()).toBeVisible();
  const names = await files(page).allTextContents();
  await page.keyboard.press('Escape');
  return names;
}
async function pick(page, title) {
  await picker(page).click();
  await files(page).filter({ hasText: title + '.html' }).click();
  await expect.poll(() => sceneName(page)).toBe(title + '.html');
}

test('TPL V3 단일 화면·표준 시안·부품을 더해도 기존 파일 2개는 그대로이고 새로고침에 남는다', async ({ page }) => {
  await start(page);
  await addFile(page, 'Alpha');
  const alpha = await scene(page);
  await addFile(page, 'Beta');
  const beta = await scene(page);

  await detail(page, '주문 목록');
  await importHere(page);
  await expect.poll(() => sceneName(page)).toBe('주문 목록.html');
  const orderId = (await hook(page, 'frameState')).documentId;
  expect((await scene(page)).nodes.map((n) => n.text?.content)).toContain('주문 등록');
  // 상태별 안내는 새 프레임도 객체도 되지 않는다
  expect((await scene(page)).nodes.map((n) => n.text?.content)).not.toContain('다시 시도');

  await detail(page, '모바일 결제 3안');
  await importHere(page);
  await expect.poll(() => sceneName(page)).toBe('모바일 결제 3안.html');
  const spec = await hook(page, 'frameState');
  expect(spec.documentId).not.toBe(orderId);
  expect(spec.active).toEqual({ variantId: 'A', stateId: 'default' });
  // 확인 창(overlay)은 base와 함께 보존된다
  await page.getByRole('tab', { name: /확인 창/ }).click();
  await expect.poll(async () => (await hook(page, 'frameState')).active.variantId).toBe('B');
  await page.locator('select', { has: page.locator('option[value=confirm]') }).selectOption('confirm');
  await expect.poll(async () => (await hook(page, 'frameState')).active).toEqual({ variantId: 'B', stateId: 'confirm' });
  expect((await scene(page)).nodes.map((n) => n.text?.content)).toContain('취소');

  const before = await fileNames(page);
  expect(before).toHaveLength(4);
  await detail(page, '검색 바');
  await importHere(page);
  await expect(page.getByText('‘검색 바’ 파츠를 추가했어요', { exact: false })).toBeVisible();
  await expect(page.getByText('검색 바', { exact: true })).toBeVisible();
  expect(await fileNames(page)).toHaveLength(4);

  await pick(page, '주문 목록');
  const imported = JSON.stringify((await scene(page)).nodes);
  await page.locator('#tab-layers').click();
  await page.locator('.layer').last().click();
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(async () => JSON.stringify((await scene(page)).nodes)).not.toBe(imported);
  const edited = (await scene(page)).nodes;
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  await page.reload();
  await idle(page);
  expect(await fileNames(page)).toHaveLength(4);
  await pick(page, '주문 목록');
  expect((await scene(page)).nodes).toEqual(edited);
  await pick(page, 'Alpha');
  expect((await scene(page)).nodes).toEqual(alpha.nodes);
  await pick(page, 'Beta');
  expect((await scene(page)).nodes).toEqual(beta.nodes);
});

test('TPL V3 배포 원본은 모두 고른 폭으로 가져와진다', async ({ page }) => {
  await start(page);
  const screens = ['주문 목록', '예약 목록', '서비스 소개', '도움말 문서', '모바일 결제 3안'];
  for (const title of screens) {
    await detail(page, title);
    await importHere(page);
    await expect.poll(() => sceneName(page), { message: title }).toBe(title + '.html');
  }
  for (const title of ['데이터 표', '카드 목록']) {
    await detail(page, title);
    await importHere(page);
    await expect(page.getByText(`‘${title}’ 파츠를 추가했어요`, { exact: false })).toBeVisible();
  }
  // 폭을 바꾸면 그 폭으로 가져온다
  await detail(page, '예약 목록');
  await page.getByRole('group', { name: '미리보기 폭' }).getByRole('button', { name: '390px' }).click();
  await importHere(page);
  await expect.poll(async () => (await scene(page))?.source.viewportWidth).toBe(390);
  expect(await fileNames(page)).toHaveLength(screens.length + 1);
});

test('TPL V3 미리보기는 상태를 바꾸고 스크립트 없는 격리 문서다', async ({ page }) => {
  await start(page);
  await detail(page, '주문 목록');
  const view = page.frameLocator('iframe[title="주문 목록 미리보기"]');
  await expect(view.getByRole('button', { name: '주문 등록' })).toBeVisible();
  await expect(page.locator('.tpl-preview iframe')).toHaveAttribute('sandbox', '');
  await page.getByRole('group', { name: '미리보기 상태' }).getByRole('button', { name: '오류' }).click();
  await expect(view.getByText('주문을 불러오지 못했어요')).toBeVisible();
  // 미리보기를 바꿔도 브라우저 기록이 늘지 않아, 뒤로 한 번에 목록으로 돌아온다
  await page.getByRole('group', { name: '미리보기 상태' }).getByRole('button', { name: '로딩' }).click();
  await expect(view.getByText('불러오는 중…')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('list', { name: '템플릿 목록' })).toBeVisible();
});

test('TPL V3 파일 추가를 끈 조건에서는 기존 문서를 바꾸지 않는다', async ({ page }) => {
  await start(page, '/');
  await addFile(page, 'Alpha');
  const alpha = await scene(page);
  await detail(page, '주문 목록');
  await importButton(page).click();
  await targets(page).first().click();
  await expect(target(page).getByRole('alert')).toContainText('편집 가능한 프로젝트를 선택해 주세요');
  await target(page).getByRole('button', { name: '취소' }).click();
  await nav(page).getByRole('button', { name: '편집기', exact: true }).click();
  await expect.poll(() => sceneName(page)).toBe('Alpha.html');
  expect((await scene(page)).nodes).toEqual(alpha.nodes);
});

test('TPL V4 손상 원본은 미리보기와 가져오기에서 막고 새 프로젝트를 만들지 않는다', async ({ page }) => {
  await start(page);
  const broken = (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body>앱 화면</body>' });
  await page.route('**/templates/sources/order-list.html', broken);
  await nav(page).getByRole('button', { name: '템플릿', exact: true }).click();
  await page.locator('.tpl-card', { hasText: '주문 목록' }).getByRole('button').click();
  await expect(page.getByRole('alert')).toContainText('템플릿을 열 수 없어요');
  await expect(importButton(page)).toBeDisabled();
  await page.unroute('**/templates/sources/order-list.html', broken);
  await page.getByRole('button', { name: '다시 읽기' }).click();
  await expect(importButton(page)).toBeEnabled();

  // 미리보기 뒤에 원본이 바뀐 경우
  await page.route('**/templates/sources/order-list.html', broken);
  await importButton(page).click();
  await expect(targets(page)).toHaveCount(1);
  await target(page).getByRole('button', { name: '새 프로젝트' }).click();
  await page.getByRole('dialog', { name: '새 프로젝트' }).getByRole('button', { name: '만들고 가져오기' }).click();
  await expect(target(page).getByRole('alert')).toContainText('템플릿을 열 수 없어요');
  await expect(targets(page)).toHaveCount(1);
});

test('TPL V4 주석에만 일치하는 버전 표식이 있어도 다른 원본을 가져오지 않는다', async ({ page }) => {
  await start(page);
  await detail(page, '주문 목록');
  await page.route('**/templates/sources/order-list.html', (route) => route.fulfill({
    contentType: 'text/html',
    body: '<html data-dyh-template="order-list@2"><!-- data-dyh-template="order-list@1" --><body><button>다른 버전</button></body></html>',
  }));
  await importButton(page).click();
  await targets(page).first().click();
  await expect(target(page).getByRole('alert')).toContainText('템플릿을 열 수 없어요');
});

test('TPL V4 저장 실패는 부분 파일 없이 창에 남고 다시 고르면 한 번만 더해진다', async ({ page }) => {
  await start(page);
  await addFile(page, 'Alpha');
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  await detail(page, '모바일 결제 3안');
  await page.evaluate(() => {
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'frames') throw new DOMException('quota', 'QuotaExceededError');
      return add.apply(this, args);
    };
    window.__restoreAdd = () => (IDBObjectStore.prototype.add = add);
  });
  await importButton(page).click();
  await targets(page).first().click();
  await expect(target(page).getByRole('alert')).toContainText('저장하지 못했어요');
  await page.evaluate(() => window.__restoreAdd());
  await targets(page).first().dblclick();
  await expect(target(page)).toHaveCount(0);
  await expect.poll(() => sceneName(page)).toBe('모바일 결제 3안.html');
  expect(await fileNames(page)).toHaveLength(2);
});

test('TPL V4 저장 직전 취소와 V7 뒤로 가기 뒤에 늦게 끝난 준비는 아무것도 더하지 않는다', async ({ page }) => {
  await start(page);
  await addFile(page, 'Alpha');
  for (const leave of [
    () => target(page).getByRole('button', { name: '취소' }).click(),
    () => page.goBack(),
  ]) {
    await detail(page, '모바일 결제 3안');
    await hook(page, 'holdDocument');
    await importButton(page).click();
    await targets(page).first().click();
    await expect.poll(() => hook(page, 'heldDocument')).toBe(1);
    await expect(target(page).getByRole('status')).toHaveText('가져오는 중…');
    await expect(targets(page).first()).toBeDisabled();
    await leave();
    await expect(target(page)).toHaveCount(0);
    await hook(page, 'releaseDocument');
    await expect(page.getByRole('heading', { name: '템플릿', level: 1 })).toBeVisible();
  }
  await nav(page).getByRole('button', { name: '편집기', exact: true }).click();
  await expect.poll(() => sceneName(page)).toBe('Alpha.html');
  expect(await fileNames(page)).toHaveLength(1);
});

async function loggedIn(page) {
  const cloud = await installFakeCloud(page);
  await start(page);
  await addFile(page, 'Alpha');
  const pid = await hook(page, 'projectsIdle');
  await page.getByRole('button', { name: '이 기기에만 저장 ▾' }).click();
  await page.getByRole('dialog', { name: '로컬 모드' }).getByRole('button', { name: 'Google로 계속' }).click();
  const offer = page.getByRole('dialog', { name: '이 기기의 프로젝트 1개를 클라우드에 올릴까요?' });
  await offer.getByRole('button', { name: '올리기' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
  return { cloud, pid };
}
const documentPosts = (cloud) => cloud.log.filter((r) => r.method === 'POST' && /\/documents$/.test(r.path));

test('TPL V7 대상 창을 연 뒤 보기 전용이 되면 쓰지 않고, 다시 열면 대상에서 빠진다', async ({ page }) => {
  const { cloud, pid } = await loggedIn(page);
  await detail(page, '주문 목록');
  await importButton(page).click();
  await expect(targets(page).first()).toContainText('공유한 사람에게도 보여요');
  const sent = documentPosts(cloud).length;
  cloud.projects.get(pid).role = 'viewer';
  await targets(page).first().click();
  await expect(target(page).getByRole('alert')).toContainText('편집 가능한 프로젝트를 선택해 주세요');
  await expect(targets(page)).toHaveCount(0);
  expect(documentPosts(cloud)).toHaveLength(sent);
  await target(page).getByRole('button', { name: '취소' }).click();
  await expect(importButton(page)).toBeFocused();
});

test('TPL V4 파츠 저장 트랜잭션 진행 중 취소하면 커밋되지 않고 파츠가 추가되지 않는다', async ({ page }) => {
  await start(page);
  await addFile(page, 'Alpha');
  await detail(page, '검색 바');
  await page.evaluate(() => {
    window.__partPutEntered = false;
    let release;
    window.__releasePartTx = () => release?.();
    const origPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const req = origPut.apply(this, args);
      if (this.name === 'parts') {
        window.__partPutEntered = true;
        const store = this;
        let held = true;
        release = () => { held = false; };
        const spin = () => {
          if (!held) return;
          try { store.get('__hold__').onsuccess = spin; } catch {}
        };
        spin();
      }
      return req;
    };
  });
  await page.getByRole('button', { name: '파츠로 추가' }).click();
  await targets(page).first().click();
  await expect.poll(() => page.evaluate(() => window.__partPutEntered)).toBe(true);
  await target(page).getByRole('button', { name: '취소' }).click();
  await expect(target(page)).toHaveCount(0);
  await page.evaluate(() => window.__releasePartTx());
  await nav(page).getByRole('button', { name: '편집기', exact: true }).click();
  await page.getByRole('tab', { name: '파츠' }).click();
  await expect(page.getByRole('tabpanel', { name: '파츠' })).not.toContainText('검색 바');
});
