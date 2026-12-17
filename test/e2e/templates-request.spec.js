// TPL-1d `AI 구현 요청`(명세 §6.2·§6.3): V5 파일 전달, V6 MCP revision, V7 대상 전환·권한.
// V6·V7의 클라우드는 가짜 서버(support/fake-cloud.js)다. 실제 외부 AI·MCP 클라이언트 확인이 아니다.
const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const { installFakeCloud } = require('./support/fake-cloud');

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

const hook = (page, name, ...args) => page.evaluate(([n, a]) => window.__DYH_TEST__[n](...a), [name, args]);
const scene = (p) => hook(p, 'getScene');
const open = (p) => p.getByRole('button', { name: 'AI 구현 요청' });
const dialog = (p) => p.getByRole('dialog', { name: 'AI 구현 요청' });
const goal = (p) => dialog(p).getByRole('textbox', { name: '구현 목표' });
const scope = (p) => dialog(p).getByRole('textbox', { name: '대상 저장소 내 범위' });
const full = (p) => dialog(p).getByRole('textbox', { name: '복사할 전문' });
const save = (p) => dialog(p).getByRole('button', { name: /^파일( 다시)? 저장 \+ 지시 복사$/ });
const mcpTab = (p) => dialog(p).getByRole('button', { name: 'MCP 읽기' });
const mcpCopy = (p) => dialog(p).getByRole('button', { name: 'MCP 지시 복사' });
// Windows 클립보드는 줄바꿈을 CRLF로 돌려준다
const clipboard = (p) => p.evaluate(async () => (await navigator.clipboard.readText()).replace(/\r\n/g, '\n'));
const setClipboard = (p, v) => p.evaluate((t) => navigator.clipboard.writeText(t), v);

async function idle(page) {
  await page.waitForFunction(() => window.__DYH_TEST__);
  return hook(page, 'projectsIdle');
}
async function start(page) {
  await page.goto('/?deviceFiles=1');
  await idle(page);
}
async function addFile(page, name, body = `<button style="position:absolute;left:30px;top:20px;width:120px;height:48px">주문</button>`) {
  await page.locator('input[type=file]').setInputFiles({
    name: name + '.html', mimeType: 'text/html', buffer: Buffer.from(`<body style="margin:0;height:400px">${body}</body>`),
  });
  await expect.poll(async () => (await scene(page))?.source.fileName).toBe(name + '.html');
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
}
async function fill(page) {
  await goal(page).fill('예약 관리 화면을 구현해 주세요');
  await scope(page).fill('예약 목록 페이지만');
}
/** 실제 PNG 인코딩을 시작한 뒤 결과 전달만 붙잡는다. 취소 후 콜백 종료까지 관측한다. */
const holdPng = (page) => page.evaluate(() => {
  const real = HTMLCanvasElement.prototype.toBlob;
  const held = [];
  const gate = Promise.withResolvers();
  HTMLCanvasElement.prototype.toBlob = function (callback, ...args) {
    const encoded = new Promise((resolve) => real.call(this, resolve, ...args));
    held.push(Promise.all([encoded, gate.promise]).then(([blob]) => {
      if (!blob || blob.type !== 'image/png') throw Error('PNG 생성 실패');
      callback(blob);
    }));
  };
  window.__png = {
    count: () => held.length,
    release() {
      HTMLCanvasElement.prototype.toBlob = real;
      gate.resolve();
      return Promise.all(held);
    },
  };
});

