import { color, type Board, type Leaf } from '../model';
import { sandboxDocument, withSandbox } from './sandbox';
import {
  actionFor,
  compose,
  frameHtml,
  parseSpec,
  renderOrder,
  specGate,
  type FrameAction,
  type ImportedDocument,
  type ImportedFrame,
  type SpecState,
} from './spec';

function pathFor(el: Element) {
  const parts: string[] = [];
  while (el && el.localName !== 'body' && parts.length < 6) {
    const siblings = Array.from(el.parentElement?.children || []).filter(
      (s) => s.localName === el.localName
    );
    parts.unshift(
      el.localName +
        Array.from(el.classList, (c) => '.' + CSS.escape(c)).join('') +
        ':nth-of-type(' +
        (siblings.indexOf(el) + 1) +
        ')'
    );
    el = el.parentElement!;
  }
  return parts.join(' > ');
}
async function image(url: string) {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}
const svgUrl = (s: string) =>
  'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
const actionLink = 'a[data-dyh-goto], a[data-dyh-toast]';

function horizontalButtonText(el: Element, css: CSSStyleDeclaration, content: string, viewportWidth: number) {
  if (
    !content.includes('\n') ||
    (css.display !== 'flex' && css.display !== 'inline-flex') ||
    css.flexDirection !== 'row' ||
    css.writingMode !== 'horizontal-tb' ||
    css.direction !== 'ltr' ||
    el.querySelector('br')
  )
    return content;

  // innerText inserts line breaks between flex items even when their text shares a row.
  const doc = el.ownerDocument;
  const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  const lines = content.split('\n').map((line) => line.trim()).filter(Boolean);
  const rects: DOMRect[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent?.trim() || !node.parentElement) continue;
    const style = doc.defaultView?.getComputedStyle(node.parentElement);
    if (style?.visibility === 'hidden') continue;
    if (/[\r\n]/.test(node.textContent) && style?.whiteSpace !== 'normal' && style?.whiteSpace !== 'nowrap')
      return content;
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      if (!rect.width || !rect.height) continue;
      const previous = rects.at(-1);
      if (previous && (Math.abs(rect.top - previous.top) > 0.5 || rect.left < previous.right - 0.5))
        return content;
      rects.push(rect);
      if (rects.length > lines.length) return content;
    }
  }
  if (rects.length < 2 || rects.length !== lines.length) return content;

  const measure = doc.createElement('canvas').getContext('2d');
  if (!measure) return content;
  measure.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
  const space = measure.measureText(' ').width + (parseFloat(css.letterSpacing) || 0);
  if (space < 0.5) return content;
  // Button labels are one editable string. Approximate the measured gap with spaces.
  let text = lines[0];
  for (let i = 1; i < lines.length; i++) {
    const gap = rects[i].left - rects[i - 1].right;
    if (gap > viewportWidth) return content;
    text += ' '.repeat(Math.max(0, Math.round(gap / space))) + lines[i];
  }
  return text;
}

type Source = {
  fileName: string;
  sha256: string;
  safe: ReturnType<typeof sandboxDocument>;
};
/** 파일 검사·바이트·해시·정제는 가져오기당 한 번(F4-1 D1.3). */
async function readSource(file: File, signal: AbortSignal): Promise<Source> {
  if (!/\.html?$/i.test(file.name) || file.size > 5 * 1024 * 1024)
    throw Error('5MB 이하의 .html 또는 .htm 파일을 선택해 주세요.');
  const bytes = await file.arrayBuffer();
  signal.throwIfAborted();
  const sha = await crypto.subtle.digest('SHA-256', bytes);
  signal.throwIfAborted();
  return {
    fileName: file.name,
    sha256: Array.from(new Uint8Array(sha), (v) =>
      v.toString(16).padStart(2, '0')
    ).join(''),
    safe: sandboxDocument(new TextDecoder().decode(bytes)),
  };
}
const scriptWarning = (n: number) =>
  '스크립트로 그리는 부분은 보이지 않을 수 있어요 (' + n + '개)';
const blockedWarning = (n: number) => '외부 리소스 ' + n + '건 차단됨';

