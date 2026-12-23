// TPL-3b V11: 설정 저장→재가져오기 왕복, 오염 키·구버전·위험 값·실행 문자열 거부, 현재 작업 불변을 브라우저 없이 검사한다(config.ts).
// 화면의 저장·가져오기·클립보드 실패는 test/e2e/templates-output.spec.js가 본다.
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

async function setup() {
  const [c, r, k, s] = await Promise.all(['catalog', 'rules', 'config', 'selection'].map((m) => import(`${SRC}/templates/${m}.ts`)));
  const cat = c.parseCatalog(JSON.parse(JSON.stringify(REAL)));
  const get = (id) => cat.items.find((i) => i.id === id);
  const set = (targets, packs = [], patch = {}) => ({
    ...packs.reduce((x, id) => r.togglePack(x, get(id)), targets.reduce((x, m) => r.toggleTarget(x, m), r.newRuleSet())), ...patch,
  });
  const read = (text, now = { set: r.newRuleSet(), sel: s.emptySelection() }) => k.readConfig(text, cat.items, cat.version, now);
  /** 정상 설정 하나를 만들어 고친 뒤 글로 돌려준다 */
  const doc = (edit = () => {}) => {
    const base = set(['claude', 'local'], ['pack-goldilocks', 'pack-four-stage'], { stage: '2', compact: true, budget: 2500 });
    const sel = s.chooseTheme(s.emptySelection(), get('minimal-saas'), cat.items).sel;
    const o = JSON.parse(k.configText(k.buildConfig(base, sel, cat.version)));
    edit(o);
    return JSON.stringify(o);
  };
  return { ...k, r, s, cat, get, set, read, doc };
}
const errors = (out) => (out.ok ? [] : out.errors).join(' | ');

test('저장한 설정을 다시 읽으면 같은 설정이고, 같은 설정은 늘 같은 글이다', async () => {
  const t = await setup();
  const edited = t.r.editPack(t.set(['gpt', 'gemini'], ['pack-adversarial', 'pack-defects']), t.get('pack-defects'),
    { strength: '필수', targets: ['gpt'], body: '직접 고친 규칙 문안' });
  let sel = t.s.chooseTheme(t.s.emptySelection(), t.get('warm-editorial'), t.cat.items).sel;
  const part = t.cat.items.find((i) => i.kind === 'part');
  sel = t.s.togglePick(sel, part, t.cat.items).sel;
  const set = { ...edited, tracks: ['A', 'B'], stage: '3-P', compact: true, budget: 4200 };
  const cfg = t.buildConfig(set, sel, t.cat.version);
  const text = t.configText(cfg);
  assert.equal(text, t.configText(t.buildConfig(structuredClone(set), structuredClone(sel), t.cat.version)));
  assert.ok(text.endsWith('}\n'));
  const out = t.read(text);
  assert.ok(out.ok, errors(out));
  assert.deepEqual(out.set, set);
  assert.deepEqual(out.sel.picks, sel.picks);
  assert.deepEqual(out.sel.theme, sel.theme);
  assert.equal(t.configText(t.buildConfig(out.set, out.sel, t.cat.version)), text, '다시 저장해도 같은 글');
  assert.equal(cfg.schema, 'dyh.builder/v1');
  assert.equal(cfg.selection, null);
  assert.deepEqual(cfg.custom, []);
  assert.equal(t.customCount(cfg), 1, '고친 본문 수를 저장 전에 알린다');
});

test('설정 파일에는 요청 ID·인증·프로젝트·장면·대화에 해당하는 필드가 없다', async () => {
  const t = await setup();
  const keys = Object.keys(JSON.parse(t.doc()));
  assert.deepEqual(keys.sort(), ['budget', 'candidates', 'catalogVersion', 'compact', 'custom', 'packs', 'preset', 'schema', 'selection', 'stage', 'targets', 'tracks'].sort());
  assert.ok(!/token|requestId|project|scene|goal|email/i.test(t.doc()));
  const fresh = JSON.parse(t.configText(t.buildConfig(t.r.newRuleSet(), t.s.emptySelection(), 1)));
  assert.deepEqual(fresh.packs, []);
  assert.equal(fresh.preset, null);
});

