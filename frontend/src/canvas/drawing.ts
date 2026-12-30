import { FabricText, Textbox } from 'fabric';
import type { Leaf } from '../model';

export const drawNames = {
  rect: '사각형',
  ellipse: '타원',
  line: '직선',
  arrow: '화살표',
  text: '글자',
  textBox: '글자 박스',
  pen: '펜',
  highlighter: '형광펜',
  erase: '지우개',
};
export type DrawTool = keyof typeof drawNames;
type XY = { x: number; y: number };

export function makeLeaf(
  tool: DrawTool,
  path: XY[],
  shift: boolean,
  weight?: number,
  color = '#2452A5'
): Leaf | undefined {
  if (tool === 'erase') return;
  const a = path[0],
    b = path[path.length - 1];
  const stroke = tool === 'pen' || tool === 'highlighter';
  const line = tool === 'line' || tool === 'arrow';
  const writing = tool === 'text' || tool === 'textBox';
  let dx = b.x - a.x,
    dy = b.y - a.y;
  if (shift && (tool === 'rect' || tool === 'ellipse')) {
    const side = Math.min(Math.abs(dx), Math.abs(dy));
    dx = Math.sign(dx) * side;
    dy = Math.sign(dy) * side;
  }
  const sw = weight ?? (tool === 'highlighter' ? 16 : tool === 'text' ? 0 : 3);
  let x = Math.min(a.x, a.x + dx),
    y = Math.min(a.y, a.y + dy);
  let w = Math.abs(dx),
    h = Math.abs(dy);
  let drawing: Leaf['drawing'];
  if (stroke || line) {
    if (line && !dx && !dy) return;
    const points = stroke ? path : [a, b];
    let right = a.x,
      bottom = a.y;
    for (const p of points) {
      x = Math.min(x, p.x);
      y = Math.min(y, p.y);
      right = Math.max(right, p.x);
      bottom = Math.max(bottom, p.y);
    }
    const pad = Math.max(0.5, tool === 'arrow' ? sw * 3 : sw / 2);
    x -= pad;
    y -= pad;
    w = right - x + pad;
    h = bottom - y + pad;
    drawing = { type: tool, points: points.map((p) => [(p.x - x) / w, (p.y - y) / h]) };
  } else if (tool === 'text') {
    x = a.x;
    y = a.y;
    w = 1;
    h = 24;
  } else {
    if (!w || !h) return;
    if (tool === 'ellipse') drawing = { type: tool };
    if (tool === 'textBox') drawing = { type: tool, padding: 8, minHeight: h };
  }
  return {
    id: crypto.randomUUID(),
    kind: tool === 'text' ? 'text' : 'box',
    origin: 'drawn',
    source: null,
    name: drawNames[tool],
    bbox: { x, y, w, h, rotation: 0 },
    ...(drawing ? { drawing } : {}),
    style: {
      fill: null,
      stroke: sw ? color : null,
      strokeWidth: sw,
      opacity: tool === 'highlighter' ? 0.36 : 1,
      radius: 0,
      shadow: null,
    },
    text: writing
      ? {
          content: '',
          fontFamily: 'sans-serif',
          fontWeight: 600,
          fontSize: 16,
          align: 'left',
          lineHeight: 1.25,
          letterSpacing: 0,
          color,
        }
      : null,
  };
}

export function fitText(n: Leaf): Leaf {
  const t = n.text;
  if (!t) return n;
  const box = n.drawing?.type === 'textBox' ? n.drawing : null;
  const font = {
    fontFamily: t.fontFamily,
    fontSize: t.fontSize,
    fontWeight: t.fontWeight,
    charSpacing: (1000 * t.letterSpacing) / t.fontSize,
  };
  const measured = box
    ? new Textbox(t.content, {
        ...font,
        width: Math.max(1, n.bbox.w - 2 * box.padding),
        splitByGrapheme: true,
      })
    : new FabricText(t.content, font);
  const h = Math.ceil(measured.textLines.length * t.fontSize * t.lineHeight);
  return {
    ...n,
    bbox: {
      ...n.bbox,
      w: box ? n.bbox.w : Math.ceil(measured.width) + 1,
      h: box ? Math.max(box.minHeight, h + 2 * box.padding) : h,
    },
  };
}

export function trace(ctx: CanvasRenderingContext2D, n: Leaf) {
  const { drawing: d, bbox: b, style: s } = n;
  if (!d || !('points' in d) || !s.stroke || !s.strokeWidth) return;
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.lineWidth = s.strokeWidth;
  ctx.strokeStyle = s.stroke;
  ctx.beginPath();
  for (const [x, y] of d.points) ctx.lineTo(x * b.w, y * b.h);
  const [x, y] = d.points[d.points.length - 1];
  if (d.points.length === 1) {
    ctx.beginPath();
    ctx.arc(x * b.w, y * b.h, s.strokeWidth / 2, 0, 2 * Math.PI);
    ctx.fillStyle = s.stroke;
    ctx.fill();
    return;
  }
  if (d.type === 'arrow') {
    const dx = (x - d.points[0][0]) * b.w,
      dy = (y - d.points[0][1]) * b.h;
    const length = Math.min(Math.hypot(dx, dy) * 0.5, s.strokeWidth * 5);
    for (const side of [-0.5, 0.5]) {
      const angle = Math.atan2(dy, dx) + side;
      ctx.moveTo(x * b.w, y * b.h);
      ctx.lineTo(x * b.w - length * Math.cos(angle), y * b.h - length * Math.sin(angle));
    }
  }
  ctx.stroke();
}

// 두 선분의 교차 또는 끝점과 반대 선분 사이 거리로 빠른 지우개 이동도 잡는다.
export function near(p: XY, a: XY, b: XY, r: number) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) <= r;
}
/** 요소의 선을 이루는 문서 좌표(가장자리·타원 둘레·획) */
export function outline({ drawing: d, bbox: { x, y, w, h } }: Leaf): XY[] {
  const at = ([u, v]: number[]) => ({ x: x + u * w, y: y + v * h });
  if (d && 'points' in d) return d.points.map(at);
  if (d?.type === 'ellipse')
    return Array.from({ length: 49 }, (_, i) => {
      const t = (i * Math.PI) / 24;
      return at([0.5 + Math.cos(t) / 2, 0.5 + Math.sin(t) / 2]);
    });
  return [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]].map(at);
}
const cross = (a: XY, b: XY, p: XY) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
export function erased(n: Leaf, path: XY[]) {
  const { drawing: d } = n;
  if (d?.type !== 'pen' && d?.type !== 'highlighter') return false;
  const r = n.style.strokeWidth / 2 + 2;
  const points = outline(n);
  return points.some((p, i) => {
    const q = points[i - 1] ?? p;
    return path.some((a, j) => {
      const z = path[j - 1] ?? a;
      return (
        (cross(p, q, a) * cross(p, q, z) < 0 && cross(a, z, p) * cross(a, z, q) < 0) ||
        near(a, p, q, r) ||
        near(z, p, q, r) ||
        near(p, a, z, r) ||
        near(q, a, z, r)
      );
    });
  });
}
