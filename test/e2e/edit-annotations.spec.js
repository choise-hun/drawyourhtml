// EDIT-3 AI 표시(명세 §2 EDIT-3·§3·§4, V3~V6). 클라우드는 가짜 서버(support/fake-cloud.js)다.
const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const { installFakeCloud } = require('./support/fake-cloud');
const { openProjectMenu } = require('./support/project-ui');
const {
  hook, V3, openPlayer, button, panel, palette, rows, note, marks, screen, drag, click, request,
} = require('./support/annotations');

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

const saved = (page) => expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
const dialog = (page) => page.getByRole('dialog', { name: 'AI 구현 요청' });
const full = (page) => dialog(page).getByRole('textbox', { name: '복사할 전문' });
const goal = (page) => dialog(page).getByRole('textbox', { name: '구현 목표' });
const fillScope = (page) => dialog(page).getByRole('textbox', { name: '대상 저장소 내 범위' }).fill('플레이어 화면만');
const pick = (page, i) => dialog(page).getByRole('checkbox').nth(i);
const clipboard = (page) => page.evaluate(async () => (await navigator.clipboard.readText()).replace(/\r\n/g, '\n'));
const undo = (page) => button(page, '실행 취소').click();

/** 목록에서 요청을 고른다(이미 골라져 있으면 그대로) */
async function choose(page, i) {
  const row = rows(page).nth(i);
  if ((await row.getAttribute('aria-pressed')) === 'false') await row.click();
  await expect(row).toHaveAttribute('aria-pressed', 'true');
}
async function start(page, list = V3) {
  await page.goto('/');
  await page.waitForFunction(() => window.__DYH_TEST__);
  await openPlayer(page);
  if (!list) return;
  await button(page, 'AI 표시').click();
  for (const r of list) await request(page, r);
}
/** 다음 다운로드 count개를 이름·내용으로 모은다 */
async function downloads(page, count, act) {
  const got = [];
  const on = (d) => got.push(d);
  page.on('download', on);
  try {
    await act();
    await expect.poll(() => got.length).toBe(count);
    const out = await Promise.all(got.map(async (d) => ({ name: d.suggestedFilename(), body: fs.readFileSync(await d.path()) })));
    expect(got).toHaveLength(count);
    return out;
  } finally {
    page.off('download', on);
  }
}
/** PNG 안 문서 좌표의 색 */
const pixel = (page, body, points) => page.evaluate(async ([b64, at]) => {
  const img = new Image();
  img.src = 'data:image/png;base64,' + b64;
  await img.decode();
  const c = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const k = c.width / 1280;
  return at.map(([x, y]) => [...ctx.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data].slice(0, 3).join());
}, [body.toString('base64'), points]);
const RED = '223,38,57';

test('EDIT-3 V3 첨부 재현: 네 영역·세 요청, 글만 옮겨도 연결과 재열기가 유지된다', async ({ page }) => {
  await start(page);
  let list = await marks(page);
  expect(list.map((a) => a.marks.length)).toEqual([2, 1, 1]);
  expect(list.map((a) => a.note.text.content)).toEqual(V3.map((r) => r.note));
  const ids = list.flatMap((a) => [a.id, a.note.id, ...a.marks.map((m) => m.id)]);
  expect(new Set(ids).size).toBe(ids.length);
  V3.flatMap((r) => r.rects).forEach(([x, y, w, h], i) => {
    const b = list.flatMap((a) => a.marks)[i].bbox;
    for (const [got, want] of [[b.x, x], [b.y, y], [b.w, w], [b.h, h]]) expect(Math.abs(got - want)).toBeLessThan(2.5);
  });
  expect(list[0].marks[0].style).toMatchObject({ stroke: '#DF2639', strokeWidth: 3, fill: null });
  expect(list[0].note.text).toMatchObject({ color: '#DF2639', fontSize: 16 });
  // 표시는 시안 요소가 아니다
  await expect(page.locator('.layer')).toHaveCount(4);
  expect((await hook(page, 'getScene')).nodes).toHaveLength(4);

  // 글만 골라 옮긴다: 목록에서 요청 → 글, 캔버스에서 끌기
  await rows(page).first().click();
  await button(panel(page), '글').click();
  const from = list[0].note.bbox;
  await drag(page, from.x + 20, from.y + 10, -150, 20);
  const moved = (await marks(page))[0];
  expect(moved.id).toBe(list[0].id);
  expect(Math.abs(moved.note.bbox.x - from.x + 150)).toBeLessThan(2.5);
  expect(moved.marks).toEqual(list[0].marks);
  await undo(page);
  expect(await marks(page)).toEqual(list);
  await button(page, '다시 실행').click();

  list = await marks(page);
  await saved(page);
  await page.reload();
  await expect(rows(page)).toHaveCount(3);
  expect(await marks(page)).toEqual(list);
});

