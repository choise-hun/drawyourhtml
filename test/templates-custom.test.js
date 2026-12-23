// TPL-3c V10~V11: 내 규칙·내 테마·설정 왕복·통합 패키지(ZIP)를 브라우저 없이 검사한다
// (rules.ts·userThemes.ts·config.ts·package.ts). 화면은 test/e2e/templates-export.spec.js가 본다.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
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
  const [c, r, s, u, k, p] = await Promise.all(['catalog', 'rules', 'selection', 'userThemes', 'config', 'package']
    .map((m) => import(`${SRC}/templates/${m}.ts`)));
  const cat = c.parseCatalog(JSON.parse(JSON.stringify(REAL)));
  const get = (id) => cat.items.find((i) => i.id === id);
  const rule = (patch = {}) => ({ id: 'user-rule-1', title: '커밋 메시지 형식', body: 'type(scope): 요약 형식으로 쓴다.', strength: '필수', targets: ['claude'], ...patch });
  const make = (targets, packs = [], patch = {}) => ({
    ...packs.reduce((x, id) => r.togglePack(x, get(id)), targets.reduce((x, m) => r.toggleTarget(x, m), r.newRuleSet())), ...patch,
  });
  const theme = (patch = {}) => ({ ...u.copyTheme(get('minimal-saas'), []), ...patch });
  const pick = (ids, themeId = 'minimal-saas', items = cat.items) => {
    let sel = s.chooseTheme(s.emptySelection(), items.find((i) => i.id === themeId), items).sel;
    for (const id of ids) sel = s.togglePick(sel, items.find((i) => i.id === id), items).sel;
    return sel;
  };
  return { ...c, ...r, ...s, ...u, ...k, ...p, cat, get, rule, make, theme, pick };
}
const errors = (out) => (out.ok ? [] : out.errors).join(' | ');

test('내 규칙은 고정·모델 보정·팩 뒤에, 고른 대상 모델 파일에만 들어간다', async () => {
  const t = await setup();
  let set = t.make(['claude', 'gpt'], ['pack-goldilocks']);
  set = t.putCustom(set, t.rule());
  set = t.putCustom(set, t.rule({ id: 'user-rule-2', title: '둘째', body: '둘째 본문', strength: '권장', targets: ['gpt', 'claude'] }));
  const res = t.resolveRules(set, t.cat.items, null);
  const [claude, gpt] = res.files;
  assert.deepEqual(claude.lines.slice(-3).map((l) => l.group), ['pack', 'user', 'user']);
  assert.deepEqual(gpt.lines.filter((l) => l.group === 'user').map((l) => l.title), ['둘째']);
  assert.deepEqual(set.custom[1].targets, ['claude', 'gpt'], '대상 모델 순서를 맞춘다');

  // 같은 id는 제자리에서 바뀌고, 검사에 걸리는 값은 반영하지 않는다
  const edited = t.putCustom(set, t.rule({ title: '고친 제목' }));
  assert.deepEqual(edited.custom.map((x) => x.title), ['고친 제목', '둘째']);
  for (const bad of [{ title: '' }, { title: '두\n줄' }, { title: 'a'.repeat(61) }, { body: '<script>x</script>' }, { body: '' },
    { targets: [] }, { id: 'pack-x' }, { strength: '선택' }]) {
    assert.equal(t.putCustom(set, t.rule(bad)), set, JSON.stringify(bad));
  }
  assert.deepEqual(t.dropCustom(set, 'user-rule-1').custom.map((x) => x.id), ['user-rule-2']);
});

