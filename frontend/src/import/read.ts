import { color, type Board, type Leaf } from '../model';
import { sandboxDocument, withSandbox } from './sandbox';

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

export async function importFile(
  file: File,
  width: number,
  signal: AbortSignal
): Promise<Board> {
  if (!/\.html?$/i.test(file.name) || file.size > 5 * 1024 * 1024)
    throw Error('5MB 이하의 .html 또는 .htm 파일을 선택해 주세요.');
  const bytes = await file.arrayBuffer();
  signal.throwIfAborted();
  const sha = await crypto.subtle.digest('SHA-256', bytes);
  const safe = sandboxDocument(new TextDecoder().decode(bytes));
  const warnings: string[] = [];
  if (safe.scripts)
    warnings.push(
      '스크립트로 그리는 부분은 보이지 않을 수 있어요 (' + safe.scripts + '개)'
    );
  return withSandbox(safe.html, width, signal, async (doc) => {
    const height = doc.documentElement.scrollHeight;
    const original: Leaf[] = [];
    const hidden: Element[] = [];
    const hiddenText: Range[] = [];
    let partial = 0,
      overflow = false;
    const win = doc.defaultView!;
    const background =
      color(win.getComputedStyle(doc.body).backgroundColor) ||
      color(win.getComputedStyle(doc.documentElement).backgroundColor) ||
      '#FFFFFF';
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
      )
        return;
      const field = el as HTMLInputElement;
      const media = ['img', 'svg', 'canvas', 'video'].includes(tag);
      const strokeWidth = run ? 0 : parseFloat(css.borderTopWidth) || 0;
      const fill = run ? null : color(css.backgroundColor);
      const button =
        tag === 'button' ||
        el.getAttribute('role') === 'button' ||
        (tag === 'a' && (fill || strokeWidth)) ||
        (tag === 'input' && ['button', 'submit', 'reset'].includes(field.type));
      const input = ['input', 'textarea', 'select'].includes(tag);
      const direct = Array.from(el.childNodes).some(
        (n) => n.nodeType === 3 && n.textContent?.trim()
      );
      const complex = Array.from(el.children).some(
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
        (!direct || complex || el === doc.body)
      ) {
        for (const child of el.childNodes) {
          if (child.nodeType === 1) await visit(child as Element);
          else if (child.nodeType === 3 && child.textContent?.trim()) {
            const range = doc.createRange();
            range.selectNodeContents(child);
            await visit(el, range);
          }
        }
        return;
      }
      if (
        !r.width ||
        !r.height ||
        r.bottom <= 0 ||
        r.right <= 0 ||
        r.left >= width ||
        r.top >= height
      )
        return;
      if (original.length >= 2000) {
        overflow = true;
        return;
      }
      const content = run
        ? run.toString().trim()
        : input
          ? tag === 'select'
            ? (el as HTMLSelectElement).selectedOptions[0]?.text
            : field.value || field.placeholder
          : ((el as HTMLElement).innerText ?? el.textContent)?.trim();
      const kind = media
        ? 'image'
        : button
          ? 'button'
          : input
            ? 'input'
            : fill || strokeWidth
              ? 'group'
              : 'text';
      const bbox = { x: r.x, y: r.y, w: r.width, h: r.height };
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
      else hidden.push(el);
    }
    await visit(doc.body);
    signal.throwIfAborted();
    if (partial)
      warnings.push('부분 서식 ' + partial + '곳을 문단 서식으로 합쳤어요');
    if (overflow) warnings.push('2,000개를 넘는 객체는 배경에 남겼어요');
    if (safe.blocked.size)
      warnings.push('외부 리소스 ' + safe.blocked.size + '건 차단됨');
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
    const scale = Math.min(1, 16384 / Math.max(width, height));
    const bitmapWidth = Math.max(1, Math.floor(width * scale)),
      bitmapHeight = Math.max(1, Math.floor(height * scale));
    const raster = await image(
      svgUrl(
        '<svg xmlns="http://www.w3.org/2000/svg" width="' +
          bitmapWidth +
          '" height="' +
          bitmapHeight +
          '" viewBox="0 0 ' +
          width +
          ' ' +
          height +
          '" preserveAspectRatio="none"><foreignObject width="' +
          width +
          '" height="' +
          height +
          '">' +
          xml +
          '</foreignObject></svg>'
      )
    );
    const canvas = document.createElement('canvas');
    canvas.width = bitmapWidth;
    canvas.height = bitmapHeight;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(raster, 0, 0);
    ctx.getImageData(0, 0, 1, 1);
    return {
      source: {
        fileName: file.name,
        viewportWidth: width,
        pageHeight: height,
        sha256: Array.from(new Uint8Array(sha), (v) =>
          v.toString(16).padStart(2, '0')
        ).join(''),
      },
      artboard: { width, height, background },
      warnings,
      background: canvas,
      original,
    };
  });
}
