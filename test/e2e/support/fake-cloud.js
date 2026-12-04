// F5-3 E21: 가짜 작업공간 서버(메모리 상태). `page.route('http://cloud.test/api/v1/**')`로 R2·R4·R5·R7·R9·R10·R11·`/me`의
// 상태 코드·`detail` 모양을 F5-2 명세 §5대로 흉내 낸다. 실제 Ktor·Supabase 연동 근거가 아니다(가짜 API 화면 검증).
// 토큰은 앱의 인증 대역(frontend/src/cloud/fakeAuth.ts)이 만드는 `fake:<사용자>:<번호>`.
'use strict';
const crypto = require('crypto');

const BASE = 'http://cloud.test/api/v1';
const REF = /^sha256:[0-9a-f]{64}$/;

/**
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<object>} 상태 객체. `log`(요청 기록), `hooks`(요청마다 부르는 함수: 'drop-before'|'drop-after'|undefined),
 *   `projects`(Map), `assets`(Map), `unauthorized`(true면 401 고정), `projectLimit`
 */
async function installFakeCloud(page) {
  const state = {
    users: {
      u1: { id: '00000000-0000-4000-8000-0000000000a1', email: 'kim@example.com', displayName: 'Kim' },
      u2: { id: '00000000-0000-4000-8000-0000000000a2', email: 'lee@example.com', displayName: 'Lee' },
    },
    projects: new Map(),
    assets: new Map(),
    log: [],
    hooks: [],
    beforeResponse: null,
    unauthorized: false,
    projectLimit: 10,
  };
  const err = (status, code, message, detail = null) => ({ status, body: { error: { code, message, detail } } });
  const dto = (p, userId) => ({
    id: p.id,
    name: p.name,
    role: p.owner === userId ? 'owner' : 'editor',
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    documentId: p.documentId,
  });
  const docDto = (p) => ({
    documentId: p.documentId,
    kind: p.kind,
    specVersion: p.specVersion,
    variants: p.variants,
    updatedAt: p.updatedAt,
    frames: [...p.frames.values()].map((f) => ({
      variantId: f.variantId,
      stateId: f.stateId,
      revision: f.revision,
      updatedAt: f.updatedAt,
    })),
  });
  /** 본문 안 참조·금지 키 검사(§4.3 일부) */
  function check(pid, content, path) {
    const text = JSON.stringify(content);
    if (/"(backgroundDataUrl|imageDataUrl|dataUrl)"/.test(text) || text.includes('data:'))
      return err(400, 'INVALID_INPUT', '요청 내용이 규칙에 맞지 않습니다.', { path, reason: 'dataURL' });
    const refs = [...text.matchAll(/"sha256:([0-9a-f]{64})"/g)].map((m) => m[1]);
    const have = state.assets.get(pid) || new Map();
    const missing = refs.filter((h) => !have.has(h));
    if (missing.length) return err(400, 'ASSET_MISSING', '올라가지 않은 이미지가 있습니다.', { missing });
    for (const m of text.matchAll(/"(?:backgroundAsset|imageAsset|asset)":"([^"]*)"/g))
      if (!REF.test(m[1])) return err(400, 'INVALID_INPUT', '요청 내용이 규칙에 맞지 않습니다.', { path, reason: 'ref' });
    return null;
  }

  function handle(method, path, user, body, raw, type) {
    const now = new Date().toISOString();
    if (path === '/me' && method === 'GET') return { status: 200, body: user };
    if (path === '/projects' && method === 'POST') {
      const p = state.projects.get(body.id);
      if (p) return p.owner === user.id ? { status: 200, body: dto(p, user.id) } : err(409, 'ID_CONFLICT', '이미 쓰인 프로젝트 id입니다.');
      const owned = [...state.projects.values()].filter((x) => x.owner === user.id).length;
      if (owned >= state.projectLimit)
        return err(409, 'PROJECT_LIMIT', '프로젝트는 10개까지 만들 수 있습니다.', { limit: state.projectLimit });
      const np = { id: body.id, name: body.name, owner: user.id, createdAt: now, updatedAt: now, documentId: null, kind: null, specVersion: null, variants: [], frames: new Map() };
      state.projects.set(np.id, np);
      return { status: 201, body: dto(np, user.id) };
    }
    const m = path.match(/^\/projects\/([^/]+)(\/.*)?$/);
    const p = m && state.projects.get(m[1]);
    if (!p || p.owner !== user.id) return err(404, 'NOT_FOUND', '프로젝트를 찾을 수 없습니다.');
    const rest = m[2] || '';
    if (!rest && method === 'PATCH') {
      p.name = body.name;
      p.updatedAt = now;
      return { status: 200, body: dto(p, user.id) };
    }
    if (!rest && method === 'DELETE') {
      state.projects.delete(p.id);
      state.assets.delete(p.id);
      return { status: 204, body: null };
    }
    if (rest === '/document' && method === 'PUT') {
      if (p.documentId === body.documentId) return { status: 200, body: docDto(p), replay: true }; // 재생(내용 비교 없음)
      if (p.documentId !== body.expectedDocumentId)
        return err(409, 'DOCUMENT_CONFLICT', '다른 사람이 문서를 먼저 바꿨습니다.', { currentDocumentId: p.documentId, updatedAt: now, updatedBy: null, source: 'user' });
      for (const [i, f] of body.frames.entries()) {
        const bad = check(p.id, f.content, `frames[${i}].content`);
        if (bad) return bad;
      }
      Object.assign(p, { documentId: body.documentId, kind: body.kind, specVersion: body.specVersion, variants: body.variants, updatedAt: now });
      p.frames = new Map(
        body.frames.map((f) => [f.variantId + '/' + f.stateId, { ...f, revision: 1, lastSaveId: null, updatedAt: now }])
      );
      return { status: 200, body: docDto(p) };
    }
    const fm = rest.match(/^\/documents\/([^/]+)\/frames\/([^/]+)\/([^/]+)$/);
    if (fm && method === 'PUT') {
      if (fm[1] !== p.documentId)
        return err(409, 'DOCUMENT_REPLACED', '문서가 새로 바뀌었습니다.', { currentDocumentId: p.documentId });
      const f = p.frames.get(fm[2] + '/' + fm[3]);
      if (!f) return err(404, 'NOT_FOUND', '프레임을 찾을 수 없습니다.');
      if (f.revision === body.baseRevision + 1 && f.lastSaveId === body.saveId)
        return { status: 200, body: { revision: f.revision, updatedAt: f.updatedAt }, replay: true };
      if (f.revision !== body.baseRevision)
        return err(409, 'REVISION_CONFLICT', '다른 사람이 먼저 저장했습니다.', { currentRevision: f.revision, updatedAt: f.updatedAt, updatedBy: null, source: 'user' });
      const bad = check(p.id, body.content, 'content');
      if (bad) return bad;
      Object.assign(f, { content: body.content, revision: f.revision + 1, lastSaveId: body.saveId, updatedAt: now });
      p.updatedAt = now;
      return { status: 200, body: { revision: f.revision, updatedAt: now } };
    }
    if (rest === '/assets/missing' && method === 'POST') {
      const have = state.assets.get(p.id) || new Map();
      return { status: 200, body: { missing: body.sha256.filter((h) => !have.has(h)) } };
    }
    const am = rest.match(/^\/assets\/([0-9a-f]{64})$/);
    if (am && method === 'PUT') {
      if (!['image/webp', 'image/png', 'image/svg+xml'].includes(type))
        return err(415, 'UNSUPPORTED_MEDIA_TYPE', '지원하지 않는 이미지 형식입니다.');
      if (crypto.createHash('sha256').update(raw).digest('hex') !== am[1])
        return err(400, 'ASSET_HASH_MISMATCH', '이미지 내용이 주소와 다릅니다.');
      const have = state.assets.get(p.id) || new Map();
      state.assets.set(p.id, have);
      const existed = have.has(am[1]);
      have.set(am[1], { type, size: raw.length });
      return { status: existed ? 200 : 201, body: { sha256: am[1], size: raw.length } };
    }
    return err(404, 'NOT_FOUND', '찾을 수 없습니다.');
  }

  await page.route(BASE + '/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS')
      return route.fulfill({
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE',
          'Access-Control-Allow-Headers': 'Authorization,Content-Type,Accept',
        },
      });
    const method = req.method(),
      path = new URL(req.url()).pathname.replace('/api/v1', '');
    const raw = req.postDataBuffer() || Buffer.alloc(0);
    const type = req.headers()['content-type'] || '';
    const text = type.includes('json') ? raw.toString('utf8') : null;
    const entry = { method, path, body: text, type, status: null, outcome: 'ok' };
    state.log.push(entry);
    const action = state.hooks.map((h) => h(entry)).find(Boolean);
    if (action === 'drop-before') {
      entry.outcome = 'dropped-before';
      return route.abort('connectionreset');
    }
    const token = (req.headers()['authorization'] || '').replace(/^Bearer /, '');
    const who = token.match(/^fake:([^:]+):\d+$/);
    const user = who && state.users[who[1]];
    let res;
    if (!user || state.unauthorized) res = err(401, 'UNAUTHORIZED', '로그인이 필요합니다.');
    else {
      let body = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        res = err(400, 'INVALID_INPUT', '요청 형식이 올바르지 않습니다.');
      }
      res ??= handle(method, path, user, body, raw, type);
    }
    entry.status = res.status;
    if (res.replay) entry.outcome = 'replay';
    if (action === 'drop-after') {
      entry.outcome = 'dropped-after'; // 서버는 커밋했지만 응답이 사라짐
      return route.abort('connectionreset');
    }
    await state.beforeResponse?.(entry);
    return route.fulfill({
      status: res.status,
      headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' },
      contentType: 'application/json; charset=utf-8',
      body: res.body === null ? '' : JSON.stringify(res.body),
    });
  });
  return state;
}

module.exports = { installFakeCloud };
