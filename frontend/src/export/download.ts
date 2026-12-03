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
export async function download(
  board: Board,
  nodes: Leaf[],
  groups: GroupInfo[] = []
) {
  const { width, height } = board.artboard,
    ratio = pixelRatio(width, height);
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
    const png = await new Promise<Blob>((resolve, reject) =>
      canvas.lowerCanvasEl.toBlob((b) =>
        b ? resolve(b) : reject(Error('PNG 생성 실패'))
      )
    );
    const scene = sceneFor(board, nodes, groups),
      name = scene.image.fileName;
    save(png, name);
    save(
      new Blob([JSON.stringify(scene, null, 2)], { type: 'application/json' }),
      name.replace(/\.png$/, '.json')
    );
  } finally {
    await canvas.dispose();
  }
}
