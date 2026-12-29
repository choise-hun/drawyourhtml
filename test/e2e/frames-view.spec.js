// F4-3: UX 미리보기(goto·toast·읽기 전용) · 후보 비교 모달 · 프레임 내보내기 (명세 V1~V4)
const { test, expect } = require('@playwright/test');
const fs = require('node:fs/promises');

const hook = (p, name, ...args) =>
  p.evaluate(([n, a]) => window.__DYH_TEST__[n](...a), [name, args]);
const idle = (p) => hook(p, 'projectsIdle');
const state = async (p) => (await hook(p, 'frameState')).active;
const shape = (s) => s && { nodes: s.nodes, removed: s.removed, groups: s.groups };
const tab = (p, id) => p.getByRole('tab', { name: new RegExp('^' + id + ' ·') });
const views = (p) => p.getByRole('group', { name: '보기 도구' });
const frameBox = (p) => p.locator('.preview-frame');
const action = (p, name) => frameBox(p).getByRole('button', { name, exact: true });
const toast = (p) => p.locator('.toast');

/** 시안 시연 순서와 같은 표준 문서: A·B는 기본/삭제 확인(오버레이)/빈 상태, C는 기본/빈 상태 */
function specDoc() {
  const st = (id, label, body, extra = '') =>
    '<div data-dyh-state="' + id + '" data-dyh-state-label="' + label + '"' + extra + '>' + body + '</div>';
  const btn = (x, y, text, attrs = '') =>
    '<button style="left:' + x + 'px;top:' + y + 'px" ' + attrs + '>' + text + '</button>';
  // 동작 없는 버튼 리프로 아래 버튼을 덮는다(배경 래스터가 아니라 위 리프여야 z 판정 대상)
  const box = (x, y, w, h) =>
    '<button class="cover" style="left:' + x + 'px;top:' + y + 'px;width:' + w + 'px;height:' + h + 'px">덮개</button>';
  const home = (v) =>
    '<h1 class="title">내 메모 ' + v + '</h1>' +
    btn(24, 120, '메모 삭제', 'data-dyh-goto="delete-modal"') +
    btn(24, 200, '저장', 'data-dyh-toast="저장했어요"') +
    btn(24, 280, '없는 곳', 'data-dyh-goto="nowhere" data-dyh-toast="이동 없음"') +
    btn(24, 360, '그대로', 'data-dyh-goto="default" data-dyh-toast="같은 화면"') +
    btn(200, 120, '덮인 버튼', 'data-dyh-goto="empty"') +
    box(180, 100, 180, 100) +
    btn(200, 280, '반쯤 덮임', 'data-dyh-toast="반쯤"') +
    box(280, 260, 80, 100);
  const modal =
    '<div class="backdrop"></div>' +
    btn(48, 520, '취소', 'data-dyh-goto="default"') +
    btn(200, 520, '삭제', 'data-dyh-goto="empty" data-dyh-toast="삭제했어요"');
  const empty = '<h1 class="title">메모가 없어요</h1>';
  const sec = (v, label, rec, withModal) =>
    '<section data-dyh-variant="' + v + '" data-dyh-label="' + label + '"' + (rec ? ' data-dyh-recommended' : '') + '>' +
    st('default', '기본', home(v)) +
    (withModal ? st('delete-modal', '삭제 확인', modal, ' data-dyh-kind="overlay" data-dyh-base="default"') : '') +
    st('empty', '빈 상태', empty) +
    '</section>';
  return (
    '<!doctype html><html><head><style>' +
    'body{margin:0;padding:48px;display:flex;flex-direction:column;gap:48px;background:#F2F2F0;font-family:system-ui,sans-serif}' +
    '[data-dyh-state]{position:relative;width:390px;min-height:844px;overflow:hidden;background:#FFFFFF}' +
    '[data-dyh-kind="overlay"]{background:transparent}' +
    '.title{position:absolute;left:24px;top:32px;margin:0;font-size:24px;line-height:32px;color:#112233}' +
    'button{position:absolute;width:120px;height:48px;margin:0;border:0;border-radius:0;background:#0000FF;color:#FFFFFF;font-size:16px}' +
    'button.cover{background:#00AA00}' +
    '.backdrop{position:absolute;inset:0;background:rgba(0,0,0,0.4)}' +
    '</style></head><body data-dyh-spec="1" data-dyh-width="390">' +
    sec('A', '카드형', true, true) + sec('B', '목록형', false, true) + sec('C', '타일형', false, false) +
    '</body></html>'
  );
}
async function openSpec(page, html = specDoc()) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await page.waitForFunction(() => window.__DYH_TEST__);
  await idle(page);
  await page.locator('input[type=file]').setInputFiles({
    name: 'memo.html',
    mimeType: 'text/html',
    buffer: Buffer.from(html),
  });
  await expect.poll(async () => (await hook(page, 'frameState')).kind).toBe('spec');
  await idle(page);
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
}
async function preview(page) {
  await views(page).getByRole('button', { name: '미리보기' }).click();
  await expect.poll(async () => (await hook(page, 'viewState')).mode).toBe('preview');
  // 패널이 접힌 뒤 캔버스 재맞춤까지 기다린다(동작 영역 좌표가 확정된 뒤 측정)
  await expect.poll(async () => (await hook(page, 'viewState')).centered).toBe(true);
}
/** 편집 기록의 흔적: 프레임 내용·실행 취소·끝난 저장 수·리비전 */
async function trace(page) {
  const f = await hook(page, 'frameState');
  return {
    scene: shape(await hook(page, 'getScene')),
    undo: (await hook(page, 'viewState')).undo,
    saves: await hook(page, 'savesSettled'),
    revision: f.revision,
  };
}
async function goState(page, id) {
  await page.getByRole('combobox', { name: '상태' }).selectOption(id);
  await idle(page);
  await expect.poll(async () => (await state(page)).stateId).toBe(id);
}