test('EDIT-3 V3 한 동작이 실행 취소 한 번이고, 취소한 글은 같은 요청에 다시 적는다', async ({ page }) => {
  await start(page, []);
  await drag(page, ...V3[0].rects[0]);
  await drag(page, ...V3[0].rects[1]);
  expect((await marks(page)).map((a) => [a.marks.length, a.note])).toEqual([[2, null]]);
  await click(page, ...V3[0].at);
  // 빈 글과 Esc는 표시를 지우지 않는다. 한글 조합 중 Esc·Enter는 입력기 몫이다
  await note(page).fill('취소할 글');
  await note(page).dispatchEvent('keydown', { key: 'Escape', isComposing: true });
  await expect(note(page)).toBeVisible();
  await note(page).press('Escape');
  await expect(note(page)).toHaveCount(0);
  await click(page, ...V3[0].at);
  await note(page).fill('   ');
  await note(page).press('Control+Enter');
  expect((await marks(page))[0].note).toBe(null);
  await click(page, ...V3[0].at);
  await note(page).fill('첫 줄');
  await note(page).press('Enter');
  await page.keyboard.insertText('둘째 줄');
  await note(page).press('Control+Enter');
  expect((await marks(page))[0].note.text.content).toBe('첫 줄\n둘째 줄');
  await undo(page);
  expect((await marks(page))[0].note).toBe(null);
  await click(page, ...V3[0].at);
  await note(page).fill('다시 적음');
  await note(page).press('Control+Enter');
  expect((await marks(page)).map((a) => [a.marks.length, a.note.text.content])).toEqual([[2, '다시 적음']]);
  // 글을 취소했다가 다시 실행해 복원하면 다음 드래그는 이전 요청에 붙지 않고 새 요청이 된다
  await undo(page);
  expect((await marks(page))[0].note).toBe(null);
  await button(page, '다시 실행').click();
  expect((await marks(page))[0].note.text.content).toBe('다시 적음');
  // 글을 확정한 뒤의 다음 드래그는 새 요청이다
  await drag(page, ...V3[1].rects[0]);
  expect((await marks(page)).map((a) => a.marks.length)).toEqual([2, 1]);
  await undo(page);
  await undo(page);
  await undo(page);
  expect((await marks(page)).map((a) => a.marks.length)).toEqual([1]);
  await undo(page);
  expect(await marks(page)).toEqual([]);
});

