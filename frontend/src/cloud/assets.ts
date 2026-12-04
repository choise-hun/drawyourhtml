// 이미지 자산 준비(F5-3 E12, F5-2 W3). 래스터는 WebP로 다시 인코딩하고, 브라우저가 WebP를 못 만들면(Safari, P10)
// PNG 그대로 올린다. WebP·SVG dataURL은 바이트 그대로. 결과는 세션 메모리에 200개까지 둔다(자동 저장마다 재인코딩 방지).
// 로컬 IndexedDB의 이미지는 PNG 그대로 둔다(K2).
import { CloudError } from './api';

export type AssetMime = 'image/webp' | 'image/png' | 'image/svg+xml';
export type Prepared = { hex: string; blob: Blob; mime: AssetMime };

/** 자산 1개 상한(F5-2 W4) */
export const ASSET_LIMIT = 16 * 1024 * 1024;
const CACHE_MAX = 200;
const cache = new Map<string, Promise<Prepared>>();

let webp: boolean | undefined;
/** 1×1 캔버스로 실제 인코딩 결과를 본다(브라우저 이름으로 판정하지 않는다). 세션에 한 번 */
export function webpSupported(): boolean {
  if (webp === undefined) {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    webp = c.toDataURL('image/webp').startsWith('data:image/webp');
  }
  return webp;
}

function parse(dataUrl: string): { mime: string; bytes: Uint8Array<ArrayBuffer> } {
  const comma = dataUrl.indexOf(',');
  const head = dataUrl.slice(5, comma),
    data = dataUrl.slice(comma + 1);
  if (!dataUrl.startsWith('data:') || comma < 0) throw Error('이미지 주소가 dataURL이 아니에요.');
  const [mime, ...params] = head.split(';');
  if (params.includes('base64')) {
    const bin = atob(data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { mime: mime.toLowerCase(), bytes };
  }
  return { mime: mime.toLowerCase(), bytes: new TextEncoder().encode(decodeURIComponent(data)) };
}

async function canvasEncode(dataUrl: string): Promise<Blob> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  c.getContext('2d')!.drawImage(img, 0, 0);
  return new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(Error('이미지를 인코딩하지 못했어요.'))), 'image/webp')
  );
}

async function hexOf(blob: Blob) {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function prepare(dataUrl: string, encode?: (dataUrl: string) => Promise<Blob>): Promise<Prepared> {
  const { mime, bytes } = parse(dataUrl);
  let blob: Blob, out: AssetMime;
  if (mime === 'image/svg+xml' || mime === 'image/webp') {
    out = mime;
    blob = new Blob([bytes], { type: mime });
  } else {
    // 기본 인코더면 WebP 미지원 브라우저에서 인코딩 자체를 건너뛴다(PNG 그대로).
    const encoded =
      encode || mime !== 'image/png' || webpSupported() ? await (encode ?? canvasEncode)(dataUrl) : null;
    if (encoded?.type === 'image/webp') {
      out = 'image/webp';
      blob = encoded;
    } else if (mime === 'image/png') {
      out = 'image/png';
      blob = new Blob([bytes], { type: out });
    } else if (encoded?.type === 'image/png') {
      out = 'image/png';
      blob = encoded;
    } else throw Error('올릴 수 없는 이미지 형식이에요: ' + mime);
  }
  if (blob.size > ASSET_LIMIT)
    throw new CloudError(413, 'PAYLOAD_TOO_LARGE', '이미지가 너무 커요.', { limitBytes: ASSET_LIMIT });
  return { hex: await hexOf(blob), blob, mime: out };
}

export function prepareAsset(
  dataUrl: string,
  encode?: (dataUrl: string) => Promise<Blob>
): Promise<Prepared> {
  const hit = cache.get(dataUrl);
  if (hit) {
    // 최근에 쓴 것을 뒤로 옮긴다(LRU).
    cache.delete(dataUrl);
    cache.set(dataUrl, hit);
    return hit;
  }
  const job = prepare(dataUrl, encode);
  cache.set(dataUrl, job);
  job.catch(() => cache.get(dataUrl) === job && cache.delete(dataUrl));
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
  return job;
}

// ── 받은 이미지(R12) 검증(F5-4 §3.1). MIME 허용 목록 → 실제 바이트 ≤16 MiB → 경로와 SHA-256 일치 →
// 브라우저가 만든 dataURL → 이미지 컨텍스트 디코딩. 하나라도 실패하면 그 묶음 전체 실패다.
const MIMES: AssetMime[] = ['image/webp', 'image/png', 'image/svg+xml'];

async function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error ?? Error('이미지를 읽지 못했어요.'));
    r.readAsDataURL(blob);
  });
}
/** 이미지 요소로만 해석한다(SVG도 문서로 열지 않는다, 불변식 4). */
async function decodeImage(dataUrl: string) {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
}

export async function readAsset(
  blob: Blob,
  hex: string,
  opts: { toUrl?: (b: Blob) => Promise<string>; decode?: (url: string) => Promise<void> } = {}
): Promise<string> {
  const mime = blob.type.toLowerCase() as AssetMime;
  if (!MIMES.includes(mime)) throw new CloudError(415, 'UNSUPPORTED_MEDIA_TYPE', '지원하지 않는 이미지 형식이에요.', null);
  if (blob.size > ASSET_LIMIT)
    throw new CloudError(413, 'PAYLOAD_TOO_LARGE', '이미지가 너무 커요.', { limitBytes: ASSET_LIMIT });
  if ((await hexOf(blob)) !== hex)
    throw new CloudError(400, 'ASSET_HASH_MISMATCH', '이미지 내용이 주소와 달라요.', null);
  const url = await (opts.toUrl ?? toDataUrl)(new Blob([blob], { type: mime }));
  if (!url.startsWith('data:' + mime)) throw Error('이미지 주소를 만들지 못했어요.');
  try {
    await (opts.decode ?? decodeImage)(url);
  } catch {
    throw Error('이미지를 해석하지 못했어요.');
  }
  return url;
}
