// F2-2: 파츠 등록(HTML 파일 · 캔버스 선택 요소) · 썸네일 · 좌측 `파츠` 탭 목록/검색/삭제
const { test, expect } = require('@playwright/test');
const { checkLayout } = require('./support/layout-check');

const sample =
  '<style>*{box-sizing:border-box}body{margin:0;background:#abcdee;height:400px}button{position:absolute;left:30px;top:20px;width:120px;height:48px;background:#fafafa}p{position:absolute;top:100px;left:30px}</style><button>담기</button><p>설명</p>';
const cta =
  '<script>parent.document.title="changed"</script><style>body{margin:0;background-image:url(https://example.org/bg.png)}button{position:absolute;left:50px;top:30px;width:100px;height:40px;background:#fb5102;color:#111;border:0}</style><link rel="stylesheet" href="https://example.org/a.css"><button onclick="parent.document.title=\'clicked\'">담기</button>';
const hook = (p, name) => p.evaluate((n) => window.__DYH_TEST__[n](), name);
const parts = (p) => hook(p, 'getParts');
async function idle(p) {
  await p.waitForFunction(() => window.__DYH_TEST__);
  return hook(p, 'projectsIdle');
}
const picker = (p) => p.getByRole('combobox', { name: '프로젝트' });
const partsTab = (p) => p.getByRole('tab', { name: /^파츠/ });
const partFile = (p) => p.getByLabel('HTML 파츠 파일');
const cards = (p) => p.getByRole('list', { name: '파츠 목록' }).getByRole('listitem');
const html = (name, body) => ({ name, mimeType: 'text/html', buffer: Buffer.from(body) });

async function registerHtml(p, name, body) {
  const before = await hook(p, 'partsSettled');
  await partFile(p).setInputFiles(html(name, body));
  await expect.poll(() => hook(p, 'partsSettled')).toBeGreaterThan(before);
}
/** 가져오기 모듈 청크를 붙잡아 등록을 반드시 "등록 중"에 머물게 한다. 같은 페이지에서 처음 불러올 때만 효과가 있다. */
async function holdImporter(p) {
  let release;
  const gate = new Promise((r) => (release = r));
  await p.route(/\/assets\/read-[^/]+\.js$/, async (route) => {
    await gate;
    await route.continue();
  });
  return release;
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('toolbar')).toBeVisible();
  await idle(page);
});

test('HTML 파츠 등록: 격리(스크립트 미실행·외부 요청 0)·정규화·썸네일·새로고침 유지', async ({ page }) => {
  const requests = [];
  page.on('request', (r) => {
    if (r.url().includes('example.org')) requests.push(r.url());
  });
  const title = await page.title();
  await partsTab(page).click();
  await expect(partsTab(page)).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('등록된 파츠가 없어요')).toBeVisible();
  await expect(page.getByRole('button', { name: '선택 요소 저장' })).toBeDisabled();
  await expect(page.getByRole('searchbox', { name: '파츠 검색' })).toHaveCount(0);

  await registerHtml(page, 'CTA 버튼.html', cta);
  expect(await page.title()).toBe(title);
  expect(requests).toEqual([]);
  await expect(page.getByRole('alert')).toHaveCount(0);
  const [part] = await parts(page);
  expect(part).toMatchObject({ name: 'CTA 버튼', sourceKind: 'html', width: 100, height: 40 });
  expect(part.nodes).toHaveLength(1);
  expect(part.nodes[0]).toMatchObject({ kind: 'button', source: null });
  expect(part.nodes[0].bbox).toMatchObject({ x: 0, y: 0, w: 100, h: 40 });
  expect(part.nodes[0].original).toBeUndefined();
  // 썸네일: 240×180 안, 비율 유지(100×40 → 2배 상한 200×80)
  const size = await page.evaluate(async (url) => {
    const img = new Image();
    img.src = url;
    await img.decode();
    return [img.naturalWidth, img.naturalHeight];
  }, part.thumbnailDataUrl);
  expect(size).toEqual([200, 80]);
  await expect(partsTab(page)).toHaveText('파츠 (1)');
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page).first()).toHaveAttribute('draggable', 'true');
  await expect(cards(page).first().locator('img')).toHaveJSProperty('complete', true);
  // 편집 캔버스는 건드리지 않는다.
  expect(await hook(page, 'getScene')).toBeNull();

  await page.reload();
  await idle(page);
  await partsTab(page).click();
  await expect(cards(page)).toHaveText(['CTA 버튼×']);
  expect((await parts(page))[0].id).toBe(part.id);
});

