// F3-3 글래스 재질(FR-GLS-01): 프리셋·값 변환·요청 키 순수 함수, scene/v1 style.glass 내보내기·변경 판정
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  GLASS_KINDS,
  GLASS_PRESETS,
  blurBackdrop,
  glassFor,
  glassKey,
  presetOf,
  rgba,
  withoutGlass,
} = require('../frontend/src/canvas/glass.mjs');
const { toScene } = require('../frontend/src/export/scene.mjs');

const style = {
  fill: '#e6e6e4',
  stroke: null,
  strokeWidth: 0,
  radius: 12,
  opacity: 1,
  shadow: null,
};
const box = {
  id: 'n1',
  kind: 'box',
  name: 'box',
  origin: 'imported',
  source: { tag: 'div', selector: 'div', text: null, bbox: { x: 10, y: 20, w: 160, h: 100 } },
  bbox: { x: 10, y: 20, w: 160, h: 100, rotation: 0 },
  style,
  text: null,
};
const meta = {
  original: [box],
  artboard: { width: 390, height: 300 },
  source: { fileName: 'glass.html' },
  exportedAt: '2026-12-03T00:00:00Z',
  fileName: 'glass.png',
  warnings: [],
};

test('프리셋 3·대상 kind는 시안 정할 것 4 #spec 값 그대로', () => {
  assert.deepEqual(
    GLASS_PRESETS.map((p) => [p.name, p.blur, p.tint, p.light]),
    [
      ['밝게', 12, 30, 45],
      ['맑게', 20, 15, 25],
      ['뿌옇게', 28, 55, 60],
    ]
  );
  assert.deepEqual(GLASS_KINDS, ['box', 'group', 'button', 'input', 'mask']);
});

test('글래스로 바꾸면 밝게 + 지금 채움색(대문자), 채움색이 #RRGGBB가 아니면 흰색, 프리셋을 바꿔도 유리 색 유지', () => {
  const g = glassFor(style);
  assert.deepEqual(g, { blur: 12, tint: '#E6E6E4', tintOpacity: 0.3, highlight: 0.45 });
  assert.equal(presetOf(g), '밝게');
  assert.equal(glassFor({ ...style, fill: null }).tint, '#FFFFFF');
  assert.equal(glassFor({ ...style, fill: 'rgba(1,2,3,0.5)' }).tint, '#FFFFFF');
  const tinted = { ...style, glass: { ...g, tint: '#112233' } };
  assert.deepEqual(glassFor(tinted, GLASS_PRESETS[2]), {
    blur: 28,
    tint: '#112233',
    tintOpacity: 0.55,
    highlight: 0.6,
  });
  assert.equal(presetOf({ ...g, tintOpacity: 0.31 }), null);
  // 일반으로 되돌리면 키 자체가 없다
  const back = withoutGlass({ ...style, glass: g });
  assert.equal('glass' in back, false);
  assert.deepEqual(back, style);
});

test('요청 키: 위치·크기·곡률·흐림이 바뀌면 달라지고, 채움·빛·유리 색은 키에 없다', () => {
  const g = glassFor(style);
  const n = { ...box, style: { ...style, glass: g } };
  assert.equal(glassKey(box), null);
  const k = glassKey(n);
  assert.equal(glassKey({ ...n, style: { ...n.style, glass: { ...g, tintOpacity: 0.9, highlight: 0, tint: '#000000' } } }), k);
  for (const changed of [
    { ...n, bbox: { ...n.bbox, x: 11 } },
    { ...n, bbox: { ...n.bbox, h: 101 } },
    { ...n, style: { ...n.style, radius: 0 } },
    { ...n, style: { ...n.style, glass: { ...g, blur: 13 } } },
  ])
    assert.notEqual(glassKey(changed), k);
  assert.equal(rgba('#FB5102', 0.3), 'rgba(251,81,2,0.3)');
  assert.equal(rgba('bad', 1), 'rgba(255,255,255,1)');
});