/** F4 프레임 렌더 옵션. 없으면 기존 한 장(body 전체) 동작 그대로다. */
type FrameOptions = {
  /** 오버레이: base 렌더 높이로 맞춘다(R1) */
  height?: number;
  /** 오버레이: 배경을 채우지 않고 투명하게 찍는다 */
  transparent: boolean;
  /** 동작 속성이 있는 보이는 a를 버튼 리프로 뽑고 리프마다 알려 준다 */
  onLeaf: (el: Element, leaf: Leaf) => void;
};

export async function importFile(
  file: File,
  width: number,
  signal: AbortSignal
): Promise<Board> {
  return renderBoard(await readSource(file, signal), null, width, signal, undefined, false);
}

/**
 * 프로젝트 입력 분기(F4-1 D1.2). 버전 마커가 없으면 기존 한 장, v1이면 프레임마다 격리 렌더한다.
 * 모든 프레임이 준비되기 전에는 아무것도 돌려주지 않는다(중간 실패·취소의 부분 결과 없음).
 */
export async function importDocument(
  file: File,
  width: number,
  signal: AbortSignal
): Promise<ImportedDocument> {
  const src = await readSource(file, signal);
  const plan = parseSpec(src.safe.tree);
  if (!plan)
    return { kind: 'single', board: await renderBoard(src, null, width, signal) };
  const common: string[] = [];
  if (src.safe.scripts) common.push(scriptWarning(src.safe.scripts));
  if (src.safe.blocked.size) common.push(blockedWarning(src.safe.blocked.size));
  const done = new Map<SpecState, ImportedFrame>();
  // 한 번에 한 프레임씩. base를 먼저 렌더해 오버레이 높이·합성에 쓴다.
  for (const { variant, state } of renderOrder(plan)) {
    signal.throwIfAborted();
    const at = '후보 ' + variant.id + ' · 상태 ' + state.id;
    const base = state.base ? done.get(state.base)!.board : null;
    const ids = new Set(variant.states.map((s) => s.id));
    const actions: FrameAction[] = [];
    const warnings = [...state.warnings];
    let board: Board;
    try {
      board = await renderBoard(
        src,
        frameHtml(src.safe.tree, plan, variant, state),
        plan.width,
        signal,
        {
          height: base?.artboard.height,
          transparent: !!base,
          onLeaf(el, leaf) {
            const action = actionFor(el, leaf.id, ids, warnings);
            if (action) actions.push(action);
          },
        }
      );
      if (base) {
        board.overlayLayer = board.background;
        board.background = await compose(base, board.overlayLayer);
        board.artboard.background = base.artboard.background;
      }
    } catch (err) {
      if (signal.aborted) throw signal.reason;
      throw Error(at + ': ' + (err instanceof Error ? err.message : String(err)));
    }
    signal.throwIfAborted();
    // 파일 공통 경고 + 이 프레임 경고. 같은 문구는 한 번만 보인다.
    board.warnings = [...new Set([...common, ...warnings, ...board.warnings])];
    done.set(state, {
      stateId: state.id,
      label: state.label,
      kind: state.kind,
      baseStateId: state.base?.id ?? null,
      board,
      actions,
    });
  }
  signal.throwIfAborted();
  return {
    kind: 'spec',
    specVersion: 1,
    width: plan.width,
    variants: plan.variants.map((v) => ({
      id: v.id,
      label: v.label,
      recommended: v.recommended,
      frames: v.states.map((s) => done.get(s)!),
    })),
  };
}