test('EDIT-3 다른 도구도 같은 요청에 묶고 글부터 적을 수 있으며 지우개는 획만 지운다', async ({ page }) => {
  await start(page, []);
  for (const [name, w, h] of [['타원', 80, 40], ['화살표', 90, 0], ['펜', 60, 30], ['형광펜', 80, 0]]) {
    await button(palette(page), name).click();
    await drag(page, 100, 60, w, h);
  }
  await button(palette(page), '글자 박스').click();
  await drag(page, 100, 200, 160, 60);
  await note(page).fill('글자 박스 요청');
  await note(page).press('Control+Enter');
  let list = await marks(page);
  expect(list).toHaveLength(1);
  expect(list[0].marks.map((m) => m.drawing.type)).toEqual(['ellipse', 'arrow', 'pen', 'highlighter']);
  expect(list[0].note.drawing.type).toBe('textBox');
  // 펜으로 시작점 근처로 돌아오는 닫힌 원을 그려도 클릭으로 처리하지 않고 획을 만든다
  await button(palette(page), '펜').click();
  const loop = await Promise.all([[320, 240], [420, 240], [420, 320], [320, 320], [321, 241]].map(([x, y]) => screen(page, x, y)));
  await page.mouse.move(...loop[0]);
  await page.mouse.down();
  for (const pt of loop.slice(1)) await page.mouse.move(...pt, { steps: 3 });
  await page.mouse.up();
  await expect(note(page)).toHaveCount(0);
  expect((await marks(page)).map((a) => a.marks.map((m) => m.drawing.type))).toEqual([
    ['ellipse', 'arrow', 'pen', 'highlighter'],
    ['pen'],
  ]);
  await undo(page);
  await button(palette(page), '글자').click();
  await click(page, 900, 400);
  await note(page).fill('화면 오른쪽 끝에 붙여 적은 긴 요청도 잘리지 않아야 합니다. 끝까지 보여야 합니다.');
  await note(page).press('Control+Enter');
  list = await marks(page);
  expect(list[1].marks).toEqual([]);
  expect(list[1].note.bbox.x + list[1].note.bbox.w).toBeLessThanOrEqual(1280);
  await button(palette(page), '지우개').click();
  await drag(page, 90, 110, 120, -90);
  expect((await marks(page))[0].marks.map((m) => m.drawing.type)).toEqual(['ellipse', 'arrow']);
  await undo(page);
  expect((await marks(page))[0].marks).toHaveLength(4);
});

test('EDIT-3 V4 선택 모드에서는 표시가 클릭을 막지 않고 숨기기는 시안과 요청을 보존한다', async ({ page }) => {
  await start(page);
  const before = (await hook(page, 'getScene')).nodes;
  await button(page, '선택').click();
  // 네모와 글이 겹친 자리에서도 아래 시안 요소가 잡힌다
  await click(page, 600, 170);
  await expect(page.locator('.layer[aria-pressed=true]')).toContainText('0:14');
  await page.keyboard.press('ArrowRight');
  expect((await hook(page, 'getScene')).nodes).not.toEqual(before);
  expect((await marks(page))[0].marks[0].bbox.x).toBeCloseTo(546, -1);
  await undo(page);
  expect((await hook(page, 'getScene')).nodes).toEqual(before);

  // 숨기기는 보기만 바꾼다
  const list = await marks(page);
  const red = async (at = [598, 140]) => {
    const [x, y] = await screen(page, ...at);
    const shot = await page.screenshot({ clip: { x: Math.round(x) - 2, y: Math.round(y) - 3, width: 4, height: 6 } });
    return page.evaluate(async (b64) => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + b64;
      await img.decode();
      const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
      c.getContext('2d').drawImage(img, 0, 0);
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      for (let i = 0; i < d.length; i += 4) if (d[i] > 190 && d[i + 1] < 140) return true;
      return false;
    }, shot.toString('base64'));
  };
  expect(await red()).toBe(true);
  await button(panel(page), '표시 숨기기').click();
  await expect(button(panel(page), '표시 보이기')).toBeVisible();
  expect(await red()).toBe(false);
  expect(await marks(page)).toEqual(list);
  // 숨긴 채 다시 표시하면 보이게 돌아온다
  await button(page, 'AI 표시').click();
  await expect(button(panel(page), '표시 숨기기')).toBeVisible();
  expect(await red()).toBe(true);
  expect((await hook(page, 'getScene')).nodes).toEqual(before);
  // 고른 요청만 진하다. 도구를 바꾸면 선택과 흐림이 함께 풀린다
  await rows(page).first().click();
  await expect.poll(() => red([746, 309])).toBe(false);
  await button(page, '선택').click();
  await expect.poll(() => red([746, 309])).toBe(true);
});