test('TPL V5 고친 문구·좌표가 저장한 PNG·JSON·복사문에 그대로 담긴다', async ({ page }) => {
  await start(page);
  await addFile(page, 'order');
  await page.locator('.layer').last().click();
  const before = (await scene(page)).nodes.find((n) => n.text?.content === '주문').bbox.x;
  await page.getByRole('textbox', { name: '내용' }).fill('예약');
  await page.getByRole('spinbutton', { name: 'X', exact: true }).fill(String(before + 40));
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');

  await open(page).click();
  await expect(dialog(page).getByText('여기에 적은 내용이 아래 복사 지시의 최상단 명령으로')).toBeVisible();
  await expect(goal(page)).toBeFocused();
  await expect(save(page)).toBeDisabled();
  await goal(page).fill('   ');
  await scope(page).fill('목록');
  await expect(save(page)).toBeDisabled();
  await goal(page).fill('가'.repeat(2001));
  await expect(dialog(page).getByRole('alert')).toContainText('2000자까지');
  await expect(save(page)).toBeDisabled();
  await fill(page);

  const downloads = [];
  page.on('download', (d) => downloads.push(d));
  await save(page).click();
  await expect(dialog(page).getByRole('status')).toContainText('두 파일을 함께 첨부');
  await expect.poll(() => downloads.length).toBe(2);
  const [png, json] = downloads.map((d) => d.suggestedFilename());
  const saved = JSON.parse(fs.readFileSync(await downloads[1].path(), 'utf8'));
  expect(saved.image.fileName).toBe(png);
  expect(json).toBe(png.replace(/\.png$/, '.json'));
  const button = saved.nodes.find((n) => n.text?.content === '예약');
  expect(button.bbox.x).toBe(before + 40);
  expect(button.change.status).toBe('modified');
  expect(saved.frame).toBeUndefined();
  const copied = await clipboard(page);
  expect(copied).toBe(await full(page).inputValue());
  expect(copied.startsWith('[구현 목표]\n예약 관리 화면을 구현해 주세요\n\n[대상 저장소 내 범위]\n예약 목록 페이지만')).toBe(true);
  expect(copied).toContain(JSON.stringify(png));
  expect(copied).toContain(JSON.stringify(json));
  expect(copied).toContain('단일 화면');

  // 창이 열린 동안 내보내기 단축키는 따로 저장하지 않는다
  await dialog(page).getByRole('button', { name: '취소' }).focus();
  await page.keyboard.press('Control+Shift+E');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(open(page)).toBeFocused();
  expect(downloads).toHaveLength(2);
});

test('TPL V5 내보내는 중 창을 닫고 프레임을 바꾸면 파일도 복사문도 만들지 않는다', async ({ page }) => {
  await start(page);
  const candidate = (id, text, rec) => `<section data-dyh-variant="${id}" data-dyh-label="${text}"${rec}>` +
    `<div data-dyh-state="default" data-dyh-state-label="기본"><button>${text} 버튼</button></div></section>`;
  await page.locator('input[type=file]').setInputFiles({
    name: 'spec.html', mimeType: 'text/html',
    buffer: Buffer.from('<!doctype html><html lang="ko"><head><meta charset="utf-8"><style>body{margin:0}section>div{height:400px}</style></head>' +
      '<body data-dyh-spec="1" data-dyh-width="1280">' +
      candidate('A', '첫째안', ' data-dyh-recommended') + candidate('B', '둘째안', '') + candidate('C', '셋째안', '') + '</body></html>'),
  });
  await expect.poll(async () => (await hook(page, 'frameState'))?.active?.variantId).toBe('A');
  await expect(open(page)).toBeEnabled();
  let downloads = 0;
  page.on('download', () => downloads++);
  await setClipboard(page, '그대로');

  await open(page).click();
  await fill(page);
  await expect(full(page)).toHaveValue(/후보 A "첫째안" · 상태 default "기본"/);
  // 프레임은 그대로 두고 창만 닫아도 늦게 끝난 내보내기는 버린다
  await holdPng(page);
  await save(page).click();
  await expect.poll(() => page.evaluate(() => window.__png.count())).toBe(1);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await page.evaluate(() => window.__png.release());
  await expect(open(page)).toBeEnabled();
  expect(downloads).toBe(0);
  expect(await clipboard(page)).toBe('그대로');

  await open(page).click();
  await fill(page);
  await holdPng(page);
  await save(page).click();
  await expect.poll(() => page.evaluate(() => window.__png.count())).toBe(1);
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: /둘째안/ }).click();
  await expect.poll(async () => (await hook(page, 'frameState')).active.variantId).toBe('B');
  await page.evaluate(() => window.__png.release());
  await expect(open(page)).toBeEnabled();
  expect(downloads).toBe(0);
  expect(await clipboard(page)).toBe('그대로');

  // 다른 프레임에서 다시 열면 앞 입력이 남지 않고 그 프레임을 가리킨다
  await open(page).click();
  await expect(goal(page)).toHaveValue('');
  await expect(full(page)).toHaveValue(/후보 B "둘째안"/);
  await expect(full(page)).not.toHaveValue(/첫째안/);
});

