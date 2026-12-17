// TPL-2a: 선택함·테마·슬롯 계약을 브라우저 없이 검사한다(catalog.ts 검증, selection.ts 규칙).
// 화면 동작은 test/e2e/templates-selection.spec.js가 본다.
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
const mods = () => Promise.all([import(SRC + '/templates/catalog.ts'), import(SRC + '/templates/selection.ts')]);
const REAL = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'frontend', 'public', 'templates', 'catalog.json'), 'utf8'));
const copy = (v) => JSON.parse(JSON.stringify(v));
const ref = (id, version = 1) => ({ id, version });
const wrap = (items) => ({ schema: 'dyh.catalog/v1', version: 1, items });
const byId = (c, id) => c.items.find((i) => i.id === id);

test('배포 카탈로그는 손상 없이 읽히고 테마 4종과 슬롯·기본 테마를 가진다', async () => {
  const [{ parseCatalog }] = await mods();
  const cat = parseCatalog(copy(REAL));
  assert.equal(cat.dropped, 0);
  assert.deepEqual(cat.items.filter((i) => i.kind === 'preset').map((i) => i.title),
    ['Minimal SaaS', 'Warm Editorial', 'Cool Mineral Block', 'Vibrant Bento']);
  const order = byId(cat, 'order-list');
  assert.deepEqual(order.slots.map((s) => [s.key, s.type, s.required, s.defaultRef.id]),
    [['search', 'search', true, 'search-bar'], ['list', 'list', true, 'data-table']]);
  for (const screen of cat.items.filter((i) => i.kind === 'screen')) {
    assert.equal(screen.presetRefs.length, 4, screen.id);
    assert.ok(screen.presetRefs.some((r) => r.id === screen.defaultPreset.id), screen.id + ' 기본 테마는 허용 목록 안');
  }
});

test('테마: 밝은·어두운 키 불일치, 6자리가 아닌 색, 등록 밖 폰트·그림자, 필수 역할 누락은 그 항목만 뺀다', async () => {
  const [{ parseCatalog }] = await mods();
  const bad = (edit) => {
    const raw = copy(REAL);
    edit(byId(raw, 'minimal-saas'));
    const cat = parseCatalog(raw);
    return { dropped: cat.dropped, has: cat.items.some((i) => i.id === 'minimal-saas') };
  };
  assert.deepEqual(bad(() => {}), { dropped: 0, has: true });
  for (const [name, edit] of [
    ['어두운 쪽에 accent2 없음', (p) => delete p.dark.accent2],
    ['밝은 쪽 필수 역할 누락', (p) => delete p.light.error],
    ['3자리 색', (p) => (p.light.bg1 = '#fff')],
    ['색 이름', (p) => (p.dark.text1 = 'white')],
    ['등록 밖 키', (p) => (p.light.shadowColor = '#000000')],
    ['등록 밖 폰트', (p) => (p.typeScale.headingFont = 'Comic Sans')],
    ['등록 밖 그림자', (p) => (p.elevation = '0 0 99px red')],
    ['최소 글자 11px', (p) => (p.typeScale.minSize = 11)],
    ['음수 곡률', (p) => (p.radius.sm = -1)],
    ['NaN 선 두께', (p) => (p.border.thin = null)],
    ['간격 눈금 비오름차순', (p) => (p.spacing.scale = [8, 4])],
  ]) {
    const r = bad(edit);
    assert.equal(r.has, false, name);
    assert.ok(r.dropped >= 1, name);
  }
});

