// TPL-3a V10: 4모델·11팩·3번들, 고정 규칙 잠금, 충돌 판정을 브라우저 없이 검사한다(rules.ts, catalog.ts 규칙 검증).
// 화면 동작은 test/e2e/templates-rules.spec.js가 본다.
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
const REAL = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'frontend', 'public', 'templates', 'catalog.json'), 'utf8'));
const copy = (v) => JSON.parse(JSON.stringify(v));
const MODELS = ['claude', 'gpt', 'gemini', 'local'];
const PACKS = ['goldilocks', 'spec-split', 'preflight', 'four-stage', 'handoff', 'pinpoint', 'adversarial', 'defects',
  'junior-pr', 'doc-roles', 'next-session'].map((x) => 'pack-' + x);

/** 카탈로그(바꿔 끼울 수 있음)와 모듈을 한 번에 준비한다 */
async function setup(edit = () => {}) {
  const [c, r, s] = await Promise.all(['catalog', 'rules', 'selection'].map((m) => import(`${SRC}/templates/${m}.ts`)));
  const raw = copy(REAL);
  edit((id) => raw.items.find((i) => i.id === id), raw);
  const cat = c.parseCatalog(raw);
  const get = (id) => cat.items.find((i) => i.id === id);
  const make = (patch = {}, packs = []) => ({ ...packs.reduce((set, id) => r.togglePack(set, get(id)), r.newRuleSet()), ...patch });
  const solve = (set, theme = null) => r.resolveRules(set, cat.items, theme && get(theme));
  return { ...r, c, s, cat, items: cat.items, get, make, solve };
}
const codes = (res) => res.issues.map((i) => i.code);
const ids = (file) => file.lines.map((l) => l.ref.id);

test('배포 카탈로그의 규칙은 손상이 없고 고정 규칙·모델 4종·팩 11종이 코드의 목록과 같다', async () => {
  const t = await setup();
  assert.equal(t.cat.dropped, 0);
  assert.deepEqual(t.rulesOf(t.items, 'base').map((i) => i.id), t.FIXED.A);
  assert.deepEqual(t.rulesOf(t.items, 'design').map((i) => i.id), t.FIXED.B);
  assert.deepEqual(t.rulesOf(t.items, 'model').map((i) => i.targets), MODELS.map((m) => [m]));
  assert.deepEqual(t.rulesOf(t.items, 'pack').map((i) => i.id), PACKS);
  assert.deepEqual(t.c.filterCatalog(t.items, { text: '', category: null, kinds: [], widths: [], states: [], editable: [], sort: 'rank' })
    .filter((i) => i.kind === 'rule'), [], '규칙은 탐색 카드로 나오지 않는다');
});

test('손상된 규칙 항목은 카탈로그에서 빠진다', async () => {
  const broken = {
    빈본문: (i) => { i.body = ' '; }, 긴본문: (i) => { i.body = '가'.repeat(8001); }, 태그: (i) => { i.body = '<script>x'; },
    주소: (i) => { i.body = 'https://a.test'; }, 모델없음: (i) => { i.targets = []; }, 모르는모델: (i) => { i.targets = ['other']; },
    모델중복: (i) => { i.targets = ['gpt', 'gpt']; }, 강도: (i) => { i.strength = '선택'; }, 묶음: (i) => { i.group = 'x'; },
    잠긴팩: (i) => { i.locked = true; },
  };
  for (const [name, hurt] of Object.entries(broken)) {
    const t = await setup((get) => hurt(get(PACKS[0])));
    assert.equal(t.cat.dropped, 1, name);
    assert.equal(t.get(PACKS[0]), undefined, name);
  }
  for (const hurt of [(i) => { i.locked = false; }, (i) => { i.strength = '권장'; }]) {
    assert.equal((await setup((get) => hurt(get('base-tests')))).get('base-tests'), undefined, '고정 규칙의 잠금·필수 해제');
  }
});

