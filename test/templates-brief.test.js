// TPL-2b: 기획·초안 요청(dyh.brief/v1)과 응답 검증(dyh.choice/v1)을 브라우저 없이 검사한다(brief.ts, V8).
// 화면 동작(복사·붙여넣기·기존 조합 유지)은 test/e2e/templates-brief.spec.js가 본다.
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
const mods = () => Promise.all([
  import(SRC + '/templates/catalog.ts'), import(SRC + '/templates/selection.ts'), import(SRC + '/templates/brief.ts'),
  import(SRC + '/templates/compose.ts'),
]);
const SOURCES = path.join(__dirname, '..', 'frontend', 'public', 'templates', 'sources');
const REAL = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'frontend', 'public', 'templates', 'catalog.json'), 'utf8'));
const clone = (v) => JSON.parse(JSON.stringify(v));
const ref = (id, version = 1) => ({ id, version });
const INPUT = { goal: '주문 관리 화면', audience: '운영 담당자', primaryAction: '주문 검색', width: 1280, phase: 'plan' };

/** 담은 화면들로 선택·요청·검증 문맥을 만든다 */
async function setup({ raw = REAL, picks = ['order-list'], input = {}, locked = null } = {}) {
  const [{ parseCatalog, refKey }, S, B, C] = await mods();
  const cat = parseCatalog(clone(raw));
  const by = (id) => cat.items.find((i) => i.id === id);
  let sel = S.emptySelection();
  for (const id of picks) sel = S.togglePick(sel, by(id), cat.items).sel;
  const resolved = S.resolveSelection(sel, cat.items);
  const inp = { ...INPUT, ...input };
  const texts = new Map(cat.items.filter((i) => i.sourceKey && i.version === 1)
    .map((i) => [refKey(i), fs.readFileSync(path.join(SOURCES, i.sourceKey + '.html'), 'utf8')]));
  const request = resolved.theme
    ? B.buildBrief(inp, resolved, resolved.theme, sel.rev, cat.version, locked, '11111111-1111-4111-8111-111111111111', (i) => C.copyOf(texts.get(refKey(i))))
    : null;
  const ctx = { request, selection: sel, items: cat.items, resolved, theme: resolved.theme, catalogVersion: cat.version,
    copyKeys: (screen, parts) => C.copyKeysOf(texts, screen, parts) };
  return { cat, S, B, sel, resolved, request, ctx, by, inp };
}
const good = (over = {}, sel = {}) => ({
  schema: 'dyh.choice/v1', requestId: '11111111-1111-4111-8111-111111111111', phase: 'plan', catalogVersion: 1,
  result: 'selected', reason: '주문 검색과 표가 목적에 맞아요',
  selection: {
    screen: ref('order-list'), preset: ref('minimal-saas'),
    slots: { search: ref('search-bar'), list: ref('data-table') }, patterns: [ref('error-retry')],
    copy: {}, alternatives: [], proposedAdditions: [], ...sel,
  },
  ...over,
});
const run = (t, response) => t.B.validateChoice(typeof response === 'string' ? response : JSON.stringify(response), t.ctx);
const codeOf = (v) => (v.ok ? 'ok:' + v.kind : v.code);

test('V8 요청 생성: 후보·허용 부품·테마 값·고정 규칙·잠금이 들어가고, 못 쓰는 후보도 조용히 빼지 않는다', async () => {
  const t = await setup({ picks: ['order-list', 'mobile-checkout'] });
  const body = JSON.parse(t.request.text.slice(t.request.text.indexOf('{')));
  assert.equal(body.schema, 'dyh.brief/v1');
  assert.equal(body.requestId, t.request.requestId);
  assert.deepEqual([body.phase, body.catalogVersion, body.width, body.goal], ['plan', 1, 1280, '주문 관리 화면']);
  assert.equal(body.preset.ref.id, 'minimal-saas');
  assert.ok(body.preset.light.bg1 && body.preset.dark.bg1, '테마 색 값이 들어간다');
  assert.equal(body.lockedSelection, null);
  assert.ok(body.fixedRules.some((r) => r.id === 'declare-additions'), '임의 보완 명시 지침');
  assert.ok(body.responseFormat.selection.proposedAdditions);
  const screens = Object.fromEntries(body.candidates.screens.map((s) => [s.ref.id, s]));
  assert.equal(screens['order-list'].usable, true);
  assert.equal(screens['mobile-checkout'].usable, false, '390 전용 화면은 1280에서 못 쓴다고 표시');
  assert.match(screens['mobile-checkout'].unusableReason, /1280px/);
  assert.deepEqual(screens['order-list'].slots.map((s) => [s.key, s.allowed.map((a) => a.id)]),
    [['search', ['search-bar']], ['list', ['data-table']]], '후보에 없는 card-list는 허용 목록에 없다');
  assert.deepEqual(body.candidates.patterns.map((p) => p.ref.id), ['error-retry']);
  assert.ok(body.candidates.patterns[0].behavior, '동작 설명이 의미까지 들어간다');
  assert.notEqual(t.B.buildBrief(t.inp, t.resolved, t.resolved.theme, 1, 1, null).requestId, t.request.requestId, '요청마다 새 UUID');
});