test('슬롯: 중복 키·기본값 없는 필수·허용 밖 기본값·자리 유형이 다른 부품·부품 아닌 참조·테마 아닌 참조는 화면을 뺀다', async () => {
  const [{ parseCatalog }] = await mods();
  const bad = (edit) => {
    const raw = copy(REAL);
    edit(byId(raw, 'order-list'));
    return !parseCatalog(raw).items.some((i) => i.id === 'order-list');
  };
  assert.equal(bad(() => {}), false);
  assert.ok(bad((s) => (s.slots[1].key = 'search')), '중복 키');
  assert.ok(bad((s) => (s.slots[0].defaultRef = null)), '필수인데 기본 부품 없음');
  assert.ok(bad((s) => (s.slots[1].defaultRef = ref('search-bar'))), '허용 밖 기본값');
  assert.ok(bad((s) => (s.slots[1].allowed = [ref('search-bar')])) , '자리 유형이 다른 부품');
  assert.ok(bad((s) => (s.slots[0].allowed = [ref('error-retry')], s.slots[0].defaultRef = ref('error-retry'))), '부품이 아닌 참조');
  assert.ok(bad((s) => (s.slots[0].patternRefs = [ref('search-bar')])), '동작이 아닌 참조');
  assert.ok(bad((s) => (s.presetRefs = [ref('data-table')], s.defaultPreset = ref('data-table'))), '테마가 아닌 참조');
  assert.ok(bad((s) => (s.slots[0].allowed = [ref('nowhere')], s.slots[0].defaultRef = ref('nowhere'))), '없는 참조');
  assert.ok(bad((s) => (s.slots[0].allowed = [ref('search-bar'), ref('search-bar')])), '허용 목록 중복');
  // 선택 슬롯은 기본 부품 없이도 된다
  const raw = copy(REAL);
  byId(raw, 'order-list').slots[0].required = false;
  byId(raw, 'order-list').slots[0].defaultRef = null;
  assert.equal(parseCatalog(raw).dropped, 0);
});

const load = async () => {
  const [{ parseCatalog }, sel] = await mods();
  return { items: parseCatalog(copy(REAL)).items, ...sel };
};
const ids = (list) => list.map((i) => i.id);

test('선택함: 담으면 버전이 고정되고 필요한 부품·동작이 함께 필요함으로 따라온다', async () => {
  const { items, emptySelection, togglePick, resolveSelection } = await load();
  const order = items.find((i) => i.id === 'order-list');
  const a = togglePick(emptySelection(), order, items);
  assert.deepEqual(a.sel.picks, [{ id: 'order-list', version: 1 }]);
  assert.equal(a.sel.rev, 1);
  assert.match(a.note, /후보에 담았어요 · 주문 목록 · 선택함 1개, 함께 필요 3개/);
  const r = resolveSelection(a.sel, items);
  assert.deepEqual(ids(r.picked), ['order-list']);
  assert.deepEqual(ids(r.needed.map((n) => n.item)).sort(), ['data-table', 'error-retry', 'search-bar']);
  assert.ok(r.needed.every((n) => ids(n.by).join() === 'order-list'));
});

test('선택함: 같은 부품을 쓰는 다른 후보가 남아 있으면 하나를 빼도 부품은 남고, 둘 다 빼면 사라진다', async () => {
  const { items, emptySelection, togglePick, resolveSelection } = await load();
  const get = (id) => items.find((i) => i.id === id);
  let s = togglePick(emptySelection(), get('order-list'), items).sel;
  s = togglePick(s, get('reservation-list'), items).sel;
  let r = resolveSelection(s, items);
  assert.deepEqual(r.needed.find((n) => n.item.id === 'search-bar').by.map((i) => i.id).sort(), ['order-list', 'reservation-list']);
  s = togglePick(s, get('order-list'), items).sel;
  r = resolveSelection(s, items);
  assert.ok(ids(r.needed.map((n) => n.item)).includes('search-bar'));
  assert.ok(!ids(r.needed.map((n) => n.item)).includes('error-retry'), '예약 목록은 error-retry가 필요 없다');
  s = togglePick(s, get('reservation-list'), items).sel;
  assert.deepEqual(resolveSelection(s, items).needed, []);
});

