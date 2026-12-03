// F4-1: 표준 HTML(dyh-spec v1) 프레임 가져오기 — 실제 격리 렌더·오류·리프 상한·취소 (명세 I1~I4)
// 진입점은 테스트 모드 훅 __DYH_TEST__.importDocument(file, width) (F4-2 전까지 사용자 경로 없음, R2).
const { test, expect } = require('@playwright/test');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const FIXTURE = path.join(__dirname, '../fixtures/dyh-spec-v1.html');
const GOLDEN = path.join(__dirname, '../fixtures/WP_CV4_시안.html');
const fixture = fs.readFileSync(FIXTURE, 'utf8');
const sample =
  '<style>*{box-sizing:border-box}body{margin:0;background:#abcdee;height:400px}button{position:absolute;left:30px;top:20px;width:120px;height:48px;background:#fafafa}p{position:absolute;top:100px;left:30px}</style><button>담기</button><p>설명</p>';

const hook = (p, name, ...args) =>
  p.evaluate(([n, a]) => window.__DYH_TEST__[n](...a), [name, args]);
const scene = async (p) => {
  const s = await hook(p, 'getScene');
  return s && { source: s.source, nodes: s.nodes, removed: s.removed };
};
const iframes = (p) =>
  p.evaluate(() => document.querySelectorAll('iframe[title="가져오기 렌더"]').length);
function importDoc(p, html, name = 'spec.html', width = 1440) {
  return p.evaluate(
    ([h, n, w]) => window.__DYH_TEST__.importDocument(new File([h], n), w),
    [html, name, width]
  );
}
const frame = (doc, v, s) =>
  doc.variants.find((x) => x.id === v).frames.find((f) => f.stateId === s);
const near = (got, want, tol = 4) =>
  want.every((value, i) => Math.abs(got[i] - value) <= tol);

/** 표준 문서 생성기. variants: [{ id, rec, label, states: [{ id, kind, base, label, body, attrs }] }] */
function spec({ width = '390', version = '1', css = '', variants, outside = '' } = {}) {
  const list = variants || ['A', 'B', 'C'].map((id, i) => ({ id, rec: i === 0 }));
  const sections = list
    .map((v) => {
      const states = (v.states || [{ id: 'default' }])
        .map(
          (s) =>
            '<div data-dyh-state="' + s.id + '" data-dyh-state-label="' + (s.label ?? s.id) + '"' +
            (s.kind ? ' data-dyh-kind="' + s.kind + '"' : '') +
            (s.base ? ' data-dyh-base="' + s.base + '"' : '') +
            (s.attrs || '') + '>' + (s.body ?? '<h1>' + v.id + ' ' + s.id + '</h1>') + '</div>'
        )
        .join('');
      return (
        '<section data-dyh-variant="' + v.id + '" data-dyh-label="' + (v.label ?? v.id + ' · 후보') + '"' +
        (v.rec ? ' data-dyh-recommended' : '') + '>' + states + '</section>'
      );
    })
    .join('');
  return (
    '<!doctype html><html><head><style>body{margin:0;padding:48px;display:flex;flex-direction:column;gap:48px;background:#F2F2F0}' +
    '[data-dyh-state]{position:relative;width:' + (Number(width) || 390) + 'px;min-height:844px;overflow:hidden;background:#FFFFFF}' +
    'h1{margin:0;font-size:20px}' + css + '</style></head>' +
    '<body data-dyh-spec="' + version + '" data-dyh-width="' + width + '">' + outside + sections + '</body></html>'
  );
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('toolbar')).toBeVisible();
  await page.waitForFunction(() => window.__DYH_TEST__);
  await hook(page, 'projectsIdle');
});

