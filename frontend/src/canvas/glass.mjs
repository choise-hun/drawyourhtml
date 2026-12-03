// F3-3 글래스 재질(FR-GLS-01). 캔버스에는 backdrop-filter가 없으므로
// 상자 아래 배경 이미지를 잘라 흐리게 한 그림을 깔아 흉내 낸다(SP-3).
// 순수 함수(프리셋·값 변환·요청 키)는 Node 단위 테스트에서도 읽는다.

/** 상자류만 재질을 바꿀 수 있다(글자·이미지 전용 객체 제외). */
export const GLASS_KINDS = ['box', 'group', 'button', 'input', 'mask'];

/** 프리셋 3(시안 정할 것 4 후보 A): 흐림 px · 채움 % · 테두리 빛 % */
export const GLASS_PRESETS = [
  { name: '밝게', blur: 12, tint: 30, light: 45 },
  { name: '맑게', blur: 20, tint: 15, light: 25 },
  { name: '뿌옇게', blur: 28, tint: 55, light: 60 },
];

/** 막대 범위 */
export const GLASS_LIMITS = { blur: 40, tint: 100, light: 100 };

const HEX = /^#[\da-f]{6}$/i;

/**
 * 일반 → 글래스로 바꿀 때의 `style.glass`. 유리 색은 지금 채움색(`#RRGGBB`이 아니면 흰색),
 * 값은 첫 프리셋(`밝게`). 퍼센트는 0–1로 저장한다(요구사항 §5).
 */
export function glassFor(style, preset = GLASS_PRESETS[0]) {
  return {
    blur: preset.blur,
    tint: style.glass?.tint ?? (HEX.test(style.fill || '') ? style.fill.toUpperCase() : '#FFFFFF'),
    tintOpacity: preset.tint / 100,
    highlight: preset.light / 100,
  };
}

/** 지금 값과 같은 프리셋 이름(없으면 null) */
export function presetOf(glass) {
  const hit = GLASS_PRESETS.find(
    (p) =>
      p.blur === glass.blur &&
      Math.round(glass.tintOpacity * 100) === p.tint &&
      Math.round(glass.highlight * 100) === p.light
  );
  return hit ? hit.name : null;
}

/** `일반`으로 되돌린 style: `glass` 키 자체를 없앤다(`null`로 두면 변경 판정이 오판). */
export function withoutGlass(style) {
  const { glass, ...rest } = style;
  return rest;
}

/**
 * 흐림 그림이 무엇에 따라 달라지는지 = 요청 키. 위치·크기·곡률·흐림이 같으면 같은 그림이다
 * (채움·빛·유리 색은 그 위에 덧칠하므로 다시 만들 필요 없음). 키가 바뀐 뒤 도착한 결과는 버린다.
 */
export function glassKey(node) {
  const g = node.style.glass;
  if (!g) return null;
  const { x, y, w, h } = node.bbox;
  return [x, y, w, h, node.style.radius, g.blur].map((v) => Math.round(v * 100) / 100).join(',');
}

/** `#RRGGBB` + 0–1 → `rgba()` */
export function rgba(hex, alpha) {
  const n = parseInt((HEX.test(hex) ? hex : '#FFFFFF').slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${alpha})`;
}

/** 흐림 그림의 최대 픽셀 수. 흐린 그림은 저해상도로 만들어 늘려도 티가 나지 않는다. */
export const GLASS_MAX_PIXELS = 1_000_000;

/** 테스트 창구: E2E가 생성 완료 순서를 붙잡아 늦은 결과를 재현한다(운영 빌드는 쓰지 않음). */
/** @type {{ wait: null | (() => Promise<void>) }} */
export const glassGate = { wait: null };

/**
 * 배경(`board.background`)에서 상자 자리를 잘라 흐리게 한 캔버스를 만든다. 비동기:
 * 한 번 쉬어(다른 입력이 먼저 처리되게) 그린다. 흐림 필터를 못 쓰거나 캔버스를 못 만들면 던진다.
 * 반환 캔버스는 상자 크기 × `scale`이고 곡률대로 모서리를 잘라 둔다.
 */
export async function blurBackdrop(board, node) {
  await new Promise((r) => setTimeout(r, 0));
  if (glassGate.wait) await glassGate.wait();
  const { bbox, style } = node;
  const g = style.glass;
  const bg = board.background;
  const rx = bg.width / board.artboard.width; // 가로 배경 px / CSS px
  const ry = bg.height / board.artboard.height; // 세로 배경 px / CSS px
  const scale = Math.min(1, Math.sqrt(GLASS_MAX_PIXELS / Math.max(1, bbox.w * bbox.h)));
  const w = Math.max(1, Math.round(bbox.w * scale)),
    h = Math.max(1, Math.round(bbox.h * scale));
  // 흐림이 가장자리에서 투명으로 번지지 않게 흐림 반경의 2배만큼 넓게 잘라 흐린 뒤 가운데만 쓴다.
  const pad = Math.ceil(g.blur * 2 * scale);
  const wide = document.createElement('canvas');
  wide.width = w + 2 * pad;
  wide.height = h + 2 * pad;
  const wctx = wide.getContext('2d');
  if (!wctx) throw Error('캔버스를 만들지 못했어요');
  if (g.blur > 0) {
    if (!('filter' in wctx)) throw Error('흐림 필터를 쓸 수 없어요');
    const filter = `blur(${g.blur * scale}px)`;
    wctx.filter = filter;
    if (wctx.filter !== filter) throw Error('흐림 필터를 쓸 수 없어요');
  }
  const kx = rx / scale, // 가로 결과 px → 배경 px
    ky = ry / scale; // 세로 결과 px → 배경 px
  wctx.drawImage(
    bg,
    (bbox.x - pad / scale) * rx,
    (bbox.y - pad / scale) * ry,
    wide.width * kx,
    wide.height * ky,
    0,
    0,
    wide.width,
    wide.height
  );
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  if (!ctx) throw Error('캔버스를 만들지 못했어요');
  const r = Math.min(style.radius * scale, w / 2, h / 2);
  ctx.beginPath();
  ctx.roundRect(0, 0, w, h, r);
  ctx.clip();
  ctx.drawImage(wide, pad, pad, w, h, 0, 0, w, h);
  return out;
}