test('V8 요청 차단: 테마·폭·유효 조합 0개·목록에 없는 후보', async () => {
  const t = await setup();
  const { blockers, widthsOf } = t.B;
  assert.deepEqual(blockers(t.resolved, 1280, t.resolved.theme), []);
  assert.deepEqual(widthsOf(t.resolved), [1280, 390]);
  assert.deepEqual(blockers(t.resolved, null, t.resolved.theme), ['폭을 골라 주세요']);
  assert.ok(blockers(t.resolved, 1280, null).includes('선택함에서 테마를 골라 주세요'));
  // 390에서는 필수 부품(데이터 표)이 폭을 지원하지 않아 조합이 0개다
  const narrow = blockers(t.resolved, 390, t.resolved.theme);
  assert.match(narrow[0], /390px · Minimal SaaS로 만들 수 있는 조합이 없어요/);
  assert.match(narrow.join('\n'), /주문 목록: 함께 필요한 데이터 표: 390px 폭을 지원하지 않아요/);
  // 화면이 없으면 만들지 않는다. 사라진 버전도 막는다
  const none = await setup({ picks: ['search-bar'] });
  assert.ok(none.B.blockers(none.resolved, null, none.resolved.theme).includes('화면 후보를 하나 이상 담아 주세요'));
  const lost = { ...t.resolved, lost: [ref('gone')] };
  assert.ok(blockers(lost, 1280, lost.theme).some((s) => /목록에 없는 후보 1개/.test(s)));
  // 한 화면이라도 조합이 되면 막지 않는다
  const two = await setup({ picks: ['order-list', 'mobile-checkout'] });
  assert.deepEqual(two.B.blockers(two.resolved, 390, two.resolved.theme), []);
  assert.deepEqual(t.B.inputProblems({ ...INPUT, goal: ' ' }), ['goal']);
  assert.deepEqual(t.B.inputProblems({ ...INPUT, audience: 'x'.repeat(201) }), ['audience']);
});

test('V8 요청 차단: 슬롯에 쓸 수 있는 부품이 후보에 없으면 조합이 0개다', async () => {
  // 화면이 함께 필요로 하지 않는 선택 부품만 슬롯에 허용되고, 그 부품이 고른 폭을 지원하지 않는 경우
  const raw = clone(REAL);
  const screen = raw.items.find((i) => i.id === 'order-list');
  screen.requires = [];
  screen.slots = [{ key: 'extra', type: 'search', required: true, allowed: [ref('search-bar')], defaultRef: ref('search-bar'), patternRefs: [] }];
  raw.items.find((i) => i.id === 'search-bar').widths = [1280];
  const t = await setup({ raw, picks: ['order-list', 'search-bar'] });
  assert.deepEqual(t.B.blockers(t.resolved, 1280, t.resolved.theme), []);
  const out = t.B.blockers(t.resolved, 390, t.resolved.theme);
  assert.match(out.join('\n'), /주문 목록: extra 자리에 쓸 수 있는 부품이 후보에 없어요/);
  // 필수·기본 부품이 없는 선택 슬롯은 후보에 부품이 없어도 조합을 막지 않는다
  screen.slots = [{ key: 'extra', type: 'search', required: false, allowed: [ref('search-bar')], defaultRef: null, patternRefs: [] }];
  const opt = await setup({ raw, picks: ['order-list', 'search-bar'] });
  assert.deepEqual(opt.B.blockers(opt.resolved, 390, opt.resolved.theme), []);
});