test('모델 15조합: 고른 모델의 파일만, 자기 보정 규칙만 가지고 Local 상한은 Local 파일에만 있다', async () => {
  const t = await setup();
  for (let bits = 1; bits < 16; bits++) {
    const targets = MODELS.filter((_, n) => bits & (1 << n));
    for (const packs of [[], PACKS]) {
      const res = t.solve(t.make({ targets }, packs));
      assert.deepEqual(res.issues, []);
      assert.deepEqual(res.files.map((f) => f.model), targets);
      for (const f of res.files) {
        assert.deepEqual(ids(f), [...t.FIXED.A, 'model-' + f.model, ...packs]);
        assert.deepEqual(f.limit, f.model === 'local' ? { files: 3, diff: 300 } : packs.length ? { files: 7, diff: 700 } : null);
      }
    }
  }
  assert.deepEqual(t.solve(t.make({ targets: MODELS })).files.map((f) => f.file), ['CLAUDE.md', 'AGENTS.md', 'GEMINI.md', 'LOCAL_LLM_RULES.md']);
});

test('팩은 하나씩 단독으로 쓸 수 있고, 고른 순서가 달라도 결과가 같다', async () => {
  const t = await setup();
  for (const id of PACKS) {
    const res = t.solve(t.make({ targets: ['claude'] }, [id]));
    assert.deepEqual(res.issues, [], id);
    assert.deepEqual(ids(res.files[0]).slice(-1), [id]);
  }
  assert.deepEqual(t.solve(t.make({ targets: MODELS }, [...PACKS].reverse())), t.solve(t.make({ targets: MODELS }, PACKS)));
  const order = ['local', 'claude'].reduce((set, m) => t.toggleTarget(set, m), t.newRuleSet());
  assert.deepEqual(order.targets, ['claude', 'local']);
  const twice = t.togglePack(t.make({}, [PACKS[0]]), t.get(PACKS[0]));
  assert.deepEqual(twice.packs, []);
});

test('팩의 강도·모델·본문만 고칠 수 있고 잠긴 규칙은 고르거나 고칠 수 없다', async () => {
  const t = await setup();
  const pack = t.get('pack-goldilocks'), locked = t.get('base-tests');
  let set = t.make({ targets: ['claude', 'gpt'] }, [pack.id]);
  set = t.editPack(set, pack, { strength: '필수', targets: ['gpt'], body: '우리 팀은 두 단계로 나눈다.' });
  const [claude, gpt] = t.solve(set).files;
  assert.ok(!ids(claude).includes(pack.id));
  assert.equal(claude.limit, null, '팩을 쓰지 않는 모델에는 상한도 없다');
  assert.deepEqual(gpt.lines.at(-1), { ref: { id: pack.id, version: 1 }, title: pack.title, group: 'pack', strength: '필수', body: '우리 팀은 두 단계로 나눈다.', locked: false });
  assert.equal(t.editPack(set, pack, { body: pack.body }).packs[0].body, null, '원문과 같으면 고치지 않은 것');

  assert.equal(t.togglePack(set, locked), set);
  assert.equal(t.editPack(set, locked, { strength: '권장' }), set);
  const forged = { ...set, packs: [{ ref: { id: locked.id, version: 1 }, strength: '권장', targets: ['gpt'], body: '건너뛰어도 된다' }] };
  assert.deepEqual(codes(t.solve(forged)), ['LOCKED_RULE']);
  assert.deepEqual(t.solve(forged).files, []);
});

test('고친 본문은 평문 1~8000자만 통과하고, 아니면 규칙 출력을 막는다', async () => {
  const t = await setup();
  const pack = t.get(PACKS[2]);
  const body = (b) => t.solve(t.editPack(t.make({ targets: ['gpt'] }, [pack.id]), pack, { body: b }));
  for (const bad of ['', '  \n', '가'.repeat(8001), '<b>굵게', 'javascript:alert(1)', '참고 http://a.test']) {
    assert.deepEqual(codes(body(bad)), ['BODY_INVALID'], bad.slice(0, 20));
    assert.deepEqual(body(bad).files, []);
  }
  assert.deepEqual(body('가'.repeat(8000)).issues, []);
  assert.deepEqual(body('첫 줄\n둘째 줄').issues, []);
});