test('scene/v1 style.glass: 값 그대로 기록, 원본에 없던 키는 before null, 글래스 없는 원본은 키 없이 unchanged', () => {
  const glass = { blur: 20, tint: '#E6E6E4', tintOpacity: 0.15, highlight: 0.25 };
  const scene = toScene([{ ...box, style: { ...style, glass } }], meta);
  const n = scene.nodes[0];
  assert.deepEqual(n.style.glass, glass);
  assert.equal(n.kind, 'box'); // 글래스는 kind가 아니라 style.glass
  assert.deepEqual(n.change, {
    status: 'modified',
    fields: ['style.glass'],
    before: { style: { glass: null } },
  });
  // JSON으로 옮겨도 before.style.glass가 사라지지 않는다
  assert.deepEqual(JSON.parse(JSON.stringify(n.change)).before, { style: { glass: null } });

  const plain = toScene([box], meta).nodes[0];
  assert.equal('glass' in plain.style, false);
  assert.equal(JSON.stringify(plain).includes('glass'), false);
  assert.deepEqual(plain.change, { status: 'unchanged', fields: [], before: {} });
  // 글래스를 켰다가 일반으로 되돌린 상태 = 원본과 같다
  const back = toScene([{ ...box, style: withoutGlass({ ...style, glass }) }], meta).nodes[0];
  assert.equal(back.change.status, 'unchanged');
});

test('원본에 있던 선택 필드가 사라져도 변경으로 잡는다(파츠·저장본에서 온 글래스 원본)', () => {
  const glass = { blur: 12, tint: '#FFFFFF', tintOpacity: 0.3, highlight: 0.45 };
  const original = { ...box, style: { ...style, glass } };
  const scene = toScene([box], { ...meta, original: [original] });
  assert.deepEqual(scene.nodes[0].change, {
    status: 'modified',
    fields: ['style.glass'],
    before: { style: { glass } },
  });
  // 흐림만 바꾸면 그 하위 필드만
  const blur = toScene([{ ...original, style: { ...style, glass: { ...glass, blur: 30 } } }], {
    ...meta,
    original: [original],
  });
  assert.deepEqual(blur.nodes[0].change, {
    status: 'modified',
    fields: ['style.glass.blur'],
    before: { style: { glass: { blur: 12 } } },
  });
});

test('blurBackdrop: 가로·세로 배경 비율이 다를 때 각각 rx·ry로 샘플링한다', async () => {
  const prevDoc = globalThis.document;
  const calls = [];
  globalThis.document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({
        filter: 'none',
        drawImage: (...args) => calls.push(args),
        beginPath() {},
        roundRect() {},
        clip() {},
      }),
    }),
  };
  try {
    // 390×100,000 아트보드가 63×16,384 배경으로 축소된 경우(가로·세로 비율 불일치)
    const board = {
      artboard: { width: 390, height: 100_000 },
      background: { width: 63, height: 16_384 },
    };
    const node = {
      ...box,
      bbox: { x: 20, y: 90_000, w: 100, h: 50, rotation: 0 },
      style: { ...style, glass: { blur: 10, tint: '#FFFFFF', tintOpacity: 0.3, highlight: 0.45 } },
    };
    await blurBackdrop(board, node);
    const [, sx, sy, sw, sh] = calls[0];
    const rx = 63 / 390;
    const ry = 16_384 / 100_000;
    assert.ok(Math.abs(sx - (20 - 20) * rx) < 1e-9);
    assert.ok(Math.abs(sy - (90_000 - 20) * ry) < 1e-6);
    assert.ok(Math.abs(sw - 140 * rx) < 1e-9);
    assert.ok(Math.abs(sh - 90 * ry) < 1e-9);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('blurBackdrop: 2D 컨텍스트에 filter 속성이 없으면 대입 전에 실패한다', async () => {
  const prevDoc = globalThis.document;
  const ctxNoFilter = {
    drawImage() {},
    beginPath() {},
    roundRect() {},
    clip() {},
  };
  globalThis.document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ctxNoFilter,
    }),
  };
  try {
    const board = { artboard: { width: 390, height: 300 }, background: { width: 390, height: 300 } };
    const node = { ...box, style: { ...style, glass: { blur: 12, tint: '#FFFFFF', tintOpacity: 0.3, highlight: 0.45 } } };
    await assert.rejects(blurBackdrop(board, node), /흐림 필터를 쓸 수 없어요/);
    assert.equal('filter' in ctxNoFilter, false);
  } finally {
    globalThis.document = prevDoc;
  }
});
