// TPL-3b V10 나머지: 파일별 컴파일·토큰 추정·짧게 쓰기·상한 출력·단계 멘트를 브라우저 없이 검사한다(compile.ts).
// 화면의 탭·복사는 test/e2e/templates-output.spec.js가 본다.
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
const MODELS = ['claude', 'gpt', 'gemini', 'local'];
const FILES = { claude: 'CLAUDE.md', gpt: 'AGENTS.md', gemini: 'GEMINI.md', local: 'LOCAL_LLM_RULES.md' };
const PACKS = ['goldilocks', 'spec-split', 'preflight', 'four-stage', 'handoff', 'pinpoint', 'adversarial', 'defects',
  'junior-pr', 'doc-roles', 'next-session'].map((x) => 'pack-' + x);

async function setup(edit = () => {}) {
  const [c, r, k] = await Promise.all(['catalog', 'rules', 'compile'].map((m) => import(`${SRC}/templates/${m}.ts`)));
  const raw = JSON.parse(JSON.stringify(REAL));
  edit((id) => raw.items.find((i) => i.id === id), raw);
  const cat = c.parseCatalog(raw);
  const get = (id) => cat.items.find((i) => i.id === id);
  const make = ({ targets = [], ...patch } = {}, packs = []) => ({
    ...packs.reduce((set, id) => r.togglePack(set, get(id)), targets.reduce((set, m) => r.toggleTarget(set, m), r.newRuleSet())), ...patch,
  });
  const out = (set, theme = null) => k.compileAll(set, r.resolveRules(set, cat.items, theme && get(theme)), theme && get(theme), cat.version);
  return { ...k, r, cat, get, make, out };
}
const byPath = (o, p) => o.files.find((f) => f.path === p);

test('모델마다 하나의 파일이 나오고 본문은 UTF-8 LF이며 같은 입력은 같은 본문이다', async () => {
  const t = await setup();
  const set = t.make({ targets: MODELS, tracks: ['A', 'B'], stage: '2' }, PACKS);
  const a = t.out(set, 'minimal-saas'), b = t.out(structuredClone(set), 'minimal-saas');
  assert.deepEqual(a.files.map((f) => f.path), [...Object.values(FILES), 'DESIGN.md']);
  assert.deepEqual(a, b, '같은 입력은 같은 결과');
  for (const f of a.files) {
    assert.ok(!f.body.includes('\r'), f.path + ' CR 없음');
    assert.ok(f.body.endsWith('\n') && !f.body.endsWith('\n\n'), f.path + ' 끝 줄바꿈 하나');
    assert.ok(f.body.startsWith('# ' + f.path + '\n'), f.path + ' 제목');
  }
});

test('고른 순서와 무관하게 같은 파일이고, 막힌 트랙은 파일이 없다', async () => {
  const t = await setup();
  const one = t.out(t.make({ targets: ['local', 'claude'] }, [PACKS[3], PACKS[0]]));
  const two = t.out(t.make({ targets: ['claude', 'local'] }, [PACKS[0], PACKS[3]]));
  assert.deepEqual(one.files.map((f) => [f.path, f.body]), two.files.map((f) => [f.path, f.body]));
  assert.deepEqual(t.out(t.make()).files, [], '모델 없음');
  assert.deepEqual(t.out(t.make({ targets: ['gpt'], tracks: ['B'] })).files, [], '테마 없이 디자인만');
  const only = t.out(t.make({ tracks: ['B'] }), 'minimal-saas');
  assert.deepEqual(only.files.map((f) => f.path), ['DESIGN.md'], '디자인만, 모델 없이');
  const conflict = t.out(t.make({ targets: ['gpt'], stage: '0' }, ['pack-spec-split']));
  assert.deepEqual(conflict.files, [], '0단계 + 명세 분리는 규칙 출력 차단');
});

