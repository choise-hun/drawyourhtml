export const pixelRatio = (width, height) =>
  Math.min(2, 16384 / Math.max(width, height));

function differences(current, original, prefix = '', fields = [], before = {}) {
  // 선택 필드(F3 `style.glass`)는 한쪽에만 있을 수 있다: 원본에만 있던 키도 비교한다.
  const keys = new Set(Object.keys(current));
  for (const key of Object.keys(original ?? {})) if (original[key] !== undefined) keys.add(key);
  for (const key of keys) {
    const value = current[key];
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
        // 원본에 없던 선택 필드는 JSON에서 사라지지 않게 null로 적는다.
        before[key] = old === undefined ? null : old;
      }
    }
  }
  return { fields, before };
}
/**
 * 사용자 그룹 묶음(F3-2): 리프가 처음 나오는 순서(아래 → 위)로, 이름은 `meta.groups` 이름표에서,
 * `bbox`는 구성원 상자를 모두 감싸는 사각형. 그룹이 없으면 `[]`.
 */
function groupsOf(nodes, names = []) {
  const name = new Map(names.map((g) => [g.id, g.name]));
  const boxes = new Map();
  for (const { groupId, bbox } of nodes) {
    if (!groupId) continue;
    const b = boxes.get(groupId);
    if (!b) boxes.set(groupId, { x0: bbox.x, y0: bbox.y, x1: bbox.x + bbox.w, y1: bbox.y + bbox.h });
    else {
      b.x0 = Math.min(b.x0, bbox.x);
      b.y0 = Math.min(b.y0, bbox.y);
      b.x1 = Math.max(b.x1, bbox.x + bbox.w);
      b.y1 = Math.max(b.y1, bbox.y + bbox.h);
    }
  }
  return [...boxes].map(([id, b]) => ({
    id,
    name: name.get(id) ?? '그룹',
    bbox: { x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 },
  }));
}
export function toScene(nodes, meta) {
  const original = new Map(meta.original.map((n, z) => [n.id, { node: n, z }]));
  const live = new Set(nodes.map((n) => n.id));
  // Stacking changes only when imported nodes that still exist change their
  // relative order. Deleting or adding other nodes shifts `z` but is not a
  // change of this node (DEF-002).
  const rank = (list) =>
    new Map(
      list
        .filter((n) => live.has(n.id) && original.has(n.id))
        .map((n, i) => [n.id, i])
    );
  const before = rank(meta.original),
    after = rank(nodes);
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
    // F4-3 §3(R13): 표준 문서의 현재 후보·상태. 명시적으로 받은 경우에만 쓴다(일반 HTML·이관 작업은 키 없음).
    ...(meta.frame
      ? {
          frame: {
            variantId: meta.frame.variantId,
            stateId: meta.frame.stateId,
            kind: meta.frame.kind,
            baseStateId: meta.frame.baseStateId ?? null,
          },
        }
      : {}),
    nodes: nodes.map(
      ({ id, kind, name, origin, source, bbox, style, text, icons, groupId, drawing }, z) => {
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
            { bbox, style, text },
            { bbox: old.bbox, style: old.style, text: old.text }
          );
          if (before.get(id) !== after.get(id)) {
            diff.fields.push('z');
            diff.before.z = prior.z;
          }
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
          ...(drawing ? { drawing } : {}),
          children,
          groupId: groupId ?? null,
          change,
        };
      }
    ),
    groups: groupsOf(nodes, meta.groups),
    removed: meta.original
      .filter((n) => !live.has(n.id))
      .map(({ id, kind, source }) => ({ id, kind, source })),
    warnings: [...meta.warnings],
  };
}