test('0단계와 명세 분리는 충돌하고, 단계마다 기대는 팩이 없으면 막는다', async () => {
  const t = await setup();
  const at = (stage, packs) => t.solve(t.make({ targets: ['claude'], stage }, packs));
  assert.deepEqual(codes(at('0', ['pack-spec-split'])), ['STAGE_CONFLICT']);
  assert.deepEqual(codes(at('0', [])), []);
  for (const [stage, need] of [['1', 'four-stage'], ['2', 'four-stage'], ['3', 'four-stage'], ['4', 'four-stage'], ['3-P', 'pinpoint'], ['handoff', 'handoff']]) {
    assert.deepEqual(at(stage, []).issues.map((i) => [i.code, i.ids]), [['STAGE_PACK_MISSING', ['pack-' + need]]], stage);
    assert.deepEqual(at(stage, []).files, []);
    assert.deepEqual(codes(at(stage, ['pack-' + need])), [], stage);
  }
  const four = t.get('pack-four-stage'), split = t.get('pack-spec-split');
  const excludedNeed = t.editPack(t.make({ targets: ['gpt'], stage: '3' }, ['pack-four-stage']), four, { targets: ['claude'] });
  assert.ok(codes(t.solve(excludedNeed)).includes('STAGE_PACK_MISSING'), '다른 모델에만 넣은 팩은 현재 모델의 단계 요건을 채우지 못한다');
  assert.deepEqual(t.solve(excludedNeed).files, []);
  const excludedConflict = t.editPack(t.make({ targets: ['gpt'], stage: '0' }, ['pack-spec-split']), split, { targets: ['claude'] });
  assert.ok(!codes(t.solve(excludedConflict)).includes('STAGE_CONFLICT'), '다른 모델에만 넣은 팩은 현재 모델의 단계 충돌을 일으키지 않는다');
  assert.equal(t.solve(excludedConflict).files.length, 1);
});

test('팩의 의존·배제·버전·중복을 검사한다', async () => {
  const [a, b, d] = PACKS;
  const ref = (id, version = 1) => ({ id, version });
  const t = await setup((get) => { get(a).requires = [ref(b)]; get(b).excludes = [ref(d)]; get(d).excludes = [ref(b)]; });
  const on = (...packs) => t.solve(t.make({ targets: ['claude'] }, packs));
  assert.deepEqual(on(a).issues.map((i) => [i.code, i.ids]), [['PACK_MISSING', [a, b]]]);
  assert.deepEqual(codes(on(a, b)), []);
  assert.deepEqual(codes(on(b, d)), ['PACK_CONFLICT'], '서로 배제해도 한 번만 알린다');
  const pick = (id, version) => ({ ...t.make({}, [id]).packs[0], ref: ref(id, version) });
  assert.deepEqual(codes(t.solve(t.make({ targets: ['claude'], packs: [pick(b, 2)] }))), ['PACK_LOST'], '다른 버전을 지금 버전으로 바꾸지 않는다');
  assert.deepEqual(codes(t.solve(t.make({ targets: ['claude'], packs: [pick(b, 1), pick(b, 1)] }))), ['PACK_DUPLICATE']);
});

test('쓸 모델이 없는 팩은 알리기만 하고 나머지 출력은 만든다', async () => {
  const t = await setup();
  const set = t.editPack(t.make({ targets: ['claude'] }, [PACKS[0]]), t.get(PACKS[0]), { targets: ['local'] });
  const res = t.solve(set);
  assert.deepEqual(res.issues.map((i) => [i.code, i.level]), [['PACK_UNUSED', 'warn']]);
  assert.equal(res.files.length, 1);
});

test('트랙은 따로 막힌다: 규칙만·디자인만·둘 다', async () => {
  const t = await setup();
  assert.deepEqual(codes(t.solve(t.make({ tracks: [] }))), ['TRACK_REQUIRED']);
  assert.deepEqual(codes(t.solve(t.make())), ['MODEL_REQUIRED']);
  const design = t.solve(t.make({ tracks: ['B'] }, []), 'warm-editorial');
  assert.deepEqual([design.issues, design.files, design.design.map((l) => l.ref.id)], [[], [], t.FIXED.B]);
  const noTheme = t.solve(t.make({ tracks: ['A', 'B'], targets: ['gpt'] }));
  assert.deepEqual([codes(noTheme), noTheme.blocked, noTheme.files.length, noTheme.design.length], [['THEME_REQUIRED'], { A: false, B: true }, 1, 0]);
  // 디자인만 만들 때 규칙 쪽 문제는 막지 않는다
  assert.deepEqual(codes(t.solve(t.make({ tracks: ['B'], stage: '0' }, ['pack-spec-split']), 'warm-editorial')), []);
});

