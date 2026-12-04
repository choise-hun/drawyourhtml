// F6-2 명세 §7 A6·A7 패리티(Node 쪽). Kotlin AiContentApiTest·SceneV1Test가 같은 픽스처를 읽는다.
// - A6: 서버 AI 쓰기 검증을 통과하는 정상 픽스처 10종은 클라이언트 fromServerContent도 통과해야 한다(서버 통과 → 앱 거절 금지).
// - A7: scene.mjs toScene 결과(exportedAt·image 제외)를 test/fixtures/scene/expected.json에 고정한다.
//   scene.mjs를 바꿔 이 테스트가 실패하면 `UPDATE_SCENE=1 node --test test/ai-content-parity.test.js`로 기대값을 다시 만들고
//   Kotlin SceneV1Test로 서버 구현도 같은지 확인한다.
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

const FIX = path.join(__dirname, 'fixtures');
const HEX = { BG: 'b'.repeat(64), IMG: 'c'.repeat(64) };
const fill = (v) => JSON.parse(JSON.stringify(v).replaceAll('{{BG}}', HEX.BG).replaceAll('{{IMG}}', HEX.IMG));

test('A6 패리티: 서버 정상 픽스처 10종은 클라이언트 fromServerContent도 통과한다', async () => {
  const { fromServerContent } = await import(SRC + '/cloud/content.ts');
  const cases = JSON.parse(fs.readFileSync(path.join(FIX, 'frame-content', 'cases.json'), 'utf8'));
  assert.equal(cases.valid.length, 10);
  assert.equal(cases.invalid.length, 20);
  const read = async (ref) => {
    assert.match(ref, /^sha256:[0-9a-f]{64}$/);
    return 'data:image/png;base64,AAAA';
  };
  for (const c of cases.valid) {
    const rec = await fromServerContent(fill(c.content), read, new AbortController().signal);
    assert.equal(rec.nodes.length, c.content.nodes.length, c.name);
  }
});

test('A7 패리티: scene.mjs 결과가 공용 기대값과 같다', async () => {
  const { toScene } = await import(SRC + '/export/scene.mjs');
  const input = JSON.parse(fs.readFileSync(path.join(FIX, 'scene', 'input.json'), 'utf8'));
  const actual = input.cases.map((c) => {
    const { board, nodes, groups } = c.content;
    const scene = toScene(nodes, { ...board, groups, fileName: 'x.png', exportedAt: 'X', frame: c.frame ?? undefined });
    const { exportedAt, image, ...rest } = JSON.parse(JSON.stringify(scene));
    return { name: c.name, scene: rest };
  });
  const file = path.join(FIX, 'scene', 'expected.json');
  if (process.env.UPDATE_SCENE === '1') fs.writeFileSync(file, JSON.stringify({ cases: actual }, null, 1) + '\n');
  const expected = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(actual, expected.cases);
  // 기대값이 의미 있는 경우를 담는지(변경 판정이 실제로 일어남)
  const statuses = actual[0].scene.nodes.map((n) => n.change.status).sort();
  assert.deepEqual(statuses, ['added', 'added', 'modified', 'modified']);
  assert.equal(actual[0].scene.removed.length, 1);
  assert.equal(actual[1].scene.frame.kind, 'overlay');
});