test('EDIT-1 미리보기 일반 휠 이동에 클릭 영역이 따라간다', async ({ page }) => {
  await openSpec(page);
  await preview(page);
  // 저장 직후 썸네일 갱신에 의한 별도 렌더가 휠 알림 누락을 가리지 않게 한다.
  await expect.poll(() => hook(page, 'thumbsSettled')).toBeGreaterThan(0);
  const button = action(page, '메모 삭제');
  const before = await button.boundingBox();
  const offset = async () => (await hook(page, 'viewState')).offset[1];
  const start = await offset();
  await page.locator('.upper-canvas').dispatchEvent('wheel', { deltaY: 20 });
  expect(await offset()).toBeCloseTo(start - 20);
  await expect.poll(async () => (await button.boundingBox()).y).toBeCloseTo(before.y - 20, 1);
});

test('V1 미리보기 경로: 메모 삭제 → 확인 → 취소/삭제, goto·toast 각각, 잘못된 ID·자기 상태, 포커스, 기록 없음', async ({ page }) => {
  await openSpec(page);
  const before = await trace(page);
  await preview(page);
  // 편집 화면 요소는 숨는다
  await expect(page.locator('.layers')).toHaveCount(0);
  await expect(page.locator('.properties')).toHaveCount(0);
  await expect(page.getByRole('toolbar', { name: '편집 도구' })).toHaveCount(0);
  await expect(views(page).getByRole('button', { name: '미리보기' })).toHaveAttribute('aria-pressed', 'true');

  // goto만: 오버레이로 전환하고 이름 있는 프레임 컨테이너로 포커스
  await action(page, '메모 삭제').click();
  await expect.poll(() => state(page)).toEqual({ variantId: 'A', stateId: 'delete-modal' });
  await expect(frameBox(page)).toBeFocused();
  await expect(frameBox(page)).toHaveAccessibleName('카드형 · 삭제 확인');
  await expect(toast(page)).toBeHidden();
  // 오버레이에서는 자체 동작만: base 버튼은 버튼으로도, 그 자리 클릭으로도, Tab으로도 실행되지 않는다
  await expect(frameBox(page).getByRole('button')).toHaveText(['', '']);
  await expect(action(page, '메모 삭제')).toHaveCount(0);
  const z = (await hook(page, 'viewState')).zoom;
  const cancelBox = await action(page, '취소').boundingBox();
  // 메모 삭제(24,120)는 취소(48,520)에서 (-24,-400) 떨어져 있다
  await page.mouse.click(cancelBox.x - 24 * z + 5, cancelBox.y - 400 * z + 5);
  expect(await state(page)).toEqual({ variantId: 'A', stateId: 'delete-modal' });
  await page.keyboard.press('Tab');
  await expect(action(page, '취소')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(action(page, '삭제')).toBeFocused();

  // 취소(키보드 Enter) → 기본, 다시 메모 삭제(Space) → 확인 → 삭제: 전환 뒤 토스트
  await action(page, '취소').focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => state(page)).toEqual({ variantId: 'A', stateId: 'default' });
  await expect(frameBox(page)).toBeFocused();
  await action(page, '메모 삭제').focus();
  await page.keyboard.press(' ');
  await expect.poll(() => state(page)).toEqual({ variantId: 'A', stateId: 'delete-modal' });
  await action(page, '삭제').click();
  await expect.poll(() => state(page)).toEqual({ variantId: 'A', stateId: 'empty' });
  await expect(toast(page)).toHaveText('삭제했어요');
  await expect(toast(page)).toHaveAttribute('role', 'status');
  await expect(frameBox(page)).toBeFocused();
  // 약 3.5초 뒤 사라진다
  await expect(toast(page)).toBeHidden({ timeout: 6000 });

  // 미리보기 안 수동 상태 전환은 모드를 유지
  await goState(page, 'default');
  expect((await hook(page, 'viewState')).mode).toBe('preview');
  // toast만: 같은 프레임, 포커스 유지, 새 토스트가 이전 것을 바꾼다
  await action(page, '저장').click();
  await expect(toast(page)).toHaveText('저장했어요');
  await expect(action(page, '저장')).toBeFocused();
  // 잘못된 goto(가져올 때 무효) + toast: 이동 없이 같은 화면 토스트
  await action(page, '없는 곳').click();
  await expect(toast(page)).toHaveText('이동 없음');
  expect(await state(page)).toEqual({ variantId: 'A', stateId: 'default' });
  // 자기 상태 goto: 이동·포커스 재배치 없이 토스트만
  await action(page, '그대로').click();
  await expect(toast(page)).toHaveText('같은 화면');
  await expect(action(page, '그대로')).toBeFocused();
  expect(await state(page)).toEqual({ variantId: 'A', stateId: 'default' });

  // 모드 전환은 토스트를 지운다
  await views(page).getByRole('button', { name: '편집' }).click();
  await expect(toast(page)).toHaveCount(0);
  // 조작 전후 프레임 내용·실행 취소·저장·리비전 동일
  expect(await trace(page)).toEqual(before);
  for (const id of ['delete-modal', 'empty']) {
    await goState(page, id);
    expect((await trace(page)).revision).toBe(0);
  }
});