test('I1 일반 .htm 한 장·폭 선택 호환, 표준 fixture 프레임별 CSS·원점·높이·해시·동작', async ({ page }) => {
  const requests = [];
  page.on('request', (r) => {
    if (r.url().includes('example.org')) requests.push(r.url());
  });
  // 일반 HTML: 마커가 없으면 넘긴 폭 그대로 한 장
  const plain = await importDoc(page, sample, 'plain.htm', 800);
  expect(plain).toMatchObject({ kind: 'single', fileName: 'plain.htm', width: 800, height: 400, leaves: 2 });
  // 현행 골든 HTML: 한 장 경로 결과(종류·수)와 로컬 3초 목표
  let start = Date.now();
  const golden = await importDoc(page, fs.readFileSync(GOLDEN, 'utf8'), path.basename(GOLDEN), 1440);
  const goldenMs = Date.now() - start;
  expect(golden.kind).toBe('single');
  const counts = {};
  for (const n of golden.nodes) counts[n.kind] = (counts[n.kind] || 0) + 1;
  expect(counts).toEqual({ button: 33, text: 87, group: 7, input: 8 });
  console.log('골든 importDocument', goldenMs, 'ms');
  expect(goldenMs).toBeLessThan(3000);

  // 표준 fixture: 넘긴 폭(1440)이 아니라 선언 폭 390
  const doc = await importDoc(page, fixture, 'dyh-spec-v1.html', 1440);
  expect(doc.kind).toBe('spec');
  expect(doc.width).toBe(390);
  expect(doc.variants.map((v) => [v.id, v.label, v.recommended])).toEqual([
    ['A', 'A · 카드형', true],
    ['B', 'B · 목록형', false],
    ['C', 'C · 타일형', false],
  ]);
  expect(doc.variants.map((v) => v.frames.map((f) => f.stateId))).toEqual([
    ['default', 'delete-modal', 'empty'],
    ['default', 'sheet'],
    ['default'],
  ]);
  const sha = crypto.createHash('sha256').update(fs.readFileSync(FIXTURE)).digest('hex');
  for (const v of doc.variants)
    for (const f of v.frames) {
      expect(f.sha256).toBe(sha);
      expect(f.fileName).toBe('dyh-spec-v1.html');
      expect(f.width).toBe(390);
    }
  // 후보 영역별 CSS와 원점(프레임 왼쪽 위): 제목은 어느 프레임이든 (24, 32)
  for (const [v, s, color] of [
    ['A', 'default', '#112233'],
    ['A', 'empty', '#112233'],
    ['B', 'default', '#445566'],
    ['C', 'default', '#778899'],
  ]) {
    const title = frame(doc, v, s).nodes.find((n) => n.tag === 'h1');
    expect(title.color).toBe(color);
    expect(Math.abs(title.bbox.x - 24)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(title.bbox.y - 32)).toBeLessThanOrEqual(0.5);
  }
  expect(frame(doc, 'C', 'default').nodes.find((n) => n.text === '첫째 타일').color).toBe('#AA0000');
  // 높이 = 프레임 상자. B 기본은 700, 그 위 시트(원래 844)는 base 높이로 맞추고 경고
  expect(frame(doc, 'A', 'default')).toMatchObject({ height: 844, background: '#FFFFFF', kind: 'screen', baseStateId: null, overlayLayer: false });
  expect(frame(doc, 'B', 'default')).toMatchObject({ height: 700, background: '#EEF4FF' });
  expect(frame(doc, 'B', 'sheet')).toMatchObject({ height: 700, kind: 'overlay', baseStateId: 'default', overlayLayer: true });
  expect(frame(doc, 'B', 'sheet').warnings).toContain('오버레이 높이 844px을 base 높이 700px에 맞췄어요');
  // 동작: 버튼·동작 a만, toast는 바깥 공백 제거, 공백뿐인 toast·잘못된 goto는 무효(경고)
  const a = frame(doc, 'A', 'default');
  const leafOf = (f, id) => f.nodes.find((n) => n.id === id);
  expect(a.actions.map((x) => [leafOf(a, x.leafId).text, x.goto, x.toast])).toEqual([
    ['삭제', 'delete-modal', null],
    ['저장', null, '저장했어요'],
    ['빈 화면 보기', 'empty', null],
  ]);
  expect(leafOf(a, a.actions[2].leafId).kind).toBe('button');
  expect(a.warnings).toContain('button·a 밖의 동작 속성 1곳을 무시했어요');
  expect(a.warnings).toContain('외부 리소스 1건 차단됨');
  expect(a.warnings.filter((w) => w.includes('스크립트'))).toHaveLength(1);
  const modal = frame(doc, 'A', 'delete-modal');
  expect(modal.actions.map((x) => [leafOf(modal, x.leafId).text, x.goto, x.toast])).toEqual([['삭제', null, '삭제했어요']]);
  expect(modal.warnings).toContain('없는 상태로 가는 이동을 무시했어요 ("nowhere")');
  expect(frame(doc, 'A', 'empty').actions).toEqual([]);
  // 격리: 스크립트 부작용·외부 요청 0, 렌더 iframe 정리
  expect(await page.title()).toBe('Draw your HTML');
  expect(requests).toEqual([]);
  expect(await iframes(page)).toBe(0);

  // 12 프레임 처리 시간·최대 캔버스 픽셀
  const twelve = spec({
    variants: ['A', 'B', 'C'].map((id, i) => ({
      id,
      rec: i === 1,
      states: ['default', 's1', 's2', 's3'].map((s) => ({ id: s })),
    })),
  });
  start = Date.now();
  const big = await importDoc(page, twelve, 'twelve.html');
  const ms = Date.now() - start;
  expect(big.variants.flatMap((v) => v.frames)).toHaveLength(12);
  console.log('12 프레임', ms, 'ms / 캔버스 픽셀 합', big.pixels, '/ JS 힙', await page.evaluate(() => performance.memory?.usedJSHeapSize ?? null));
});

