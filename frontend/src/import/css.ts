import { parse, walk, generate } from 'css-tree';

// Keep local CSS, including media queries and gradients. Remove resource references
// before the browser's style resolver sees them. The iframe also enforces a CSP.
export function localCss(
  css: string,
  context: 'stylesheet' | 'declarationList',
  blocked: Set<string>
) {
  const tree = parse(css, { context, parseCustomProperty: true });
  const local = (url: string) => /^(?:data:|#)/i.test(url);
  walk(tree, function (node, item, list) {
    if (node.type === 'Atrule' && node.name.toLowerCase() === 'import') {
      if (node.prelude)
        walk(node.prelude, (part) => {
          if (part.type === 'String' || part.type === 'Url')
            blocked.add(part.value);
        });
      list.remove(item);
      return this.skip;
    }
    if (node.type === 'Url' && !local(node.value)) {
      blocked.add(node.value);
      node.value = 'data:,';
    }
    if (
      node.type === 'Function' &&
      ['image-set', '-webkit-image-set', 'image', 'src'].includes(
        node.name.toLowerCase()
      )
    ) {
      for (const child of node.children) {
        if (child.type === 'String' && !local(child.value)) {
          blocked.add(child.value);
          child.value = 'data:,';
        }
      }
    }
  });
  return generate(tree);
}