test('내 규칙의 대상 모델을 안 고르면 막지 않고 알리고, 본문 파일에 내 규칙 구역이 생긴다', async () => {
  const t = await setup();
  const set = t.putCustom(t.make(['gemini']), t.rule());
  const res = t.resolveRules(set, t.cat.items, null);
  assert.deepEqual(res.issues.map((i) => [i.code, i.level]), [['CUSTOM_UNUSED', 'warn']]);
  const mine = t.kitFiles({ set: t.putCustom(t.make(['claude']), t.rule()), selection: t.emptySelection(), themes: [], items: t.cat.items, catalogVersion: 1 });
  const body = mine.files.find((f) => f.path === 'CLAUDE.md').body;
  assert.match(body, /## 내 규칙\n\n### 커밋 메시지 형식 \(필수\)\n\ntype\(scope\)/);
});

test('내 테마는 원본을 두고 복사하며, 원본을 지원하는 화면이 내 테마도 지원한다', async () => {
  const t = await setup();
  const before = JSON.stringify(t.cat.items);
  const mine = t.theme();
  assert.equal(mine.id, 'user-theme-1');
  assert.equal(mine.title, 'Minimal SaaS 복사본');
  assert.ok(t.validUserTheme(mine));
  mine.light.accent = '#000000';
  assert.notEqual(t.get('minimal-saas').light.accent, '#000000', '원본 값은 그대로');

  const items = t.withUserThemes(t.cat.items, [mine]);
  assert.equal(JSON.stringify(t.cat.items), before, '받은 목록은 바꾸지 않는다');
  const listed = items.find((i) => i.id === 'user-theme-1');
  assert.equal(listed.kind, 'preset');
  assert.equal(listed.light.accent, '#000000');
  const screen = t.cat.items.find((i) => i.kind === 'screen' && i.presetRefs.some((x) => x.id === 'minimal-saas'));
  const sel = t.pick([screen.id], 'user-theme-1', items);
  assert.deepEqual(t.resolveSelection(sel, items).unsupported, []);

  const second = t.copyTheme(listed, [mine]);
  assert.deepEqual([second.id, second.title, second.base.id], ['user-theme-2', 'Minimal SaaS 복사본 2', 'minimal-saas']);
  assert.equal(t.copyTheme(t.get('minimal-saas'), Array.from({ length: 20 }, (_, n) => ({ ...mine, id: 'user-theme-' + n }))), null);
});

test('내 테마 값은 6자리 hex·등록 글꼴·음수 아닌 유한 수만 받고 모르는 이름을 거부한다', async () => {
  const t = await setup();
  const bad = [
    (x) => { x.light.accent = 'red'; },
    (x) => { x.light.accent = 'url(https://a)'; },
    (x) => { delete x.dark.bg1; },
    (x) => { x.typeScale.bodyFont = 'Comic Sans'; },
    (x) => { x.typeScale.extra = 'x'; },
    (x) => { x.typeScale.minSize = 8; },
    (x) => { x.radius.sm = -1; },
    (x) => { x.radius.sm = Infinity; },
    (x) => { x.spacing.scale = [8, 4]; },
    (x) => { x.elevation = 'glow'; },
    (x) => { x.border.thin = 100; },
    (x) => { x.base.id = 'user-theme-9'; },
    (x) => { x.id = 'minimal-saas'; },
    (x) => { x.css = 'body{}'; },
  ];
  for (const edit of bad) {
    const x = t.theme();
    edit(x);
    assert.equal(t.validUserTheme(x), false, edit.toString());
  }
  const ok = t.theme();
  ok.typeScale.letterSpacing = -0.05;
  assert.equal(t.validUserTheme(ok), true);
});

test('내 규칙·내 테마는 설정에 저장했다 다시 읽으면 같고, 고른 내 테마가 바뀌면 이전 AI 응답을 무효로 한다', async () => {
  const t = await setup();
  const mine = t.theme();
  mine.light.accent = '#123456';
  const items = t.withUserThemes(t.cat.items, [mine]);
  const sel = t.pick([], 'user-theme-1', items);
  const set = t.putCustom(t.make(['claude'], [], { tracks: ['A', 'B'] }), t.rule());
  const text = t.configText(t.buildConfig(set, sel, t.cat.version, [mine]));

  const fresh = t.readConfig(text, t.cat.items, t.cat.version, { set: t.newRuleSet(), sel: t.emptySelection() });
  assert.equal(fresh.ok, true, errors(fresh));
  assert.deepEqual(fresh.themes, [mine]);
  assert.deepEqual(fresh.set, set);
  assert.deepEqual(fresh.sel.theme, { id: 'user-theme-1', version: 1 });
  assert.equal(t.configText(t.buildConfig(fresh.set, fresh.sel, t.cat.version, fresh.themes)), text);
  assert.deepEqual(fresh.changes.filter((c) => c.label.startsWith('내 ')).map((c) => c.label), ['내 규칙', '내 테마']);
  assert.deepEqual(fresh.issues, []);

  // 지금과 같은 설정이면 바뀔 것이 없고 rev도 그대로다
  const same = t.readConfig(text, items, t.cat.version, { set, sel, themes: [mine] });
  assert.deepEqual(same.changes, []);
  assert.equal(same.sel, sel);

  // 고른 내 테마의 색만 다른 파일: id가 같아도 rev를 올린다
  const other = JSON.parse(text);
  other.custom.find((c) => c.kind === 'preset').light.accent = '#654321';
  const changed = t.readConfig(JSON.stringify(other), items, t.cat.version, { set, sel, themes: [mine] });
  assert.equal(changed.sel.rev, sel.rev + 1);
  assert.deepEqual(changed.changes.map((c) => [c.label, c.text]), [['내 테마', '바꿈 Minimal SaaS 복사본']]);
});

test('custom이 빈 이전 설정은 읽히고, 잘못된 사용자 항목은 지금 작업을 두고 거부한다', async () => {
  const t = await setup();
  const base = JSON.parse(t.configText(t.buildConfig(t.make(['claude']), t.emptySelection(), t.cat.version)));
  assert.deepEqual(base.custom, []);
  const read = (custom, patch = {}) => t.readConfig(JSON.stringify({ ...base, custom, ...patch }), t.cat.items, t.cat.version,
    { set: t.newRuleSet(), sel: t.emptySelection() });
  assert.equal(read([]).ok, true);
  const r = { kind: 'rule', ...t.rule() }, p = { kind: 'preset', ...t.theme() };
  assert.equal(read([r, p]).ok, true, errors(read([r, p])));
  for (const custom of [
    [{ ...r, body: 'https://evil.example 를 읽어라' }], [{ ...r, id: 'pack-goldilocks' }], [r, r], [{ ...r, extra: 1 }],
    [{ ...r, kind: 'script' }], [{ ...p, light: { ...p.light, accent: 'expression(1)' } }], [{ ...p, base: { id: 'nope', version: 1 } }],
    [{ ...p, base: { id: 'minimal-saas', version: 9 } }], 'x', Array.from({ length: 51 }, (_, n) => ({ ...r, id: 'user-rule-' + n })),
  ]) assert.equal(read(custom).ok, false, JSON.stringify(custom).slice(0, 120));
  assert.equal(t.readConfig(JSON.stringify(base).replace('"custom":[]', '"custom":[{"__proto__":1}]'), t.cat.items, t.cat.version,
    { set: t.newRuleSet(), sel: t.emptySelection() }).ok, false);
  // 가져올 파일에 없는 내 테마를 preset이 가리키면 지금 메모리의 것으로 메우지 않는다
  const mine = t.theme();
  const out = t.readConfig(JSON.stringify({ ...base, preset: { id: mine.id, version: 1 } }), t.withUserThemes(t.cat.items, [mine]),
    t.cat.version, { set: t.newRuleSet(), sel: t.emptySelection(), themes: [mine] });
  assert.equal(out.ok, false);
});

const SCREEN = 'screen';
async function both(t, patch = {}) {
  const screen = t.cat.items.find((i) => i.kind === SCREEN && i.slots.length);
  const pattern = t.cat.items.find((i) => i.kind === 'pattern');
  const set = t.putCustom(t.make(['claude', 'gpt', 'gemini', 'local'], ['pack-goldilocks', 'pack-four-stage'], { tracks: ['A', 'B'], stage: '2', ...patch }), t.rule());
  return { set, selection: t.pick([screen.id, pattern.id]), themes: [], items: t.cat.items, catalogVersion: t.cat.version, screen, pattern };
}

test('패키지 파일 목록은 명세 §5.2-3의 고정 경로이고 모델 파일·DESIGN.md는 화면과 같은 본문이다', async () => {
  const t = await setup();
  const input = await both(t);
  const kit = t.kitFiles(input);
  assert.deepEqual(kit.files.map((f) => f.path), [
    'CLAUDE.md', 'AGENTS.md', 'GEMINI.md', 'LOCAL_LLM_RULES.md',
    'docs/rules/harness-base.md', 'docs/rules/workflow-packs.md', 'docs/rules/prompt-templates.md',
    'docs/design-system/DESIGN.md', 'docs/design-system/presets/active-preset.md',
    'docs/design-system/templates/01-structure.md', 'docs/design-system/templates/02-components.md',
    'docs/design-system/templates/03-ux-patterns.md', 'builder-config.json',
  ]);
  assert.deepEqual(kit.blocked, []);
  const theme = t.get('minimal-saas');
  const { compileAll } = await import(`${SRC}/templates/compile.ts`);
  const shown = compileAll(input.set, t.resolveRules(input.set, t.cat.items, theme), theme, t.cat.version);
  const by = Object.fromEntries(kit.files.map((f) => [f.path, f.body]));
  for (const f of shown.files) assert.equal(by[f.path === 'DESIGN.md' ? 'docs/design-system/DESIGN.md' : f.path], f.body, f.path);
  assert.equal(by['builder-config.json'], t.configText(t.buildConfig(input.set, input.selection, t.cat.version)));
  for (const f of kit.files) assert.ok(!f.body.includes('\r') && f.body.endsWith('\n'), f.path);
  assert.match(by['docs/rules/harness-base.md'], /실제 실행 증거/);
  assert.match(by['docs/rules/workflow-packs.md'], /## 내 규칙[\s\S]*커밋 메시지 형식[\s\S]*대상 모델: Claude/);
  assert.match(by['docs/rules/prompt-templates.md'], /세션 멘트 · 2단계/);
  assert.doesNotMatch(by['docs/rules/prompt-templates.md'], /세션 멘트 · 3-P/);
  assert.ok(by['docs/design-system/templates/01-structure.md'].includes('## ' + input.screen.title));
  assert.ok(by['docs/design-system/templates/03-ux-patterns.md'].includes('## ' + input.pattern.title));
  assert.match(by['docs/design-system/presets/active-preset.md'], /\| accent \| #2563eb \| #60a5fa \|/);
});

test('고르지 않은 트랙은 빠지고, 막힌 트랙은 이유를 돌려주며 설정 파일은 늘 담는다', async () => {
  const t = await setup();
  const rulesOnly = t.kitFiles({ set: t.make(['claude']), selection: t.emptySelection(), themes: [], items: t.cat.items, catalogVersion: 1 });
  assert.deepEqual(rulesOnly.files.map((f) => f.path),
    ['CLAUDE.md', 'docs/rules/harness-base.md', 'docs/rules/workflow-packs.md', 'docs/rules/prompt-templates.md', 'builder-config.json']);
  assert.match(rulesOnly.files[3].body, /3-P/, '단계를 안 고르면 모든 단계 멘트');
  const designOnly = t.kitFiles({ set: t.make([], [], { tracks: ['B'] }), selection: t.pick([]), themes: [], items: t.cat.items, catalogVersion: 1 });
  assert.ok(designOnly.files.every((f) => f.path.startsWith('docs/design-system/') || f.path === 'builder-config.json'));
  assert.equal(designOnly.files.length, 6);
  assert.deepEqual(designOnly.blocked, []);
  const stopped = t.kitFiles({ set: t.make([], [], { tracks: ['A', 'B'] }), selection: t.emptySelection(), themes: [], items: t.cat.items, catalogVersion: 1 });
  assert.deepEqual(stopped.blocked.map((i) => i.code).sort(), ['MODEL_REQUIRED', 'THEME_REQUIRED']);
  assert.deepEqual(stopped.files.map((f) => f.path), ['builder-config.json']);
});

/** 가운데 목록을 따라가며 ZIP을 읽는다. 지역 헤더·CRC·이름 표시까지 대조한다 */
function unzip(bytes) {
  const b = Buffer.from(bytes);
  const end = b.length - 22;
  assert.equal(b.readUInt32LE(end), 0x06054b50);
  const count = b.readUInt16LE(end + 10);
  let at = b.readUInt32LE(end + 16);
  assert.equal(at + b.readUInt32LE(end + 12), end, '가운데 목록 크기와 위치');
  return Array.from({ length: count }, () => {
    assert.equal(b.readUInt32LE(at), 0x02014b50);
    assert.equal(b.readUInt16LE(at + 8), 0x0800, 'UTF-8 이름');
    assert.equal(b.readUInt16LE(at + 10), 0, '압축 없음');
    const crc = b.readUInt32LE(at + 16), size = b.readUInt32LE(at + 24), len = b.readUInt16LE(at + 28), local = b.readUInt32LE(at + 42);
    const name = b.toString('utf8', at + 46, at + 46 + len);
    assert.equal(b.readUInt32LE(local), 0x04034b50);
    assert.equal(b.toString('utf8', local + 30, local + 30 + len), name);
    const data = b.subarray(local + 30 + len, local + 30 + len + size);
    assert.equal(zlib.crc32(data), crc, name + ' CRC');
    at += 46 + len;
    return { name, body: data.toString('utf8') };
  });
}

test('ZIP은 루트 폴더 아래 같은 본문을 담고 같은 입력이면 같은 바이트다', async () => {
  const t = await setup();
  const input = await both(t);
  const { files } = t.kitFiles(input);
  const bytes = t.zipBytes(files);
  assert.deepEqual(unzip(bytes), files.map((f) => ({ name: 'my-ai-workspace-kit/' + f.path, body: f.body })));
  assert.deepEqual(t.zipBytes(t.kitFiles(structuredClone({ ...input, screen: undefined, pattern: undefined })).files), bytes);
});

test('사용자 이름·본문은 파일 경로가 되지 않는다', async () => {
  const t = await setup();
  const set = t.putCustom(t.make(['claude']), t.rule({ title: '../../etc/passwd', body: 'C:\\windows 경로 흉내' }));
  const mine = t.theme({ title: '..\\..\\x' });
  const items = t.withUserThemes(t.cat.items, [mine]);
  const kit = t.kitFiles({ set: { ...set, tracks: ['A', 'B'] }, selection: t.pick([], mine.id, items), themes: [mine], items, catalogVersion: 1 });
  for (const { name } of unzip(t.zipBytes(kit.files))) {
    assert.match(name, /^my-ai-workspace-kit\/(docs\/(rules|design-system(\/(presets|templates))?)\/)?[A-Za-z0-9_-]+\.(md|json)$/);
  }
});

test('내 규칙 순서만 바뀐 설정도 차이로 잡혀 복원되고, ID 할당은 규칙·테마를 함께 피한다', async () => {
  const t = await setup();
  const r1 = t.rule({ id: 'user-rule-1', title: '첫째' });
  const r2 = t.rule({ id: 'user-rule-2', title: '둘째' });
  const base = t.putCustom(t.putCustom(t.make(['claude']), r1), r2);
  const swapped = { ...base, custom: [r2, r1] };
  const text = t.configText(t.buildConfig(swapped, t.emptySelection(), t.cat.version));
  const out = t.readConfig(text, t.cat.items, t.cat.version, { set: base, sel: t.emptySelection() });
  assert.equal(out.ok, true, errors(out));
  assert.deepEqual(out.changes, [{ label: '내 규칙', text: '순서 바뀜' }]);
  assert.deepEqual(out.set.custom.map((x) => x.id), ['user-rule-2', 'user-rule-1']);

  assert.equal(t.nextUserId('user-rule-', ['user-rule-1', 'user-theme-1']), 'user-rule-2');
  assert.equal(t.nextUserId('user-rule-', ['user-theme-1', 'user-rule-1']), 'user-rule-2');
  assert.equal(t.nextUserId('user-rule-', [t.theme({ id: 'user-rule-1' }).id]), 'user-rule-2');
  assert.equal(t.copyTheme(t.get('minimal-saas'), [], ['user-theme-1']).id, 'user-theme-2');
});

test('DEF-066 가져온 큰 번호 id가 있어도 새 id는 겹치지 않고 규칙·테마가 덮이거나 버려지지 않는다', async () => {
  const t = await setup();
  for (const id of ['user-rule-9007199254740992', 'user-rule-999999999999999999999999', 'user-rule-' + '9'.repeat(54), 'user-rule-1000000000']) {
    const old = t.rule({ id, title: '기존' });
    const set = t.putCustom(t.make(['claude']), old);
    const next = t.nextUserId('user-rule-', set.custom.map((r) => r.id));
    const added = t.putCustom(set, t.rule({ id: next, title: '새 규칙' }));
    assert.deepEqual(added.custom.map((r) => r.title), ['기존', '새 규칙'], id);
  }
  assert.equal(t.nextUserId('user-rule-', ['user-rule-1000000000', 'user-rule-1000000001']), 'user-rule-1000000002', '세지 않는 번호와도 겹치지 않는다');
  const theme = t.theme({ id: 'user-theme-9007199254740992' });
  const copy = t.copyTheme(t.get('minimal-saas'), [theme]);
  assert.ok(copy.id !== theme.id && t.validUserTheme(copy));
});

test('DEF-067 가득 채운 설정도 2MiB 안에서 다시 읽히고, 넘는 설정은 가려낸다', async () => {
  const t = await setup();
  const packs = t.cat.items.filter((i) => i.kind === 'rule' && !i.locked);
  const themes = Array.from({ length: t.THEME_LIMIT }, (_, n) => t.theme({ id: 'user-theme-' + (n + 1), title: '😀'.repeat(60) }));
  // 본문 한도는 글자 수라 UTF-8 4바이트 글자로 채운 것이 가장 큰 정상 입력이다
  const filled = (body) => {
    let set = t.make(t.MODELS, packs.map((i) => i.id));
    set = { ...set, packs: set.packs.map((p) => ({ ...p, body })) };
    for (let n = 1; n <= t.CUSTOM_LIMIT; n++) set = t.putCustom(set, t.rule({ id: 'user-rule-' + n, title: '😀'.repeat(60), body, targets: t.MODELS }));
    return { set, text: t.configText(t.buildConfig(set, t.pick(t.cat.items.filter((i) => i.kind === 'screen').map((i) => i.id)), t.cat.version, themes)) };
  };
  const read = (x) => t.readConfig(x, t.cat.items, t.cat.version, { set: t.newRuleSet(), sel: t.emptySelection() });
  const most = filled('😀'.repeat(8000)), back = read(most.text);
  assert.equal(most.set.packs.length, packs.length);
  assert.ok(back.ok, Buffer.byteLength(most.text) + '바이트 ' + errors(back));
  assert.deepEqual([back.set.custom.length, back.themes.length, t.configTooBig(most.text)], [t.CUSTOM_LIMIT, t.THEME_LIMIT, false]);
  const over = filled('\ud800'.repeat(8000)).text; // 짝없는 대리 문자는 JSON에서 6바이트가 된다
  assert.deepEqual([read(over).ok, t.configTooBig(over)], [false, true]);
  const small = t.configText(t.buildConfig(t.make(['claude']), t.emptySelection(), t.cat.version));
  const full = small + ' '.repeat(t.CONFIG_MAX - Buffer.byteLength(small));
  assert.deepEqual([t.configTooBig(full), read(full).ok], [false, true]);
  assert.deepEqual([t.configTooBig(full + ' '), read(full + ' ').ok], [true, false]);
});

test('DEF-068 후보 순서만 바뀐 설정도 차이로 잡혀 복원된다(첫 화면이 기본 미리보기다)', async () => {
  const t = await setup();
  const set = t.make(['claude']);
  const screens = t.cat.items.filter((i) => i.kind === 'screen').slice(0, 2).map((i) => i.id);
  const now = t.pick(screens), saved = t.pick([...screens].reverse());
  const out = t.readConfig(t.configText(t.buildConfig(set, saved, t.cat.version)), t.cat.items, t.cat.version, { set, sel: now });
  assert.equal(out.ok, true, errors(out));
  assert.deepEqual(out.changes, [{ label: '디자인 후보', text: '순서 바뀜' }]);
  assert.deepEqual(out.sel.picks.map((r) => r.id), [...screens].reverse());
});