test('I2 잘못된 구조·폭·버전·숨은 상태·base 오류는 원인과 함께 반려, 부분 결과 없음', async ({ page }) => {
  await page.locator('input[type=file]').setInputFiles({ name: 'demo.html', mimeType: 'text/html', buffer: Buffer.from(sample) });
  await expect.poll(async () => (await scene(page))?.source.fileName).toBe('demo.html');
  const before = await scene(page);
  const ok = await importDoc(page, spec(), 'ok.html');
  expect(ok.kind).toBe('spec');
  const v = (id, rec, states) => ({ id, rec, states });
  const cases = [
    [spec({ variants: [v('A', true), v('B')] }), '후보 section은 A·B·C 순서로 하나씩 있어야 해요 (지금 A, B)'],
    [spec({ variants: [v('B', true), v('A'), v('C')] }), '(지금 B, A, C)'],
    [spec({ variants: [v('A', true), v('A'), v('C')] }), '(지금 A, A, C)'],
    [spec({ width: '319' }), '320~1920 사이의 정수여야 해요 (지금 "319")'],
    [spec({ width: '1921' }), '(지금 "1921")'],
    [spec({ width: '1440px' }), '(지금 "1440px")'],
    [spec({ version: '2' }), '지원하지 않는 시안 버전이에요.'],
    [spec({ variants: [v('A', true), v('B', true), v('C')] }), '추천 후보(data-dyh-recommended)는 정확히 하나여야 해요 (지금 2개)'],
    [spec({ outside: '<p>설명</p>' }), '후보 밖에 화면 요소가 있어요 (<p>)'],
    // 숨은 상태: 앞 프레임 렌더가 끝난 뒤 실패해도 결과가 없다
    [spec({ variants: [v('A', true), v('B', false, [{ id: 'default', attrs: ' hidden' }]), v('C')] }), '후보 B · 상태 default: 화면이 숨겨져 있거나 크기가 0이에요'],
    [spec({ css: '[data-dyh-variant="C"]{visibility:hidden}' }), '후보 C · 상태 default: 화면이 숨겨져 있거나 크기가 0이에요'],
    [spec({ variants: [v('A', true, [{ id: 'default' }, { id: 'm', kind: 'overlay', base: 'nope' }]), v('B'), v('C')] }), '후보 A · 상태 m: base 상태 "nope"가 없어요'],
    [spec({ variants: [v('A', true, [{ id: 'default' }, { id: 'm', kind: 'overlay', base: 'n' }, { id: 'n', kind: 'overlay', base: 'm' }]), v('B'), v('C')] }), '후보 A · 상태 m: base가 순환해요'],
    [spec({ variants: [v('A', true, [{ id: 'default' }, { id: 'm', kind: 'overlay', base: 'm' }]), v('B'), v('C')] }), '후보 A · 상태 m: base가 순환해요'],
    [spec({ css: '[data-dyh-variant="B"] [data-dyh-state]{width:500px}' }), '후보 B · 상태 default: 렌더 폭 500px이 시안 폭 390px과 달라요'],
  ];
  for (const [html, message] of cases) {
    const got = await importDoc(page, html, 'bad.html');
    expect(got.error, message).toContain('가져오기에 실패했어요: ');
    expect(got.error).toContain(message);
    expect(await hook(page, 'documentResult')).toEqual(ok);
  }
  expect(await scene(page)).toEqual(before);
  expect(await iframes(page)).toBe(0);
  // base보다 낮은 overlay: 오류가 아니라 base 높이로 렌더 + 경고
  const low = await importDoc(
    page,
    spec({
      css: '.low{min-height:400px!important;background:transparent}',
      variants: [v('A', true, [{ id: 'default' }, { id: 'low', kind: 'overlay', base: 'default', attrs: ' class="low"', body: '<button>닫기</button>' }]), v('B'), v('C')],
    }),
    'low.html'
  );
  expect(frame(low, 'A', 'low')).toMatchObject({ height: 844, overlayLayer: true });
  expect(frame(low, 'A', 'low').warnings).toContain('오버레이 높이 400px을 base 높이 844px에 맞췄어요');
});

