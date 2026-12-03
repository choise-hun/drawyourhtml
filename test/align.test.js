const test = require('node:test');
const assert = require('node:assert/strict');
const {
  alignBoxes,
  canAlign,
  ALIGN_MODES,
} = require('../frontend/src/canvas/align.mjs');

// 묶음 상자: left 10, right 200(=150+50), top 20, bottom 130(=100+30)
const boxes = [
  { id: 'a', x: 10, y: 20, w: 40, h: 20, rotation: 0 },
  { id: 'b', x: 80, y: 60, w: 60, h: 40, rotation: 0 },
  { id: 'c', x: 150, y: 100, w: 50, h: 30, rotation: 0 },
];
const pick = (list, key) => list.map((b) => b[key]);

test('정렬 6가지는 선택 묶음 상자 기준으로 한 축만 옮긴다', () => {
  const cases = {
    left: ['x', [10, 10, 10]],
    right: ['x', [160, 140, 150]],
    hcenter: ['x', [85, 75, 80]],
    top: ['y', [20, 20, 20]],
    bottom: ['y', [110, 90, 100]],
    vcenter: ['y', [65, 55, 60]],
  };
  for (const [mode, [key, expected]] of Object.entries(cases)) {
    const out = alignBoxes(boxes, mode);
    assert.deepEqual(pick(out, key), expected, mode);
    const other = key === 'x' ? 'y' : 'x';
    assert.deepEqual(pick(out, other), pick(boxes, other), mode + ' 다른 축');
    assert.deepEqual(pick(out, 'w'), pick(boxes, 'w'));
    assert.deepEqual(pick(out, 'id'), ['a', 'b', 'c'], '입력 순서 유지');
    assert.ok(out.every((b) => b.rotation === 0), '다른 필드 보존');
  }
});

test('분산은 양 끝을 두고 사이 간격을 같게, 입력 순서와 무관하게 위치 순으로', () => {
  // 가로: 폭 합 150, 범위 190 → 간격 20. a 10~50, b 70~130, c 150~200
  const shuffled = [boxes[2], boxes[0], boxes[1]];
  const h = alignBoxes(shuffled, 'hspace');
  assert.deepEqual(pick(h, 'id'), ['c', 'a', 'b']);
  assert.deepEqual(pick(h, 'x'), [150, 10, 70]);
  assert.deepEqual(pick(h, 'y'), [100, 20, 60]);
  // 세로: 높이 합 90, 범위 110 → 간격 10. a 20~40, b 50~90, c 100~130
  assert.deepEqual(pick(alignBoxes(boxes, 'vspace'), 'y'), [20, 50, 100]);
});

test('결과 좌표는 정수 반올림, 같은 결과를 다시 내면 값이 그대로다', () => {
  const odd = [
    { x: 0.4, y: 0, w: 10, h: 10 },
    { x: 33, y: 0, w: 10, h: 10 },
    { x: 100, y: 0, w: 11, h: 10 },
  ];
  // 범위 0.4~111, 폭 합 31 → 간격 39.8. 0.4→0, 50.2→50, 100(=111-11)
  const once = alignBoxes(odd, 'hspace');
  assert.deepEqual(pick(once, 'x'), [0, 50, 100]);
  assert.ok(once.every((b) => Number.isInteger(b.x)));
  assert.deepEqual(pick(alignBoxes(odd, 'hcenter'), 'x'), [51, 51, 50]);
  // 이미 왼쪽 정렬된 상자는 같은 좌표를 돌려준다(편집기는 바뀐 값이 없으면 기록하지 않음).
  const left = alignBoxes(boxes, 'left');
  assert.deepEqual(alignBoxes(left, 'left'), left);
});

test('정렬은 2개, 분산은 3개부터. 모자라면 입력을 그대로 돌려준다', () => {
  assert.equal(ALIGN_MODES.length, 8);
  const one = [boxes[0]],
    two = boxes.slice(0, 2);
  for (const mode of ALIGN_MODES) {
    assert.equal(canAlign(mode, 1), false);
    assert.equal(alignBoxes(one, mode), one);
  }
  assert.equal(canAlign('left', 2), true);
  assert.equal(canAlign('hspace', 2), false);
  assert.equal(alignBoxes(two, 'vspace'), two);
  assert.equal(canAlign('vspace', 3), true);
});
