import { StaticCanvas, FabricImage } from 'fabric';
import { objectFor } from '../canvas/objects';
import { blurBackdrop, glassKey } from '../canvas/glass.mjs';
import type { Board, GroupInfo, Leaf } from '../model';
import { toScene, pixelRatio } from './scene.mjs';
export function sceneFor(
  board: Board,
  nodes: Leaf[],
  groups: GroupInfo[] = [],
  now = new Date()
) {
  const two = (n: number) => String(n).padStart(2, '0');
  const stamp =
    now.getFullYear() +
    two(now.getMonth() + 1) +
    two(now.getDate()) +
    '-' +
    two(now.getHours()) +
    two(now.getMinutes());
  const base =
    board.source.fileName.replace(/\.html?$/i, '') + '_edit_' + stamp;
  return toScene(nodes, {
    ...board,
    groups,
    fileName: base + '.png',
    exportedAt: now.toISOString(),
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
export async function download(
  board: Board,
  nodes: Leaf[],
  groups: GroupInfo[] = []
) {
  const png = await renderStatic(
    board,
    nodes,
    pixelRatio(board.artboard.width, board.artboard.height),
    (el) =>
      new Promise<Blob>((resolve, reject) =>
        el.toBlob((b) => (b ? resolve(b) : reject(Error('PNG 생성 실패'))))
      )
  );
  const scene = sceneFor(board, nodes, groups),
    name = scene.image.fileName;
  save(png, name);
  save(
    new Blob([JSON.stringify(scene, null, 2)], { type: 'application/json' }),
    name.replace(/\.png$/, '.json')
  );
}