test('세로 패딩과 테두리가 있는 content-box 오버레이를 base 높이에서 자른다', async ({ page }) => {
  const html = spec({
    css:
      '.base{height:700px;min-height:0;background:#112233}' +
      '.band{position:absolute;inset:690px 0 0;background:#456789}' +
      '.overlay{box-sizing:content-box;height:800px;min-height:0;padding:20px 0;border-block:2px solid transparent;background:transparent}' +
      '.outside{position:absolute;top:710px}',
    variants: [
      { id: 'A', rec: true, states: [
        { id: 'default', attrs: ' class="base"', body: '<div class="band"></div>' },
        { id: 'sheet', kind: 'overlay', base: 'default', attrs: ' class="overlay"', body: '<button>보이는 버튼</button><button class="outside">잘리는 버튼</button>' },
      ] },
      { id: 'B' },
      { id: 'C' },
    ],
  });
  const doc = await importDoc(page, html);
  const overlay = frame(doc, 'A', 'sheet');
  expect(overlay.height).toBe(700);
  expect(overlay.nodes.map((node) => node.text)).toEqual(['보이는 버튼']);
  expect(overlay.warnings).toContain('오버레이 높이 844px을 base 높이 700px에 맞췄어요');
  expect(await hook(page, 'documentPixel', 'A', 'sheet', 'background', 200, 695)).toEqual([69, 103, 137, 255]);
});

test('인라인 태그 안에 중첩된 링크의 이동과 토스트를 추출한다', async ({ page }) => {
  const doc = await importDoc(page, spec({
    variants: [
      { id: 'A', rec: true, states: [{
        id: 'default',
        body: '<p>계속 <span><em>하려면 <a data-dyh-goto="default" data-dyh-toast=" 이동했어요 ">여기</a></em></span></p>' +
          '<p>숨은 링크 <span hidden><a data-dyh-goto="default">숨김</a></span></p>',
      }] },
      { id: 'B' },
      { id: 'C' },
    ],
  }));
  const current = frame(doc, 'A', 'default');
  expect(current.actions.map(({ leafId, goto, toast }) => {
    const { text, kind } = current.nodes.find((node) => node.id === leafId);
    return { text, kind, goto, toast };
  })).toEqual([{ text: '여기', kind: 'button', goto: 'default', toast: '이동했어요' }]);
  expect(current.nodes.map((node) => node.text)).toEqual(['계속', '하려면', '여기', '숨은 링크']);
});