test('읽어도 현재 작업은 바뀌지 않고, 차이와 확인할 점을 돌려준다', async () => {
  const t = await setup();
  const now = { set: t.set(['gpt'], ['pack-handoff']), sel: t.s.emptySelection() };
  const before = JSON.stringify(now);
  const out = t.read(t.doc(), now);
  assert.ok(out.ok, errors(out));
  assert.equal(JSON.stringify(now), before, '현재 값 불변');
  const text = out.changes.map((c) => c.label + ': ' + c.text).join('\n');
  assert.match(text, /모델: 더함 Claude, Local · 뺌 GPT\/Codex/);
  assert.match(text, /팩: 더함 .*골디락스.*· 뺌 .*마무리 위임/);
  assert.match(text, /세션 단계: 2단계/);
  assert.match(text, /짧게 쓰기: 켬/);
  assert.match(text, /Local 토큰 예산: 3000 → 2500/);
  assert.match(text, /테마: 없음 → Minimal SaaS/);
  assert.equal(out.sel.rev, now.sel.rev + 1, '테마가 바뀌면 이전 AI 응답이 무효가 된다');
  const same = t.read(t.doc(), { set: out.set, sel: out.sel });
  assert.ok(same.ok && same.changes.length === 0 && same.sel === out.sel, '이미 같으면 차이 없음, rev도 그대로');
  const warn = t.read(t.doc((o) => { o.packs = o.packs.slice(0, 1); o.stage = '2'; }));
  assert.ok(warn.ok && warn.issues.some((i) => i.code === 'STAGE_PACK_MISSING'), '덜 끝난 선택은 읽히고 확인할 점으로 알린다');
});

test('같은 팩의 본문·대상 모델·강도만 바뀐 설정도 차이로 잡혀 복원된다(V11)', async () => {
  const t = await setup();
  const item = t.get('pack-defects');
  const base = t.set(['claude', 'gpt'], ['pack-defects']);
  const withBody = (body) => t.r.editPack(base, item, { body });
  const cfg = (set) => t.configText(t.buildConfig(set, t.s.emptySelection(), t.cat.version));
  const now = (set) => ({ set, sel: t.s.emptySelection() });
  const label = (out) => out.changes.map((c) => c.label + ': ' + c.text).join('\n');

  const body = t.read(cfg(withBody('고친 본문 B')), now(withBody('고친 본문 A')));
  assert.ok(body.ok, errors(body));
  assert.equal(body.changes.length, 1, '본문 A→B는 차이다');
  assert.match(label(body), new RegExp(`팩: 바꿈 ${item.title}\\(본문 바뀜\\)`));
  assert.equal(body.set.packs[0].body, '고친 본문 B');
  const back = t.read(cfg(base), now(withBody('고친 본문 A')));
  assert.match(label(back), /본문 원문으로/);

  const only = t.r.editPack(base, item, { targets: ['gpt'] });
  const models = t.read(cfg(only), now(base));
  assert.ok(models.ok && models.changes.length === 1, '대상 모델만 바뀌어도 차이다');
  assert.match(label(models), /팩: 바꿈 .*대상 모델 GPT\/Codex/);
  assert.deepEqual(models.set.packs[0].targets, ['gpt']);

  const other = item.strength === '필수' ? '권장' : '필수';
  const strong = t.read(cfg(t.r.editPack(base, item, { strength: other })), now(base));
  assert.match(label(strong), new RegExp(`${item.strength} → ${other}`));

  const same = t.read(cfg(only), now(only));
  assert.ok(same.ok && same.changes.length === 0, '모두 같으면 차이 없음');
});

