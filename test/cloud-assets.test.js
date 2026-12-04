// F5-3 U2: prepareAsset·webpSupported 단위 테스트(명세 §7, Safari P10 폴백 포함).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { registerHooks } = require('node:module');
const { pathToFileURL } = require('node:url');

const SRC = pathToFileURL(path.join(__dirname, '..', 'frontend', 'src')).href;
registerHooks({
  resolve(spec, ctx, next) {
    try {
      return next(spec, ctx);
    } catch (err) {
      if (/^\.\.?\//.test(spec) && !/\.[cm]?[jt]sx?$/.test(spec))
        return next(spec + '.ts', ctx);
      throw err;
    }
  },
  load(url, ctx, next) {
    const out = next(url, ctx);
    const pathname = new URL(url).pathname;
    if (!url.startsWith(SRC) || !pathname.endsWith('.ts')) return out;
    if (pathname.endsWith('/cloud/api.ts')) {
      const src = Buffer.isBuffer(out.source) ? out.source.toString('utf8') : String(out.source);
      return { ...out, format: 'module-typescript', source: stripParamProps(src) };
    }
    return { ...out, format: 'module-typescript' };
  },
});

function stripParamProps(src) {
  return src
    .replace(
      /constructor\(\s*readonly status: number,\s*readonly code: string,\s*message: string,\s*readonly detail: unknown\s*\)\s*\{/,
      'status: number; code: string; detail: unknown;\n  constructor(status: number, code: string, message: string, detail: unknown) {'
    )
    .replace("this.name = 'CloudError';", "this.name = 'CloudError'; this.status = status; this.code = code; this.detail = detail;")
    .replace(
      /constructor\(\s*private base: string,\s*private auth: Auth,\s*private fetchImpl: typeof fetch = \(\.\.\.a\) => fetch\(\.\.\.a\)\s*\)\s*\{\}/,
      'private base: string; private auth: Auth; private fetchImpl: typeof fetch;\n  constructor(base: string, auth: Auth, fetchImpl: typeof fetch = (...a) => fetch(...a)) { this.base = base; this.auth = auth; this.fetchImpl = fetchImpl; }'
    );
}

const load = (tag = '') => import(SRC + '/cloud/assets.ts' + (tag ? '?t=' + tag : ''));

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

test('U2: WebP 지원 시 PNG를 WebP로 인코딩하고, 같은 dataURL 두 번째 호출은 캐시한다', async () => {
  const { prepareAsset } = await load('u2-webp');
  const pngUrl = 'data:image/png;base64,' + Buffer.from('raw-png-bytes').toString('base64');
  const webpBytes = Buffer.from('encoded-webp-bytes');
  let encodeCalls = 0;
  const encode = async () => {
    encodeCalls++;
    return new Blob([webpBytes], { type: 'image/webp' });
  };

  const first = await prepareAsset(pngUrl, encode);
  const second = await prepareAsset(pngUrl, encode);

  assert.equal(encodeCalls, 1);
  assert.equal(first.mime, 'image/webp');
  assert.equal(first.blob.type, 'image/webp');
  assert.equal(first.hex, sha256(webpBytes));
  assert.strictEqual(first, second);
});

test('U2: WebP 미지원(Safari P10) 시 PNG 원본 바이트 그대로 폴백한다', async () => {
  const { prepareAsset } = await load('u2-png-fallback');
  const rawPng = Buffer.from('original-png-bytes');
  const pngUrl = 'data:image/png;base64,' + rawPng.toString('base64');
  const encode = async () => new Blob([Buffer.from('reencoded-png')], { type: 'image/png' });

  const out = await prepareAsset(pngUrl, encode);
  assert.equal(out.mime, 'image/png');
  assert.equal(out.blob.type, 'image/png');
  assert.equal(out.hex, sha256(rawPng));
});

test('U2: SVG·WebP dataURL은 인코더 호출 없이 바이트 그대로 사용한다', async () => {
  const { prepareAsset } = await load('u2-passthrough');
  let encodeCalls = 0;
  const encode = async () => {
    encodeCalls++;
    return new Blob([], { type: 'image/webp' });
  };

  const svgText = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>';
  const svgUrl = 'data:image/svg+xml;utf8,' + encodeURIComponent(svgText);
  const svgOut = await prepareAsset(svgUrl, encode);
  assert.equal(svgOut.mime, 'image/svg+xml');
  assert.equal(svgOut.hex, sha256(Buffer.from(svgText, 'utf8')));

  const rawWebp = Buffer.from('RIFFWEBPV8');
  const webpUrl = 'data:image/webp;base64,' + rawWebp.toString('base64');
  const webpOut = await prepareAsset(webpUrl, encode);
  assert.equal(webpOut.mime, 'image/webp');
  assert.equal(webpOut.hex, sha256(rawWebp));
  assert.equal(encodeCalls, 0);
});

test('U2: 16 MiB 초과 자산은 413 PAYLOAD_TOO_LARGE로 거부하고 캐시에 남기지 않는다', async () => {
  const { prepareAsset, ASSET_LIMIT } = await load('u2-limit');
  const pngUrl = 'data:image/png;base64,' + Buffer.from('tiny').toString('base64');
  let encodeCalls = 0;
  const over = async () => {
    encodeCalls++;
    return new Blob([new Uint8Array(ASSET_LIMIT + 1)], { type: 'image/webp' });
  };

  await assert.rejects(prepareAsset(pngUrl, over), (err) => {
    assert.equal(err.status, 413);
    assert.equal(err.code, 'PAYLOAD_TOO_LARGE');
    return true;
  });

  // 실패한 요청은 캐시에서 지워지므로 다음 호출에 다시 시도한다
  const ok = await prepareAsset(pngUrl, async () => {
    encodeCalls++;
    return new Blob([Buffer.from('ok-webp')], { type: 'image/webp' });
  });
  assert.equal(encodeCalls, 2);
  assert.equal(ok.mime, 'image/webp');
});

test('U2: webpSupported는 1x1 캔버스 결과로 지원 여부를 판정한다', async () => {
  const prevDoc = globalThis.document;
  try {
    globalThis.document = {
      createElement: () => ({ width: 0, height: 0, toDataURL: () => 'data:image/webp;base64,AA' }),
    };
    const mod1 = await load('u2-cap-yes');
    assert.equal(mod1.webpSupported(), true);

    globalThis.document = {
      createElement: () => ({ width: 0, height: 0, toDataURL: () => 'data:image/png;base64,AA' }),
    };
    const mod2 = await load('u2-cap-no');
    assert.equal(mod2.webpSupported(), false);
  } finally {
    globalThis.document = prevDoc;
  }
});
