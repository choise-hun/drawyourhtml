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
    return url.startsWith(SRC) && url.endsWith('.ts')
      ? { ...out, format: 'module-typescript' }
      : out;
  },
});

const load = () => import(SRC + '/cloud/content.ts');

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