test('V8 정상 응답은 통과하고, 코드 펜스로 감싼 JSON도 받는다', async () => {
  const t = await setup();
  const v = run(t, good());
  assert.equal(codeOf(v), 'ok:accepted');
  assert.deepEqual(v.choice.slots, { search: ref('search-bar'), list: ref('data-table') });
  assert.equal(v.choice.rev, t.sel.rev);
  assert.equal(v.choice.width, 1280);
  assert.equal(codeOf(run(t, '```json\n' + JSON.stringify(good()) + '\n```')), 'ok:accepted');
  assert.equal(codeOf(run(t, '설명입니다\n' + JSON.stringify(good()))), 'INVALID_RESPONSE', '앞뒤 글은 거절');
});

test('V8 partial_fit·no_fit·selected의 proposedAdditions 규칙', async () => {
  const t = await setup();
  const add = [{ area: '푸터', description: '후보에 없는 푸터 문구', reason: '화면 하단 안내가 필요해서' }];
  const partial = run(t, good({ result: 'partial_fit' }, { proposedAdditions: add }));
  assert.equal(codeOf(partial), 'ok:accepted');
  assert.equal(partial.choice.result, 'partial_fit');
  assert.deepEqual(partial.choice.proposedAdditions, add);
  assert.equal(partial.choice.screen.id, 'order-list', '1순위 적재 조합을 유지한다');
  assert.equal(codeOf(run(t, good({ result: 'partial_fit' }))), 'INVALID_RESPONSE', 'partial_fit인데 보완이 없다');
  assert.equal(codeOf(run(t, good({}, { proposedAdditions: add }))), 'INVALID_RESPONSE', 'selected인데 보완이 있다');
  const nofit = run(t, good({ result: 'no_fit', reason: '결제 폼이 없어요', selection: null }));
  assert.equal(codeOf(nofit), 'ok:no_fit');
  assert.equal(nofit.reason, '결제 폼이 없어요');
  assert.equal(codeOf(run(t, good({ result: 'no_fit' }))), 'INVALID_RESPONSE', 'no_fit인데 selection이 있다');
});

test('V8 형식 오류: 깨진 JSON·중복 키·알 수 없는 키·누락·크기·마크업은 INVALID_RESPONSE', async () => {
  const t = await setup();
  const text = JSON.stringify(good());
  const cases = {
    빈: '',
    깨진: '{"schema":',
    배열: '[]',
    중복키: text.replace('"result":"selected"', '"result":"selected","result":"selected"'), // 값이 같아도 중복이다
    알수없는키: JSON.stringify({ ...good(), extra: 1 }),
    selection누락키: JSON.stringify(good({}, { copy: undefined })),
    schema다름: JSON.stringify(good({ schema: 'dyh.choice/v2' })),
    phase다름: JSON.stringify(good({ phase: 'draft' })),
    catalog버전다름: JSON.stringify(good({ catalogVersion: 2 })),
    result다름: JSON.stringify(good({ result: 'maybe' })),
    reason마크업: JSON.stringify(good({ reason: '<script>alert(1)</script>' })),
    reason스크립트주소: JSON.stringify(good({ reason: 'javascript:alert(1)' })),
    reason길이: JSON.stringify(good({ reason: 'x'.repeat(1001) })),
    기획에copy: JSON.stringify(good({}, { copy: { title: '문구' } })),
    패턴중복: JSON.stringify(good({}, { patterns: [ref('error-retry'), ref('error-retry')] })),
    version0: JSON.stringify(good({}, { screen: ref('order-list', 0) })),
    크기: JSON.stringify(good({ reason: 'x'.repeat(300 * 1024) })),
  };
  for (const [name, body] of Object.entries(cases)) {
    const v = run(t, body);
    assert.equal(codeOf(v), 'INVALID_RESPONSE', name + ' → ' + JSON.stringify(v));
    assert.ok(v.details.length, name + ' 위치 안내');
  }
});