test('V1 활성 키: 미리보기 이동은 저장하지 않고(새로고침 = 편집·마지막 저장 키), 편집 복귀 때 한 번 저장', async ({ page }) => {
  await openSpec(page);
  await preview(page);
  await action(page, '메모 삭제').click();
  await action(page, '삭제').click();
  await expect.poll(() => state(page)).toEqual({ variantId: 'A', stateId: 'empty' });
  await page.reload();
  await page.waitForFunction(() => window.__DYH_TEST__);
  await idle(page);
  expect(await state(page)).toEqual({ variantId: 'A', stateId: 'default' });
  expect((await hook(page, 'viewState')).mode).toBe('edit');
  await expect(page.locator('.layers')).toBeVisible();

  await preview(page);
  await action(page, '메모 삭제').click();
  await action(page, '삭제').click();
  await expect.poll(() => state(page)).toEqual({ variantId: 'A', stateId: 'empty' });
  await views(page).getByRole('button', { name: '편집' }).click();
  await expect.poll(async () => (await hook(page, 'viewState')).mode).toBe('edit');
  expect(await state(page)).toEqual({ variantId: 'A', stateId: 'empty' });
  await expect(page.locator('.layers')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const db = await new Promise((r) => {
          const q = indexedDB.open('drawyourhtml_v1');
          q.onsuccess = () => r(q.result);
        });
        const ws = await new Promise((r) => {
          const q = db.transaction('workspaces').objectStore('workspaces').getAll();
          q.onsuccess = () => r(q.result);
        });
        db.close();
        return ws.map((w) => w.activeFrame);
      })
    )
    .toContainEqual({ variantId: 'A', stateId: 'empty' });
  await page.reload();
  await page.waitForFunction(() => window.__DYH_TEST__);
  await idle(page);
  expect(await state(page)).toEqual({ variantId: 'A', stateId: 'empty' });
});