test('EDIT-3 V4 속성 칸에서 적던 글은 캔버스를 눌러도 남고, 지우개는 고른 획도 지운다', async ({ page }) => {
  await start(page, V3.slice(0, 1));
  await rows(page).first().click();
  await panel(page).getByRole('textbox', { name: '요청 글' }).fill('적다가 캔버스를 누름');
  await click(page, 60, 400);
  expect((await marks(page)).map((a) => a.note.text.content)).toEqual(['적다가 캔버스를 누름']);
  // 표시 추가: 어디에 붙는지 알리고, 빈 곳을 누르면 끝난다
  await choose(page, 0);
  await button(panel(page), '표시 추가').click();
  await expect(panel(page).getByRole('status')).toContainText('요청 1에 추가');
  await button(palette(page), '펜').click();
  await drag(page, 100, 60, 60, 30);
  expect((await marks(page)).map((a) => a.marks.length)).toEqual([3]);
  await click(page, 60, 400);
  await expect(panel(page).getByRole('status')).toHaveCount(0);
  expect(await marks(page)).toHaveLength(1);
  await choose(page, 0);
  await button(panel(page), '펜 3').click();
  await button(palette(page), '지우개').click();
  await drag(page, 130, 75, 0, 30);
  expect((await marks(page))[0].marks.map((m) => m.name)).toEqual(['사각형', '사각형']);
});

test('EDIT-3 V5 후보·상태마다 표시가 따로 남고 실행 취소도 섞이지 않는다', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__DYH_TEST__);
  await page.locator('input[type=file]').setInputFiles('test/fixtures/dyh-spec-v1.html');
  const tabs = page.getByRole('tab', { name: /^[ABC] ·/ });
  await expect(tabs.first()).toBeVisible();
  const frame = async (i) => {
    await tabs.nth(i).click();
    await expect(tabs.nth(i)).toHaveAttribute('aria-selected', 'true');
    await hook(page, 'projectsIdle');
  };
  await frame(0);
  await button(page, 'AI 표시').click();
  await request(page, { rects: [[20, 20, 80, 40]], at: [20, 90], note: 'A 요청' });
  const list = await marks(page);
  await frame(1);
  await expect.poll(() => marks(page)).toEqual([]);
  await expect(panel(page)).toHaveCount(0);
  await frame(0);
  await expect.poll(() => marks(page)).toEqual(list);
  await undo(page);
  expect((await marks(page))[0].note).toBe(null);
});

test('EDIT-3 V4 묶음 이동·표시 추가·분리·다시 연결·글 수정·삭제가 각각 실행 취소된다', async ({ page }) => {
  await start(page);
  const list = await marks(page);
  // 테두리 클릭 = 묶음, 끌면 함께 움직인다
  await click(page, 598, 139);
  await expect(rows(page).first()).toHaveAttribute('aria-pressed', 'true');
  await drag(page, 598, 139, 0, 40);
  let now = await marks(page);
  for (const [a, b] of [...now[0].marks, now[0].note].map((n, i) => [n, [...list[0].marks, list[0].note][i]]))
    expect(Math.abs(a.bbox.y - b.bbox.y - 40)).toBeLessThan(2.5);
  expect(now.slice(1)).toEqual(list.slice(1));
  await undo(page);
  expect(await marks(page)).toEqual(list);

  // 더블클릭 = 하나만. 분리하면 글 없는 새 요청이 된다
  await page.mouse.dblclick(...(await screen(page, 740, 139)));
  await expect(button(panel(page), '사각형 2')).toHaveAttribute('aria-pressed', 'true');
  await button(panel(page), '분리').click();
  now = await marks(page);
  expect(now.map((a) => a.marks.length)).toEqual([1, 1, 1, 1]);
  expect(now[3]).toMatchObject({ marks: [list[0].marks[1]], note: null });
  await expect(rows(page).nth(3)).toContainText('글 없음');
  // 다른 요청에 다시 연결한다
  await panel(page).getByRole('combobox', { name: '연결할 요청' }).selectOption({ index: 2 });
  now = await marks(page);
  expect(now.map((a) => a.marks.length)).toEqual([1, 2, 1]);
  await undo(page);
  await undo(page);
  expect(await marks(page)).toEqual(list);

  await choose(page, 1);
  await button(panel(page), '표시 추가').click();
  await drag(page, 300, 260, 60, 30);
  expect((await marks(page)).map((a) => a.marks.length)).toEqual([2, 2, 1]);
  await undo(page);
  await choose(page, 1);
  const words = panel(page).getByRole('textbox', { name: '요청 글' });
  await words.fill('속도를 누르면 설정 창을 여세요');
  await words.press('Tab');
  now = await marks(page);
  expect(now[1].note.text.content).toBe('속도를 누르면 설정 창을 여세요');
  expect(now[1].id).toBe(list[1].id);
  await undo(page);
  await choose(page, 1);
  await button(panel(page), '요청 삭제').click();
  expect((await marks(page)).map((a) => a.id)).toEqual([list[0].id, list[2].id]);
  await undo(page);
  expect(await marks(page)).toEqual(list);
  // 캔버스에서 고른 묶음은 Delete로도 지운다
  await click(page, 598, 139);
  await page.keyboard.press('Delete');
  expect(await marks(page)).toHaveLength(2);
});

