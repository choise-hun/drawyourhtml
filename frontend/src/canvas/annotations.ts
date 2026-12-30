// AI 표시(EDIT-3) 묶음 계산. 캔버스·React를 모르는 순수 함수만 둔다.
import type { Annotation, Bounds, Leaf } from '../model';
import { outline, near } from './drawing';

export const MARK_COLOR = '#DF2639';
/** 지금 고른 것: 요청 전체 또는 그 안의 표시·글 하나(`part`) */
export type Picked = { id: string; part?: string };

export const leavesOf = (a: Annotation) => (a.note ? [...a.marks, a.note] : a.marks);
export const pickedLeaves = (a: Annotation, part?: string) =>
  leavesOf(a).filter((n) => !part || n.id === part);

/** 고른 표시·글만 바꾼다. 나머지 요청은 같은 객체로 남긴다. */
export const mapLeaves = (list: Annotation[], { id, part }: Picked, fn: (n: Leaf) => Leaf) =>
  list.map((a) => {
    if (a.id !== id) return a;
    const one = (n: Leaf) => (!part || n.id === part ? fn(n) : n);
    return { ...a, marks: a.marks.map(one), note: a.note && one(a.note) };
  });

export const shifted = (n: Leaf, dx: number, dy: number): Leaf => ({
  ...n,
  bbox: { ...n.bbox, x: n.bbox.x + dx, y: n.bbox.y + dy },
});

export function boundsOf(leaves: Leaf[]): Bounds {
  const x = Math.min(...leaves.map((n) => n.bbox.x)),
    y = Math.min(...leaves.map((n) => n.bbox.y));
  return {
    x,
    y,
    w: Math.max(...leaves.map((n) => n.bbox.x + n.bbox.w)) - x,
    h: Math.max(...leaves.map((n) => n.bbox.y + n.bbox.h)) - y,
  };
}

/** 고른 것을 묶음에서 떼어 낸다. 남은 요청과 떼어 낸 표시·글 */
export function detach(list: Annotation[], { id, part }: Picked) {
  const from = list.find((a) => a.id === id);
  if (!from) return null;
  const take = (n: Leaf | null) => !!n && (!part || n.id === part);
  return {
    rest: list.map((a) =>
      a === from
        ? { ...a, marks: a.marks.filter((n) => !take(n)), note: take(a.note) ? null : a.note }
        : a
    ),
    marks: from.marks.filter(take),
    note: take(from.note) ? from.note : null,
  };
}

/** 글은 안쪽 전체, 표시는 선 가까이만 잡힌다. 빈 네모 안쪽을 눌러도 표시가 잡히지 않는다. */
export function hitAnnotation(list: Annotation[], p: { x: number; y: number }, slack: number) {
  for (const a of [...list].reverse())
    for (const n of [...leavesOf(a)].reverse()) {
      const { x, y, w, h } = n.bbox;
      if (n.text ? p.x >= x && p.y >= y && p.x <= x + w && p.y <= y + h : touches(n, p, slack))
        return { id: a.id, part: n.id };
    }
  return null;
}
function touches(n: Leaf, p: { x: number; y: number }, slack: number) {
  const points = outline(n);
  return points.some((q, i) => near(p, points[i - 1] ?? q, q, slack + n.style.strokeWidth / 2));
}