test('V8 이전 요청·바뀐 선택: STALE_REQUEST (rev가 달라지면 같은 요청ID도 막는다)', async () => {
  const t = await setup();
  assert.equal(codeOf(run(t, good({ requestId: '22222222-2222-4222-8222-222222222222' }))), 'STALE_REQUEST');
  assert.equal(codeOf(t.B.validateChoice(JSON.stringify(good()), { ...t.ctx, request: null })), 'STALE_REQUEST');
  // 선택이 한 번 바뀌면(rev+1) 같은 응답이어도 막는다
  const changed = t.S.togglePick(t.sel, t.by('search-bar'), t.cat.items); // 함께 필요함이라 바뀌지 않는다
  assert.equal(changed.sel.rev, t.sel.rev);
  const added = t.S.togglePick(t.sel, t.by('reservation-list'), t.cat.items).sel;
  assert.ok(added.rev > t.sel.rev);
  const v = t.B.validateChoice(JSON.stringify(good()), { ...t.ctx, selection: added });
  assert.equal(codeOf(v), 'STALE_REQUEST');
  assert.equal(v.message, '선택이 바뀌었어요. 요청을 다시 복사해 주세요');
  // 복사본의 유효 표시: 선택·폭·단계가 달라지면 풀린다
  const mem = t.B.newBriefMemory();
  mem.request = t.request;
  mem.input = { ...t.inp };
  assert.equal(t.B.freshRequest(mem, t.sel.rev, 1280), t.request);
  assert.equal(t.B.freshRequest(mem, t.sel.rev + 1, 1280), null);
  assert.equal(t.B.freshRequest(mem, t.sel.rev, 390), null);
  mem.input.phase = 'draft';
  assert.equal(t.B.freshRequest(mem, t.sel.rev, 1280), null);
});

test('V8 후보 밖: 외부 ID·다른 버전·후보에 없는 부품·다른 테마는 OUTSIDE_SET', async () => {
  const t = await setup();
  const cases = {
    외부화면: good({}, { screen: ref('shadow-list') }),
    다른버전: good({}, { screen: ref('order-list', 2) }),
    담지않은화면: good({}, { screen: ref('reservation-list') }),
    부품외부ID: good({}, { slots: { search: ref('evil-bar'), list: ref('data-table') } }),
    후보에없는부품: good({}, { slots: { search: ref('search-bar'), list: ref('card-list') } }),
    패턴외부: good({}, { patterns: [ref('error-retry'), ref('drop-db')] }),
    다른테마: good({}, { preset: ref('warm-editorial') }),
    대안이후보밖: good({}, { alternatives: [{ ref: ref('ghost'), reason: '없는 화면' }] }),
  };
  for (const [name, body] of Object.entries(cases)) {
    const v = run(t, body);
    assert.equal(codeOf(v), 'OUTSIDE_SET', name + ' → ' + JSON.stringify(v));
    assert.match(v.details.join('\n'), /selection\./, name + ': 위반 경로');
    assert.match(v.details.join('\n'), /받은 /, name + ': 받은 ID');
  }
  assert.match(run(t, cases.외부화면).details.join('\n'), /허용: order-list@v1/);
});

test('V8 슬롯: 허용되지 않은 부품·없는 슬롯은 SLOT_MISMATCH, 필수·기본 부품 누락·함께 필요 누락은 REQUIRED_MISSING', async () => {
  const t = await setup({ picks: ['order-list', 'card-list'] });
  const mismatch = run(t, good({}, { slots: { search: ref('data-table'), list: ref('data-table') } }));
  assert.equal(codeOf(mismatch), 'SLOT_MISMATCH');
  assert.match(mismatch.details.join('\n'), /selection\.slots\.search: 받은 data-table@v1/);
  assert.match(mismatch.details.join('\n'), /허용: search-bar@v1/);
  assert.equal(codeOf(run(t, good({}, { slots: { search: ref('search-bar'), list: ref('data-table'), footer: ref('card-list') } }))), 'SLOT_MISMATCH');
  const missing = run(t, good({}, { slots: { search: ref('search-bar') } }));
  assert.equal(codeOf(missing), 'REQUIRED_MISSING');
  assert.match(missing.details.join('\n'), /selection\.slots\.list: 필수 슬롯이 비어 있어요/);
  assert.equal(codeOf(run(t, good({}, { patterns: [] }))), 'REQUIRED_MISSING', '오류 처리 동작이 빠졌다');
  // 대체 부품(card-list)은 후보에 담았으면 허용되지만, 화면이 함께 필요로 하는 데이터 표가 빠지면 통과하지 못한다
  assert.equal(codeOf(run(t, good({}, { slots: { search: ref('search-bar'), list: ref('card-list') } }))), 'REQUIRED_MISSING');
});

test('V8 배제 관계는 RULE_CONFLICT', async () => {
  const raw = clone(REAL);
  raw.items.find((i) => i.id === 'empty-result').excludes = [ref('error-retry')];
  const t = await setup({ raw, picks: ['order-list', 'empty-result'] });
  const v = run(t, good({}, { patterns: [ref('error-retry'), ref('empty-result')] }));
  assert.equal(codeOf(v), 'RULE_CONFLICT');
  assert.match(v.details[0], /함께 쓸 수 없어요/);
});