test('EDIT-3 V4 고른 두 요청만 합성·전달하고 일반 내보내기는 표시 전과 같다', async ({ page }) => {
  await start(page, null);
  const strip = ({ exportedAt, image, ...rest }) => rest;
  const clean = await downloads(page, 2, () => button(page, '내보내기').click());
  await button(page, 'AI 표시').click();
  for (const r of V3) await request(page, r);
  const list = await marks(page);
  const again = await downloads(page, 2, () => button(page, '내보내기').click());
  expect(again[0].body.equals(clean[0].body)).toBe(true);
  expect(strip(JSON.parse(again[1].body))).toEqual(strip(JSON.parse(clean[1].body)));

  await button(panel(page), '표시로 요청').click();
  for (const i of [0, 1, 2]) await expect(pick(page, i)).toBeChecked();
  await expect(goal(page)).toHaveValue(V3.map((r, i) => `${i + 1}. ${r.note}`).join('\n'));
  await pick(page, 1).uncheck();
  await expect(goal(page)).toHaveValue(`1. ${V3[0].note}\n2. ${V3[2].note}`);
  await fillScope(page);
  const files = await downloads(page, 4, () => dialog(page).getByRole('button', { name: '파일 저장 + 지시 복사' }).click());
  await expect(dialog(page).getByRole('status')).toContainText('네 파일을 함께 첨부');
  const stem = files[0].name.replace(/\.png$/, '');
  expect(files.map((f) => f.name)).toEqual(['.png', '.json', '.requests.png', '.requests.json'].map((x) => stem + x));
  const [png, , merged, json] = files;
  expect(png.body.equals(clean[0].body)).toBe(true);
  const data = JSON.parse(json.body);
  expect(data).toEqual({
    version: 1,
    frame: { fileName: 'player.html', width: 1280, height: 450, state: null },
    pixelRatio: 2,
    requests: [list[0], list[2]],
    imageName: png.name,
  });
  // 고른 네모 위는 빨강, 뺀 네모 자리는 깨끗한 그림과 같다
  const at = [[598, 140.5], [742, 140.5], [746, 310.5], [534, 252.5]];
  const shown = await pixel(page, merged.body, at), plain = await pixel(page, png.body, at);
  expect(shown.slice(0, 3)).toEqual([RED, RED, RED]);
  expect(shown[3]).toBe(plain[3]);
  expect(plain).not.toContain(RED);

  const copied = await clipboard(page);
  expect(copied).toBe(await full(page).inputValue());
  for (const f of files) expect(copied).toContain(JSON.stringify(f.name));
  for (const a of data.requests) expect(copied).toContain(a.id);
  expect(copied).toContain('요청 표시의 테두리·펜·설명 글은 구현할 UI에서 제외하세요');
  expect(copied).not.toContain(list[1].id);
  expect(copied).not.toContain(V3[1].note);

  // 선택을 바꿨다가 되돌려도 이전 저장 정보가 다시 나타나면 안 된다.
  await pick(page, 1).check();
  await pick(page, 1).uncheck();
  await expect(full(page)).toHaveValue(/파일을 저장할 때 정해져요/);
  expect(await full(page).inputValue()).not.toContain(files[0].name);

  // 선택을 모두 풀면 표시 이전의 흐름 그대로다
  await pick(page, 0).uncheck();
  await pick(page, 2).uncheck();
  await goal(page).fill('화면 구현');
  await expect(full(page)).not.toHaveValue(/요청 표시/);
  await downloads(page, 2, () => dialog(page).getByRole('button', { name: /파일 .*저장 \+ 지시 복사/ }).click());
});

