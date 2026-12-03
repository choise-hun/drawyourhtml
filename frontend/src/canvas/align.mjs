/**
 * 정렬 6·분산 2 (FR-ALN-01). 순수 함수 — 캔버스·상태를 모른다.
 * 기준은 선택 묶음 상자(모든 상자를 감싸는 사각형), 바뀌는 축의 결과 좌표는 정수 반올림.
 * 입력·출력 상자는 `{ x, y, w, h }`(아트보드 CSS px), 출력은 입력과 같은 순서다.
 */

/** @typedef {'left'|'hcenter'|'right'|'top'|'vcenter'|'bottom'|'hspace'|'vspace'} AlignMode */

/** @type {readonly AlignMode[]} */
export const ALIGN_MODES = [
  'left',
  'hcenter',
  'right',
  'hspace',
  'top',
  'vcenter',
  'bottom',
  'vspace',
];

/** 분산은 3개 이상, 정렬은 2개 이상일 때만 의미가 있다. */
export function canAlign(mode, count) {
  return count >= (mode === 'hspace' || mode === 'vspace' ? 3 : 2);
}

/**
 * @template {{ x: number, y: number, w: number, h: number }} B
 * @param {B[]} boxes
 * @param {AlignMode} mode
 * @returns {B[]} 위치(x 또는 y)만 바뀐 새 상자 목록. 쓸 수 없는 경우 입력을 그대로 돌려준다.
 */
export function alignBoxes(boxes, mode) {
  if (!canAlign(mode, boxes.length)) return boxes;
  const left = Math.min(...boxes.map((b) => b.x)),
    right = Math.max(...boxes.map((b) => b.x + b.w)),
    top = Math.min(...boxes.map((b) => b.y)),
    bottom = Math.max(...boxes.map((b) => b.y + b.h));
  const at = (b, key, v) => ({ ...b, [key]: Math.round(v) });
  switch (mode) {
    case 'left':
      return boxes.map((b) => at(b, 'x', left));
    case 'right':
      return boxes.map((b) => at(b, 'x', right - b.w));
    case 'hcenter':
      return boxes.map((b) => at(b, 'x', (left + right) / 2 - b.w / 2));
    case 'top':
      return boxes.map((b) => at(b, 'y', top));
    case 'bottom':
      return boxes.map((b) => at(b, 'y', bottom - b.h));
    case 'vcenter':
      return boxes.map((b) => at(b, 'y', (top + bottom) / 2 - b.h / 2));
    case 'hspace':
    case 'vspace': {
      const horizontal = mode === 'hspace',
        key = horizontal ? 'x' : 'y',
        size = horizontal ? 'w' : 'h';
      // 앞쪽 가장자리 순으로 놓고(같으면 원래 순서), 양 끝 사이 빈 공간을 같은 간격으로 나눈다.
      const order = boxes
        .map((b, i) => i)
        .sort((a, b) => boxes[a][key] - boxes[b][key] || a - b);
      const span = horizontal ? right - left : bottom - top;
      const total = boxes.reduce((n, b) => n + b[size], 0);
      const gap = (span - total) / (boxes.length - 1);
      const out = boxes.slice();
      let cursor = horizontal ? left : top;
      for (const i of order) {
        out[i] = at(boxes[i], key, cursor);
        cursor += boxes[i][size] + gap;
      }
      return out;
    }
    default:
      return boxes;
  }
}
