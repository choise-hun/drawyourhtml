export type Bounds = { x: number; y: number; w: number; h: number };
export type Paint = {
  fill: string | null;
  stroke: string | null;
  strokeWidth: number;
  radius: number;
  opacity: number;
  shadow: string | null;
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
export type Leaf = {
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
  original?: {
    bbox: Bounds & { rotation: number };
    style: Paint;
    text: TypeStyle | null;
  };
  image?: HTMLImageElement;
  icons?: { image: HTMLImageElement; bbox: Bounds }[];
  inset?: { x: number; y: number; w: number };
};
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
