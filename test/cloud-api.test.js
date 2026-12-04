// F5-3 U3: CloudApi·CloudError 단위 테스트(명세 §7, 401 재시도 1회·오류 규격·네트워크 오류).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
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

const load = () => import(SRC + '/cloud/api.ts');

function makeAuth({ token = 'tok-1', refreshToken = 'tok-2' } = {}) {
  const calls = { token: 0, refresh: 0, expire: 0 };
  const auth = {
    state: { status: 'signed-in', user: { id: 'u1', email: 'a@b.c', displayName: 'Kim' } },
    async token() {
      calls.token++;
      return token;
    },
    async refresh() {
      calls.refresh++;
      return refreshToken;
    },
    expire() {
      calls.expire++;
    },
    restore: async () => {},
    signIn: async () => {},
    signOut: async () => {},
    subscribe: () => () => {},
    takeError: () => '',
  };
  return { auth, calls };
}

const jsonRes = (status, body) =>
  new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

test('U3: 401 응답 후 refresh 1회로 재시도해 200으로 성공한다', async () => {
  const { CloudApi } = await load();
  const { auth, calls } = makeAuth({ token: 'old-tok', refreshToken: 'new-tok' });
  const sentTokens = [];
  const fetchImpl = async (_url, init) => {
    sentTokens.push(init.headers.Authorization);
    if (sentTokens.length === 1) return jsonRes(401, { error: { code: 'UNAUTHORIZED', message: 'expired' } });
    return jsonRes(200, { id: 'u1', email: 'kim@example.com', displayName: 'Kim' });
  };

  const api = new CloudApi('http://cloud.test/api/v1', auth, fetchImpl);
  const me = await api.me();

  assert.deepEqual(me, { id: 'u1', email: 'kim@example.com', displayName: 'Kim' });
  assert.deepEqual(sentTokens, ['Bearer old-tok', 'Bearer new-tok']);
  assert.equal(calls.refresh, 1);
  assert.equal(calls.expire, 0);
});

test('U3: 401 → refresh 후에도 401이면 재시도는 1회뿐이고 expire()를 호출한다', async () => {
  const { CloudApi, CloudError } = await load();
  const { auth, calls } = makeAuth({ token: 'old-tok', refreshToken: 'still-bad' });
  let fetches = 0;
  const fetchImpl = async () => {
    fetches++;
    return jsonRes(401, { error: { code: 'UNAUTHORIZED', message: 'bad token', detail: null } });
  };

  const api = new CloudApi('http://cloud.test/api/v1', auth, fetchImpl);
  await assert.rejects(api.me(), (err) => {
    assert.ok(err instanceof CloudError);
    assert.equal(err.status, 401);
    assert.equal(err.code, 'UNAUTHORIZED');
    return true;
  });

  assert.equal(fetches, 2);
  assert.equal(calls.refresh, 1);
  assert.equal(calls.expire, 1);
});

test('U3: 409 에러 본문을 CloudError(409, code, detail)로 해석한다', async () => {
  const { CloudApi, CloudError } = await load();
  const { auth } = makeAuth();
  const detail = { currentRevision: 5, updatedAt: '2026-12-04T00:00:00Z' };
  const fetchImpl = async () =>
    jsonRes(409, { error: { code: 'REVISION_CONFLICT', message: '다른 사람이 먼저 저장했습니다.', detail } });

  const api = new CloudApi('http://cloud.test/api/v1', auth, fetchImpl);
  await assert.rejects(
    api.putFrame('p1', 'd1', { variantId: 'single', stateId: 'default' }, '{"baseRevision":4}'),
    (err) => {
      assert.ok(err instanceof CloudError);
      assert.equal(err.status, 409);
      assert.equal(err.code, 'REVISION_CONFLICT');
      assert.deepEqual(err.detail, detail);
      return true;
    }
  );
});

test('U3: fetch가 TypeError로 실패하면 status 0, code NETWORK로 변환한다', async () => {
  const { CloudApi, CloudError } = await load();
  const { auth } = makeAuth();
  const fetchImpl = async () => {
    throw new TypeError('Failed to fetch');
  };

  const api = new CloudApi('http://cloud.test/api/v1', auth, fetchImpl);
  await assert.rejects(api.renameProject('p1', '새 이름'), (err) => {
    assert.ok(err instanceof CloudError);
    assert.equal(err.status, 0);
    assert.equal(err.code, 'NETWORK');
    return true;
  });
});

test('U3: missingAssets는 중복을 빼고 1,000개씩 나누어 요청한다', async () => {
  const { CloudApi } = await load();
  const { auth } = makeAuth();
  const chunks = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    chunks.push(body.sha256.length);
    return jsonRes(200, { missing: body.sha256.slice(0, 1) });
  };

  const api = new CloudApi('http://cloud.test/api/v1', auth, fetchImpl);
  const hashes = Array.from({ length: 1200 }, (_, i) => String(i).padStart(64, '0'));
  const missing = await api.missingAssets('p1', [...hashes, hashes[0]]);

  assert.deepEqual(chunks, [1000, 200]);
  assert.deepEqual(missing, [hashes[0], hashes[1000]]);
});
