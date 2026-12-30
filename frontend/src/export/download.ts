import { StaticCanvas, FabricImage } from 'fabric';
import { objectFor } from '../canvas/objects';
import { blurBackdrop, glassKey } from '../canvas/glass.mjs';
import type { Annotation, Board, GroupInfo, Leaf } from '../model';
import { leavesOf } from '../canvas/annotations';
import { attachmentNames, type HandoffFrame } from '../templates/handoff';
import { toScene, pixelRatio } from './scene.mjs';
/** 표준 문서 프레임 메타(F4-3 §3, R13). 일반 HTML·v1 이관 작업이면 넘기지 않는다. */
export type ExportFrame = {
  variantId: 'A' | 'B' | 'C';
  stateId: string;
  kind: 'screen' | 'overlay';
  baseStateId: string | null;
};
export function sceneFor(
  board: Board,
  nodes: Leaf[],
  groups: GroupInfo[] = [],
  now = new Date(),
  frame?: ExportFrame
) {
  const two = (n: number) => String(n).padStart(2, '0');
  const stamp =
    now.getFullYear() +
    two(now.getMonth() + 1) +
    two(now.getDate()) +
    '-' +
    two(now.getHours()) +
    two(now.getMinutes());
  // R14: 표준 문서만 `_<variantId>-<stateId>` 접미(같은 분에 A·B를 내보내도 이름이 겹치지 않게).
  const base =
    board.source.fileName.replace(/\.html?$/i, '') +
    '_edit_' +
    stamp +
    (frame ? '_' + frame.variantId + '-' + frame.stateId : '');
  return toScene(nodes, {
    ...board,
    groups,
    fileName: base + '.png',
    exportedAt: now.toISOString(),
    frame,
  });
}
function save(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
/**
 * 보드 배경 + 리프를 정적 캔버스 하나에 그린다. 내보내기 PNG와 F4 오버레이 합성(base 리프)이
 * 같은 함수를 쓴다(F4-1 R6 — 렌더 경로를 둘로 나누지 않는다). `use`가 끝나면 캔버스를 정리한다.
 */
export async function renderStatic<T>(
  board: Board,
  nodes: Leaf[],
  ratio: number,
  use: (el: HTMLCanvasElement) => T | Promise<T>
) {
  const { width, height } = board.artboard;
  const canvas = new StaticCanvas(undefined, {
    width: Math.floor(width * ratio),
    height: Math.floor(height * ratio),
    enableRetinaScaling: false,
    renderOnAddRemove: false,
  });
  try {
    canvas.setZoom(ratio);
    canvas.backgroundImage = new FabricImage(board.background, {
      scaleX: board.artboard.width / board.background.width,
      scaleY: board.artboard.height / board.background.height,
      left: 0,
      top: 0,
      originX: 'left',
      originY: 'top',
    });
    // 글래스 리프는 흐림 그림을 새로 만들어 그린다(실패하면 반투명 채움만, 편집 화면과 같은 규칙).
    const objects = await Promise.all(
      nodes.map(async (n) =>
        objectFor(n, glassKey(n) ? await blurBackdrop(board, n).catch(() => null) : null)
      )
    );
    canvas.add(...objects);
    canvas.renderAll();
    return await use(canvas.lowerCanvasEl);
  } finally {
    await canvas.dispose();
  }
}

/** 오버레이 합성(F4-1 R6·F4-2 §2.5): base 배경 + `nodes`(base 리프)의 정적 렌더 + 오버레이 투명 층. */
export async function composeOverlay(base: Board, nodes: Leaf[], layer: HTMLCanvasElement) {
  const out = document.createElement('canvas');
  out.width = layer.width;
  out.height = layer.height;
  await renderStatic(base, nodes, layer.width / base.artboard.width, (el) => {
    const ctx = out.getContext('2d')!;
    ctx.drawImage(el, 0, 0, out.width, out.height);
    ctx.drawImage(layer, 0, 0);
  });
  return out;
}
const pngOf = (board: Board, nodes: Leaf[], ratio: number) =>
  renderStatic(
    board,
    nodes,
    ratio,
    (el) =>
      new Promise<Blob>((resolve, reject) =>
        el.toBlob((b) => (b ? resolve(b) : reject(Error('PNG 생성 실패'))))
      )
  );
/** AI 구현 요청에서 고른 화면 표시(EDIT-3) */
export type ExportRequests = { frame: HandoffFrame; requests: Annotation[] };
/** 요청 파일 묶음 중 만들지 못한 파일. 이때는 한 파일도 저장하지 않는다. */
export class FileError extends Error {
  constructor(readonly fileName: string) {
    super(fileName + ' 파일을 만들지 못했어요');
  }
}
/**
 * 한 스냅샷(보드·리프·그룹·프레임)으로 PNG와 JSON 한 쌍을 만든다. 호출자가 진입 시점 값을 캡처해 넘긴다.
 * `marks`가 있으면 같은 이름 줄기의 요청 합성 PNG와 요청 JSON을 더한다(앞의 두 파일은 그대로다).
 */
export async function download(
  board: Board,
  nodes: Leaf[],
  groups: GroupInfo[] = [],
  frame?: ExportFrame,
  current = () => true,
  marks?: ExportRequests
) {
  const ratio = pixelRatio(board.artboard.width, board.artboard.height);
  const fail = (index: number) => (err: unknown) => {
    if (!marks) throw err;
    throw new FileError(attachmentNames(sceneFor(board, nodes, groups, new Date(), frame).image, true)[index]);
  };
  const png = await pngOf(board, nodes, ratio).catch(fail(0));
  const merged =
    marks && (await pngOf(board, [...nodes, ...marks.requests.flatMap(leavesOf)], ratio).catch(fail(2)));
  if (!current()) return;
  const scene = sceneFor(board, nodes, groups, new Date(), frame);
  const names = attachmentNames(scene.image, true);
  const json = (value: unknown, name: string) => {
    try {
      return new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
    } catch (err) {
      if (!marks) throw err;
      throw new FileError(name);
    }
  };
  // 다운로드는 취소할 수 없으므로 마지막 JSON까지 준비한 뒤 시작한다.
  const sceneJson = json(scene, names[1]);
  const requestJson = marks && json({
    version: 1, frame: marks.frame, pixelRatio: ratio, requests: marks.requests, imageName: names[0],
  }, names[3]);
  save(png, names[0]);
  save(sceneJson, names[1]);
  if (requestJson && merged) {
    save(merged, names[2]);
    save(requestJson, names[3]);
  }
  return scene;
}