test('EDIT-3 V6 일반 진입은 기본 미포함이고 적어 둔 목표를 덮어쓰지 않으며 빈 요청·한도·합성 실패를 막는다', async ({ page }) => {
  await start(page, [V3[0], { rects: [], at: [60, 380], note: '가'.repeat(1990) }]);
  await drag(page, ...V3[1].rects[0]);
  await button(page, 'AI 구현 요청').click();
  for (const i of [0, 1]) await expect(pick(page, i)).not.toBeChecked();
  // 글 없는 표시는 고를 수 없고 이유를 알린다
  await expect(pick(page, 2)).toBeDisabled();
  await expect(dialog(page)).toContainText('글을 적으면 전달할 수 있어요');
  await goal(page).fill('내가 적은 목표');
  await pick(page, 0).check();
  await expect(goal(page)).toHaveValue('내가 적은 목표');
  await goal(page).fill('');
  await expect(goal(page)).toHaveValue('1. ' + V3[0].note);
  await pick(page, 1).check();
  await fillScope(page);
  await expect(dialog(page).getByRole('alert')).toContainText('나눠');
  const save = dialog(page).getByRole('button', { name: /저장 \+ 지시 복사/ });
  await expect(save).toBeDisabled();
  await pick(page, 1).uncheck();
  await expect(save).toBeEnabled();

  // 합성 PNG만 실패하면 한 파일도 저장하지 않고 어떤 파일인지 알린다
  await page.evaluate(() => {
    const real = HTMLCanvasElement.prototype.toBlob;
    let n = 0;
    HTMLCanvasElement.prototype.toBlob = function (cb, ...args) {
      if (++n === 2) {
        HTMLCanvasElement.prototype.toBlob = real;
        cb(null);
      } else real.call(this, cb, ...args);
    };
  });
  let count = 0;
  page.on('download', () => count++);
  await save.click();
  await expect(dialog(page).getByRole('alert')).toContainText('.requests.png');
  expect(count).toBe(0);
  // 마지막 JSON을 만들지 못해도 앞의 세 파일이 다운로드되면 안 된다.
  await page.evaluate(() => {
    const Original = window.Blob;
    window.Blob = class extends Original {
      constructor(parts, options) {
        if (options?.type === 'application/json' && JSON.parse(parts[0]).requests) {
          window.Blob = Original;
          throw new Error('request JSON failed');
        }
        super(parts, options);
      }
    };
  });
  await save.click();
  await expect(dialog(page).getByRole('alert')).toContainText('.requests.json');
  expect(count).toBe(0);
  await save.click();
  await expect.poll(() => count).toBe(4);
  await page.keyboard.press('Escape');
  await expect(rows(page)).toHaveCount(3);
});