async function renderBoard(
  src: Source,
  frameDoc: string | null,
  width: number,
  signal: AbortSignal,
  frame?: FrameOptions,
  extractBoxes = true
): Promise<Board> {
  const { safe } = src;
  const warnings: string[] = [];
  if (!frame && safe.scripts) warnings.push(scriptWarning(safe.scripts));
  return withSandbox(frameDoc ?? safe.html, width, signal, async (doc) => {
    let height = doc.documentElement.scrollHeight;
    const original: Leaf[] = [];
    const hidden: Element[] = [];
    const shells: HTMLElement[] = [];
    // A static descendant must not disappear behind a newly extracted opaque ancestor.
    let staticPaint = 0;
    const hiddenText: Range[] = [];
    let partial = 0,
      overflow = false;
    const win = doc.defaultView!;
    let root: HTMLElement = doc.body,
      ox = 0,
      oy = 0;
    if (frame) {
      root = doc.querySelector<HTMLElement>('[data-dyh-render="target"]')!;
      let r = root.getBoundingClientRect();
      let shown = !!r.width && !!r.height;
      for (let el: Element | null = root; el && shown; el = el.parentElement) {
        const css = win.getComputedStyle(el);
        shown = css.visibility !== 'hidden' && Number(css.opacity) !== 0;
      }
      if (!shown) throw Error('화면이 숨겨져 있거나 크기가 0이에요');
      if (Math.abs(r.width - width) > 0.5)
        throw Error(
          '렌더 폭 ' + Math.round(r.width) + 'px이 시안 폭 ' + width + 'px과 달라요'
        );
      if (frame.height !== undefined && Math.abs(r.height - frame.height) > 0.5) {
        warnings.push(
          '오버레이 높이 ' +
            Math.round(r.height) +
            'px을 base 높이 ' +
            frame.height +
            'px에 맞췄어요'
        );
        const css = win.getComputedStyle(root);
        const verticalInsets = css.boxSizing === 'content-box'
          ? [css.paddingTop, css.paddingBottom, css.borderTopWidth, css.borderBottomWidth]
              .reduce((sum, value) => sum + parseFloat(value), 0)
          : 0;
        const cssHeight = Math.max(0, frame.height - verticalInsets);
        root.style.setProperty('height', cssHeight + 'px', 'important');
        root.style.setProperty('min-height', '0', 'important');
        root.style.setProperty('max-height', 'none', 'important');
        r = root.getBoundingClientRect();
      }
      // 오버레이는 패딩·테두리가 base보다 커도 base 경계에서 자른다.
      ox = r.left + win.scrollX;
      oy = r.top + win.scrollY;
      height = frame.height ?? Math.round(r.height);
    }
    // 배경색: 프레임(없으면 body)에서 위로 올라가며 처음 보이는 색.
    let background = '#FFFFFF';
    for (let el: Element | null = root; el; el = el.parentElement) {
      const c = color(win.getComputedStyle(el).backgroundColor);
      if (c) {
        background = c;
        break;
      }
    }
    // `line-height: normal` depends on the font; measure one line box once per font.
    const normal = new Map<string, number>();
    function lineHeight(css: CSSStyleDeclaration, size: number) {
      if (css.lineHeight !== 'normal') return parseFloat(css.lineHeight) / size;
      const key = [css.fontStyle, css.fontWeight, size, css.fontFamily].join('|');
      let ratio = normal.get(key);
      if (ratio === undefined) {
        const probe = doc.createElement('div');
        probe.textContent = '가Ag';
        probe.style.cssText =
          'all:initial;position:absolute;visibility:hidden;white-space:nowrap;line-height:normal';
        probe.style.fontStyle = css.fontStyle;
        probe.style.fontWeight = css.fontWeight;
        probe.style.fontSize = size + 'px';
        probe.style.fontFamily = css.fontFamily;
        // Outside <body> so the walk over body children is unaffected.
        doc.documentElement.append(probe);
        ratio = probe.getBoundingClientRect().height / size || 1.2;
        probe.remove();
        normal.set(key, ratio);
      }
      return ratio;
    }
    // Keep each sibling subtree together. CSS ignores z-index on static
    // elements except flex/grid items. Equal layers retain their source order.
    function paintOrder(el: Element, css: CSSStyleDeclaration) {
      if (!extractBoxes || el.childElementCount < 2) return el.childNodes;
      const layout = /flex|grid/.test(css.display);
      const layers = Array.from(el.childNodes, child => {
        const style = child.nodeType === 1 ? win.getComputedStyle(child as Element) : null;
        const positioned = style && style.position !== 'static';
        const z = style && (positioned || layout) ? Number(style.zIndex) || 0 : 0;
        const order = layout && style ? Number(style.order) || 0 : 0;
        return { child, z, order, positioned: Number(!!positioned) };
      });
      if (!layers.some(layer => layer.z || layer.order)) return el.childNodes;
      return layers.sort((a,b) => a.z-b.z || (a.z === 0 ? a.positioned-b.positioned : 0) ||
        a.order-b.order).map(layer => layer.child);
    }
    async function visit(el: Element, run?: Range) {
      const tag = el.localName,
        css = win.getComputedStyle(el),
        r = (run || el).getBoundingClientRect();
      if (
        ['script', 'style', 'title', 'head'].includes(tag) ||
        css.display === 'none' ||
        css.visibility === 'hidden' ||
        Number(css.opacity) === 0
      )
        return;
      if (
        css.transform !== 'none' &&
        !new DOMMatrix(css.transform).isIdentity &&
        (new DOMMatrix(css.transform).b !== 0 ||
          new DOMMatrix(css.transform).c !== 0)
      ) {
        staticPaint++;
        return;
      }
      const field = el as HTMLInputElement;
      const media = ['img', 'svg', 'canvas', 'video'].includes(tag);
      const strokeWidth = run ? 0 : parseFloat(css.borderTopWidth) || 0;
      const fill = run ? null : color(css.backgroundColor);
      const button =
        tag === 'button' ||
        el.getAttribute('role') === 'button' ||
        (tag === 'a' && (fill || strokeWidth || acting(el))) ||
        (tag === 'input' && ['button', 'submit', 'reset'].includes(field.type));
      const input = ['input', 'textarea', 'select'].includes(tag);
      const direct = Array.from(el.childNodes).some(
        (n) => n.nodeType === 3 && n.textContent?.trim()
      );
      const complex =
        (!!frame && !!el.querySelector(actionLink)) ||
        Array.from(el.children).some(
          (c) =>
            ![
              'span',
              'b',
              'i',
              'em',
              'strong',
              'br',
              'small',
              'u',
              'a',
              'code',
            ].includes(c.localName)
        );
      if (
        !run &&
        !media &&
        !button &&
        !input &&
        (!direct || complex || el === root)
      ) {
        const start = original.length, paint = staticPaint;
        for (const child of paintOrder(el, css)) {
          if (child.nodeType === 1) await visit(child as Element);
          else if (child.nodeType === 3 && child.textContent?.trim()) {
            const range = doc.createRange();
            range.selectNodeContents(child);
            await visit(el, range);
          }
        }
        if (!extractBoxes || el === root || !(el instanceof win.HTMLElement) || !r.width || !r.height ||
            r.bottom <= oy || r.right <= ox || r.left >= ox + width || r.top >= oy + height) return;
        const shadow = css.boxShadow === 'none' ? null : css.boxShadow;
        const edges = ['top','right','bottom','left'];
        const borders = edges.map(side => ['width','style','color'].map(prop =>
          css.getPropertyValue('border-' + side + '-' + prop)));
        const border = borders.some(([w]) => parseFloat(w));
        const pseudo = ['::before','::after'].some(part =>
          !['none','normal'].includes(win.getComputedStyle(el, part).content));
        // Paint.radius is one circular pixel value. Do not silently flatten
        // asymmetric corners, ellipses or percentage radii.
        const radii = [css.borderTopLeftRadius, css.borderTopRightRadius,
          css.borderBottomLeftRadius, css.borderBottomRightRadius];
        const uniform = /^([0-9]+(?:\.[0-9]+)?)px$/.test(radii[0]) && radii.every(r => r === radii[0]);
        if (css.backgroundImage !== 'none' || pseudo || ((!uniform || css.clipPath !== 'none') &&
            (fill || border || shadow)) || (border &&
            (css.borderTopStyle !== 'solid' || borders.some(b => b.join() !== borders[0].join()))) ||
            (shadow && (shadow.includes('inset') || /px,/.test(shadow)))) {
          staticPaint++;
          return;
        }
        if (!fill && !shadow && (!border || !color(css.borderTopColor))) return;
        // Keep page-sized backdrops and full-bleed separators on the static layer.
        if (paint !== staticPaint || overflow || original.length >= 2000 ||
            (r.width >= width && (r.height >= height || r.height <= 10)) ||
            css.opacity !== '1' || css.filter !== 'none' || css.backdropFilter !== 'none') {
          if (original.length >= 2000) overflow = true;
          staticPaint++;
          return;
        }
        const bounds = { x: r.x - ox, y: r.y - oy, w: r.width, h: r.height };
        const bbox = { ...bounds, rotation: 0 };
        const style = { fill, stroke: strokeWidth ? color(css.borderTopColor) : null,
          strokeWidth, radius: parseFloat(css.borderTopLeftRadius) || 0, opacity: 1, shadow };
        const box: Leaf = { id: 'box' + (shells.length + 1), kind: 'box', name: tag + ' · box',
          origin: 'imported', source: { tag, selector: pathFor(el), text: null, bbox: bounds },
          bbox, style, text: null, original: { bbox, style, text: null } };
        // Existing single-level group contract: keep inner cards independent in layouts.
        const children = original.slice(start);
        if (children.length && !children.some(n => n.groupId)) {
          box.groupId = 'card-' + box.id;
          for (const child of children) child.groupId = box.groupId;
        }
        original.splice(start, 0, box);
        shells.push(el);
        return;
      }
      if (
        !r.width ||
        !r.height ||
        r.bottom <= oy ||
        r.right <= ox ||
        r.left >= ox + width ||
        r.top >= oy + height
      )
        return;
      if (original.length >= 2000) {
        overflow = true;
        return;
      }
      const rawText = run
        ? run.toString().trim()
        : input
          ? tag === 'select'
            ? (el as HTMLSelectElement).selectedOptions[0]?.text
            : field.value || field.placeholder
          : ((el as HTMLElement).innerText ?? el.textContent)?.trim();
      const content = button && !input && !run && rawText
        ? horizontalButtonText(el, css, rawText, width)
        : rawText;
      const kind = media
        ? 'image'
        : button
          ? 'button'
          : input
            ? 'input'
            : fill || strokeWidth
              ? 'group'
              : 'text';
      const bbox = { x: r.x - ox, y: r.y - oy, w: r.width, h: r.height };
      const size = parseFloat(css.fontSize);
      const padX = parseFloat(css.paddingLeft) + strokeWidth;
      const text = media
        ? null
        : {
            content: content || '',
            fontFamily: css.fontFamily,
            fontSize: size,
            fontWeight: Number(css.fontWeight) || 400,
            color: color(css.color) || '#000000',
            align: (['center', 'right'].includes(css.textAlign)
              ? css.textAlign
              : 'left') as 'left' | 'right' | 'center',
            lineHeight: lineHeight(css, size) || 1.2,
            letterSpacing: parseFloat(css.letterSpacing) || 0,
          };
      const node: Leaf = {
        id: 'n' + (original.length + 1),
        kind,
        name: tag + ' · ' + (content || kind).slice(0, 50),
        origin: 'imported',
        source: { tag, selector: pathFor(el), text: content || null, bbox },
        bbox: { ...bbox, rotation: 0 },
        style: {
          fill,
          stroke: strokeWidth ? color(css.borderTopColor) : null,
          strokeWidth,
          radius: parseFloat(css.borderTopLeftRadius) || 0,
          opacity: Number(css.opacity),
          shadow: css.boxShadow === 'none' ? null : css.boxShadow,
        },
        text,
        inset: {
          x: padX,
          y: parseFloat(css.paddingTop) + strokeWidth,
          w: parseFloat(css.paddingRight) + strokeWidth,
        },
      };
      if (run) {
        node.inset = undefined;
        node.style.shadow = null;
        node.style.radius = 0;
      } else if (direct && !media && el.children.length) partial++;
      if (media) {
        const src =
          tag === 'svg'
            ? svgUrl(new XMLSerializer().serializeToString(el))
            : tag === 'canvas'
              ? (el as HTMLCanvasElement).toDataURL()
              : el.getAttribute(tag === 'video' ? 'poster' : 'src');
        if (src) {
          try {
            node.image = await image(src);
          } catch {
            warnings.push('이미지 해석 실패 · ' + node.id);
          }
        }
        if (!node.image) node.style.fill = '#BDBDBA';
      }
      if (button) {
        for (const icon of el.querySelectorAll('svg,img')) {
          const bounds = icon.getBoundingClientRect();
          if (!bounds.width || !bounds.height) continue;
          const src =
            icon.localName === 'svg'
              ? svgUrl(new XMLSerializer().serializeToString(icon))
              : icon.getAttribute('src');
          if (!src) continue;
          try {
            const bitmap = await image(src);
            (node.icons ??= []).push({
              image: bitmap,
              bbox: {
                x: bounds.x - r.x,
                y: bounds.y - r.y,
                w: bounds.width,
                h: bounds.height,
              },
            });
          } catch {
            warnings.push('버튼 아이콘 해석 실패 · ' + node.id);
          }
        }
      }
      node.original = { bbox: node.bbox, style: node.style, text: node.text };
      original.push(node);
      if (run) hiddenText.push(run);
      else {
        hidden.push(el);
        frame?.onLeaf(el, node);
      }
    }
    // F4 v1: 동작 속성이 있는 보이는 a는 버튼 리프로 뽑는다(일반 HTML은 기존 판정 그대로).
    function acting(el: Element) {
      return !!frame && el.matches(actionLink);
    }
    await visit(root);
    signal.throwIfAborted();
    if (partial)
      warnings.push('부분 서식 ' + partial + '곳을 문단 서식으로 합쳤어요');
    if (overflow) warnings.push('2,000개를 넘는 객체는 배경에 남겼어요');
    if (!frame && safe.blocked.size) warnings.push(blockedWarning(safe.blocked.size));
    // Preserve layout and descendants until all geometry has been measured.
    for (const shell of shells) {
      shell.style.setProperty('background-color', 'transparent', 'important');
      shell.style.setProperty('border-color', 'transparent', 'important');
      shell.style.setProperty('box-shadow', 'none', 'important');
    }
    for (const range of hiddenText) {
      const span = doc.createElement('span');
      range.surroundContents(span);
      hidden.push(span);
    }
    for (const el of hidden)
      (el as HTMLElement).style.setProperty(
        'visibility',
        'hidden',
        'important'
      );
    // SVG image mode renders the isolated document without fetching external resources.
    const xml = new XMLSerializer().serializeToString(doc.documentElement);
    // 문서 전체를 iframe 폭으로 배치하고 viewBox로 프레임 상자만 잘라 찍는다(한 장이면 원점 0·전체 높이).
    const docHeight = Math.max(doc.documentElement.scrollHeight, Math.ceil(oy + height));
    const scale = Math.min(1, 16384 / Math.max(width, height));
    const bitmapWidth = Math.max(1, Math.floor(width * scale)),
      bitmapHeight = Math.max(1, Math.floor(height * scale));
    const raster = await image(
      svgUrl(
        '<svg xmlns="http://www.w3.org/2000/svg" width="' +
          bitmapWidth +
          '" height="' +
          bitmapHeight +
          '" viewBox="' +
          ox +
          ' ' +
          oy +
          ' ' +
          width +
          ' ' +
          height +
          '" preserveAspectRatio="none"><foreignObject width="' +
          width +
          '" height="' +
          docHeight +
          '">' +
          xml +
          '</foreignObject></svg>'
      )
    );
    if (frame && specGate.wait) await specGate.wait();
    signal.throwIfAborted();
    const canvas = document.createElement('canvas');
    canvas.width = bitmapWidth;
    canvas.height = bitmapHeight;
    const ctx = canvas.getContext('2d')!;
    // 오버레이는 채우지 않는다: 투명 배경 위 막·모달의 알파를 그대로 둔다.
    if (!frame?.transparent) {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(raster, 0, 0);
    ctx.getImageData(0, 0, 1, 1);
    return {
      source: {
        fileName: src.fileName,
        viewportWidth: width,
        pageHeight: height,
        sha256: src.sha256,
      },
      artboard: { width, height, background },
      warnings,
      background: canvas,
      original,
    };
  });
}
