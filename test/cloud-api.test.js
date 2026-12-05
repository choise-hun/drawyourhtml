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
    .replace("this.name = 'CloudError';", "this.name = 'CloudError'; this.status = status; this.code = code; this.detail = detail;");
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
    api.putFrame(
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
      { variantId: 'single', stateId: 'default' },
      '{"baseRevision":4}'
    ),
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

const PID = '11111111-1111-4111-8111-111111111111';
const DID = '22222222-2222-4222-8222-222222222222';
const PART_ID = '33333333-3333-4333-8333-333333333333';
const HEX = 'a'.repeat(64);

test('U4: R1/R3/R6/R8/R13~R15 경로·JWT·JSON 해석과 R16 204 무파싱을 검증한다', async () => {
  const { CloudApi } = await load();
  const { auth } = makeAuth({ token: 'jwt-u1' });
  const calls = [];
  const fetchImpl = async (url, init) => {
    const path = new URL(url).pathname;
    calls.push({ method: init.method, path, auth: init.headers.Authorization });
    if (init.method === 'DELETE' && path.endsWith('/parts/' + PART_ID)) {
      return new Response(null, { status: 204 });
    }
    if (path === '/api/v1/projects') return jsonRes(200, { projects: [{ id: PID, name: 'P1' }] });
    if (path === `/api/v1/projects/${PID}`) return jsonRes(200, { id: PID, name: 'P1' });
    if (path === `/api/v1/projects/${PID}/document`) return jsonRes(200, { documentId: DID, frames: [], variants: [] });
    if (path === `/api/v1/projects/${PID}/documents/${DID}/frames/single/default`)
      return jsonRes(200, { documentId: DID, variantId: 'single', stateId: 'default', revision: 1 });
    if (path === `/api/v1/projects/${PID}/parts`) return jsonRes(200, { parts: [] });
    if (path === `/api/v1/projects/${PID}/parts/${PART_ID}`) {
      if (init.method === 'GET') return jsonRes(200, { id: PART_ID, nodes: [] });
      return jsonRes(201, { id: PART_ID, name: '파츠' });
    }
    throw new Error('unexpected ' + path);
  };

  const api = new CloudApi('http://cloud.test/api/v1', auth, fetchImpl);
  assert.equal((await api.listProjects()).length, 1);
  assert.equal((await api.getProject(PID)).id, PID);
  assert.equal((await api.getDocument(PID)).documentId, DID);
  assert.equal((await api.getFrame(PID, DID, { variantId: 'single', stateId: 'default' })).revision, 1);
  assert.deepEqual(await api.listParts(PID), []);
  assert.equal((await api.getPart(PID, PART_ID)).id, PART_ID);
  assert.equal((await api.putPart(PID, PART_ID, '{"name":"파츠"}')).id, PART_ID);
  await api.deletePart(PID, PART_ID);

  assert.equal(calls.length, 8);
  for (const c of calls) assert.equal(c.auth, 'Bearer jwt-u1');
});

test('U4: 잘못된 경로 식별자(seg)는 요청 전에 400 INVALID_INPUT으로 막는다', async () => {
  const { CloudApi, CloudError } = await load();
  const { auth } = makeAuth();
  let fetched = 0;
  const api = new CloudApi('http://cloud.test/api/v1', auth, async () => {
    fetched++;
    return jsonRes(200, {});
  });

  await assert.rejects(api.getProject('../other'), (e) => e instanceof CloudError && e.code === 'INVALID_INPUT');
  await assert.rejects(api.getAsset(PID, 'not-hex'), (e) => e instanceof CloudError && e.code === 'INVALID_INPUT');
  await assert.rejects(
    api.getFrame(PID, DID, { variantId: 'single', stateId: 'bad/state' }),
    (e) => e instanceof CloudError && e.code === 'INVALID_INPUT'
  );
  assert.equal(fetched, 0);
});

test('U4: R12 getAsset은 binary Blob을 반환하고 limit 초과 스트림은 즉시 중단한다', async () => {
  const { CloudApi, CloudError } = await load();
  const { auth } = makeAuth();
  let cancelled = false;
  const fetchImpl = async (url) => {
    if (url.endsWith('/' + HEX)) {
      return new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { 'Content-Type': 'image/webp; charset=utf-8' },
      });
    }
    const stream = new ReadableStream({
      pull(ctrl) {
        ctrl.enqueue(new Uint8Array(60));
      },
      cancel() {
        cancelled = true;
      },
    });
    return new Response(stream, { status: 200, headers: { 'Content-Type': 'image/png' } });
  };

  const api = new CloudApi('http://cloud.test/api/v1', auth, fetchImpl);
  const blob = await api.getAsset(PID, HEX);
  assert.equal(blob.type, 'image/webp');
  assert.equal(blob.size, 4);

  const bigHex = 'b'.repeat(64);
  await assert.rejects(api.getAsset(PID, bigHex, undefined, 100), (err) => {
    assert.ok(err instanceof CloudError);
    assert.equal(err.status, 413);
    assert.equal(err.code, 'PAYLOAD_TOO_LARGE');
    return true;
  });
  assert.equal(cancelled, true);
});

test('U4: signal이 취소되면 토큰 갱신·재시도 없이 즉시 중단된다', async () => {
  const { CloudApi } = await load();
  const { auth, calls } = makeAuth();
  const ac = new AbortController();
  const fetchImpl = async (_url, init) => {
    ac.abort();
    init.signal.throwIfAborted();
    return jsonRes(200, { projects: [] });
  };

  const api = new CloudApi('http://cloud.test/api/v1', auth, fetchImpl);
  await assert.rejects(api.listProjects(ac.signal), (err) => err.name === 'AbortError');
  assert.equal(calls.refresh, 0);
  assert.equal(calls.expire, 0);
});

for (const abortOn of [1, 2]) {
  test(`U4: ${abortOn}번째 401 응답과 취소가 겹치면 인증 상태를 바꾸지 않는다`, async () => {
    const { CloudApi } = await load();
    const { auth, calls } = makeAuth();
    const ac = new AbortController();
    let fetches = 0;
    const fetchImpl = async () => {
      if (++fetches === abortOn) ac.abort();
      return jsonRes(401, { error: { code: 'UNAUTHORIZED', message: 'expired', detail: null } });
    };

    const api = new CloudApi('http://cloud.test/api/v1', auth, fetchImpl);
    await assert.rejects(api.listProjects(ac.signal), { name: 'AbortError' });
    assert.equal(fetches, abortOn);
    assert.equal(calls.refresh, abortOn - 1);
    assert.equal(calls.expire, 0);
  });
}
