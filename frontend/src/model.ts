export type Bounds = { x: number; y: number; w: number; h: number };
export type Paint = {
  fill: string | null;
  stroke: string | null;
  strokeWidth: number;
  radius: number;
  opacity: number;
  shadow: string | null;
  /**
   * 글래스 재질(F3-3, FR-GLS-01). 흐림 px · 유리 색 `#RRGGBB` · 채움 0–1 · 테두리 빛 0–1.
   * 일반 재질이면 키 자체가 없다(`null`로 채우면 내보내기 변경 판정이 오판).
   */
  glass?: Glass;
};
export type Glass = {
  blur: number;
  tint: string;
  tintOpacity: number;
  highlight: number;
};
export type TypeStyle = {
  content: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  color: string;
  align: 'left' | 'center' | 'right';
  lineHeight: number;
  letterSpacing: number;
};
export type Drawing =
  | { type: 'ellipse' }
  | { type: 'textBox'; padding: number; minHeight: number }
  | { type: 'line' | 'arrow' | 'pen' | 'highlighter'; points: [number, number][] };
export type Leaf = {
  drawing?: Drawing;
  id: string;
  kind: 'text' | 'box' | 'button' | 'input' | 'image' | 'mask' | 'group';
  name: string;
  origin: 'imported' | 'drawn' | 'library';
  source: {
    tag: string;
    selector: string;
    text: string | null;
    bbox: Bounds;
  } | null;
  bbox: Bounds & { rotation: number };
  style: Paint;
  text: TypeStyle | null;
  /** 사용자 그룹 id (F3, FR-GRP-01). 한 단계만 — 그룹에 속하지 않으면 키 자체가 없다. */
  groupId?: string;
  original?: {
    bbox: Bounds & { rotation: number };
    style: Paint;
    text: TypeStyle | null;
  };
  image?: HTMLImageElement;
  icons?: { image: HTMLImageElement; bbox: Bounds }[];
  inset?: { x: number; y: number; w: number };
};
/**
 * AI에게만 보이는 화면 요청 하나(EDIT-3): 여러 표시와 글 하나가 한 id로 묶인다.
 * 시안 리프(`nodes`)와 섞지 않아 일반 출력·원본 해시에 들어가지 않는다. `note`가 null이면 글을 적기 전이다.
 */
export type Annotation = { id: string; marks: Leaf[]; note: Leaf | null };
/** 그룹 이름표. 리프에는 `groupId`만 두고 이름은 작업 공간에 함께 저장한다(F3-2). */
export type GroupInfo = { id: string; name: string };
export type Board = {
  source: {
    fileName: string;
    viewportWidth: number;
    pageHeight: number;
    sha256: string;
  };
  artboard: { width: number; height: number; background: string };
  warnings: string[];
  background: HTMLCanvasElement;
  original: Leaf[];
  /**
   * F4 오버레이 프레임의 투명 원본 래스터(자체 배경막·비편집 부분). 이때 `background`는
   * base 배경 + base 리프 + 이 층을 합성한 편집기용 파생 값이다. 화면 프레임·일반 HTML에는 키가 없다.
   */
  overlayLayer?: HTMLCanvasElement;
};
export function color(value: string): string | null {
  if (!value || value === 'transparent') return null;
  const channels = value
    .match(/^rgba?\(([^)]+)\)$/)?.[1]
    .split(',')
    .map(Number);
  if (!channels) return value;
  if (channels[3] === 0) return null;
  if (channels[3] !== undefined && channels[3] < 1)
    return 'rgba(' + channels.join(',') + ')';
  return (
    '#' +
    channels
      .slice(0, 3)
      .map((n) => Math.round(n).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}
export const plain: Paint = {
  fill: null,
  stroke: null,
  strokeWidth: 0,
  radius: 0,
  opacity: 1,
  shadow: null,
};

/** Imported groups must have names even in frames never opened by the editor. */
export function importedGroups(board: Board): GroupInfo[] {
  const ids = new Set(board.original.flatMap(n => n.groupId ? [n.groupId] : []));
  return [...ids].map((id, i) => ({ id, name: '그룹 ' + (i + 1) }));
}