test('선택 요소 저장·검색·삭제(확인)·프로젝트별 목록', async ({ page }) => {
  await page.locator('input[type=file]').first().setInputFiles(html('demo.html', sample));
  await expect.poll(async () => (await hook(page, 'getScene'))?.source.fileName).toBe('demo.html');
  await page.locator('.layer').last().click(); // 맨 아래 레이어 = 버튼
  await partsTab(page).click();
  const save = page.getByRole('button', { name: '선택 요소 저장' });
  await expect(save).toBeEnabled();
  let asked = '';
  page.once('dialog', (d) => {
    asked = d.defaultValue();
    d.accept('담기 버튼');
  });
  const before = await hook(page, 'partsSettled');
  await save.click();
  await expect.poll(() => hook(page, 'partsSettled')).toBeGreaterThan(before);
  expect(asked).toBe('담기');
  const [part] = await parts(page);
  expect(part).toMatchObject({ name: '담기 버튼', sourceKind: 'selection', width: 120, height: 48 });
  expect(part.nodes[0]).toMatchObject({ kind: 'button', source: null, bbox: { x: 0, y: 0 } });
  // 원본 편집 상태는 그대로다.
  expect((await hook(page, 'getScene')).nodes.map((n) => n.change.status)).toEqual(['unchanged', 'unchanged']);

  await registerHtml(page, 'CTA.html', cta);
  await expect(cards(page)).toHaveCount(2);
  const search = page.getByRole('searchbox', { name: '파츠 검색' });
  await search.fill('cta');
  await expect(cards(page)).toHaveText(['CTA×']);
  await search.fill('없는이름');
  await expect(page.getByText('‘없는이름’에 맞는 파츠가 없어요')).toBeVisible();
  await search.fill('');

  // 삭제 확인을 취소하면 남고, 수락하면 지워진다.
  page.once('dialog', (d) => d.dismiss());
  await page.getByRole('button', { name: '담기 버튼 삭제' }).click();
  await expect(cards(page)).toHaveCount(2);
  let question = '';
  page.once('dialog', (d) => {
    question = d.message();
    d.accept();
  });
  await page.getByRole('button', { name: '담기 버튼 삭제' }).click();
  await expect(cards(page)).toHaveText(['CTA×']);
  expect(question).toBe("'담기 버튼' 파츠를 삭제할까요?");

  // 새 프로젝트는 자기 파츠만 보인다.
  page.once('dialog', (d) => d.accept('두번째'));
  await page.getByRole('button', { name: '새 프로젝트' }).click();
  await idle(page);
  await expect(partsTab(page)).toHaveText('파츠 (0)');
  await picker(page).selectOption({ label: '기본 프로젝트' });
  await idle(page);
  await expect(partsTab(page)).toHaveText('파츠 (1)');

  await page.reload();
  await idle(page);
  await partsTab(page).click();
  await expect(cards(page)).toHaveText(['CTA×']);
  // 파츠 카드가 있는 상태의 정렬 검사(1280)
  expect((await checkLayout(page, { width: 1280 })).fails).toEqual([]);
});