test('거부: 크기·JSON·모양·버전·알 수 없는 필드 — 모두 이유만 돌려준다', async () => {
  const t = await setup();
  assert.match(errors(t.read(' '.repeat(2 * 1024 * 1024 + 1))), /2MiB/);
  const padded = t.read(t.doc() + ' '.repeat(2 * 1024 * 1024 - Buffer.byteLength(t.doc())));
  assert.ok(padded.ok, '정확히 2MiB는 읽는다 ' + errors(padded));
  assert.equal(t.read(t.doc() + ' '.repeat(2 * 1024 * 1024 - Buffer.byteLength(t.doc()) + 1)).ok, false, '1바이트 넘으면 거부');
  for (const bad of ['', '{', 'null', '[]', '"x"', '1']) assert.equal(t.read(bad).ok, false, bad);
  assert.match(errors(t.read(t.doc((o) => { o.schema = 'dyh.builder/v2'; }))), /지원하지 않는 설정 형식/);
  assert.match(errors(t.read(t.doc((o) => { o.catalogVersion = 2; }))), /카탈로그 v2용.*최신판으로 바꾸지 않고/);
  assert.match(errors(t.read(t.doc((o) => { o.catalogVersion = 0; }))), /카탈로그 버전/);
  assert.match(errors(t.read(t.doc((o) => { o.extra = 1; }))), /알 수 없는 항목/);
  assert.match(errors(t.read(t.doc((o) => { delete o.stage; }))), /빠진 항목이 있어요: stage/);
  const cases = {
    tracks: [['A', 'A'], ['C'], 'A', null], targets: [['x'], ['claude', 'claude'], {}],
    stage: ['9', 3, undefined], compact: ['true', 1, null], budget: [0, -1, 1.5, '3000', 1e9, null],
    selection: [{}, 'x', []], custom: [[{ id: 'user-a' }], {}, null], packs: [{}, 'x', null], preset: ['minimal-saas', {}, { id: 'minimal-saas' }],
    candidates: [{}, 'x', null],
  };
  for (const [key, values] of Object.entries(cases)) {
    for (const v of values) {
      const out = t.read(t.doc((o) => { if (v === undefined) delete o[key]; else o[key] = v; }));
      assert.equal(out.ok, false, `${key}=${JSON.stringify(v)}`);
    }
  }
});

test('거부: 프로토타입을 건드리는 이름은 어디에 있어도 막고 전역을 오염시키지 않는다', async () => {
  const t = await setup();
  const doc = JSON.parse(t.doc());
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    const top = JSON.stringify({ ...doc }).replace(/^\{/, `{${JSON.stringify(key)}:{"polluted":true},`);
    assert.match(errors(t.read(top)), /허용하지 않는 이름/, key + ' 최상위');
    const own = (obj) => Object.defineProperty(obj, key, { value: { polluted: true }, enumerable: true, configurable: true, writable: true });
    const deep = t.doc((o) => { own(o.packs[0].ref); });
    assert.match(errors(t.read(deep)), /허용하지 않는 이름/, key + ' 안쪽');
    const list = t.doc((o) => { o.candidates = [own({ id: 'x', version: 1 })]; });
    assert.match(errors(t.read(list)), /허용하지 않는 이름/, key + ' 배열 안');
  }
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
});