test('V1 전환 실패: goto 전 저장이 실패하면 이동·토스트를 생략하고 같은 화면에 남는다', async ({ page }) => {
  await openSpec(page);
  await goState(page, 'delete-modal');
  // 편집 중 저장 대기분을 남긴 채 미리보기로 간다
  await page.evaluate(() => window.__DYH_TEST__.saveDelay(60000));
  await page.locator('.layer', { hasText: '취소' }).click();
  await page.keyboard.press('Shift+ArrowUp');
  await preview(page);
  await page.evaluate(() => window.__DYH_TEST__.holdSave());
  await action(page, '삭제').click();
  await expect.poll(() => hook(page, 'heldSave')).toBe(1);
  // 전환 중에는 모드·비교 버튼이 잠긴다
  await expect(views(page).getByRole('button', { name: '편집' })).toBeDisabled();
  await expect(views(page).getByRole('button', { name: '비교' })).toBeDisabled();
  await page.evaluate(() => window.__DYH_TEST__.releaseSave(true));
  await idle(page);
  await expect(page.getByText('저장하지 못했어요')).toBeVisible();
  expect(await state(page)).toEqual({ variantId: 'A', stateId: 'delete-modal' });
  await expect(toast(page)).toBeHidden();
  expect((await hook(page, 'viewState')).mode).toBe('preview');
});