test('탭 화살표 전환 무간섭(DEF-011)·긴 이름 정렬 G3(DEF-012)·파츠 보유 프로젝트 연쇄 삭제(DEF-014)', async ({ page }) => {
  await page.setViewportSize({ width: 1150, height: 800 });
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(html('쇼핑몰_프로모션_메인_랜딩페이지_시안_최종본_v2.html', sample));
  await expect
    .poll(async () => (await hook(page, 'getScene'))?.source.fileName)
    .toContain('쇼핑몰');

  // DEF-011: 객체가 선택된 상태에서 좌측 탭을 화살표 키로 옮겨도 캔버스 객체는 움직이지 않는다.
  await page.locator('.layer').last().click();
  const tabLayers = page.getByRole('tab', { name: '레이어' });
  await tabLayers.focus();
  await page.keyboard.press('ArrowRight');
  await expect(partsTab(page)).toHaveAttribute('aria-selected', 'true');
  const afterKey = await hook(page, 'getScene');
  expect(afterKey.nodes[0].bbox.x).toBe(30);
  expect(afterKey.nodes[0].change.status).toBe('unchanged');

  // DEF-012: 40자 이내 긴 파츠 이름과 긴 파일명·호버 상태에서 1150·1280 정렬 규격 통과.
  await registerHtml(page, '메인 히어로 CTA 버튼 컴포넌트 긴 이름 확인용.html', cta);
  await cards(page).first().hover();
  expect((await checkLayout(page, { width: 1150 })).fails).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 800 });
  expect((await checkLayout(page, { width: 1280 })).fails).toEqual([]);

  // DEF-014: 파츠가 있는 프로젝트를 지우면 확인 문구에 파츠 수를 알리고 IndexedDB parts 레코드도 함께 지운다.
  const firstProjectId = await idle(page);
  page.once('dialog', (d) => d.accept('남길 프로젝트'));
  await page.getByRole('button', { name: '새 프로젝트' }).click();
  await idle(page);
  await picker(page).selectOption({ value: firstProjectId });
  await idle(page);

  let confirmText = '';
  page.once('dialog', (d) => {
    confirmText = d.message();
    d.accept();
  });
  await page.getByRole('button', { name: '삭제', exact: true }).click();
  await expect(picker(page).locator('option')).toHaveText(['남길 프로젝트']);
  await idle(page);
  expect(confirmText).toContain('파츠 1개와 저장된 작업이 함께 삭제됩니다.');

  const orphanCount = await page.evaluate(
    (pid) =>
      new Promise((resolve, reject) => {
        const openReq = indexedDB.open('drawyourhtml_v1', 1);
        openReq.onerror = () => reject(openReq.error);
        openReq.onsuccess = () => {
          const db = openReq.result;
          const tx = db.transaction('parts');
          const countReq = tx.objectStore('parts').index('projectId').count(pid);
          countReq.onsuccess = () => {
            db.close();
            resolve(countReq.result);
          };
          countReq.onerror = () => {
            db.close();
            reject(countReq.error);
          };
        };
      }),
    firstProjectId
  );
  expect(orphanCount).toBe(0);
});

test('빈 HTML·잘못된 파일은 등록하지 않는다', async ({ page }) => {
  await partsTab(page).click();
  await registerHtml(page, 'empty.html', '<script>document.write("x")</script><p hidden>숨김</p>');
  await expect(page.getByRole('alert')).toContainText('등록할 수 있는 요소가 없어요.');
  await page.getByRole('alert').getByRole('button', { name: '닫기' }).click();
  await registerHtml(page, 'note.txt', '<p>글</p>');
  await expect(page.getByRole('alert')).toContainText(
    '파츠 등록에 실패했어요: 5MB 이하의 .html 또는 .htm 파일을 선택해 주세요.'
  );
  expect(await parts(page)).toEqual([]);
  await expect(page.getByText('등록된 파츠가 없어요')).toBeVisible();
});

test('등록 취소 뒤 늦게 끝난 결과는 저장하지 않는다', async ({ page }) => {
  const release = await holdImporter(page);
  await partsTab(page).click();
  const before = await hook(page, 'partsSettled');
  await partFile(page).setInputFiles(html('late.html', cta));
  await expect(page.getByText('파츠 등록 중…')).toBeVisible();
  await expect(page.getByRole('button', { name: '+ HTML 파츠 등록' })).toBeDisabled();
  await page.getByRole('button', { name: '등록 취소' }).click();
  await expect(page.getByText('파츠 등록 중…')).toHaveCount(0);
  release();
  await expect.poll(() => hook(page, 'partsSettled')).toBeGreaterThan(before);
  expect(await parts(page)).toEqual([]);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.reload();
  await idle(page);
  expect(await parts(page)).toEqual([]);
});

test('등록 중 프로젝트 전환은 등록을 취소한다', async ({ page }) => {
  page.once('dialog', (d) => d.accept('두번째'));
  await page.getByRole('button', { name: '새 프로젝트' }).click();
  await idle(page);
  await picker(page).selectOption({ label: '기본 프로젝트' });
  await idle(page);

  const release = await holdImporter(page);
  await partsTab(page).click();
  const before = await hook(page, 'partsSettled');
  await partFile(page).setInputFiles(html('late.html', cta));
  await expect(page.getByText('파츠 등록 중…')).toBeVisible();
  await picker(page).selectOption({ label: '두번째' });
  await idle(page);
  release();
  await expect.poll(() => hook(page, 'partsSettled')).toBeGreaterThan(before);
  expect(await parts(page)).toEqual([]);
  await picker(page).selectOption({ label: '기본 프로젝트' });
  await idle(page);
  expect(await parts(page)).toEqual([]);
  await expect(partsTab(page)).toHaveText('파츠 (0)');
});
