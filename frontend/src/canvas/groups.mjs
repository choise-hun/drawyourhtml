/**
 * 사용자 그룹 (FR-GRP-01·02). 순수 함수 — 캔버스·상태를 모른다.
 * 그룹은 한 단계만이다: 리프마다 선택 필드 `groupId` 하나, 그룹 안 그룹은 없다.
 * 입력 배열·리프는 바꾸지 않고, 바뀐 리프만 새 객체로 만든다(실행 취소 스냅샷·렌더 캐시가 참조 비교).
 */

/** @template {{ id: string, groupId?: string }} L @param {L} n @returns {L} `groupId` 키 자체를 뺀 리프 */
function without(n) {
  const { groupId: _groupId, ...rest } = n;
  return /** @type {L} */ (rest);
}

/**
 * 고른 리프들을 새 그룹 `groupId`로 묶는다. 이미 다른 그룹이던 리프는 그 그룹에서 빠진다(합치기).
 * z는 고른 것 중 맨 위 리프 자리로 모으고, 고른 리프끼리의 순서는 유지한다.
 * 2개 미만이거나 이미 정확히 그 묶음 하나뿐이면 입력을 그대로 돌려준다(같은 결과는 기록하지 않는다).
 * @template {{ id: string, groupId?: string }} L
 * @param {L[]} nodes 아래 → 위 순서
 * @param {string[]} ids
 * @param {string} groupId 새 그룹 id
 * @returns {L[]}
 */
export function groupNodes(nodes, ids, groupId) {
  const pick = new Set(ids);
  const picked = nodes.filter((n) => pick.has(n.id));
  if (picked.length < 2) return nodes;
  const first = picked[0].groupId;
  if (
    first &&
    picked.every((n) => n.groupId === first) &&
    !nodes.some((n) => !pick.has(n.id) && n.groupId === first)
  )
    return nodes;
  const top = nodes.reduce((at, n, i) => (pick.has(n.id) ? i : at), -1);
  const out = [];
  nodes.forEach((n, i) => {
    if (!pick.has(n.id)) out.push(n);
    if (i === top) for (const p of picked) out.push({ ...p, groupId });
  });
  return tidy(out);
}

/**
 * 고른 리프가 속한 그룹을 통째로 푼다(묶음 중 하나만 골라도 그 그룹 전체). 그룹이 없으면 입력 그대로.
 * @template {{ id: string, groupId?: string }} L
 * @param {L[]} nodes
 * @param {string[]} ids
 * @returns {L[]}
 */
export function ungroupNodes(nodes, ids) {
  const pick = new Set(ids);
  const groups = new Set(
    nodes.filter((n) => pick.has(n.id) && n.groupId).map((n) => n.groupId)
  );
  if (!groups.size) return nodes;
  return nodes.map((n) => (n.groupId && groups.has(n.groupId) ? without(n) : n));
}

/**
 * 구성원이 1개 이하로 줄어든 그룹을 없앤다(삭제·파츠 일부 저장 뒤). 바뀐 게 없으면 입력 그대로.
 * @template {{ id: string, groupId?: string }} L
 * @param {L[]} nodes
 * @returns {L[]}
 */
export function tidy(nodes) {
  const count = new Map();
  for (const n of nodes)
    if (n.groupId) count.set(n.groupId, (count.get(n.groupId) || 0) + 1);
  if (![...count.values()].some((c) => c < 2)) return nodes;
  return nodes.map((n) => (n.groupId && count.get(n.groupId) < 2 ? without(n) : n));
}

/**
 * 선택을 그룹 단위로 넓힌다: 고른 리프가 그룹에 속하면 그 그룹의 모든 리프를 더한다. 결과는 `nodes` 순서.
 * @param {{ id: string, groupId?: string }[]} nodes
 * @param {string[]} ids
 * @returns {string[]}
 */
export function expandSelection(nodes, ids) {
  const pick = new Set(ids);
  const groups = new Set(
    nodes.filter((n) => pick.has(n.id) && n.groupId).map((n) => n.groupId)
  );
  return nodes
    .filter((n) => pick.has(n.id) || (n.groupId && groups.has(n.groupId)))
    .map((n) => n.id);
}

/**
 * 그룹 id를 새로 매긴다(파츠를 놓을 때마다 다른 그룹이 되게). 그룹 없는 리프는 그대로.
 * @template {{ groupId?: string }} L
 * @param {L[]} nodes
 * @param {() => string} makeId
 * @returns {L[]}
 */
export function regroupIds(nodes, makeId) {
  const map = new Map();
  return nodes.map((n) => {
    if (!n.groupId) return n;
    if (!map.has(n.groupId)) map.set(n.groupId, makeId());
    return { ...n, groupId: map.get(n.groupId) };
  });
}

/**
 * 다음 그룹 이름 `그룹 N`. N은 지금까지 쓴 `그룹 N` 이름 중 가장 큰 수 + 1(풀었던 그룹 번호도 다시 쓰지 않는다).
 * @param {Iterable<string>} names
 */
export function nextGroupName(names) {
  let max = 0;
  for (const name of names) {
    const m = /^그룹 (\d+)$/.exec(name);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return '그룹 ' + (max + 1);
}

/**
 * 레이어 목록 행(위 → 아래). 그룹은 맨 위 구성원 자리에 한 행으로, 구성원은 그 아래 위 → 아래 순서로.
 * @template {{ id: string, groupId?: string }} L
 * @param {L[]} nodes 아래 → 위 순서
 * @returns {({ type: 'leaf', node: L } | { type: 'group', id: string, children: L[] })[]}
 */
export function layerRows(nodes) {
  const rows = [];
  const seen = new Set();
  const top = nodes.slice().reverse();
  for (const n of top) {
    if (!n.groupId) rows.push({ type: 'leaf', node: n });
    else if (!seen.has(n.groupId)) {
      seen.add(n.groupId);
      rows.push({
        type: 'group',
        id: n.groupId,
        children: top.filter((m) => m.groupId === n.groupId),
      });
    }
  }
  return rows;
}