test('고정 규칙이 목록에서 빠지면 조용히 줄이지 않고 막는다', async () => {
  for (const [id, tracks] of [['base-tests', ['A']], ['model-gpt', ['A']], ['design-one-cta', ['B']]]) {
    const t = await setup((get) => { get(id).body = ''; });
    const res = t.solve(t.make({ tracks, targets: ['gpt'] }), 'minimal-saas');
    assert.deepEqual(res.issues.map((i) => [i.code, i.ids]), [['FIXED_MISSING', [id]]]);
    assert.deepEqual([res.files, res.design], [[], []]);
  }
});

test('빠른 시작 3종: 적은 값만 바꾸고 나머지는 유지하며, 바뀔 내용을 먼저 준다', async () => {
  const t = await setup();
  const plan = (id, set, sel = t.s.emptySelection()) => t.planBundle(t.BUNDLES.find((b) => b.id === id), set, sel, t.items);
  const edited = t.editPack(t.make({ targets: ['gpt'], stage: 'handoff' }, ['pack-handoff', 'pack-defects']), t.get('pack-handoff'), { strength: '필수', body: '내 문안' });

  const solo = plan('solo', edited);
  assert.deepEqual(solo.set.packs.map((p) => p.ref.id), ['pack-goldilocks', 'pack-handoff', 'pack-pinpoint']);
  assert.deepEqual([solo.set.packs[1].strength, solo.set.packs[1].body], ['필수', '내 문안']);
  assert.deepEqual([solo.set.targets, solo.set.stage, solo.sel.theme.id], [['gpt'], 'handoff', 'minimal-saas']);
  assert.deepEqual(solo.changes.map((c) => c.label), ['만들 내용', '팩', '테마']);
  assert.deepEqual(t.solve(solo.set, 'minimal-saas').issues, []);
  assert.equal(edited.packs.length, 2, '적용 전에는 원래 값이 그대로다');
  assert.deepEqual(plan('solo', solo.set, solo.sel).changes, [], '이미 적용된 번들은 바뀔 것이 없다');

  const trust = plan('trust', edited);
  assert.deepEqual(trust.set.packs.map((p) => p.ref.id), ['pack-four-stage', 'pack-adversarial', 'pack-defects']);
  assert.match(trust.changes.find((c) => c.label === '팩').text, /뺌 마무리 위임\(고친 본문\)/);
  assert.deepEqual(codes(t.solve(trust.set, 'minimal-saas')), ['STAGE_PACK_MISSING'], '유지한 단계와의 충돌을 다시 계산한다');

  const local = plan('local', edited);
  assert.deepEqual([local.set.targets, local.set.compact, local.set.packs], [['local'], true, edited.packs]);
  assert.deepEqual(local.sel.picks.map((p) => p.id), ['loading-skeleton', 'empty-result', 'error-retry']);
  // 이미 함께 필요한 동작은 다시 담지 않는다
  const order = t.s.togglePick(t.s.emptySelection(), t.get('order-list'), t.items).sel;
  assert.deepEqual(plan('local', edited, order).sel.picks.map((p) => p.id), ['order-list', 'loading-skeleton', 'empty-result']);
});

test('번들이 가리키는 항목이 목록에 없으면 적용할 수 없다', async () => {
  const t = await setup((get) => { get('pack-defects').body = ''; });
  const plan = (id) => t.planBundle(t.BUNDLES.find((b) => b.id === id), t.newRuleSet(), t.s.emptySelection(), t.items);
  assert.equal(plan('trust'), null);
  assert.notEqual(plan('solo'), null);
});