test('V8 초안은 확정한 기획을 고정한다: 다르면 LOCKED_CHOICE, 같으면 문구까지 통과', async () => {
  const plan = await setup();
  const accepted = run(plan, good()).choice;
  assert.equal(plan.B.lockFor(accepted, plan.sel.rev), accepted);
  assert.equal(plan.B.lockFor(accepted, plan.sel.rev, 1280), accepted);
  assert.equal(plan.B.lockFor(accepted, plan.sel.rev, 390), null, '폭이 바뀌면 잠그지 않는다');
  assert.equal(plan.B.lockFor(accepted, plan.sel.rev + 1), null, '선택이 바뀌면 잠그지 않는다');
  assert.equal(plan.B.lockFor(undefined, plan.sel.rev), null);
  const draft = (over = {}, sel = {}) => good({ phase: 'draft', ...over }, sel);
  const locked = await setup({ picks: ['order-list', 'empty-result'], input: { phase: 'draft' }, locked: accepted });
  assert.match(locked.request.text, /"lockedSelection": \{/);
  // 기획에 없던 동작을 초안이 몰래 더하면 구조는 맞아도 막는다
  const extra = run(locked, draft({}, { patterns: [ref('error-retry'), ref('empty-result')] }));
  assert.equal(codeOf(extra), 'LOCKED_CHOICE');
  assert.match(extra.details[0], /order-list@v1/);
  // 고정과 같으면 문구까지 통과한다
  const v = run(locked, draft({}, { copy: { 'page-title': '주문 관리' } }));
  assert.equal(codeOf(v), 'ok:accepted');
  assert.deepEqual(v.choice.copy, { 'page-title': '주문 관리' });
  assert.equal(codeOf(run(locked, draft({}, { copy: { 'Bad Key': 'x' } }))), 'INVALID_RESPONSE');
  assert.equal(codeOf(run(locked, draft({}, { copy: { title: '<b>x</b>' } }))), 'INVALID_RESPONSE');
  // 기획을 건너뛴 초안은 같은 선택 검사를 먼저 한다
  const skipped = await setup({ input: { phase: 'draft' } });
  assert.equal(codeOf(run(skipped, draft({}, { slots: { search: ref('data-table'), list: ref('data-table') } }))), 'SLOT_MISMATCH');
  assert.equal(codeOf(run(skipped, draft())), 'ok:accepted');
});

test('V8 대안: 고른 화면과 겹치거나 서로 겹치면 INVALID_RESPONSE, 후보 화면이면 통과', async () => {
  const t = await setup({ picks: ['order-list', 'reservation-list'] });
  const alt = (list) => good({}, { alternatives: list });
  const r = (id) => ({ ref: ref(id), reason: '목적과 덜 맞아요' });
  assert.equal(codeOf(run(t, alt([r('reservation-list')]))), 'ok:accepted');
  assert.equal(codeOf(run(t, alt([r('order-list')]))), 'INVALID_RESPONSE');
  assert.equal(codeOf(run(t, alt([r('reservation-list'), r('reservation-list')]))), 'INVALID_RESPONSE');
});

test('V9 문구 키: 초안 요청에만 원본의 문구를 담고, 화면에 없는 키는 허용 키와 함께 거절한다', async () => {
  const body = (t) => JSON.parse(t.request.text.slice(t.request.text.indexOf('{')));
  const plan = await setup();
  assert.ok(body(plan).candidates.screens.every((s) => !('copy' in s)));
  const t = await setup({ input: { phase: 'draft' } });
  const screen = body(t).candidates.screens[0];
  assert.deepEqual(screen.copy.find((c) => c.key === 'page-title'), { key: 'page-title', text: '주문 목록', slot: null });
  assert.equal(screen.copy.find((c) => c.key === 'column-1').slot, 'list');
  assert.ok(body(t).candidates.parts.find((p) => p.ref.id === 'data-table').copy.length);
  const draft = (copy) => run(t, good({ phase: 'draft' }, { copy }));
  assert.equal(codeOf(draft({ 'column-1': '번호' })), 'ok:accepted');
  // 형식은 맞지만 이 화면에 없는 키, 쓰지 않은 부품의 키
  for (const key of ['subtitle', 'data-table-column-1']) {
    const v = draft({ 'page-title': '주문', [key]: '글' });
    assert.equal(codeOf(v), 'INVALID_RESPONSE', key);
    assert.match(v.details[0], new RegExp('selection\\.copy\\.' + key));
    assert.match(v.details[1], /허용: .*page-title/);
  }
});