test('거부: 목록에 없는 참조·다른 버전·잠긴 규칙·종류가 다른 항목을 최신판이나 다른 것으로 바꾸지 않는다', async () => {
  const t = await setup();
  const pack = (o, patch) => { o.packs[0] = { ...o.packs[0], ...patch }; };
  assert.match(errors(t.read(t.doc((o) => pack(o, { ref: { id: 'pack-ghost', version: 1 } })))), /pack-ghost v1 팩이 지금 목록에 없어요/);
  assert.match(errors(t.read(t.doc((o) => pack(o, { ref: { id: 'pack-goldilocks', version: 2 } })))), /pack-goldilocks v2/, '다른 버전');
  assert.match(errors(t.read(t.doc((o) => pack(o, { ref: { id: 'base-tests', version: 1 } })))), /잠긴 규칙/);
  assert.match(errors(t.read(t.doc((o) => pack(o, { ref: { id: 'model-claude', version: 1 } })))), /잠긴 규칙/);
  assert.match(errors(t.read(t.doc((o) => pack(o, { ref: { id: 'minimal-saas', version: 1 } })))), /팩이 지금 목록에 없어요/, '종류가 다른 항목');
  assert.match(errors(t.read(t.doc((o) => pack(o, { ref: { id: 'Pack-Goldilocks', version: 1 } })))), /모양/);
  assert.match(errors(t.read(t.doc((o) => { o.packs.push(structuredClone(o.packs[0])); }))), /두 번 들어/);
  assert.match(errors(t.read(t.doc((o) => { o.preset = { id: 'pack-goldilocks', version: 1 }; }))), /테마가 지금 목록에 없어요/);
  assert.match(errors(t.read(t.doc((o) => { o.preset = { id: 'minimal-saas', version: 9 }; }))), /테마/);
  assert.match(errors(t.read(t.doc((o) => { o.candidates = [{ id: 'minimal-saas', version: 1 }]; }))), /후보가 지금 목록에 없어요/, '테마는 후보가 아니다');
  assert.match(errors(t.read(t.doc((o) => { o.candidates = [{ id: 'nope', version: 1 }]; }))), /후보/);
  const part = t.cat.items.find((i) => i.kind === 'part');
  assert.match(errors(t.read(t.doc((o) => { o.candidates = [{ id: part.id, version: part.version }, { id: part.id, version: part.version }]; }))), /두 번 들어/);
  assert.match(errors(t.read(t.doc((o) => { o.candidates = Array.from({ length: 201 }, () => ({ id: part.id, version: part.version })); }))), /후보 목록/);
  assert.match(errors(t.read(t.doc((o) => pack(o, { strength: '선택' })))), /강도/);
  assert.match(errors(t.read(t.doc((o) => pack(o, { targets: ['claude', 'nope'] })))), /대상 모델/);
  assert.match(errors(t.read(t.doc((o) => pack(o, { extra: 1 })))), /팩 항목 모양/);
  assert.match(errors(t.read(t.doc((o) => { o.packs = [{ ref: 1 }]; }))), /팩 항목 모양/);
});

test('거부: 고친 본문의 URL·태그·실행문·경로·제어 문자·길이, 정상 평문은 글자 그대로 받는다', async () => {
  const t = await setup();
  const body = (v) => t.read(t.doc((o) => { o.packs[0].body = v; }));
  for (const bad of ['https://evil.test/x', 'http://a', '<script>alert(1)</script>', '<img src=x onerror=alert(1)>', 'javascript:alert(1)',
    'a\u0000b', ' ', '', '가'.repeat(8001), '<!-- x -->', 5, {}, []]) {
    assert.equal(body(bad).ok, false, JSON.stringify(bad).slice(0, 40));
  }
  const ok = body('경로 ../../etc/passwd 와 rm -rf 와 `$(x)` 와 {{x}}, "따옴표" & 기호는 글자일 뿐이다');
  assert.ok(ok.ok, errors(ok));
  assert.match(ok.set.packs[0].body, /rm -rf/, '해석하지 않고 그대로');
  assert.ok(body('가'.repeat(8000)).ok, '8000자까지');
  const original = t.get('pack-goldilocks').body;
  assert.equal(body(original).set.packs[0].body, null, '원문과 같으면 고치지 않은 것');
});

test('거부: 지원하지 않는 AI 조합과 모양이 어긋난 사용자 항목을 조용히 버리지 않고 알린다', async () => {
  const t = await setup();
  assert.match(errors(t.read(t.doc((o) => { o.selection = { result: 'selected' }; }))), /AI 조합 복원은 아직/);
  assert.match(errors(t.read(t.doc((o) => { o.custom = [{ id: 'user-rule', body: 'x' }]; }))), /내 규칙이 올바르지 않아요/);
});

test('실패하면 오류만 돌려주고 여러 문제는 한 번에 모아 보여 준다(중복 없이 8개까지)', async () => {
  const t = await setup();
  const out = t.read(t.doc((o) => { o.budget = 0; o.compact = 1; o.stage = 'x'; o.tracks = ['Z']; o.targets = ['q']; o.selection = 1; }));
  assert.equal(out.ok, false);
  assert.ok(out.errors.length >= 5 && out.errors.length <= 8);
  assert.equal(new Set(out.errors).size, out.errors.length);
  assert.equal(Object.keys(out).sort().join(), 'errors,ok');
});
