const test = require('node:test');
const assert = require('node:assert/strict');
const { toScene, pixelRatio } = require('../frontend/src/export/scene.mjs');
const original = {
  id: 'n1',
  kind: 'button',
  name: 'button · 담기',
  origin: 'imported',
  source: {
    tag: 'button',
    selector: 'button.primary',
    text: '담기',
    bbox: { x: 1, y: 2, w: 30, h: 24 },
  },
  bbox: { x: 1, y: 2, w: 30, h: 24, rotation: 0 },
  style: { opacity: 1 },
  text: { content: '담기' },
};
const meta = {
  original: [original],
  artboard: { width: 390, height: 300 },
  source: { fileName: 'sample.html' },
  exportedAt: '2026-12-03T00:00:00Z',
  fileName: 'sample.png',
  warnings: ['script'],
};
test('scene/v1 필드·원본·추가·삭제·원래 값', () => {
  const current = {
    ...original,
    bbox: { ...original.bbox, x: 2, y: 2.5 },
    style: { opacity: 0.8 },
  };
  const scene = toScene([current], meta);
  assert.equal(scene.schema, 'drawyourhtml.scene/v1');
  assert.equal(
    scene.coordinateSystem,
    'css-px, origin=artboard top-left, png-px = value * image.pixelRatio'
  );
  assert.deepEqual(scene.nodes[0].change, {
    status: 'modified',
    fields: ['bbox.x', 'style.opacity'],
    before: { bbox: { x: 1 }, style: { opacity: 1 } },
  });
  assert.equal(scene.nodes[0].children.length, 2);
  assert.deepEqual(scene.source, meta.source);
  const mask = {
    ...original,
    id: 'm',
    kind: 'mask',
    origin: 'drawn',
    source: null,
    text: null,
  };
  const edited = toScene([mask], meta);
  assert.deepEqual(edited.removed, [
    { id: 'n1', kind: 'button', source: original.source },
  ]);
  assert.deepEqual(edited.nodes[0].change, { status: 'added' });
  assert.equal(toScene([original], meta).nodes[0].change.status, 'unchanged');
  assert.deepEqual(scene.image, { fileName: 'sample.png', pixelRatio: 2 });
});
test('삭제·추가로 밀린 z는 다른 객체의 변경이 아니고, 상대 순서가 바뀔 때만 z 변경이다', () => {
  const nodes = ['n1', 'n2', 'n3'].map((id) => ({
    ...original,
    id,
    source: { ...original.source },
  }));
  const base = { ...meta, original: nodes };
  const mask = { ...nodes[0], id: 'm', kind: 'mask', origin: 'drawn', source: null };
  // n1 삭제 + 마스킹을 맨 뒤로: 남은 n2·n3의 상대 순서는 그대로
  const edited = toScene([mask, nodes[1], nodes[2]], base);
  assert.deepEqual(
    edited.nodes.map((n) => [n.id, n.z, n.change.status]),
    [
      ['m', 0, 'added'],
      ['n2', 1, 'unchanged'],
      ['n3', 2, 'unchanged'],
    ]
  );
  assert.deepEqual(edited.removed.map((n) => n.id), ['n1']);
  // n1 삭제만: n2·n3의 z가 하나씩 당겨져도 변경이 아니다
  assert.deepEqual(
    toScene([nodes[1], nodes[2]], base).nodes.map((n) => [n.z, n.change.status]),
    [
      [0, 'unchanged'],
      [1, 'unchanged'],
    ]
  );
  // n3를 n2 뒤로: 둘 다 상대 순서가 바뀜, before.z는 가져온 직후 z
  const swapped = toScene([nodes[0], nodes[2], nodes[1]], base);
  assert.deepEqual(swapped.nodes[1].change, {
    status: 'modified',
    fields: ['z'],
    before: { z: 2 },
  });
  assert.deepEqual(swapped.nodes[2].change, {
    status: 'modified',
    fields: ['z'],
    before: { z: 1 },
  });
  assert.equal(swapped.nodes[0].change.status, 'unchanged');
});
test('긴 변에 따라 실제 PNG 배율을 자동 하향한다', () => {
  assert.equal(pixelRatio(1440, 5230), 2);
  assert.equal(pixelRatio(20000, 300), 16384 / 20000);
  assert.equal(
    toScene([], { ...meta, artboard: { width: 390, height: 20000 } }).image
      .pixelRatio,
    16384 / 20000
  );
});
