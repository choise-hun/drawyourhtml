import {
  Ellipse,
  Shadow,
  Rect,
  Textbox,
  FabricText,
  Group,
  FabricImage,
  FabricObject,
  FixedLayout,
  LayoutManager,
} from 'fabric';
import { trace } from './drawing';
import type { Bounds, Leaf } from '../model';
import { GLASS_KINDS, rgba } from './glass.mjs';
declare module 'fabric' {
  interface FabricObject {
    dyh?: {
      id: string;
      kind: Leaf['kind'];
      origin: Leaf['origin'];
      source: Leaf['source'];
      original?: Leaf['original'];
    };
  }
}
FabricObject.customProperties = ['dyh'];
/** 글래스 리프의 흐림 그림 자리(묶음 안 맨 아래 이미지). 그림이 늦게 도착하면 이 자리만 바꾼다. */
const backdrops = new WeakMap<FabricObject, FabricImage>();
/** 아직 흐림 그림이 없을 때 자리만 잡는 빈 캔버스 */
function blank() {
  const c = document.createElement('canvas');
  c.width = c.height = 1;
  return c;
}
/**
 * 글래스 리프의 흐림 그림을 바꾼다. 선택·끌기 중인 객체를 다시 만들지 않도록 제자리에서 갈아 끼운다.
 * 글래스 객체가 아니면 false.
 */
export function setBackdrop(obj: FabricObject, el: HTMLCanvasElement, b: Bounds) {
  const img = backdrops.get(obj);
  if (!img) return false;
  img.setElement(el);
  img.set({ scaleX: b.w / el.width, scaleY: b.h / el.height, visible: true });
  obj.set('dirty', true);
  return true;
}
/**
 * `backdrop`: 글래스 리프의 흐림 그림(F3-3). 없으면(만드는 중·실패) 반투명 채움과 테두리 빛만 그린다.
 */