test('V2 미리보기는 읽기 전용: 키·캔버스 끌기·파츠 드롭·붙여넣기 무변경, 이동·삭제·undo한 동작과 겹친 리프', async ({ page }) => {
  await openSpec(page);
  // 파츠 하나를 등록해 둔다(미리보기에서 놓기 시도용)
  await page.getByRole('tab', { name: /^파츠/ }).click();
  const before0 = await hook(page, 'partsSettled');
  await page.getByLabel('HTML 파츠 파일').setInputFiles({
    name: 'CTA.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<style>body{margin:0}button{position:absolute;left:0;top:0;width:100px;height:40px}</style><button>CTA</button>'),
  });
  await expect.poll(() => hook(page, 'partsSettled')).toBeGreaterThan(before0);
  await page.getByRole('tab', { name: '레이어' }).click();

  // 편집에서 메모 삭제 버튼을 20px 옮기고 저장 버튼은 지운다
  const layer = (name) => page.locator('.layer', { hasText: name });
  await layer('메모 삭제').click();
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await layer('저장').click();
  await page.keyboard.press('Delete');
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  await layer('그대로').click(); // 선택을 남긴 채 미리보기로
  const before = await trace(page);
  const requests = [];
  page.on('request', (r) => requests.push(r.url()));
  const url = page.url();

  await preview(page);
  const z = (await hook(page, 'viewState')).zoom;
  // 옮긴 버튼은 표시·클릭 영역이 따라간다(20px × 축척), 지운 버튼은 동작이 없다
  const moved = await action(page, '메모 삭제').boundingBox();
  const still = await action(page, '없는 곳').boundingBox();
  expect(moved.x - still.x).toBeCloseTo(20 * z, 0);
  await expect(action(page, '저장')).toHaveCount(0);
  // 완전히 덮인 버튼은 없다(키보드로도 실행 불가), 반쯤 덮인 버튼은 덮인 부분을 누르면 무동작
  await expect(action(page, '덮인 버튼')).toHaveCount(0);
  const half = await action(page, '반쯤 덮임').boundingBox();
  const coveredAt = { x: half.x + half.width - 4, y: half.y + half.height / 2 };
  // 덮인 지점의 맨 위 요소는 차단 상자(버튼이 아님)
  expect(
    await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.className, coveredAt)
  ).toBe('action-block');
  await page.mouse.click(coveredAt.x, coveredAt.y);
  await expect(toast(page)).toBeHidden();
  await page.mouse.click(half.x + 4, half.y + half.height / 2);
  await expect(toast(page)).toHaveText('반쯤');

  // 편집 경로: 단축키·캔버스 끌기·더블클릭·붙여넣기·파츠 드롭
  const stage = await page.locator('.stage').boundingBox();
  await page.mouse.click(stage.x + stage.width / 2, stage.y + 40);
  for (const key of ['Delete', 'Backspace', 'Shift+ArrowRight', 'Control+z', 'Control+Shift+z', 'Control+g', 'm', 'Control+]']) await page.keyboard.press(key);
  // 제목 리프 위에서 끌기(선택·이동·마스킹 없음)
  await page.mouse.move(stage.x + stage.width / 2 - 100, stage.y + 50);
  await page.mouse.down();
  await page.mouse.move(stage.x + stage.width / 2 - 20, stage.y + 120, { steps: 4 });
  await page.mouse.up();
  await page.mouse.dblclick(stage.x + stage.width / 2, stage.y + 60);
  await page.evaluate(() => {
    const t = new DataTransfer();
    t.setData('text/plain', '붙여넣기');
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: t, bubbles: true }));
  });
  const part = (await hook(page, 'getParts'))[0];
  const drops = await hook(page, 'dropsSettled');
  const transfer = await page.evaluateHandle((id) => {
    const t = new DataTransfer();
    t.setData('application/x-dyh-part', id);
    return t;
  }, part.id);
  await page.locator('.stage canvas.upper-canvas').dispatchEvent('drop', {
    dataTransfer: transfer,
    clientX: stage.x + stage.width / 2,
    clientY: stage.y + 200,
  });
  await expect.poll(() => hook(page, 'dropsSettled')).toBeGreaterThan(drops);
  expect(await page.evaluate(() => window.__DYH_TEST__.getCanvasJSON().objects.length)).toBe(before.scene.nodes.length);
  // 미리보기는 실행 취소 자체가 꺼져 있다(읽기 전용). 내용·저장·리비전은 그대로
  const during = await trace(page);
  expect(during.undo).toBe(false);
  expect({ ...during, undo: before.undo }).toEqual(before);
  // 탐색·네트워크·스크립트 부작용 0
  expect(page.url()).toBe(url);
  expect(requests).toEqual([]);

  // 편집 복귀: 이력이 그대로 살아 있고(실행 취소 가능), 되살린 저장 버튼은 미리보기 동작도 다시 생긴다
  await views(page).getByRole('button', { name: '편집' }).click();
  await expect(views(page).getByRole('button', { name: '편집' })).toHaveAttribute('aria-pressed', 'true');
  expect(await trace(page)).toEqual(before);
  await page.getByRole('button', { name: '실행 취소' }).click();
  await expect.poll(() => hook(page, 'savesSettled')).toBeGreaterThan(before.saves);
  await preview(page);
  await expect(action(page, '저장')).toHaveCount(1);
});