async function cloudFile(page) {
  const cloud = await installFakeCloud(page);
  await page.goto('/');
  await idle(page);
  await addFile(page, 'order');
  await page.getByRole('button', { name: '이 기기에만 저장 ▾' }).click();
  await page.getByRole('dialog', { name: '로컬 모드' }).getByRole('button', { name: 'Google로 계속' }).click();
  await page.getByRole('dialog', { name: '이 기기의 프로젝트 1개를 클라우드에 올릴까요?' }).getByRole('button', { name: '올리기' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
  await expect(page.locator('.save-state')).toHaveText('저장됨 · 동기화됨');
  await hook(page, 'retryUnit', 1e7);
  const pid = await idle(page);
  return { cloud, pid };
}

test('TPL V6 게시 전 파일은 MCP 지시를 만들지 않고 파일 전달을 안내한다', async ({ page }) => {
  await start(page);
  await addFile(page, 'order');
  await open(page).click();
  await fill(page);
  await mcpTab(page).click();
  await expect(dialog(page).getByRole('status')).toContainText('클라우드에 올려 동기화한 파일만');
  await expect(mcpCopy(page)).toBeDisabled();
  await expect(full(page)).toHaveCount(0);
  await dialog(page).getByRole('button', { name: '파일로 전달' }).click();
  await expect(save(page)).toBeEnabled();
  await expect(goal(page)).toHaveValue('예약 관리 화면을 구현해 주세요');
});

test('TPL V6 선택한 MCP 읽기를 다시 눌러도 확인한 대상과 복사 기능을 유지한다', async ({ page }) => {
  await cloudFile(page);
  await open(page).click();
  await fill(page);
  await mcpTab(page).click();
  await expect(mcpCopy(page)).toBeEnabled();
  const body = await full(page).inputValue();
  await mcpTab(page).click();
  await expect(mcpCopy(page)).toBeEnabled();
  await expect(full(page)).toHaveValue(body);
});

test('TPL V6 동기화 전에는 막고, revision이 바뀌면 이전 본문을 버린다', async ({ page }) => {
  const { cloud, pid } = await cloudFile(page);
  let block = true;
  cloud.hooks.push((req) => (block && req.method === 'PUT' && /\/frames\//.test(req.path) ? 'drop-before' : undefined));
  await page.locator('.layer').last().click();
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');

  await setClipboard(page, '그대로');
  await open(page).click();
  await fill(page);
  await mcpTab(page).click();
  await expect(dialog(page).getByRole('status')).toContainText(/동기화 후|오프라인/);
  await expect(mcpCopy(page)).toBeDisabled();
  await dialog(page).getByRole('button', { name: '취소' }).click();

  block = false;
  await page.locator('.tabbar').getByRole('button', { name: '다시 시도' }).click();
  await expect(page.locator('.save-state')).toHaveText('저장됨 · 동기화됨');
  await open(page).click();
  await fill(page);
  await mcpTab(page).click();
  const file = cloud.projects.get(pid);
  await expect(full(page)).toHaveValue(new RegExp(`projectId: ${pid}[\\s\\S]*documentId: ${file.documentId}[\\s\\S]*기대 revision: 2`));
  await mcpCopy(page).click();
  await expect(dialog(page).getByRole('status')).toContainText('복사했어요');
  expect(await clipboard(page)).toContain('list_projects → 2. list_design_files → 3. get_design_file → 4. read_frame');
  expect(await clipboard(page)).toContain('기대 revision: 2');

  await setClipboard(page, '그대로');
  cloud.bump(pid);
  await mcpCopy(page).click();
  await expect(dialog(page).getByRole('alert')).toContainText('파일이 변경됐어요');
  expect(await clipboard(page)).toBe('그대로');
  await expect(full(page)).toHaveValue(/기대 revision: 3/);
  await mcpCopy(page).click();
  await expect.poll(() => clipboard(page)).toContain('기대 revision: 3');
});

test('TPL V6 서버에 올리는 중에는 MCP 지시를 만들지 않는다', async ({ page }) => {
  const { cloud } = await cloudFile(page);
  const held = Promise.withResolvers();
  let sending = 0;
  cloud.beforeResponse = (req) => (req.method === 'PUT' && /\/frames\//.test(req.path) ? (sending++, held.promise) : undefined);
  await page.locator('.layer').last().click();
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => sending).toBe(1);

  await open(page).click();
  await fill(page);
  await mcpTab(page).click();
  await expect(dialog(page).getByRole('status')).toContainText('동기화 후 다시 확인');
  await expect(mcpCopy(page)).toBeDisabled();
  await expect(full(page)).toHaveCount(0);

  cloud.beforeResponse = null;
  held.resolve();
  // 동기화가 끝나면 창이 알아서 다시 확인한다
  await expect(full(page)).toHaveValue(/기대 revision: 2/);
  await expect(mcpCopy(page)).toBeEnabled();
});

/** 파츠 등 배경 요청이 먼저 와도 해당 시안의 revision 조회까지 기다린다. */
async function holdMcpRead(page, cloud, pid) {
  const path = '/projects/' + pid + '/documents/' + cloud.projects.get(pid).documentId;
  const held = Promise.withResolvers();
  let waiting = false;
  cloud.beforeResponse = (req) => {
    if (req.method === 'GET' && req.path === path) {
      waiting = true;
      return held.promise;
    }
  };
  await mcpCopy(page).click();
  await expect.poll(() => waiting).toBe(true);
  return () => {
    cloud.beforeResponse = null;
    held.resolve();
  };
}

test('TPL V7 A의 MCP 확인을 보류한 채 B로 로그인해도 A의 본문을 복사하거나 다시 읽지 않는다', async ({ page }) => {
  const { cloud, pid } = await cloudFile(page);
  await open(page).click();
  await fill(page);
  await mcpTab(page).click();
  await expect(full(page)).toHaveValue(new RegExp(pid));
  await setClipboard(page, '그대로');
  const release = await holdMcpRead(page, cloud, pid);
  await page.evaluate((id) => {
    localStorage.setItem('dyh-fake-user', 'u2');
    localStorage.setItem('dyh:uploadAsked:' + id, '1');
  }, cloud.users.u2.id);
  await page.goto('/?code=fake-google');
  await expect(page.getByRole('button', { name: '계정: Lee' })).toBeVisible();
  release();
  await idle(page);
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('order.html');
  expect(await clipboard(page)).toBe('그대로');
  expect(cloud.log.some((r) => r.user === 'u2' && r.path.includes(pid))).toBe(false);
});

test('TPL V7 확인 중에 창을 닫고 파일을 바꾸면 늦은 응답이 앞 파일 정보를 남기지 않는다', async ({ page }) => {
  const { cloud, pid } = await cloudFile(page);
  const first = cloud.projects.get(pid).documentId;
  await open(page).click();
  await fill(page);
  await mcpTab(page).click();
  await expect(mcpCopy(page)).toBeEnabled();
  await setClipboard(page, '그대로');

  const release = await holdMcpRead(page, cloud, pid);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await page.locator('input[type=file]').setInputFiles({
    name: 'other.html', mimeType: 'text/html', buffer: Buffer.from('<body style="margin:0;height:400px"><button>다른 파일</button></body>'),
  });
  release();
  await expect.poll(async () => (await scene(page))?.source.fileName).toBe('other.html');
  await expect(page.locator('.save-state')).toHaveText('저장됨 · 동기화됨');
  expect(await clipboard(page)).toBe('그대로');
  await expect(dialog(page)).toHaveCount(0);

  await open(page).click();
  await expect(goal(page)).toHaveValue('');
  await mcpTab(page).click();
  await expect(full(page)).not.toHaveValue(new RegExp(first));
});

test('TPL V7 보기 전용이 되면 내보내기만 남고 새 요청은 만들 수 없다', async ({ page }) => {
  const { cloud, pid } = await cloudFile(page);
  await expect(open(page)).toBeEnabled();
  cloud.projects.get(pid).role = 'viewer';
  await page.reload();
  await idle(page);
  await expect(page.locator('.tabbar')).toContainText('보기 전용이에요');
  await expect(open(page)).toBeDisabled();
  await expect(page.getByRole('button', { name: '내보내기', exact: true })).toBeEnabled();
});

test('TPL V7 MCP 확인 중 입력을 잠그고, 최신 revision 확인이 실패하면 복사하지 않는다', async ({ page }) => {
  const { cloud, pid } = await cloudFile(page);
  await open(page).click();
  await fill(page);
  await mcpTab(page).click();
  await expect(mcpCopy(page)).toBeEnabled();
  await setClipboard(page, '그대로');

  const release = await holdMcpRead(page, cloud, pid);
  await expect(goal(page)).toBeDisabled();
  await expect(scope(page)).toBeDisabled();
  release();
  await expect(dialog(page).getByRole('status')).toContainText('복사했어요');

  await setClipboard(page, '그대로');
  cloud.hooks.push((req) => (req.method === 'GET' ? 'drop-before' : undefined));
  await mcpCopy(page).click();
  await expect(dialog(page).getByRole('status')).toContainText('최신 동기화 상태를 확인하지 못했어요');
  expect(await clipboard(page)).toBe('그대로');
  await expect(goal(page)).toBeEnabled();
  await expect(scope(page)).toBeEnabled();
});