test('I3 프레임마다 리프 2,000 상한·초과분은 그 프레임 배경에만·오버레이 알파와 합성', async ({ page }) => {
  const cells = (n) => '<span class="c">x</span>'.repeat(n);
  const html = spec({
    width: '1000',
    css:
      '[data-dyh-state]{min-height:500px}' +
      '.c{float:left;width:20px;height:10px;background:#FF0000;color:#FF0000;font-size:8px;line-height:10px}' +
      '.base-btn{position:absolute;left:20px;top:20px;width:100px;height:40px;border:0;border-radius:0;background:#FF0000;color:#FFFFFF}' +
      '.backdrop{position:absolute;inset:0;background:rgba(0,0,0,0.4)}' +
      '.sheet-btn{position:absolute;left:400px;top:400px;width:100px;height:40px;border:0;border-radius:0;background:#00AA00;color:#FFFFFF}' +
      '[data-dyh-kind="overlay"]{background:transparent}',
    variants: [
      { id: 'A', rec: true, states: [{ id: 'default', body: cells(2001) }] },
      { id: 'B', states: [{ id: 'default', body: cells(2000) }] },
      {
        id: 'C',
        states: [
          { id: 'default', body: '<button class="base-btn">바닥</button>' },
          { id: 'sheet', kind: 'overlay', base: 'default', body: '<div class="backdrop"></div><button class="sheet-btn">시트</button>' },
        ],
      },
    ],
  });
  const doc = await importDoc(page, html, 'limits.html');
  const a = frame(doc, 'A', 'default'),
    b = frame(doc, 'B', 'default');
  expect([a.leaves, b.leaves]).toEqual([2000, 2000]);
  expect(a.warnings).toContain('2,000개를 넘는 객체는 배경에 남겼어요');
  expect(b.warnings.join(' ')).not.toContain('2,000');
  // 2,001번째 칸(행 40·열 0)은 A 배경에만 빨갛게 남고, 뽑힌 칸 자리는 두 프레임 모두 흰 바탕
  const px = (v, s, layer, x, y) => hook(page, 'documentPixel', v, s, layer, x, y);
  expect(near(await px('A', 'default', 'background', 10, 405), [255, 0, 0, 255])).toBe(true);
  expect(near(await px('B', 'default', 'background', 10, 405), [255, 255, 255, 255])).toBe(true);
  expect(near(await px('A', 'default', 'background', 990, 395), [255, 255, 255, 255])).toBe(true);
  expect(near(await px('B', 'default', 'background', 990, 395), [255, 255, 255, 255])).toBe(true);
  // 오버레이: 편집 대상은 자기 리프뿐(바닥 버튼 없음)
  const sheet = frame(doc, 'C', 'sheet');
  expect(sheet.nodes.map((n) => n.text)).toEqual(['시트']);
  expect(sheet.overlayLayer).toBe(true);
  // 투명 층: 막의 알파(0.4 ≈ 102) 보존, 숨긴 시트 버튼 자리도 막만
  expect(near(await px('C', 'sheet', 'overlay', 700, 100), [0, 0, 0, 102])).toBe(true);
  expect(near(await px('C', 'sheet', 'overlay', 450, 420), [0, 0, 0, 102])).toBe(true);
  // 합성: base 배경 + base 리프(정적 렌더) + 막
  expect(near(await px('C', 'sheet', 'background', 700, 100), [153, 153, 153, 255])).toBe(true);
  expect(near(await px('C', 'sheet', 'background', 23, 23), [153, 0, 0, 255])).toBe(true);
  // base 자체 배경에는 바닥 버튼이 숨겨져 있다(리프로 뽑힘)
  expect(near(await px('C', 'default', 'background', 23, 23), [255, 255, 255, 255])).toBe(true);
});

for (const fail of [false, true])
  test('I4 늦게 끝난 이전 요청(' + (fail ? '실패' : '성공') + ')은 최신 결과·보드를 덮지 않고 iframe을 남기지 않음', async ({ page }) => {
    const requests = [];
    page.on('request', (r) => {
      if (r.url().includes('example.org')) requests.push(r.url());
    });
    await page.locator('input[type=file]').setInputFiles({ name: 'demo.html', mimeType: 'text/html', buffer: Buffer.from(sample) });
    await expect.poll(async () => (await scene(page))?.source.fileName).toBe('demo.html');
    const before = await scene(page);
    // A: 첫 프레임 촬영 직후에서 붙잡는다
    await hook(page, 'holdDocument', 1);
    const first = importDoc(page, fixture, 'old.html');
    await expect.poll(() => hook(page, 'heldDocument')).toBe(1);
    // 최신 B가 A를 취소하고 먼저 끝난다
    const latest = await importDoc(page, spec(), 'new.html');
    expect(latest.kind).toBe('spec');
    expect(await first).toEqual({ aborted: true });
    expect(await iframes(page)).toBe(0);
    // A를 이제 성공/실패로 풀어도 최신 결과·현재 보드는 그대로
    const settled = await hook(page, 'documentsSettled');
    expect(await hook(page, 'releaseDocument', fail)).toBe(1);
    await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
    expect(await hook(page, 'documentResult')).toEqual(latest);
    expect(await hook(page, 'documentsSettled')).toBe(settled);
    expect(await scene(page)).toEqual(before);
    expect(await iframes(page)).toBe(0);

    // 프로젝트 전환도 진행 중 요청을 취소한다
    await hook(page, 'holdDocument', 1);
    const third = importDoc(page, fixture, 'switch.html');
    await expect.poll(() => hook(page, 'heldDocument')).toBe(1);
    page.once('dialog', (d) => d.accept('두번째'));
    await page.getByRole('button', { name: '새 프로젝트' }).click();
    expect(await third).toEqual({ aborted: true });
    expect(await iframes(page)).toBe(0);
    await hook(page, 'releaseDocument', fail);
    await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
    expect(await hook(page, 'documentResult')).toEqual(latest);
    expect(await page.title()).toBe('Draw your HTML');
    expect(requests).toEqual([]);
  });