test('선택함: 함께 필요함으로만 담긴 항목은 눌러도 바뀌지 않고 이유를 알린다. 직접 담았다가 빼도 필요하면 남는다', async () => {
  const { items, emptySelection, togglePick, resolveSelection } = await load();
  const get = (id) => items.find((i) => i.id === id);
  const s1 = togglePick(emptySelection(), get('order-list'), items).sel;
  const blocked = togglePick(s1, get('data-table'), items);
  assert.equal(blocked.sel, s1, '선택 객체가 그대로(rev 불변)');
  assert.match(blocked.note, /함께 필요해서 뺄 수 없어요 · .*먼저 주문 목록 후보를 빼세요/);
  // 부품을 먼저 직접 담고 화면을 담는다 → 부품을 빼도 주문 목록이 필요로 해서 남는다
  const s2 = togglePick(togglePick(emptySelection(), get('search-bar'), items).sel, get('order-list'), items).sel;
  assert.deepEqual(s2.picks.map((r) => r.id), ['search-bar', 'order-list']);
  assert.ok(resolveSelection(s2, items).required.has('search-bar@1'));
  const s3 = togglePick(s2, get('search-bar'), items);
  assert.match(s3.note, /주문 목록에 함께 필요해서 남아 있어요/);
  assert.ok(ids(resolveSelection(s3.sel, items).needed.map((n) => n.item)).includes('search-bar'));
});

test('선택함: 카탈로그에서 사라진 버전은 담은 채로 lost로 남고 직접 뺄 수 있다', async () => {
  const { items, resolveSelection, dropPick } = await load();
  const stale = { picks: [{ id: 'order-list', version: 2 }, { id: 'gone', version: 1 }], theme: null, rev: 0 };
  const r = resolveSelection(stale, items);
  assert.deepEqual(r.picked, []);
  assert.deepEqual(r.lost.map((x) => x.id), ['order-list', 'gone']);
  const dropped = dropPick(stale, { id: 'gone', version: 1 }, items);
  assert.deepEqual(dropped.sel.picks, [{ id: 'order-list', version: 2 }]);
  assert.equal(dropped.sel.rev, 1);
});

test('테마: 처음 담는 화면의 기본 테마가 빈 자리를 채우고, 이미 고른 테마는 바꾸지 않는다. 바꿔도 후보는 그대로', async () => {
  const { items, emptySelection, togglePick, chooseTheme, resolveSelection } = await load();
  const get = (id) => items.find((i) => i.id === id);
  let s = togglePick(emptySelection(), get('service-landing'), items).sel;
  assert.deepEqual(s.theme, { id: 'warm-editorial', version: 1 });
  s = togglePick(s, get('order-list'), items).sel;
  assert.equal(s.theme.id, 'warm-editorial', '이미 있는 테마는 그대로');
  const picksBefore = s.picks;
  const same = chooseTheme(s, get('warm-editorial'), items);
  assert.equal(same.sel, s);
  assert.equal(same.note, '');
  const changed = chooseTheme(s, get('vibrant-bento'), items);
  assert.equal(changed.sel.theme.id, 'vibrant-bento');
  assert.equal(changed.sel.rev, s.rev + 1);
  assert.deepEqual(changed.sel.picks, picksBefore);
  assert.match(changed.note, /Vibrant Bento/);
  assert.deepEqual(resolveSelection(changed.sel, items).unsupported, []);
});

test('테마: 지원하지 않는 후보는 자동으로 빠지거나 바뀌지 않고 알림에만 나온다', async () => {
  const { items, emptySelection, togglePick, chooseTheme, resolveSelection } = await load();
  const trimmed = copy(items);
  const landing = trimmed.find((i) => i.id === 'service-landing');
  landing.presetRefs = landing.presetRefs.filter((r) => r.id !== 'cool-mineral');
  const s = togglePick(emptySelection(), landing, trimmed).sel;
  const changed = chooseTheme(s, trimmed.find((i) => i.id === 'cool-mineral'), trimmed);
  assert.deepEqual(changed.sel.picks, s.picks);
  assert.deepEqual(resolveSelection(changed.sel, trimmed).unsupported.map((i) => i.id), ['service-landing']);
  assert.match(changed.note, /지원하지 않는 항목 1개: 서비스 소개/);
});