test('V3 비교: 수정본·누락·실패 구별, 쓰기 없음, 늦은 카드 폐기, Esc·포커스·모드 복귀', async ({ page }) => {
  await openSpec(page);
  const open = () => views(page).getByRole('button', { name: '비교' }).click();
  const dialog = () => page.getByRole('dialog', { name: /^후보 비교/ });
  const card = (v) => dialog().locator('figure[data-variant="' + v + '"]');
  const src = (v) => card(v).locator('img').getAttribute('src');
  const ready = async () => {
    for (const v of ['A', 'B', 'C']) await expect(card(v).locator('img')).toBeVisible();
  };
  await open();
  await ready();
  const first = { A: await src('A'), B: await src('B') };
  await page.keyboard.press('Escape');
  await expect(dialog()).toHaveCount(0);
  await expect(views(page).getByRole('button', { name: '비교' })).toBeFocused();

  // A 제목(편집기 메모리, 아직 저장 전 포함)과 B 제목을 고친다
  await page.evaluate(() => window.__DYH_TEST__.saveDelay(60000));
  await page.locator('.layer', { hasText: '내 메모' }).click();
  await page.keyboard.press('Shift+ArrowDown');
  await tab(page, 'B').click();
  await idle(page);
  await page.locator('.layer', { hasText: '내 메모' }).click();
  await page.keyboard.press('Shift+ArrowDown');
  await tab(page, 'A').click();
  await idle(page);
  await page.locator('.layer', { hasText: '내 메모' }).click();
  await page.keyboard.press('Shift+ArrowDown'); // A는 디바운스 대기 중(저장 전)
  const before = await trace(page);
  await open();
  await expect(dialog()).toHaveAccessibleName('후보 비교 · 기본');
  await expect(dialog().getByText('후보별 수정본 · 읽기 전용')).toBeVisible();
  await expect(card('A')).toHaveAttribute('aria-current', 'true');
  await expect(card('A')).toContainText('현재 후보');
  await expect(card('B')).not.toHaveAttribute('aria-current', /.+/);
  await ready();
  expect(await src('A')).not.toBe(first.A);
  expect(await src('B')).not.toBe(first.B);
  // 모달 안 키는 편집기로 가지 않는다(선택한 제목이 지워지지 않음)
  await page.keyboard.press('Delete');
  await dialog().getByRole('button', { name: '비교 닫기' }).click();
  await expect(views(page).getByRole('button', { name: '비교' })).toBeFocused();
  expect(await trace(page)).toEqual(before);

  // 없는 상태: C는 '이 상태 없음'(다른 상태로 대체하지 않음)
  await page.evaluate(() => window.__DYH_TEST__.saveDelay(500));
  await goState(page, 'delete-modal');
  await open();
  await expect(dialog()).toHaveAccessibleName('후보 비교 · 삭제 확인');
  await expect(card('C')).toContainText('이 상태 없음');
  await expect(card('C').locator('img')).toHaveCount(0);
  await expect(card('B').locator('img')).toBeVisible();
  // Tab은 대화상자 안에서만 돈다
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => !!document.activeElement?.closest('dialog'))).toBe(true);
  await page.keyboard.press('Escape');
  await goState(page, 'default');

  // 지연 렌더 실패: 그 카드만 오류
  await hook(page, 'holdCompare', ['C']);
  await open();
  await expect.poll(() => hook(page, 'heldCompare')).toBe(1);
  await expect(card('C')).toContainText('불러오는 중…');
  await expect(card('A').locator('img')).toBeVisible();
  await hook(page, 'releaseCompare', true);
  await expect(card('C')).toContainText('이 상태를 불러오지 못했어요');
  await expect(card('B').locator('img')).toBeVisible();
  await page.keyboard.press('Escape');

  // 늦은 카드 결과 폐기: 닫았다 다시 연 모달은 직전 결과를 받지 않는다
  await hook(page, 'holdCompare', ['B']);
  await open();
  await expect.poll(() => hook(page, 'heldCompare')).toBe(1);
  await page.keyboard.press('Escape');
  await open();
  await expect.poll(() => hook(page, 'heldCompare')).toBe(2);
  const settled = await hook(page, 'compareSettled');
  await hook(page, 'releaseCompare', false, 1); // 첫 모달의 B
  await expect.poll(() => hook(page, 'compareSettled')).toBe(settled + 1);
  await expect(card('B')).toContainText('불러오는 중…');
  await expect(card('B').locator('img')).toHaveCount(0);
  await hook(page, 'releaseCompare');
  await expect(card('B').locator('img')).toBeVisible();
  await page.keyboard.press('Escape');

  // 미리보기에서 열고 닫아도 미리보기·후보·상태·확대 유지
  await preview(page);
  const view = await hook(page, 'viewState');
  await open();
  await ready();
  await page.keyboard.press('Escape');
  expect(await hook(page, 'viewState')).toEqual(view);
  expect(await state(page)).toEqual({ variantId: 'A', stateId: 'default' });
  await expect(views(page).getByRole('button', { name: '비교' })).toBeFocused();
});