async function cloudStart(page, supported = true) {
  const cloud = await installFakeCloud(page);
  Object.assign(cloud.users.u1, { drawingVersion: 1, ...(supported ? { annotationVersion: 1 } : {}) });
  await page.goto('/');
  await page.waitForFunction(() => window.__DYH_TEST__);
  await openPlayer(page);
  return cloud;
}
/** 이미 연 로컬 프로젝트를 로그인해 올리고 프로젝트 id를 돌려준다 */
async function login(page) {
  await saved(page);
  await button(page, '이 기기에만 저장 ▾').click();
  await page.getByRole('dialog', { name: '로컬 모드' }).getByRole('button', { name: 'Google로 계속' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '올리기' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
  await page.waitForFunction(() => window.__DYH_TEST__);
  return hook(page, 'projectsIdle');
}
const frameOf = (cloud, pid) => [...cloud.projects.get(pid).frames.values()][0];

test('EDIT-3 V5 지원하지 않는 서버에서는 표시를 켜지 않고, 있던 표시를 조용히 빼고 올리지 않는다', async ({ page }) => {
  const cloud = await cloudStart(page, false);
  await button(page, 'AI 표시').click();
  await request(page, V3[0]);
  await saved(page);
  await login(page);
  await expect(button(page, 'AI 표시')).toBeDisabled();
  expect(cloud.log.filter((l) => /\/(document|design-files)$/.test(l.path) && l.method !== 'GET')).toEqual([]);
  expect(await marks(page)).toHaveLength(1);
});

test('EDIT-3 V5 보기 전용은 표시를 읽기만 하고, 이력은 그 버전의 표시만 보인다', async ({ page }) => {
  const cloud = await cloudStart(page);
  const pid = await login(page);
  const frame = frameOf(cloud, pid);
  await button(page, 'AI 표시').click();
  await request(page, V3[0]);
  const list = await marks(page);
  await expect.poll(() => frame.content.annotations).toEqual(list);
  await expect(page.locator('.save-state')).toHaveText('저장됨 · 동기화됨');

  const menu = await openProjectMenu(page);
  await menu.getByRole('menuitem', { name: '버전 이력 보기' }).click();
  const history = page.getByRole('complementary', { name: '버전 이력' });
  await history.locator('.history-row').filter({ hasText: /REV 1(?!\d)/ }).click();
  await expect(page.locator('.history-band')).toContainText('REV 1');
  expect(await marks(page)).toEqual([]);
  await history.locator('.history-row').first().click();
  await expect(page.locator('.history-band')).toHaveCount(0);
  expect(await marks(page)).toEqual(list);

  cloud.projects.get(pid).role = 'viewer';
  await page.reload();
  await expect(rows(page)).toHaveCount(1);
  await expect(button(page, 'AI 표시')).toBeDisabled();
  await rows(page).first().click();
  await expect(panel(page)).toContainText(V3[0].note);
  await expect(panel(page).getByRole('textbox')).toHaveCount(0);
  await expect(button(panel(page), '요청 삭제')).toHaveCount(0);
  await expect(button(panel(page), '표시로 요청')).toBeDisabled();
  await page.keyboard.press('Delete');
  expect(await marks(page)).toEqual(list);
});

test('EDIT-3 V5·V6 클라우드 저장·전체 삭제·MCP 전문은 고른 요청의 좌표와 글만 담는다', async ({ page }) => {
  const cloud = await cloudStart(page);
  const pid = await login(page);
  const frame = frameOf(cloud, pid);
  await button(page, 'AI 표시').click();
  await expect(panel(page)).toContainText('프로젝트 구성원에게도 보여요');
  await request(page, V3[0]);
  await button(palette(page), '펜').click();
  await drag(page, 100, 60, 60, 30);
  await click(page, 100, 120);
  await note(page).fill('펜으로 그린 요청');
  await note(page).press('Control+Enter');
  const list = await marks(page);
  await expect.poll(() => frame.content.annotations).toEqual(list);
  await expect(page.locator('.save-state')).toHaveText('저장됨 · 동기화됨');

  await button(panel(page), '표시로 요청').click();
  await pick(page, 0).uncheck();
  await fillScope(page);
  await dialog(page).getByRole('button', { name: 'MCP 읽기' }).click();
  await dialog(page).getByRole('button', { name: 'MCP 지시 복사' }).click();
  await expect(dialog(page).getByRole('status')).toContainText('복사했어요');
  const copied = await clipboard(page);
  expect(copied).toContain('기대 revision: ' + frame.revision);
  expect(copied).toContain('MCP 응답에는 이 표시가 없어요');
  expect(copied).toContain(list[1].id);
  expect(copied).toContain('펜으로 그린 요청');
  expect(copied).toMatch(/점 \[\[/);
  for (const secret of [list[0].id, V3[0].note]) expect(copied).not.toContain(secret);
  await page.keyboard.press('Escape');

  for (let i = 0; i < 2; i++) {
    await rows(page).first().click();
    await button(panel(page), '요청 삭제').click();
  }
  await expect.poll(() => frame.content.annotations).toEqual([]);
});

const SYNCED = '저장됨 · 동기화됨';
test('EDIT 관문 DEF-071 연결이 끊겨 도구가 막혀도 적던 글을 확정해 남긴다', async ({ page, context }) => {
  await cloudStart(page);
  await login(page);
  const state = page.locator('.save-state');
  const cut = async (tool) => {
    await context.setOffline(true);
    await expect(button(page, tool)).toBeDisabled();
  };
  const back = async (tool) => {
    await context.setOffline(false);
    await expect(button(page, tool)).toBeEnabled();
    await expect(state).toHaveText(SYNCED);
  };
  await button(page, 'AI 표시').click();
  await drag(page, ...V3[0].rects[0]);
  await click(page, ...V3[0].at);
  await note(page).fill('캔버스에 적던 요청');
  await cut('AI 표시');
  expect((await marks(page)).map((a) => a.note?.text.content)).toEqual(['캔버스에 적던 요청']);
  await back('AI 표시');

  await rows(page).first().click();
  await panel(page).getByRole('textbox', { name: '요청 글' }).fill('속성 칸에 적던 요청');
  await cut('AI 표시');
  expect((await marks(page)).map((a) => a.note.text.content)).toEqual(['속성 칸에 적던 요청']);
  await back('AI 표시');

  await button(page, '그리기').click();
  await page.getByRole('toolbar', { name: '시안에 추가' }).getByRole('button', { name: '글자', exact: true }).click();
  await click(page, 100, 60);
  await note(page).fill('시안에 적던 글');
  await cut('그리기');
  expect((await hook(page, 'getScene')).nodes.at(-1).text.content).toBe('시안에 적던 글');
});

test('EDIT 관문 DEF-071 글을 적는 중 원격 변경이 와도 글을 남기고 충돌로 알린다', async ({ page }) => {
  const cloud = await cloudStart(page);
  const frame = frameOf(cloud, await login(page));
  await button(page, 'AI 표시').click();
  await drag(page, ...V3[0].rects[0]);
  await expect.poll(() => frame.content.annotations?.length).toBe(1);
  await expect(page.locator('.save-state')).toHaveText(SYNCED);
  await click(page, ...V3[0].at);
  await note(page).fill('적는 중');
  frame.revision++;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('.save-state')).toContainText('충돌');
  expect((await marks(page)).map((a) => a.note?.text.content)).toEqual(['적는 중']);
});

test('EDIT 관문 DEF-072 관계없는 실행 취소가 예전에 글 없이 둔 요청을 다시 열지 않는다', async ({ page }) => {
  await start(page, []);
  await drag(page, ...V3[1].rects[0]);
  await button(page, '선택').click();
  await button(page, 'AI 표시').click();
  await request(page, V3[0]);
  await choose(page, 1);
  await click(page, 598, 139);
  await page.keyboard.press('ArrowRight');
  await undo(page);
  await click(page, 60, 400);
  await expect(note(page)).toHaveCount(0);
  await drag(page, ...V3[2].rects[0]);
  expect((await marks(page)).map((a) => a.marks.length)).toEqual([1, 2, 1]);
  // 표시를 취소했다가 다시 실행하면 그 요청에 이어 붙는다
  await undo(page);
  await button(page, '다시 실행').click();
  await drag(page, 300, 300, 60, 30);
  expect((await marks(page)).map((a) => a.marks.length)).toEqual([1, 2, 2]);
});

test('EDIT 관문 DEF-073 아트보드 밖에서 시작한 그리기·표시는 만들지 않는다', async ({ page }) => {
  await start(page, []);
  // 아트보드(높이 450) 아래 무대에서 안쪽으로 끈다
  await drag(page, 300, 470, 200, -200);
  expect(await marks(page)).toEqual([]);
  await button(page, '그리기').click();
  await drag(page, 300, 470, 200, -200);
  expect((await hook(page, 'getScene')).nodes).toHaveLength(4);
});

test('EDIT 관문 DEF-073 미리보기에서는 표시를 그리지 않는다', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__DYH_TEST__);
  await page.locator('input[type=file]').setInputFiles('test/fixtures/dyh-spec-v1.html');
  const mode = (name) => page.getByRole('button', { name, exact: true }).click();
  const shot = () => page.evaluate(() => document.querySelector('.lower-canvas').toDataURL());
  const preview = async () => {
    await mode('미리보기');
    await expect.poll(async () => (await hook(page, 'viewState')).centered).toBe(true);
  };
  await preview();
  const clean = await shot();
  await mode('편집');
  await button(page, 'AI 표시').click();
  await request(page, { rects: [[20, 20, 80, 40]], at: [20, 90], note: '미리보기에 없는 글' });
  expect(await marks(page)).toHaveLength(1);
  await preview();
  await expect.poll(shot).toBe(clean);
});