export function objectFor(node: Leaf, backdrop?: HTMLCanvasElement | null) {
  const { bbox: b, style: s, text: t } = node;
  const glass = s.glass && GLASS_KINDS.includes(node.kind) ? s.glass : null;
  const base = {
    left: b.x,
    top: b.y,
    originX: 'left' as const,
    originY: 'top' as const,
    lockRotation: true,
    lockScalingFlip: true,
    opacity: s.opacity,
    strokeWidth: 0,
  };
  const outlineWidth = glass ? (glass.highlight > 0 ? 1 : 0) : s.strokeWidth;
  const sw = Math.min(outlineWidth, b.w, b.h);
  const width = Math.max(0, b.w - sw);
  const height = Math.max(0, b.h - sw);
  // Fabric limits each axis separately. Limit the shared radius first to keep pills circular at the ends.
  const radius = Math.min(s.radius, width / 2, height / 2);
  const rect = new Rect({
    ...base,
    width,
    height,
    fill: glass ? rgba(glass.tint, glass.tintOpacity) : s.fill || 'transparent',
    stroke: glass ? (sw ? rgba('#FFFFFF', glass.highlight) : null) : s.stroke,
    strokeWidth: sw,
    rx: radius,
    ry: radius,
    shadow: s.shadow ? new Shadow(s.shadow) : null,
  });
  let obj: FabricObject = rect;
  // 글래스: 흐림 그림 위에 유리 색을 채움 비율로 덧칠하고, 테두리 빛은 흰 1px 선(원래 외곽선 대신).
  let back: FabricObject[] = [rect];
  if (glass) {
    rect.set({ left: 0, top: 0, opacity: 1 });
    const el = backdrop || blank();
    const img = new FabricImage(el, {
      left: 0,
      top: 0,
      originX: 'left',
      originY: 'top',
      scaleX: b.w / el.width,
      scaleY: b.h / el.height,
      visible: !!backdrop,
    });
    back = [img, rect];
    // 글자가 있으면 아래에서 글자와 한 묶음으로 만든다(조각은 한 묶음에만 들어간다).
    if (!t) {
      obj = new Group(back, {
        ...base,
        width: b.w,
        height: b.h,
        layoutManager: new LayoutManager(new FixedLayout()),
      });
      backdrops.set(obj, img);
    }
  }
  if (node.drawing?.type === 'ellipse') {
    obj = new Ellipse({...base, rx: width/2, ry: height/2, strokeWidth: sw, stroke:s.stroke, fill:s.fill});
  } else if (node.drawing && 'points' in node.drawing) {
    obj = new class extends Rect {
      override _render(ctx: CanvasRenderingContext2D) {
        ctx.save();
        ctx.translate(-b.w/2, -b.h/2);
        trace(ctx,node);
        ctx.restore();
      }
    }({...base, width:b.w, height:b.h, objectCaching:false});
  } else if (node.image) {
    obj = new FabricImage(node.image, {
      ...base,
      scaleX: b.w / node.image.naturalWidth,
      scaleY: b.h / node.image.naturalHeight,
    });
  } else if (t) {
    const pad = node.drawing?.type === 'textBox' ? node.drawing.padding : 0;
    const inset = pad ? {x:pad,y:pad,w:pad} : node.inset || { x: 0, y: 0, w: 0 };
    const text = new Textbox(t.content, {
      ...base,
      width: Math.max(1, b.w - inset.x - inset.w),
      fontFamily: t.fontFamily,
      fontSize: t.fontSize,
      fontWeight: t.fontWeight,
      fill: t.color,
      textAlign: t.align,
      charSpacing: (1000 * t.letterSpacing) / t.fontSize,
      splitByGrapheme: true,
    });
    // CSS line-height is a multiple of fontSize; one Fabric line is
    // fontSize × _fontSizeMult × lineHeight. Never stretch glyphs to fit the box
    // (DEF-001): the exported fontSize must be the size people see.
    const linePx = t.lineHeight * t.fontSize;
    text.set({ lineHeight: t.lineHeight / text._fontSizeMult });
    // A single source line must stay single even if canvas metrics are a bit wider.
    if (!node.drawing && text.textLines.length > 1 && b.h - 2 * inset.y < linePx * 1.5) {
      const line = new FabricText(t.content, {
        fontFamily: t.fontFamily,
        fontSize: t.fontSize,
        fontWeight: t.fontWeight,
        charSpacing: text.charSpacing,
      });
      if (line.textLines.length === 1)
        text.set({ width: Math.max(text.width, Math.ceil(line.width) + 1) });
    }
    if (node.kind === 'text' && node.origin !== 'drawn' && !s.fill && !sw) {
      // Half-leading: CSS centres the glyph run inside each line box.
      text.set({
        top: b.y + Math.max(0, (linePx - t.fontSize * text._fontSizeMult) / 2),
      });
      obj = text;
    } else {
      rect.set({ left: 0, top: 0, opacity: 1 });
      text.set({
        left: inset.x,
        top: Math.max(inset.y, (b.h - text.height) / 2),
        opacity: 1,
      });
      const icons = (node.icons || []).map(
        ({ image, bbox }) =>
          new FabricImage(image, {
            left: bbox.x,
            top: bbox.y,
            originX: 'left',
            originY: 'top',
            scaleX: bbox.w / image.naturalWidth,
            scaleY: bbox.h / image.naturalHeight,
          })
      );
      obj = new Group([...back, ...icons, text], {
        ...base,
        width: b.w,
        height: b.h,
        layoutManager: new LayoutManager(new FixedLayout()),
      });
      if (glass) backdrops.set(obj, back[0] as FabricImage);
    }
  }
  obj.dyh = {
    id: node.id,
    kind: node.kind,
    origin: node.origin,
    source: node.source,
    original: node.original,
  };
  obj.setControlsVisibility({ mtr: false });
  return obj;
}