/** 내보내기 한 번: PNG·JSON 두 파일 이름과 내용 */
async function exportPair(page) {
  const png = page.waitForEvent('download', (d) => d.suggestedFilename().endsWith('.png'));
  const json = page.waitForEvent('download', (d) => d.suggestedFilename().endsWith('.json'));
  await page.getByRole('button', { name: '내보내기', exact: true }).click();
  const [p, j] = [await png, await json];
  return {
    pngName: p.suggestedFilename(),
    jsonName: j.suggestedFilename(),
    png: await fs.readFile(await p.path()),
    scene: JSON.parse(await fs.readFile(await j.path(), 'utf8')),
  };
}

test('V4 내보내기: 같은 상태 ID의 A/B 각각 frame·파일명 접미, 오버레이 합성 PNG와 자체 nodes, 일반 HTML은 frame 없음', async ({ page }) => {
  await openSpec(page);
  const a = await exportPair(page);
  expect(a.pngName).toMatch(/^memo_edit_\d{8}-\d{4}_A-default\.png$/);
  expect(a.jsonName).toBe(a.pngName.replace(/\.png$/, '.json'));
  expect(a.scene.frame).toEqual({ variantId: 'A', stateId: 'default', kind: 'screen', baseStateId: null });
  expect(a.scene.schema).toBe('drawyourhtml.scene/v1');
  expect(a.scene.image.fileName).toBe(a.pngName);
  await tab(page, 'B').click();
  await idle(page);
  const b = await exportPair(page);
  expect(b.pngName).toMatch(/_B-default\.png$/);
  expect(b.scene.frame.variantId).toBe('B');
  expect(b.pngName).not.toBe(a.pngName);

  // 오버레이: frame.kind·baseStateId, nodes는 오버레이 자체 범위, PNG는 base 합성
  await goState(page, 'delete-modal');
  const scene = await hook(page, 'getScene');
  const o = await exportPair(page);
  expect(o.pngName).toMatch(/_B-delete-modal\.png$/);
  expect(o.scene.frame).toEqual({ variantId: 'B', stateId: 'delete-modal', kind: 'overlay', baseStateId: 'default' });
  expect(o.scene.nodes.map((n) => n.id)).toEqual(scene.nodes.map((n) => n.id));
  expect(o.scene.nodes.some((n) => n.text?.content === '메모 삭제')).toBe(false);
  expect(o.scene.removed).toEqual([]);
  // base의 메모 삭제 버튼 자리(30,130)는 합성 배경과 같은 색(파랑 위 40% 검정)
  const ratio = o.scene.image.pixelRatio;
  const pixel = await page.evaluate(
    async ([bytes, x, y]) => {
      const bmp = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = c.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      return Array.from(ctx.getImageData(x, y, 1, 1).data);
    },
    [Array.from(o.png), Math.floor(30 * ratio), Math.floor(130 * ratio)]
  );
  const board = await hook(page, 'boardPixel', 30, 130);
  pixel.slice(0, 3).forEach((v, i) => expect(Math.abs(v - board[i])).toBeLessThanOrEqual(4));
  expect(pixel[2]).toBeGreaterThan(pixel[0] + 40); // 파랑 계열(base 버튼이 합성됨)

  // 일반 HTML: frame 키 없음, 기존 이름 규칙
  page.once('dialog', (d) => d.accept());
  await page.locator('input[type=file]').setInputFiles({
    name: 'plain.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<style>body{margin:0;height:300px;background:#f0f0f0}</style><button>담기</button>'),
  });
  await expect.poll(async () => (await hook(page, 'frameState')).kind).toBe('single');
  await idle(page);
  const plain = await exportPair(page);
  expect(plain.pngName).toMatch(/^plain_edit_\d{8}-\d{4}\.png$/);
  expect('frame' in plain.scene).toBe(false);
  expect(plain.scene.nodes).toHaveLength(1);
});

