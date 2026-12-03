import {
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
import type { Leaf } from '../model';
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
export function objectFor(node: Leaf) {
  const { bbox: b, style: s, text: t } = node;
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
  const sw = Math.min(s.strokeWidth, b.w, b.h);
  const rect = new Rect({
    ...base,
    width: Math.max(0, b.w - sw),
    height: Math.max(0, b.h - sw),
    fill: s.fill || 'transparent',
    stroke: s.stroke,
    strokeWidth: sw,
    rx: s.radius,
    ry: s.radius,
    shadow: s.shadow ? new Shadow(s.shadow) : null,
  });
  let obj: FabricObject = rect;
  if (node.image) {
    obj = new FabricImage(node.image, {
      ...base,
      scaleX: b.w / node.image.naturalWidth,
      scaleY: b.h / node.image.naturalHeight,
    });
  } else if (t) {
    const inset = node.inset || { x: 0, y: 0, w: 0 };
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
    if (text.textLines.length > 1 && b.h - 2 * inset.y < linePx * 1.5) {
      const line = new FabricText(t.content, {
        fontFamily: t.fontFamily,
        fontSize: t.fontSize,
        fontWeight: t.fontWeight,
        charSpacing: text.charSpacing,
      });
      if (line.textLines.length === 1)
        text.set({ width: Math.max(text.width, Math.ceil(line.width) + 1) });
    }
    if (node.kind === 'text' && !s.fill && !sw) {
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
      obj = new Group([rect, ...icons, text], {
        ...base,
        width: b.w,
        height: b.h,
        layoutManager: new LayoutManager(new FixedLayout()),
      });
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
