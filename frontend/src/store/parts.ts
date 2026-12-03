// 파츠 만들기 (진행_F2.md §2.3 `parts` 스토어).
// HTML 파일·캔버스 선택 요소 모두 같은 길을 탄다: 리프 정규화 → 썸네일 렌더 → 직렬화.
// 모두 동기라서 IndexedDB 트랜잭션 전에 끝난다(트랜잭션 안에 렌더를 넣지 않는다).
import { StaticCanvas } from 'fabric';
import { objectFor } from '../canvas/objects';
import { regroupIds, tidy } from '../canvas/groups.mjs';
import type { Leaf } from '../model';
import type { Part } from './db';
import { serializeLeaf } from './serialize';

export const THUMB_W = 240;
export const THUMB_H = 180;
export const PART_NAME_MAX = 40;
export const EMPTY_PART = '등록할 수 있는 요소가 없어요.';

/**
 * 리프들을 묶음 왼쪽 위가 (0, 0)이 되게 옮긴다. 파츠는 어디에나 놓는 틀이라
 * 원본 문서와의 연결(`source`, `original`)은 떼어 낸다(배치 때 `origin`은 F2-3이 정한다).
 */
export function normalize(nodes: Leaf[]) {
  const minX = Math.min(...nodes.map((n) => n.bbox.x)),
    minY = Math.min(...nodes.map((n) => n.bbox.y));
  const maxX = Math.max(...nodes.map((n) => n.bbox.x + n.bbox.w)),
    maxY = Math.max(...nodes.map((n) => n.bbox.y + n.bbox.h));
  const out = nodes.map(({ original: _original, ...n }): Leaf => ({
    ...n,
    source: null,
    bbox: { ...n.bbox, x: n.bbox.x - minX, y: n.bbox.y - minY },
  }));
  return {
    nodes: out,
    width: Math.max(1, Math.ceil(maxX - minX)),
    height: Math.max(1, Math.ceil(maxY - minY)),
  };
}

/** 정규화한 리프를 편집기와 같은 Fabric 객체로 그려 240×180 안의 PNG로 만든다. */
export function thumbnail(nodes: Leaf[], width: number, height: number) {
  const scale = Math.min(THUMB_W / width, THUMB_H / height, 2);
  const el = document.createElement('canvas');
  const c = new StaticCanvas(el, {
    width: Math.max(1, Math.min(THUMB_W, Math.round(width * scale))),
    height: Math.max(1, Math.min(THUMB_H, Math.round(height * scale))),
    enableRetinaScaling: false,
    renderOnAddRemove: false,
  });
  try {
    for (const n of nodes) c.add(objectFor(n));
    c.setViewportTransform([scale, 0, 0, scale, 0, 0]);
    c.renderAll();
    return c.toDataURL({ format: 'png', multiplier: 1 });
  } finally {
    void c.dispose();
  }
}

/** 리프로 저장할 파츠 레코드를 만든다. 리프가 없으면 `EMPTY_PART`로 실패한다. */
export function makePart(
  projectId: string,
  name: string,
  sourceKind: Part['sourceKind'],
  leaves: Leaf[],
  now = Date.now()
): Part {
  if (!leaves.length) throw Error(EMPTY_PART);
  // 그룹 일부만 골라 저장하면 구성원 1개짜리 그룹은 그룹 표시를 뗀다(F3-2).
  const { nodes, width, height } = normalize(tidy(leaves));
  return {
    id: crypto.randomUUID(),
    projectId,
    name: name.trim().slice(0, PART_NAME_MAX) || '이름 없는 파츠',
    sourceKind,
    thumbnailDataUrl: thumbnail(nodes, width, height),
    width,
    height,
    nodes: nodes.map(serializeLeaf),
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * 파츠 리프를 캔버스에 놓을 새 리프로 바꾼다(F2-3, 진행_F2.md §2.3).
 * 묶음 가운데가 `at`(씬 좌표)에 오도록 정수 좌표로 옮기고, 놓을 때마다 새 id를 붙인다.
 * 파츠에서 온 리프는 원본 문서가 없으므로 `origin: 'library'`, `source: null`이고
 * `original`이 없어 scene/v1에서 `change.status: 'added'`가 된다.
 * 파츠 안 그룹도 놓을 때마다 새 그룹 id를 받는다(같은 파츠를 두 번 놓아도 서로 다른 그룹, F3-2).
 * 이름표(`그룹 N`)는 편집기가 `insert`에서 붙인다.
 */
export function place(
  nodes: Leaf[],
  width: number,
  height: number,
  at: { x: number; y: number }
): Leaf[] {
  const dx = Math.round(at.x - width / 2),
    dy = Math.round(at.y - height / 2);
  return regroupIds(nodes, () => crypto.randomUUID()).map(({ original: _original, ...n }) => ({
    ...n,
    id: crypto.randomUUID(),
    origin: 'library',
    source: null,
    bbox: { ...n.bbox, x: n.bbox.x + dx, y: n.bbox.y + dy },
  }));
}

/** 파일 이름에서 확장자를 뺀 파츠 기본 이름 */
export function partName(fileName: string) {
  return fileName.replace(/\.html?$/i, '').slice(0, PART_NAME_MAX);
}
