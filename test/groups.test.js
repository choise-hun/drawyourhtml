// F3-2: 한 단계 그룹 순수 함수(FR-GRP-01·02) + scene/v1 groupId·groups
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  groupNodes,
  ungroupNodes,
  tidy,
  expandSelection,
  regroupIds,
  nextGroupName,
  layerRows,
} = require('../frontend/src/canvas/groups.mjs');
const { toScene } = require('../frontend/src/export/scene.mjs');

const leaf = (id, extra = {}) => ({ id, ...extra });
const ids = (list) => list.map((n) => n.id);

test('묶으면 맨 위 구성원 자리로 z를 모으고, 구성원끼리 순서는 유지한다', () => {
  const nodes = ['a', 'b', 'c', 'd', 'e'].map((id) => leaf(id));
  const out = groupNodes(nodes, ['b', 'd'], 'g1');
  assert.deepEqual(ids(out), ['a', 'c', 'b', 'd', 'e']);
  assert.deepEqual(
    out.map((n) => n.groupId ?? null),
    [null, null, 'g1', 'g1', null]
  );
  // 고르지 않은 리프는 같은 객체(실행 취소·렌더 캐시 참조 비교)
  assert.equal(out[0], nodes[0]);
  assert.equal(out[4], nodes[4]);
  // 입력은 그대로
  assert.equal(nodes[1].groupId, undefined);
});

test('이미 그룹인 요소를 섞어 묶으면 하나의 새 그룹으로 합치고, 남은 1개짜리 그룹은 사라진다', () => {
  const nodes = [
    leaf('a', { groupId: 'old' }),
    leaf('b', { groupId: 'old' }),
    leaf('c', { groupId: 'old2' }),
    leaf('d', { groupId: 'old2' }),
    leaf('e'),
  ];
  // old 전체 + old2 중 c 하나 + e
  const out = groupNodes(nodes, ['a', 'b', 'c', 'e'], 'g');
  assert.deepEqual(ids(out), ['d', 'a', 'b', 'c', 'e']);
  assert.deepEqual(
    out.map((n) => n.groupId ?? null),
    [null, 'g', 'g', 'g', 'g']
  );
  assert.equal('groupId' in out[0], false, 'd는 1개만 남아 그룹 키 자체가 없다');
});

test('같은 결과·2개 미만은 입력을 그대로 돌려준다(기록 안 함)', () => {
  const nodes = [leaf('a', { groupId: 'g' }), leaf('b', { groupId: 'g' }), leaf('c')];
  assert.equal(groupNodes(nodes, ['a', 'b'], 'new'), nodes);
  assert.equal(groupNodes(nodes, ['c'], 'new'), nodes);
  assert.equal(ungroupNodes(nodes, ['c']), nodes);
  assert.equal(tidy(nodes), nodes);
});

test('풀기는 고른 요소가 속한 그룹 전체를 풀고 groupId 키를 지운다', () => {
  const nodes = [
    leaf('a', { groupId: 'g' }),
    leaf('b', { groupId: 'g' }),
    leaf('c', { groupId: 'h' }),
    leaf('d', { groupId: 'h' }),
  ];
  const out = ungroupNodes(nodes, ['a']);
  assert.equal('groupId' in out[0], false);
  assert.equal('groupId' in out[1], false);
  assert.equal(out[2], nodes[2]);
  assert.equal(out[3], nodes[3]);
});

test('선택 넓히기·그룹 id 새로 매기기·이름 번호', () => {
  const nodes = [
    leaf('a', { groupId: 'g' }),
    leaf('b'),
    leaf('c', { groupId: 'g' }),
    leaf('d', { groupId: 'h' }),
    leaf('e', { groupId: 'h' }),
  ];
  assert.deepEqual(expandSelection(nodes, ['c', 'b']), ['a', 'b', 'c']);
  let n = 0;
  const moved = regroupIds(nodes, () => 'new' + ++n);
  assert.deepEqual(
    moved.map((x) => x.groupId ?? null),
    ['new1', null, 'new1', 'new2', 'new2']
  );
  assert.equal(moved[1], nodes[1]);
  assert.equal(nextGroupName([]), '그룹 1');
  assert.equal(nextGroupName(['그룹 1', '그룹 7', '내 그룹 9', '그룹 x']), '그룹 8');
});

test('레이어 행: 그룹은 맨 위 구성원 자리에 한 행, 자식은 위 → 아래', () => {
  const nodes = [
    leaf('a', { groupId: 'g' }),
    leaf('b'),
    leaf('c', { groupId: 'g' }),
    leaf('d'),
  ];
  const rows = layerRows(nodes);
  assert.deepEqual(
    rows.map((r) => (r.type === 'leaf' ? r.node.id : r.id + ':' + ids(r.children))),
    ['d', 'g:c,a', 'b']
  );
});

test('scene/v1: 노드별 groupId(없으면 null)와 최상위 groups(이름·감싸는 상자)', () => {
  const box = (x, y, w, h) => ({ x, y, w, h, rotation: 0 });
  const base = { kind: 'box', name: 'box', origin: 'imported', source: null, style: {}, text: null };
  const original = [
    { ...base, id: 'a', bbox: box(10, 20, 30, 40) },
    { ...base, id: 'b', bbox: box(50, 5, 10, 10) },
    { ...base, id: 'c', bbox: box(0, 0, 5, 5) },
  ];
  const meta = {
    original,
    artboard: { width: 390, height: 300 },
    source: {},
    exportedAt: 'now',
    fileName: 'x.png',
    warnings: [],
    groups: [{ id: 'g', name: '그룹 3' }],
  };
  const grouped = [original[2], { ...original[0], groupId: 'g' }, { ...original[1], groupId: 'g' }];
  const scene = toScene(grouped, meta);
  assert.deepEqual(scene.groups, [
    { id: 'g', name: '그룹 3', bbox: { x: 10, y: 5, w: 50, h: 55 } },
  ]);
  assert.deepEqual(
    scene.nodes.map((n) => n.groupId),
    [null, 'g', 'g']
  );
  // 묶기만 해서는 bbox·style 변경이 아니다(z는 상대 순서가 바뀌었을 때만)
  assert.equal(scene.nodes[1].change.status, 'modified');
  assert.deepEqual(scene.nodes[1].change.fields, ['z']);
  const plain = toScene(original, { ...meta, groups: undefined });
  assert.deepEqual(plain.groups, []);
  assert.equal(plain.nodes[0].groupId, null);
  assert.equal(plain.nodes[0].change.status, 'unchanged');
});
