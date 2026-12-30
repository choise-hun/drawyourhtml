// F5-3 U1: toServerContent·collectDataUrls 단위 테스트(명세 §7).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { registerHooks } = require('node:module');
const { pathToFileURL } = require('node:url');

const SRC = pathToFileURL(path.join(__dirname, '..', 'frontend', 'src')).href;
registerHooks({
  resolve(spec, ctx, next) {
    try {
      return next(spec, ctx);
    } catch (err) {
      if (/^\.\.?\//.test(spec) && !/\.[cm]?[jt]sx?$/.test(spec))
        return next(spec + '.ts', ctx);
      throw err;
    }
  },
  load(url, ctx, next) {
    const out = next(url, ctx);
    const pathname = new URL(url).pathname;
    if (!url.startsWith(SRC) || !pathname.endsWith('.ts')) return out;
    if (pathname.endsWith('/cloud/api.ts')) {
      const src = Buffer.isBuffer(out.source) ? out.source.toString('utf8') : String(out.source);
      return {
        ...out,
        format: 'module-typescript',
        source: src
          .replace(
            /constructor\(\s*readonly status: number,\s*readonly code: string,\s*message: string,\s*readonly detail: unknown\s*\)\s*\{/,
            'status: number; code: string; detail: unknown;\n  constructor(status: number, code: string, message: string, detail: unknown) {'
          )
          .replace("this.name = 'CloudError';", "this.name = 'CloudError'; this.status = status; this.code = code; this.detail = detail;"),
      };
    }
    return { ...out, format: 'module-typescript' };
  },
});

const load = () => import(SRC + '/cloud/content.ts');
const loadAssets = () => import(SRC + '/cloud/assets.ts');
const { createHash } = require('node:crypto');

const BG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg==';
const IMG1 = 'data:image/png;base64,AAAA';
const ICON1 = 'data:image/svg+xml;utf8,%3Csvg%3E%3C/svg%3E';
const ICON2 = 'data:image/png;base64,BBBB';

const fakeRef = (url) => {
  // 테스트용 결정적 sha256 형식 참조
  const tag = Buffer.from(url).toString('hex').padEnd(64, '0').slice(0, 64);
  return 'sha256:' + tag;
};

test('U1: collectDataUrls는 중복을 제거하고 등장 순서대로 dataURL을 모은다', async () => {
  const { collectDataUrls } = await load();
  const rec = {
    board: {
      backgroundDataUrl: BG,
      artboard: { width: 390, height: 844 },
      original: [
        { id: 'o1', kind: 'image', imageDataUrl: IMG1, icons: [{ dataUrl: ICON1, bbox: { x: 0, y: 0, w: 10, h: 10 } }] },
      ],
    },
    nodes: [
      { id: 'n1', kind: 'image', imageDataUrl: IMG1, icons: [{ dataUrl: ICON2, bbox: { x: 1, y: 1, w: 8, h: 8 } }] },
      { id: 'n2', kind: 'text', icons: [{ dataUrl: ICON1, bbox: { x: 2, y: 2, w: 8, h: 8 } }] },
    ],
  };
  assert.deepEqual(collectDataUrls(rec), [BG, IMG1, ICON1, ICON2]);
});

test('U1: toServerContent는 dataURL 키만 sha256 참조로 바꾸고 나머지 키와 순서를 유지한다', async () => {
  const { toServerContent } = await load();
  const rec = {
    board: {
      artboard: { width: 390, height: 844 },
      backgroundDataUrl: BG,
      original: [
        {
          id: 'o1',
          kind: 'image',
          bbox: { x: 10, y: 20, w: 50, h: 50 },
          imageDataUrl: IMG1,
          icons: [{ dataUrl: ICON1, bbox: { x: 1, y: 2, w: 3, h: 4 } }],
        },
      ],
    },
    nodes: [
      {
        id: 'n1',
        kind: 'button',
        bbox: { x: 30, y: 40, w: 100, h: 40 },
        imageDataUrl: IMG1,
        icons: [{ bbox: { x: 5, y: 6, w: 12, h: 12 }, dataUrl: ICON2 }],
        text: '담기',
      },
    ],
    groups: [{ id: 'g1', name: '그룹 1' }],
  };

  const out = toServerContent(rec, fakeRef);
  const json = JSON.stringify(out);
  assert.doesNotMatch(json, /data:/);
  assert.doesNotMatch(json, /"(backgroundDataUrl|imageDataUrl|dataUrl)"/);

  // 참조 형식 검증
  assert.match(out.board.backgroundAsset, /^sha256:[0-9a-f]{64}$/);
  assert.match(out.board.original[0].imageAsset, /^sha256:[0-9a-f]{64}$/);
  assert.match(out.board.original[0].icons[0].asset, /^sha256:[0-9a-f]{64}$/);
  assert.match(out.nodes[0].imageAsset, /^sha256:[0-9a-f]{64}$/);
  assert.match(out.nodes[0].icons[0].asset, /^sha256:[0-9a-f]{64}$/);

  // 키 순서 및 나머지 필드 동일성 검증
  assert.deepEqual(Object.keys(out), ['board', 'nodes', 'groups']);
  assert.deepEqual(Object.keys(out.board), ['artboard', 'backgroundAsset', 'original']);
  assert.deepEqual(Object.keys(out.board.original[0]), ['id', 'kind', 'bbox', 'imageAsset', 'icons']);
  assert.deepEqual(Object.keys(out.nodes[0]), ['id', 'kind', 'bbox', 'imageAsset', 'icons', 'text']);
  assert.deepEqual(Object.keys(out.nodes[0].icons[0]), ['bbox', 'asset']);
  assert.equal(out.nodes[0].text, '담기');
  assert.deepEqual(out.groups, rec.groups);
});

test('U1: board가 null이면 nodes는 빈 배열로 반환한다', async () => {
  const { toServerContent, collectDataUrls } = await load();
  const rec = {
    board: null,
    nodes: [{ id: 'n1', kind: 'text', imageDataUrl: IMG1 }],
    groups: [{ id: 'g1', name: '그룹 1' }],
  };
  assert.deepEqual(collectDataUrls(rec), []);
  assert.deepEqual(toServerContent(rec, fakeRef), {
    board: null,
    nodes: [],
    groups: [{ id: 'g1', name: '그룹 1' }],
  });
});

// ── F5-4 U5: fromServerContent·checkDocument·readAsset 수신 보안 검증
const VALID_REF = 'sha256:' + 'a'.repeat(64);
const VALID_REF_2 = 'sha256:' + 'b'.repeat(64);

function validServerContent() {
  return {
    board: {
      source: { fileName: 'a.html', viewportWidth: 390, pageHeight: 844 },
      artboard: { width: 390, height: 844 },
      backgroundAsset: VALID_REF,
      warnings: [],
      original: [],
    },
    nodes: [
      {
        id: 'n1',
        kind: 'image',
        name: '사진',
        origin: 'imported',
        bbox: { x: 0, y: 0, w: 40, h: 40, rotation: 0 },
        style: {},
        text: null,
        imageAsset: VALID_REF_2,
        icons: [{ asset: VALID_REF, bbox: { x: 0, y: 0, w: 10, h: 10 } }],
      },
    ],
    groups: [{ id: 'g1', name: '그룹' }],
  };
}

test('U5: fromServerContent는 정상 sha256 참조만 읽고 dataURL 키·외부 URL·잘못된 해시는 거부한다', async () => {
  const { fromServerContent, ContentError } = await load();
  const requested = [];
  const ac = new AbortController();
  const ok = await fromServerContent(
    validServerContent(),
    async (ref) => {
      requested.push(ref);
      return ref === VALID_REF ? ICON1 : IMG1;
    },
    ac.signal
  );
  assert.deepEqual(requested, [VALID_REF, VALID_REF_2]);
  assert.equal(ok.board.backgroundDataUrl, ICON1);
  assert.equal(ok.nodes[0].imageDataUrl, IMG1);
  assert.equal(ok.nodes[0].icons[0].dataUrl, ICON1);

  // 실패 입력 4종: dataURL 키, 외부 URL, 잘못된 해시, board:null + 비어있지 않은 nodes
  const badCases = [
    (() => {
      const c = validServerContent();
      c.board.backgroundDataUrl = BG;
      return c;
    })(),
    (() => {
      const c = validServerContent();
      c.nodes[0].imageDataUrl = IMG1;
      return c;
    })(),
    (() => {
      const c = validServerContent();
      c.board.backgroundAsset = 'https://evil.example/a.png';
      return c;
    })(),
    (() => {
      const c = validServerContent();
      c.nodes[0].imageAsset = 'sha256:short';
      return c;
    })(),
    { board: null, nodes: validServerContent().nodes, groups: [] },
  ];

  for (const bad of badCases) {
    let calls = 0;
    await assert.rejects(
      fromServerContent(
        bad,
        async () => {
          calls++;
          return IMG1;
        },
        ac.signal
      ),
      (err) => err instanceof ContentError
    );
    // 참조 자체가 잘못된 경우 assetOf가 호출되면 안 된다
    if (bad.board?.backgroundAsset !== VALID_REF) assert.equal(calls, 0);
  }
});

test('U5: checkDocument는 순환 overlay·잘못된 action 대상을 거부하고 정상 spec을 통과시킨다', async () => {
  const { checkDocument, ContentError } = await load();
  const did = '11111111-1111-4111-8111-111111111111';
  const now = '2026-12-04T00:00:00Z';
  const baseDoc = () => ({
    documentId: did,
    kind: 'spec',
    specVersion: 1,
    updatedAt: now,
    variants: [{ id: 'A', label: 'A안', recommended: true, stateIds: ['default', 'ov1', 'ov2'], stateLabels: ['기본', '창1', '창2'] }],
    frames: [
      { variantId: 'A', stateId: 'default', label: '기본', kind: 'screen', baseStateId: null, actions: [{ leafId: 'b1', goto: 'ov1', toast: null }], revision: 1, updatedAt: now, updatedBy: null, source: 'user' },
      { variantId: 'A', stateId: 'ov1', label: '창1', kind: 'overlay', baseStateId: 'default', actions: [], revision: 1, updatedAt: now, updatedBy: null, source: 'user' },
      { variantId: 'A', stateId: 'ov2', label: '창2', kind: 'overlay', baseStateId: 'ov1', actions: [], revision: 1, updatedAt: now, updatedBy: null, source: 'user' },
    ],
  });

  assert.doesNotThrow(() => checkDocument(baseDoc()));

  // 순환 overlay (ov1 -> ov2 -> ov1)
  const cyclic = baseDoc();
  cyclic.frames[1].baseStateId = 'ov2';
  assert.throws(() => checkDocument(cyclic), ContentError);

  // 존재하지 않는 action goto 대상
  const badGoto = baseDoc();
  badGoto.frames[0].actions[0].goto = 'missing';
  assert.throws(() => checkDocument(badGoto), ContentError);
});

test('U5: readAsset은 정상 WebP/PNG/SVG를 복원하고 잘못된 MIME·초과 크기·해시 불일치·디코딩 실패를 거부한다', async () => {
  const { readAsset, ASSET_LIMIT } = await loadAssets();
  const bytes = Uint8Array.from([1, 2, 3, 4]);
  const hex = createHash('sha256').update(bytes).digest('hex');

  for (const mime of ['image/webp', 'image/png', 'image/svg+xml']) {
    const dataUrl = await readAsset(new Blob([bytes], { type: mime }), hex, {
      toUrl: async (b) => `data:${b.type};base64,AQIDBA==`,
      decode: async () => {},
    });
    assert.ok(dataUrl.startsWith('data:' + mime));
  }

  await assert.rejects(readAsset(new Blob([bytes], { type: 'text/html' }), hex), /지원하지 않는 이미지/);
  await assert.rejects(
    readAsset(new Blob([new Uint8Array(ASSET_LIMIT + 1)], { type: 'image/png' }), hex),
    /너무 커요/
  );
  await assert.rejects(readAsset(new Blob([bytes], { type: 'image/png' }), '0'.repeat(64)), /주소와 달라요/);
  await assert.rejects(
    readAsset(new Blob([bytes], { type: 'image/png' }), hex, {
      toUrl: async () => 'data:image/png;base64,AQIDBA==',
      decode: async () => {
        throw new Error('broken');
      },
    }),
    /해석하지 못했어요/
  );
});

test('EDIT-2 V5 그리기 왕복 및 잘못된 점 거부', async () => {
  const { fromServerContent, toServerContent } = await load();
  const data = structuredClone(require('../backend/src/test/resources/edit-drawing.json'));
  const read = () => fromServerContent(data, async () => BG, new AbortController().signal);
  assert.deepEqual(toServerContent(await read(), () => data.board.backgroundAsset), data);
  const local = await read();
  assert.throws(() => toServerContent(local, () => data.board.backgroundAsset, false), /drawingVersion/);
  assert.equal(toServerContent({...local,nodes:[]}, () => data.board.backgroundAsset, true).drawingVersion, 1);
  data.drawingVersion = 2;
  await assert.rejects(read(), /drawingVersion/);
  delete data.drawingVersion;
  await assert.rejects(read(), /drawingVersion/);
  data.drawingVersion = 1;
  data.nodes[0].drawing.points = [[2, 0]];
  await assert.rejects(read(), /drawing/);
});

// Kotlin `EditAnnotationTest`와 같은 예제·같은 위반 목록을 쓴다.
const annotationCases = require('../backend/src/test/resources/edit-annotation-cases.json');
/** `path`(점 표기) 자리에 값을 넣은 사본. `value`가 없으면 키를 지운다 */
function patched(data, { path, value }) {
  const out = structuredClone(data);
  const keys = path.split('.');
  const last = keys.pop();
  const at = keys.reduce((o, k) => o[k], out);
  if (value === undefined) delete at[last];
  else at[last] = value;
  return out;
}

test('EDIT-3 V5 AI 표시 왕복·지원 여부·명시적 삭제', async () => {
  const { fromServerContent, toServerContent } = await load();
  const data = structuredClone(require('../backend/src/test/resources/edit-annotations.json'));
  const read = (content) => fromServerContent(content, async () => BG, new AbortController().signal);
  const ref = () => data.board.backgroundAsset;
  const local = await read(data);
  assert.deepEqual(local.annotations, data.annotations, '글 원문은 평문 그대로 둔다');
  assert.deepEqual(toServerContent(local, ref, true, true), data);
  // 지원하지 않는 서버에는 조용히 빼지 않고 막는다
  assert.throws(() => toServerContent(local, ref, true, false), /content\.annotations/);
  // 지원 서버로 보내는 저장은 표시가 없어도 빈 배열로 삭제를 구분한다
  const { annotations, ...plain } = local;
  assert.deepEqual(toServerContent(plain, ref, true, true).annotations, []);
  // 옛 문서에는 키를 만들지 않는다
  const old = structuredClone(data);
  delete old.annotations;
  assert.equal('annotations' in (await read(old)), false);
  assert.equal('annotations' in toServerContent(await read(old), ref, true, false), false);
});

test('EDIT-3 V5 잘못된 AI 표시는 경로와 함께 거부한다', async () => {
  const { fromServerContent } = await load();
  const data = require('../backend/src/test/resources/edit-annotations.json');
  for (const c of annotationCases) {
    await assert.rejects(
      fromServerContent(patched(data, c), async () => BG, new AbortController().signal),
      (err) => err.path?.startsWith('content.annotations'),
      c.name
    );
  }
});
