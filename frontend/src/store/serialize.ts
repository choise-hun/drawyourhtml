// Board·Leaf ↔ IndexedDB에 넣을 수 있는 순수 JSON 구조 (진행_F2.md §2.3).
// 직렬화는 동기다: 저장 순서가 호출 순서와 같도록 트랜잭션을 바로 만들 수 있다.
import type { Board, Bounds, Leaf } from '../model';
import { composeOverlay } from '../export/download';

export type SerializedLeaf = Omit<Leaf, 'image' | 'icons'> & {
  imageDataUrl?: string;
  icons?: { dataUrl: string; bbox: Bounds }[];
};
/** 오버레이 프레임은 `backgroundDataUrl`에 투명 자체 층만 담는다(합성 배경은 복원 때 다시 만든다, F4-2 §1). */
export type SerializedBoard = Omit<Board, 'background' | 'original' | 'overlayLayer'> & {
  backgroundDataUrl: string;
  original: SerializedLeaf[];
};

// Leaf·Board는 바뀌면 새 객체가 되는 불변 값이라 객체 단위로 결과를 재사용한다.
const leafCache = new WeakMap<Leaf, SerializedLeaf>();
const boardCache = new WeakMap<Board, SerializedBoard>();

function imageUrl(img: HTMLImageElement) {
  if (img.src.startsWith('data:')) return img.src;
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  c.getContext('2d')!.drawImage(img, 0, 0);
  return c.toDataURL('image/png');
}

export function serializeLeaf(leaf: Leaf): SerializedLeaf {
  const hit = leafCache.get(leaf);
  if (hit) return hit;
  const { image, icons, ...rest } = leaf;
  const out: SerializedLeaf = structuredClone(rest);
  if (image) out.imageDataUrl = imageUrl(image);
  if (icons)
    out.icons = icons.map((i) => ({
      dataUrl: imageUrl(i.image),
      bbox: { ...i.bbox },
    }));
  leafCache.set(leaf, out);
  return out;
}

export function serializeBoard(board: Board): SerializedBoard {
  const hit = boardCache.get(board);
  if (hit) return hit;
  const { background, original, overlayLayer, ...rest } = board;
  const out: SerializedBoard = {
    ...structuredClone(rest),
    backgroundDataUrl: (overlayLayer ?? background).toDataURL('image/png'),
    original: original.map(serializeLeaf),
  };
  boardCache.set(board, out);
  return out;
}

/**
 * 오버레이 보드의 합성 배경만 바꾼 새 보드(참조 화면이 바뀐 뒤 재진입, F4-2 §2.5).
 * 원본 리프 배열은 그대로라 편집기의 "바뀜" 판정과 실행 취소 기록이 이어진다. 직렬화 결과도 같다.
 */
export async function recompose(overlay: Board, base: Board, baseNodes: Leaf[]) {
  const background = await composeOverlay(base, baseNodes, overlay.overlayLayer!);
  const out: Board = { ...overlay, background };
  const hit = boardCache.get(overlay);
  if (hit) boardCache.set(out, hit);
  return out;
}

async function decode(url: string) {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}

/** 직렬화된 리프를 되살리는 함수를 만든다. 같은 데이터 URL 이미지는 한 번만 해석한다. */
function reviver() {
  const images = new Map<string, Promise<HTMLImageElement>>();
  const load = (url: string) => {
    let p = images.get(url);
    if (!p) images.set(url, (p = decode(url)));
    return p;
  };
  const leaf = async (s: SerializedLeaf): Promise<Leaf> => {
    const { imageDataUrl, icons, ...rest } = s;
    const out: Leaf = structuredClone(rest);
    if (imageDataUrl) out.image = await load(imageDataUrl);
    if (icons)
      out.icons = await Promise.all(
        icons.map(async (i) => ({ image: await load(i.dataUrl), bbox: i.bbox }))
      );
    leafCache.set(out, s);
    return out;
  };
  return { load, leaf };
}

/** 파츠 리프(직렬화)를 편집기 리프로 되살린다(F2-3 배치). */
export async function restoreLeaves(nodes: SerializedLeaf[], signal?: AbortSignal) {
  const { leaf } = reviver();
  const out = await Promise.all(nodes.map(leaf));
  signal?.throwIfAborted();
  return out;
}

/**
 * 저장된 작업 공간을 편집기 값으로 되돌린다. 같은 데이터 URL 이미지는 한 번만 해석한다.
 * `base`를 주면 오버레이 프레임이다: 저장된 투명 층을 `overlayLayer`로 두고 base(수정본) 위에 합성한다.
 */
export async function restore(
  board: SerializedBoard,
  nodes: SerializedLeaf[],
  signal?: AbortSignal,
  base?: { board: Board; nodes: Leaf[] }
): Promise<{ board: Board; nodes: Leaf[] }> {
  const { load, leaf } = reviver();
  const { backgroundDataUrl, original, ...rest } = board;
  const raster = await load(backgroundDataUrl);
  signal?.throwIfAborted();
  const background = document.createElement('canvas');
  background.width = raster.naturalWidth;
  background.height = raster.naturalHeight;
  background.getContext('2d')!.drawImage(raster, 0, 0);
  const originals = await Promise.all(original.map(leaf));
  // 편집하지 않은 리프는 원본과 같은 객체를 써야 편집기의 "바뀜" 판정(참조 비교)이 유지된다.
  const byId = new Map(original.map((s, i) => [s.id, i]));
  const same = (a: SerializedLeaf, b: SerializedLeaf) =>
    JSON.stringify(a) === JSON.stringify(b);
  const live = await Promise.all(
    nodes.map((s) => {
      const i = byId.get(s.id);
      return i !== undefined && same(s, original[i])
        ? originals[i]
        : leaf(s);
    })
  );
  signal?.throwIfAborted();
  const out: Board = { ...structuredClone(rest), background, original: originals };
  if (base) {
    out.overlayLayer = background;
    out.background = await composeOverlay(base.board, base.nodes, background);
    signal?.throwIfAborted();
  }
  boardCache.set(out, board);
  const unchanged =
    live.length === originals.length && live.every((n, i) => n === originals[i]);
  return { board: out, nodes: unchanged ? originals : live };
}