test('RuleFile.limit(상한)을 본문에 함께 출력한다: Local 3개·300줄, 골디락스 7개·700줄, 그 밖은 없음', async () => {
  const t = await setup();
  const o = t.out(t.make({ targets: MODELS }, ['pack-goldilocks']));
  assert.match(byPath(o, 'LOCAL_LLM_RULES.md').body, /## 단계 상한[\s\S]*파일 3개 이하, diff 300줄 이하/);
  for (const p of ['CLAUDE.md', 'AGENTS.md', 'GEMINI.md']) assert.match(byPath(o, p).body, /파일 7개 이하, diff 700줄 이하/, p);
  assert.doesNotMatch(byPath(o, 'LOCAL_LLM_RULES.md').body, /700줄/, 'Local에 골디락스 상한이 번지지 않는다');
  const none = t.out(t.make({ targets: ['claude', 'local'] }));
  assert.doesNotMatch(byPath(none, 'CLAUDE.md').body, /단계 상한/);
  assert.match(byPath(none, 'LOCAL_LLM_RULES.md').body, /파일 3개 이하, diff 300줄 이하/);
  const short = t.out(t.make({ targets: ['local'], compact: true }));
  assert.match(byPath(short, 'LOCAL_LLM_RULES.md').body, /파일 3개 이하, diff 300줄 이하/, '짧게 써도 상한은 남는다');
});

test('고정 규칙과 모델 보정, 고른 팩이 정해진 순서로 한 번씩만 들어간다', async () => {
  const t = await setup();
  const body = byPath(t.out(t.make({ targets: ['gemini'] }, [PACKS[7], PACKS[0]])), 'GEMINI.md').body;
  const at = (s) => body.indexOf(s);
  for (const id of t.r.FIXED.A) assert.ok(at(t.get(id).body) > 0, id);
  assert.ok(at(t.get('model-gemini').body) > at(t.get('base-declare-additions').body), '고정 → 보정');
  assert.ok(at(t.get(PACKS[0]).body) > at(t.get('model-gemini').body), '보정 → 팩');
  assert.ok(at(t.get(PACKS[7]).body) > at(t.get(PACKS[0]).body), '팩은 목록 순서');
  assert.equal(body.split(t.get(PACKS[0]).body).length - 1, 1, '한 번만');
  assert.ok(!body.includes(t.get('model-claude').body), '다른 모델의 보정은 없다');
  const fixed = t.get('base-human-merge');
  assert.ok(byPath(t.out(t.make({ targets: ['gpt'] }, [PACKS[1]])), 'AGENTS.md').body.includes(fixed.body));
});

test('고친 강도·본문·모델이 그 파일에만 반영되고 사용자 문안은 글자 그대로다', async () => {
  const t = await setup();
  const item = t.get(PACKS[1]);
  let set = t.make({ targets: ['claude', 'gpt'] }, [PACKS[1]]);
  set = t.r.editPack(set, item, { strength: '필수', targets: ['claude'], body: '직접 고친 문안. <b>& 기호</b>는 막힌다' });
  assert.deepEqual(t.out(set).files, [], '태그가 든 본문은 규칙 출력 차단');
  set = t.r.editPack(set, item, { body: '직접 고친 문안. A & B 그대로 둔다' });
  const o = t.out(set);
  assert.match(byPath(o, 'CLAUDE.md').body, new RegExp(`### ${item.title} \\(필수\\)\\n\\n직접 고친 문안\\. A & B 그대로 둔다`));
  assert.ok(!byPath(o, 'AGENTS.md').body.includes(item.title), '대상에서 뺀 모델 파일에는 없다');
});

test('토큰 추정은 UTF-8 바이트를 3으로 나눈 올림이다', async () => {
  const t = await setup();
  assert.equal(t.estimateTokens(''), 0);
  assert.equal(t.estimateTokens('a'), 1);
  assert.equal(t.estimateTokens('abc'), 1);
  assert.equal(t.estimateTokens('abcd'), 2);
  assert.equal(t.estimateTokens('가'), 1, '한글 3바이트');
  assert.equal(t.estimateTokens('가나'), 2);
  assert.equal(t.estimateTokens('😀'), 2, '4바이트');
  const f = byPath(t.out(t.make({ targets: ['claude'] })), 'CLAUDE.md');
  assert.equal(f.tokens.now, Math.ceil(new TextEncoder().encode(f.body).length / 3));
});

test('짧게 쓰기는 본문을 줄이되 고정 규칙·강도 표시·상한·멘트 칸을 잃지 않는다', async () => {
  const t = await setup((get) => {
    get('pack-preflight').body = '시작 전에 격리를 확인한다. 예: 로그인 두 계정으로 열어 본다. 막히면 알린다.';
    get('pack-doc-roles').body = '시작 전에 격리를 확인한다. 문서는 역할이 다르다.';
  });
  const base = { targets: ['local', 'claude'], stage: '3-P' };
  const set = t.make(base, ['pack-preflight', 'pack-doc-roles', 'pack-pinpoint']);
  const plain = t.out(set), short = t.out({ ...set, compact: true });
  for (const m of ['LOCAL_LLM_RULES.md', 'CLAUDE.md']) {
    const a = byPath(plain, m), b = byPath(short, m);
    assert.ok(b.tokens.now < a.tokens.now, m + ' 줄어든다');
    assert.deepEqual([b.tokens.plain, b.tokens.short], [a.tokens.plain, a.tokens.short], '전후 비교값은 설정과 무관');
    assert.equal(b.tokens.now, b.tokens.short);
    assert.equal(a.tokens.now, a.tokens.plain);
    for (const id of t.r.FIXED.A) assert.ok(b.body.includes(t.get(id).body), m + ' 고정 ' + id);
    assert.match(b.body, /\[필수\]/);
    assert.match(b.body, /\[권장\]/);
    for (const k of ['작업 ID:', '목표:', '범위:', '선행 조건:', '검증:', '금지 사항:', '통과 근거:', '대상 파일·줄:']) assert.ok(b.body.includes(k), m + ' ' + k);
  }
  const body = byPath(short, 'CLAUDE.md').body;
  assert.ok(!body.includes('예: 로그인'), '예시 문장은 뺀다');
  assert.equal(body.split('시작 전에 격리를 확인한다.').length - 1, 1, '같은 문장은 한 번만');
  assert.ok(body.includes('막히면 알린다.'), '예시 뒤의 문장은 남는다');
});

test('짧게 쓰기에서 같은 문장이 여러 강도로 나오면 가장 강한 강도로 남는다(화면 계약 §7)', async () => {
  const same = '착수 전에 격리를 확인한다.';
  const t = await setup((get) => {
    get('pack-preflight').body = same + ' 막히면 알린다.';
    get('pack-doc-roles').body = same;
  });
  let set = t.make({ targets: ['claude'] }, ['pack-preflight', 'pack-doc-roles']);
  set = t.r.editPack(set, t.get('pack-preflight'), { strength: '권장' });
  set = t.r.editPack(set, t.get('pack-doc-roles'), { strength: '필수' });
  const plain = byPath(t.out(set), 'CLAUDE.md').body;
  assert.match(plain, /\(권장\)/);
  assert.match(plain, /\(필수\)/);
  const body = byPath(t.out({ ...set, compact: true }), 'CLAUDE.md').body;
  const pre = t.get('pack-preflight').title, doc = t.get('pack-doc-roles').title;
  assert.ok(body.includes(`- [필수] ${doc}: ${same}`), '필수 규칙과 그 문장이 남는다');
  assert.ok(body.includes(`- [권장] ${pre}: 막히면 알린다.`), '권장 쪽에서는 겹친 문장만 빠진다');
  assert.equal(body.split(same).length - 1, 1, '같은 문장은 한 번만');
  // 순서를 뒤집어도(필수가 앞) 필수에 남는다
  set = t.r.editPack(t.r.editPack(set, t.get('pack-preflight'), { strength: '필수' }), t.get('pack-doc-roles'), { strength: '권장' });
  const back = byPath(t.out({ ...set, compact: true }), 'CLAUDE.md').body;
  assert.ok(back.includes(`- [필수] ${pre}: ${same} 막히면 알린다.`));
  assert.ok(!back.includes(`${doc}:`), '권장 쪽 본문이 통째로 겹치면 그 줄은 빠진다');
});

test('Local 예산을 넘으면 경고하고 압축 전후를 비교한다. 다른 모델은 경고가 없다', async () => {
  const t = await setup();
  const set = t.make({ targets: ['claude', 'local'], budget: 500 }, PACKS);
  const o = t.out(set);
  const local = byPath(o, 'LOCAL_LLM_RULES.md');
  assert.ok(local.tokens.plain > 500);
  assert.deepEqual(o.warnings.map((w) => w.key), ['BUDGET:LOCAL_LLM_RULES.md']);
  assert.ok(o.warnings[0].message.includes(`예산 500`) && o.warnings[0].message.includes(`전 ${local.tokens.plain} → 후 ${local.tokens.short}`));
  assert.deepEqual(t.out(t.make({ targets: ['claude'], budget: 1 }, PACKS)).warnings, []);
  assert.deepEqual(t.out({ ...set, budget: local.tokens.plain }).warnings, [], '예산과 같으면 넘지 않은 것');
  assert.equal(t.out({ ...set, budget: local.tokens.plain - 1 }).warnings.length, 1, '1 초과');
});

test('단계 멘트: 단계마다 채울 칸과 모델·effort가 들어가고, 단계가 없으면 멘트도 없다', async () => {
  const t = await setup();
  const none = byPath(t.out(t.make({ targets: ['gpt'] })), 'AGENTS.md').body;
  assert.doesNotMatch(none, /세션 멘트/);
  const stages = { '0': [], '1': ['명세 산출물:'], '2': ['명세:'], '3': ['검증 대상:'], '4': ['남은 정리:'],
    '3-P': ['통과 근거:', '대상 파일·줄:'], handoff: ['남은 일:', '실제 실행 증거:'] };
  const need = { '1': 'pack-four-stage', '2': 'pack-four-stage', '3': 'pack-four-stage', '4': 'pack-four-stage', '3-P': 'pack-pinpoint', handoff: 'pack-handoff' };
  for (const [stage, extra] of Object.entries(stages)) {
    const set = t.make({ targets: ['gpt'], stage }, need[stage] ? [need[stage]] : []);
    const body = byPath(t.out(set), 'AGENTS.md').body;
    assert.ok(body.includes(`## 세션 멘트 · ${t.r.STAGE_LABEL[stage]}`), stage);
    for (const k of ['작업 ID:', '목표:', '범위:', '선행 조건:', '모델: GPT/Codex · effort:', '검증:', '금지 사항:', ...extra]) assert.ok(body.includes(k), stage + ' ' + k);
  }
  const blocked = t.out(t.make({ targets: ['gpt'], stage: '3-P' }));
  assert.deepEqual(blocked.files, [], '필요한 팩이 없으면 멘트도 만들지 않는다');
});

test('DESIGN.md: 고정 규칙 6개와 테마의 모든 색 역할·밝고 어두운 값·글자·간격·곡률이 들어간다', async () => {
  const t = await setup();
  const theme = t.get('minimal-saas');
  const d = byPath(t.out(t.make({ tracks: ['B'] }), 'minimal-saas'), 'DESIGN.md').body;
  for (const id of t.r.FIXED.B) assert.ok(d.includes(t.get(id).body), id);
  for (const k of Object.keys(theme.light)) assert.ok(d.includes(`| ${k} | ${theme.light[k]} | ${theme.dark[k]} |`), k);
  assert.ok(d.includes(`최소 ${theme.typeScale.minSize}px`));
  assert.ok(d.includes(`곡률: 작게 ${theme.radius.sm}px`));
  assert.ok(d.includes(`단계 ${theme.spacing.scale.join(' · ')}`));
  const other = byPath(t.out(t.make({ tracks: ['B'] }), 'warm-editorial'), 'DESIGN.md').body;
  assert.notEqual(other, d, '테마를 바꾸면 본문이 달라진다');
  const short = byPath(t.out(t.make({ tracks: ['B'], compact: true }), 'minimal-saas'), 'DESIGN.md');
  assert.ok(short.tokens.now < short.tokens.plain);
  assert.ok(short.body.includes(`| accent | ${theme.light.accent} | ${theme.dark.accent} |`), '짧게 써도 토큰 표는 그대로');
});

test('DEF-065 짧게 쓰기는 예시 줄만 빼고, 줄로 나눈 조건이나 예시뿐인 내 규칙을 없애지 않는다', async () => {
  const t = await setup();
  const short = (body) => {
    const rule = { id: 'user-rule-1', title: '커밋 형식', body, strength: '필수', targets: ['claude'] };
    return byPath(t.out(t.r.putCustom(t.make({ targets: ['claude'], compact: true }), rule)), 'CLAUDE.md').body;
  };
  const lines = short('예: feat(tpl): 요약\n커밋 메시지는 반드시 위 형식을 따른다');
  assert.ok(lines.includes('- [필수] 커밋 형식: 커밋 메시지는 반드시 위 형식을 따른다'), '마침표 없이 줄만 바꾼 조건이 남는다');
  assert.ok(!lines.includes('feat(tpl)'), '예시 줄은 뺀다');
  assert.ok(short('예: 커밋 메시지는 feat(scope): 요약').includes('- [필수] 커밋 형식: 예: 커밋 메시지는 feat(scope): 요약'), '예시뿐이면 그대로 둔다');
  assert.ok(short('예, 라고만 답하지 말고 근거를 적는다.').includes('근거를 적는다.'), '대답 "예,"는 예시 표시가 아니다');
});
