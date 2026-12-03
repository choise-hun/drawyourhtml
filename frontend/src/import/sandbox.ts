import {
  parse,
  parseFragment,
  serialize,
  type DefaultTreeAdapterTypes as AST,
} from 'parse5';

import { localCss } from './css';

// Parse without a browsing context. Remove navigation and embedded documents before assigning srcdoc.
export function sandboxDocument(input: string) {
  const tree = parse(input);
  const blocked = new Set<string>();
  let scripts = 0;
  function clean(parent: AST.ParentNode) {
    parent.childNodes = parent.childNodes.filter((node) => {
      if (!('tagName' in node)) return true;
      const tag = node.tagName.toLowerCase();
      if (tag === 'script') scripts++;
      if (tag === 'style')
        for (const child of node.childNodes)
          if (child.nodeName === '#text' && 'value' in child)
            child.value = localCss(child.value, 'stylesheet', blocked);
      for (const attr of node.attrs)
        if (attr.name === 'style')
          attr.value = localCss(attr.value, 'declarationList', blocked);
      if (tag === 'link')
        blocked.add(node.attrs.find((a) => a.name === 'href')?.value || 'link');
      if (
        [
          'script',
          'meta',
          'link',
          'base',
          'iframe',
          'frame',
          'frameset',
          'object',
          'embed',
          'portal',
          'template',
          'noscript',
          'foreignobject',
          'animate',
          'set',
          'animatetransform',
          'animatemotion',
        ].includes(tag)
      )
        return false;
      node.attrs = node.attrs.filter((a) => {
        if (
          a.name.startsWith('on') ||
          [
            'autofocus',
            'is',
            'srcdoc',
            'action',
            'formaction',
            'ping',
          ].includes(a.name)
        )
          return false;
        if (
          ['src', 'href', 'poster', 'srcset', 'background', 'data'].includes(
            a.name
          )
        ) {
          if (a.name === 'href' && a.value.startsWith('#')) return true;
          if (
            ['src', 'href', 'poster'].includes(a.name) &&
            /^data:image\//i.test(a.value)
          )
            return true;
          if (a.value && tag !== 'a') blocked.add(a.value);
          return false;
        }
        return true;
      });
      clean(node);
      return true;
    });
  }
  clean(tree);
  const csp =
    "default-src 'none'; style-src 'unsafe-inline' data:; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";
  const root = tree.childNodes.find(
    (n) => 'tagName' in n && n.tagName === 'html'
  ) as AST.Element;
  const head = root.childNodes.find(
    (n) => 'tagName' in n && n.tagName === 'head'
  ) as AST.Element;
  head.childNodes.unshift(
    ...parseFragment(
      '<meta http-equiv="Content-Security-Policy" content="' + csp + '">'
    ).childNodes
  );
  const html = serialize(tree);
  return { html, blocked, scripts };
}

export async function withSandbox<T>(
  input: string,
  width: number,
  signal: AbortSignal,
  read: (doc: Document) => Promise<T>
) {
  const frame = document.createElement('iframe');
  frame.title = '가져오기 렌더';
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.style.cssText =
    'position:fixed;left:-100000px;top:0;border:0;pointer-events:none;width:' +
    width +
    'px;height:1px';
  const loaded = new Promise<void>(
    (resolve) => (frame.onload = () => resolve())
  );
  const aborted = new Promise<never>((_, reject) =>
    signal.addEventListener('abort', () => reject(signal.reason), {
      once: true,
    })
  );
  signal.throwIfAborted();
  frame.srcdoc = input;
  document.body.append(frame);
  try {
    return await Promise.race([
      aborted,
      (async () => {
        await loaded;
        signal.throwIfAborted();
        const doc = frame.contentDocument!;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            Promise.all([
              doc.fonts.ready,
              ...Array.from(doc.images, (i) =>
                i.decode().catch(() => undefined)
              ),
            ]),
            new Promise((r) => (timer = setTimeout(r, 5000))),
          ]);
        } finally {
          clearTimeout(timer);
        }
        frame.style.height =
          Math.max(1, doc.documentElement.scrollHeight) + 'px';
        await new Promise(requestAnimationFrame);
        signal.throwIfAborted();
        return read(doc);
      })(),
    ]);
  } finally {
    frame.remove();
  }
}
