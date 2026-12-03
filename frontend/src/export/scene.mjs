export const pixelRatio = (width, height) =>
  Math.min(2, 16384 / Math.max(width, height));

function differences(current, original, prefix = '', fields = [], before = {}) {
  for (const [key, value] of Object.entries(current)) {
    const old = original?.[key],
      path = prefix + key;
    if (value && old && typeof value === 'object' && typeof old === 'object') {
      const nested = {};
      differences(value, old, path + '.', fields, nested);
      if (Object.keys(nested).length) before[key] = nested;
    } else {
      const tolerance =
        /^(bbox\.|style\.(radius|strokeWidth)|text\.(fontSize|letterSpacing))/.test(
          path
        )
          ? 0.5
          : 0;
      if (
        typeof value === 'number' && typeof old === 'number'
          ? Math.abs(value - old) > tolerance
          : value !== old
      ) {
        fields.push(path);
        before[key] = old;
      }
    }
  }
  return { fields, before };
}
export function toScene(nodes, meta) {
  const original = new Map(meta.original.map((n, z) => [n.id, { node: n, z }]));
  const live = new Set(nodes.map((n) => n.id));
  return {
    schema: 'drawyourhtml.scene/v1',
    exportedAt: meta.exportedAt,
    coordinateSystem:
      'css-px, origin=artboard top-left, png-px = value * image.pixelRatio',
    source: meta.source,
    artboard: meta.artboard,
    image: {
      fileName: meta.fileName,
      pixelRatio: pixelRatio(meta.artboard.width, meta.artboard.height),
    },
    nodes: nodes.map(
      ({ id, kind, name, origin, source, bbox, style, text, icons }, z) => {
        const prior = original.get(id);
        const children = ['group', 'button', 'input'].includes(kind)
          ? [
              { kind: 'box', style },
              ...(icons || []).map((icon) => ({
                kind: 'image',
                bbox: icon.bbox,
              })),
              { kind: 'text', text },
            ]
          : [];
        let change = { status: 'added' };
        if (prior) {
          const old = prior.node;
          const diff = differences(
            { bbox, style, text, z },
            { bbox: old.bbox, style: old.style, text: old.text, z: prior.z }
          );
          change = diff.fields.length
            ? { status: 'modified', ...diff }
            : { status: 'unchanged', fields: [], before: {} };
        }
        return {
          id,
          kind,
          name,
          origin,
          source,
          bbox,
          z,
          style,
          text,
          children,
          change,
        };
      }
    ),
    removed: meta.original
      .filter((n) => !live.has(n.id))
      .map(({ id, kind, source }) => ({ id, kind, source })),
    warnings: [...meta.warnings],
  };
}