// PR #14 Codex P2 회귀 3건(§3-P)
test('P2-1 미리보기: 여러 리프의 합집합이 버튼을 완전히 덮으면 버튼을 만들지 않는다', async ({ page }) => {
  const extra =
    "<button style=\"left:200px;top:400px\" data-dyh-toast=\"합쳐 덮임\">합쳐 덮임</button>" +
    "<button class=\"cover\" style=\"left:190px;top:390px;width:70px;height:70px\">덮개1</button>" +
    "<button class=\"cover\" style=\"left:250px;top:390px;width:70px;height:70px\">덮개2</button>";
  const html = specDoc().replace('<h1 class="title">내 메모 A</h1>', '<h1 class="title">내 메모 A</h1>' + extra);
  await openSpec(page, html);
  await preview(page);
  await expect(action(page, '저장')).toHaveCount(1); // 대조군: 안 덮인 버튼은 그대로
  await expect(action(page, '합쳐 덮임')).toHaveCount(0);
  await expect(action(page, '반쯤 덮임')).toHaveCount(1); // 일부만 덮인 버튼은 유지
});

test('P2-2 미리보기: 초장형 프레임도 수동 줌 최소치 없이 전체가 보인다', async ({ page }) => {
  const html = specDoc().replace('min-height:844px', 'min-height:12000px');
  await openSpec(page, html);
  await preview(page);
  const v = await hook(page, 'viewState');
  expect(v.zoom).toBeLessThan(0.1);
  const stage = await page.locator('.stage').boundingBox();
  const frame = await frameBox(page).boundingBox();
  expect(frame.height).toBeLessThanOrEqual(stage.height);
  expect(12000 * v.zoom).toBeLessThanOrEqual(stage.height - 31);
});

test('P2-3 비교 열기: 진행 중이던 파츠 놓기가 모달 뒤에서 편집기에 삽입되지 않는다', async ({ page }) => {
  await openSpec(page);
  await page.getByRole('tab', { name: /^파츠/ }).click();
  const parts0 = await hook(page, 'partsSettled');
  await page.getByLabel('HTML 파츠 파일').setInputFiles({
    name: 'CTA.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<style>body{margin:0}button{position:absolute;left:0;top:0;width:100px;height:40px}</style><button>CTA</button>'),
  });
  await expect.poll(() => hook(page, 'partsSettled')).toBeGreaterThan(parts0);
  const part = (await hook(page, 'getParts'))[0];
  const stage = await page.locator('.stage').boundingBox();
  const drops = await hook(page, 'dropsSettled');
  const count = () => page.evaluate(() => window.__DYH_TEST__.getCanvasJSON().objects.length);
  const before = await count();
  // 같은 동기 구간에서 놓기를 시작하고 비교를 연다(놓기는 이미지 해석을 기다리는 중)
  await page.evaluate(({ id, x, y }) => {
    const t = new DataTransfer();
    t.setData('application/x-dyh-part', id);
    document.querySelector('.stage canvas.upper-canvas').dispatchEvent(
      new DragEvent('drop', { dataTransfer: t, clientX: x, clientY: y, bubbles: true, cancelable: true })
    );
    [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '비교').click();
  }, { id: part.id, x: stage.x + stage.width / 2, y: stage.y + 200 });
  await expect(page.getByRole('dialog', { name: /^후보 비교/ })).toBeVisible();
  await expect.poll(() => hook(page, 'dropsSettled')).toBeGreaterThan(drops);
  expect(await count()).toBe(before);
});

test('EDIT-2 V5 기본 획은 오버레이 배경에만 합성되고 다른 후보에는 섞이지 않는다', async ({page})=>{
  await openSpec(page);
  const {zoom,offset} = await hook(page,'viewState');
  const stage = await page.locator('.upper-canvas').boundingBox();
  await page.getByRole('button',{name:'그리기',exact:true}).click();
  await page.getByRole('button',{name:'펜',exact:true}).click();
  await page.mouse.click(stage.x+offset[0]+200*zoom,stage.y+offset[1]+200*zoom);
  const dot=(await hook(page,'getScene')).nodes.at(-1);
  expect(dot.drawing.type).toBe('pen');
  await goState(page,'delete-modal');
  const [r,,b] = await hook(page,'boardPixel',Math.floor(dot.bbox.x+dot.bbox.w/2),Math.floor(dot.bbox.y+dot.bbox.h/2));
  expect(b).toBeGreaterThan(r+35);
  expect((await exportPair(page)).scene.nodes.some(n=>n.id===dot.id)).toBe(false);
  await tab(page,'B').click();
  await idle(page);
  expect((await hook(page,'getScene')).nodes.some(n=>n.id===dot.id)).toBe(false);
});
