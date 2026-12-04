// 로컬 프레임 레코드 → 서버 본문(F5-2 §4.3, F5-3 E8). dataURL 키만 같은 자리의 `sha256:` 참조 키로 바꾸고
// 그 밖의 키·순서·숫자는 그대로 둔다(`JSON.stringify` 결과가 로컬과 같은 모양).
import type { FrameRecord } from '../store/db';
import type { SerializedLeaf } from '../store/serialize';

type Rec = Pick<FrameRecord, 'board' | 'nodes'>;

function leaves(rec: Rec): SerializedLeaf[] {
  return rec.board ? [...rec.board.original, ...rec.nodes] : [];
}

/** 프레임이 담은 dataURL(배경·리프 이미지·아이콘). 중복 제거, 등장 순서 */
export function collectDataUrls(rec: Rec): string[] {
  const out = new Set<string>();
  if (rec.board) out.add(rec.board.backgroundDataUrl);
  for (const leaf of leaves(rec)) {
    if (leaf.imageDataUrl) out.add(leaf.imageDataUrl);
    for (const icon of leaf.icons ?? []) out.add(icon.dataUrl);
  }
  return [...out];
}

/** 키 이름만 바꾸고 순서는 지킨다. */
function renameKeys(obj: object, map: (key: string, value: unknown) => [string, unknown]) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    const [nk, nv] = map(k, v);
    out[nk] = nv;
  }
  return out;
}

function leaf(l: SerializedLeaf, refOf: (dataUrl: string) => string) {
  return renameKeys(l, (k, v) => {
    if (k === 'imageDataUrl') return ['imageAsset', refOf(v as string)];
    if (k === 'icons')
      return [
        k,
        (v as { dataUrl: string; bbox: object }[]).map((i) =>
          renameKeys(i, (ik, iv) => (ik === 'dataUrl' ? ['asset', refOf(iv as string)] : [ik, iv]))
        ),
      ];
    return [k, v];
  });
}

export function toServerContent(
  rec: Pick<FrameRecord, 'board' | 'nodes' | 'groups'>,
  refOf: (dataUrl: string) => string
): object {
  if (!rec.board) return { board: null, nodes: [], groups: rec.groups };
  const board = renameKeys(rec.board, (k, v) => {
    if (k === 'backgroundDataUrl') return ['backgroundAsset', refOf(v as string)];
    if (k === 'original') return [k, (v as SerializedLeaf[]).map((l) => leaf(l, refOf))];
    return [k, v];
  });
  return { board, nodes: rec.nodes.map((l) => leaf(l, refOf)), groups: rec.groups };
}
