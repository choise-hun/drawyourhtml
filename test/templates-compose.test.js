// TPL-2c: 검증된 선택을 원본에 반영하는 조립(compose.ts, V9)을 브라우저 없이 검사한다. 배포 원본·카탈로그를 그대로 쓴다.
// 화면 동작(미리보기·가져오기)은 test/e2e/templates-assembly.spec.js가 본다.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { registerHooks } = require('node:module');
const { pathToFileURL } = require('node:url');

const SRC = pathToFileURL(path.join(__dirname, '..', 'frontend', 'src')).href;
registerHooks({
  resolve(spec, ctx, next) {
    try {
      return next(spec, ctx);
    } catch (err) {
      if (/^\.\.?\//.test(spec) && !/\.[cm]?[jt]sx?$/.test(spec)) return next(spec + '.ts', ctx);
      throw err;
    }
  },
  load(url, ctx, next) {
    const out = next(url, ctx);
    return url.startsWith(SRC) && url.endsWith('.ts') ? { ...out, format: 'module-typescript' } : out;
  },
});
const PUB = path.join(__dirname, '..', 'frontend', 'public', 'templates');
const REAL = JSON.parse(fs.readFileSync(path.join(PUB, 'catalog.json'), 'utf8'));
const ref = (id, version = 1) => ({ id, version });

async function setup() {
  const [K, B, C, S] = await Promise.all(['catalog', 'brief', 'compose', 'selection'].map((n) => import(SRC + `/templates/${n}.ts`)));
  const { items } = K.parseCatalog(JSON.parse(JSON.stringify(REAL)));
  const by = (id) => items.find((i) => i.id === id);
  const texts = new Map(items.filter((i) => i.sourceKey)
    .map((i) => [K.refKey(i), fs.readFileSync(path.join(PUB, 'sources', i.sourceKey + '.html'), 'utf8')]));
  const combo = (over = {}) => ({
    screen: by('order-list'), width: 1280, theme: by('minimal-saas'), mode: 'light',
    parts: { search: by('search-bar'), list: by('data-table') }, copy: {}, ...over,
  });
  return { B, C, S, items, by, texts, combo };
}
const invalid = { message: 'SOURCE_INVALID' };
const count = (s, part) => s.split(part).length - 1;

test('배포 원본은 모두 목록의 슬롯·문구 선언과 맞고, 고정 색 없이 테마 변수를 쓴다', async () => {
  const { C, items, texts } = await setup();
  for (const i of items.filter((x) => x.sourceKey)) {
    const text = texts.get(i.id + '@' + i.version);
    C.checkSource(i, text);
    assert.ok(C.copyOf(text).length, i.id + ': 편집 가능 문구가 있다');
    for (const c of C.copyOf(text)) assert.ok(c.text.trim() && c.text.length <= 200, `${i.id}.${c.key}`);
    assert.deepEqual(text.match(/[^,]#[0-9a-fA-F]{6}/g), null, i.id + ': 색은 var(--tpl-*, 기본값)으로만 쓴다');
    // 부품의 추가 규칙은 다른 화면에 섞여도 다른 요소에 닿지 않게 자기 이름 아래에만 둔다
    const own = /<style data-tpl-css="part">([\s\S]*?)<\/style>/.exec(text)?.[1].trim();
    for (const line of own ? own.split('\n') : []) assert.ok(line.startsWith('.part-' + i.id), line);
  }
});

test('모든 화면·부품 조합 × 테마 4종 × 밝기가 만들어지고, 쓰는 변수는 모두 값이 있다', async () => {
  const { C, items, by, texts, combo } = await setup();
  let made = 0;
  for (const screen of items.filter((i) => i.kind === 'screen'))
    for (const theme of items.filter((i) => i.kind === 'preset'))
      for (const mode of ['light', 'dark'])
        for (const list of screen.slots.length ? ['data-table', 'card-list'] : [null]) {
          const parts = list ? { search: by('search-bar'), list: by(list) } : {};
          const html = C.compose(combo({ screen, theme, mode, parts }), texts);
          const vars = C.themeVars(theme, mode);
          for (const [, name] of html.matchAll(/var\(--tpl-([a-z0-9-]+)/g)) assert.ok(vars[name], `${theme.id} ${name}`);
          assert.ok(html.includes('--tpl-accent:' + theme[mode].accent));
          made++;
        }
  assert.equal(made, (2 * 2 + 3) * 4 * 2);
});

test('테마의 강조 버튼과 배지 글자는 바탕과 4.5:1 이상이다', async () => {
  const { C, items } = await setup();
  for (const theme of items.filter((i) => i.kind === 'preset'))
    for (const mode of ['light', 'dark']) {
      const v = C.themeVars(theme, mode);
      for (const [fg, bg] of [['on-accent', 'accent'], ['badge', 'bg3'], ['text1', 'bg2'], ['text2', 'bg1'], ['text2', 'bg2']])
        assert.ok(C.contrast(v[fg], v[bg]) >= 4.5, `${theme.id} ${mode} ${fg}/${bg} ${C.contrast(v[fg], v[bg]).toFixed(2)}`);
    }
});

test('V9 문구만 바뀐다: 바꾼 키의 글만 다르고 구조·나머지 글은 원본 그대로다', async () => {
  const { C, texts, combo } = await setup();
  const before = C.compose(combo(), texts);
  const after = C.compose(combo({ copy: { 'page-title': '주문 관리', 'search-placeholder': '고객 찾기' } }), texts);
  assert.equal(after.replace('주문 관리</h1>', '주문 목록</h1>').replace('placeholder="고객 찾기"', 'placeholder="주문 번호나 고객 이름"').length, before.length);
  assert.ok(after.includes('>주문 관리</h1>') && after.includes('placeholder="고객 찾기"'));
  assert.ok(after.includes('A-1042') && after.includes('>주문 등록</button>'));
  assert.equal(after.replace(/<[^>]*>|[^<>]+/g, (m) => (m[0] === '<' ? m.replace(/ placeholder="[^"]*"/, '') : '')),
    before.replace(/<[^>]*>|[^<>]+/g, (m) => (m[0] === '<' ? m.replace(/ placeholder="[^"]*"/, '') : '')));
});

test('문구는 글자로만 들어간다: 태그·따옴표가 문서 구조가 되지 않는다', async () => {
  const { C, texts, combo } = await setup();
  const html = C.compose(combo({ copy: { 'page-title': '<img src=x onerror=1>', 'search-placeholder': '"><script>1</script>' } }), texts);
  assert.ok(html.includes('&lt;img src=x onerror=1&gt;</h1>'));
  assert.equal(count(html, '<img'), 0);
  // 속성 값은 따옴표가 이스케이프되어 밖으로 나가지 못한다
  assert.ok(html.includes('placeholder="&quot;>') || html.includes('placeholder="&quot;&gt;'));
});

test('선언되지 않은 문구 키·슬롯·허용 밖 부품·빠진 필수 부품·없는 원본은 만들지 않는다', async () => {
  const { C, by, texts, combo } = await setup();
  const all = combo().parts;
  for (const bad of [
    combo({ copy: { 'no-such-key': '글' } }),
    combo({ parts: { ...all, footer: by('search-bar') } }),
    combo({ parts: { ...all, list: by('search-bar') } }),
    combo({ parts: { search: all.search } }),
    combo({ theme: by('order-list') }),
  ]) assert.throws(() => C.compose(bad, texts), invalid);
  const without = new Map(texts);
  without.delete('order-list@1');
  assert.throws(() => C.compose(combo(), without), invalid);
});

test('원본의 문구 키가 겹치거나, 슬롯 표시가 없거나, 담긴 부품이 기본 부품과 다르면 거절한다', async () => {
  const { C, by, texts } = await setup();
  const src = texts.get('order-list@1'), item = by('order-list');
  C.checkSource(item, src);
  for (const broken of [
    src.replace('data-tpl-copy="primary-action"', 'data-tpl-copy="page-title"'),
    src.replaceAll('data-tpl-slot="search"', ''),
    src.replaceAll('data-tpl-part="search-bar@1"', 'data-tpl-part="search-bar@2"'),
    src.replace('<main class="page">', '<main class="page" data-tpl-copy="whole">'),
  ]) {
    assert.notEqual(broken, src);
    assert.throws(() => C.checkSource(item, broken), invalid);
  }
});

test('대체 부품은 그 자리만 바꾸고, 부품에 없는 상태의 안내와 나머지 화면은 원본을 유지한다', async () => {
  const { C, by, texts, combo } = await setup();
  const html = C.compose(combo({ parts: { search: by('search-bar'), list: by('card-list') } }), texts);
  assert.equal(count(html, '<table'), 0);
  assert.equal(count(html, 'class="s-default part-card-list"'), 1);
  assert.ok(html.includes('.part-card-list{'), '부품의 규칙도 함께 온다');
  assert.ok(html.includes('표시할 항목이 없어요') && !html.includes('아직 주문이 없어요'), '부품에 있는 빈 결과는 부품 것');
  assert.ok(html.includes('주문을 불러오지 못했어요') && html.includes('불러오는 중…'), '카드 목록에 없는 로딩·오류는 원본 것');
  assert.ok(html.includes('>주문 목록</h1>') && html.includes('주문 번호나 고객 이름'), '고정 부분은 그대로');
});

test('부품을 바꾸면 쓸 수 있는 문구 키도 바뀐다', async () => {
  const { C, by, texts, combo } = await setup();
  const parts = combo().parts;
  const native = C.copyKeysOf(texts, by('order-list'), parts);
  const swapped = C.copyKeysOf(texts, by('order-list'), { ...parts, list: by('card-list') });
  assert.ok(native.includes('column-1') && !native.includes('card-list-1-title'));
  assert.ok(!swapped.includes('column-1') && swapped.includes('card-list-1-title') && swapped.includes('page-title'));
  assert.ok(swapped.includes('error') && !swapped.includes('empty'));
  const listed = C.copyOf(texts.get('order-list@1'));
  assert.equal(listed.find((c) => c.key === 'page-title').slot, null);
  assert.equal(listed.find((c) => c.key === 'column-1').slot, 'list');
});

test('통과한 응답은 고정한 버전으로만 조립하고, 목록에 없는 버전을 최신판으로 바꾸지 않는다', async () => {
  const { C, items } = await setup();
  const choice = {
    screen: ref('order-list'), preset: ref('minimal-saas'), slots: { search: ref('search-bar'), list: ref('data-table') },
    width: 1280, copy: { 'page-title': '주문' },
  };
  const combo = C.comboOf(choice, items, 'dark');
  assert.equal(combo.screen.id, 'order-list');
  assert.deepEqual([combo.width, combo.mode, combo.copy], [1280, 'dark', { 'page-title': '주문' }]);
  assert.equal(C.comboOf({ ...choice, screen: ref('order-list', 2) }, items, 'light'), null);
  assert.equal(C.comboOf({ ...choice, slots: { ...choice.slots, list: ref('data-table', 2) } }, items, 'light'), null);
  assert.equal(C.comboOf({ ...choice, preset: ref('minimal-saas', 3) }, items, 'light'), null);
  assert.equal(C.comboOf({ ...choice, width: 1000 }, items, 'light'), null);
});

test('마지막에 통과한 조합을 쓰고, 선택이 바뀌면 없는 것으로 본다. 응답 전 미리보기는 기본 부품이다', async () => {
  const { B, S, items, by } = await setup();
  const m = B.newBriefMemory();
  assert.equal(B.activeChoice(m, 0), null);
  m.accepted = { plan: { phase: 'plan', rev: 3 }, draft: { phase: 'draft', rev: 3 } };
  m.last = 'draft';
  assert.equal(B.activeChoice(m, 3).phase, 'draft');
  m.last = 'plan';
  assert.equal(B.activeChoice(m, 3).phase, 'plan');
  assert.equal(B.activeChoice(m, 4), null);

  const sel = S.togglePick(S.emptySelection(), by('order-list'), items).sel;
  const r = S.resolveSelection(sel, items);
  const start = B.starterParts(r, by('order-list'), 1280, by('minimal-saas'));
  assert.deepEqual(Object.entries(start.parts).map(([k, p]) => k + '=' + p.id), ['search=search-bar', 'list=data-table']);
  assert.match(B.starterParts(r, by('order-list'), 390, by('minimal-saas')).why, /데이터 표: 390px/);
});
