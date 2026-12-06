// F5-3 E21: 가짜 작업공간 서버(메모리 상태). `page.route('http://cloud.test/api/v1/**')`로 R1~R19·`/me`의
// 상태 코드·`detail` 모양을 F5-2 명세 §5(F5-4 §3)대로 흉내 낸다. 실제 Ktor·Supabase 연동 근거가 아니다(가짜 API 화면 검증).
// 두 기기(브라우저 컨텍스트)를 한 서버로 보려면 첫 호출의 상태를 둘째 호출에 넘긴다: `installFakeCloud(page2, state)`.
// 토큰은 앱의 인증 대역(frontend/src/cloud/fakeAuth.ts)이 만드는 `fake:<사용자>:<번호>`.
'use strict';
const crypto = require('crypto');

const BASE = 'http://cloud.test/api/v1';
const REF = /^sha256:[0-9a-f]{64}$/;

/**
 * @param {import('@playwright/test').Page} page
 * @param {object} [shared] 다른 페이지와 같은 서버 상태를 쓰려면 그 상태
 * @param {{mcpIntro?: boolean, base?: string}} [opts] `mcpIntro`: F6-3 첫 실행 안내를 막지 않는다(기본은 본 것으로 둠)
 * @returns {Promise<object>} 상태 객체. `log`(요청 기록: method·path·user·status·outcome), `hooks`(요청마다 부르는 함수:
 *   'drop-before'|'drop-after'|undefined), `beforeResponse`(응답 직전 대기), `projects`(Map), `assets`(Map),
 *   `unauthorized`(true면 401 고정), `projectLimit`, `bump(pid, key)`(다른 기기 편집 흉내), `replaceDocument(pid)`(다른 기기 문서 교체)
 */
async function installFakeCloud(page, shared, { mcpIntro = false, base = BASE } = {}) {
  // F6-3 첫 실행 안내는 로그인 직후 자동으로 열린다. 그 흐름을 보는 테스트(mcp-settings A12)만 켜고,
  // 나머지는 이 브라우저에서 이미 본 것으로 둔다(앱의 `dyh:mcpIntro:<userId>` 플래그).
  if (!mcpIntro)
    await page.addInitScript((ids) => {
      for (const id of ids) localStorage.setItem('dyh:mcpIntro:' + id, '1');
    }, ['00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2']);
  if (shared) {
    await route(page, shared, base);
    return shared;
  }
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
    partLimit: 200,
    // F6-3 T1~T4: 토큰(폐기 포함)·발급한 티켓. ticketTtlMs로 만료를 앞당길 수 있다
    tokens: [],
    tickets: [],
    projectTickets: [],
    ticketTtlMs: 5 * 60 * 1000,
  };
  /** AI 클라이언트가 티켓을 교환(T5)하고 바로 MCP를 한 번 쓴 것 흉내: 그 사용자의 새 토큰 + lastUsedAt */
  state.connect = (userKey = 'u1', name = 'Claude Code') => {
    const now = new Date().toISOString();
    const t = { id: crypto.randomUUID(), userId: state.users[userKey].id, name, tokenHint: 'AbCd', createdAt: now, lastUsedAt: now, revoked: false };
    state.tokens.push(t);
    return t;
  };
  state.bindProject = (id, name, confirmed = false) => {
    const ticket = state.projectTickets.find((t) => t.connectionId === id);
    const now = new Date().toISOString();
    const connection = {
      connectionId: id, tokenId: crypto.randomUUID(), name,
      createdAt: now, boundAt: ticket.mode === 'new' ? null : now, connectedAt: confirmed ? now : null, lastUsedAt: null, revoked: false,
    };
    ticket.connection = connection;
    return connection;
  };
  state.handle = handle;
  /**
   * F6-2 이력(R17~R19) 흉내: 덮어쓰기 직전 본문을 늘 남긴다(실서버 W12의 간격·작성자 조건은 흉내 내지 않는다), 최근 20개.
   * `force`와 무관하게 같다 — 가짜 서버는 스냅샷 판정을 검증하지 않는다(Kotlin H3·WT9가 본다).
   */
  const snapshot = (f, at) => {
    f.history ??= [];
    f.history.push({ revision: f.revision, content: f.content, source: f.source ?? 'user', author: f.updatedBy ?? null, createdAt: at });
    if (f.history.length > 20) f.history.splice(0, f.history.length - 20);
  };
  state.snapshot = snapshot;
  /** 다른 기기의 편집: 그 프레임 revision +1, 첫 리프를 dx만큼 옮긴다. `source`가 'ai'면 AI 쓰기 흉내 */
  state.bump = (pid, key = 'single/default', dx = 40, source = 'user') => {
    const p = state.projects.get(pid);
    const f = p.frames.get(key);
    const content = JSON.parse(JSON.stringify(f.content));
    if (content.nodes[0]) content.nodes[0].bbox.x += dx;
    const now = new Date().toISOString();
    snapshot(f, now);
    Object.assign(f, { content, revision: f.revision + 1, lastSaveId: null, updatedAt: now, updatedBy: { id: state.users.u1.id, displayName: 'Kim' }, source });
    const file = documentsOf(p).get(p.documentId);
    if (file) changed(p, file, now);
    return f.revision;
  };
  /** 다른 기기의 문서 교체: 같은 내용으로 새 documentId(revision 1) */
  state.replaceDocument = (pid) => {
    const p = state.projects.get(pid);
    const now = new Date().toISOString();
    const documentId = crypto.randomUUID();
    setDocument(p, {
      kind: p.kind, specVersion: p.specVersion, variants: p.variants,
      documentId, fileKey: 'legacy-' + documentId, title: p.name,
      documentRevision: 1, createdAt: now, updatedAt: now,
      frames: new Map([...p.frames].map(([k, f]) => [k, { ...JSON.parse(JSON.stringify(f)), revision: 1, lastSaveId: null, updatedAt: now }])),
    }, true);
    return p.documentId;
  };
  const err = (status, code, message, detail = null) => ({ status, body: { error: { code, message, detail } } });
  const dto = (p, userId) => ({
    id: p.id,
    name: p.name,
    role: p.role ?? (p.owner === userId ? 'owner' : 'editor'),
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    documentId: p.documentId,
  });
  const summary = (f) => ({
    variantId: f.variantId,
    stateId: f.stateId,
    label: f.label ?? '',
    kind: f.kind ?? 'screen',
    baseStateId: f.baseStateId ?? null,
    actions: f.actions ?? [],
    revision: f.revision,
    updatedAt: f.updatedAt,
    updatedBy: f.updatedBy ?? null,
    source: f.source ?? 'user',
  });
  const docDto = (p) => ({
    documentId: p.documentId,
    kind: p.kind,
    specVersion: p.specVersion,
    variants: p.variants,
    updatedAt: p.documentId ? p.updatedAt : null,
    frames: [...p.frames.values()].map(summary),
  });
  const documentsOf = (project) => project.documents ??= new Map();
  function setDocument(project, file, setPointer) {
    documentsOf(project).set(file.documentId, file);
    if (!setPointer && project.documentId) return;
    const { documentId, frames, kind, specVersion, variants, updatedAt } = file;
    Object.assign(project, { documentId, frames, kind, specVersion, variants, updatedAt });
  }
  function fileSummary(project, file) {
    const { documentId, fileKey, title, kind, documentRevision, createdAt, updatedAt, source = 'user' } = file;
    return { projectId: project.id, documentId, fileKey, title, kind, documentRevision, createdAt, updatedAt, source };
  }
  const detail = (project, file) => ({
    file: fileSummary(project, file), specVersion: file.specVersion, variants: file.variants,
    frames: [...file.frames.values()].map(summary),
  });
  const changed = (p, file, now) => {
    p.updatedAt = now;
    file.documentRevision++;
    file.updatedAt = now;
  };
  function docFrames(frames, now, user) {
    return new Map(frames.map((f) => [
      f.variantId + '/' + f.stateId,
      { ...f, revision: 1, lastSaveId: null, updatedAt: now, updatedBy: { id: user.id, displayName: user.displayName }, source: 'user' },
    ]));
  }
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const validTitle = (title) => typeof title === 'string' && [...title.trim()].length > 0 &&
    [...title.trim()].length <= 100 && !/\p{Cc}/u.test(title.trim());
  const partSummary = (x) => ({
    id: x.id,
    name: x.name,
    sourceKind: x.sourceKind,
    thumbnailAsset: x.thumbnailAsset,
    width: x.width,
    height: x.height,
    createdAt: x.createdAt,
    createdBy: x.createdBy,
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

  function handle(method, path, user, body, raw, type, headers = {}, query = new URLSearchParams()) {
    const now = new Date().toISOString();
    if (path === '/me' && method === 'GET') return { status: 200, body: user };
    if (path === '/projects' && method === 'GET') {
      const mine = [...state.projects.values()]
        .filter((x) => x.owner === user.id)
        .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1));
      return { status: 200, body: { projects: mine.map((x) => dto(x, user.id)) } };
    }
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
    // F6-3 T1~T4(명세 §3.2)
    const tokenDto = (t) => ({ id: t.id, name: t.name, tokenHint: t.tokenHint, createdAt: t.createdAt, lastUsedAt: t.lastUsedAt });
    const mine = () => state.tokens.filter((t) => t.userId === user.id && !t.revoked);
    if (path === '/mcp/tokens' && method === 'GET')
      return { status: 200, body: { tokens: mine().slice().reverse().map(tokenDto) } };
    if (path === '/mcp/tokens' && method === 'POST') {
      const name = typeof body?.name === 'string' ? body.name.trim() : '';
      if (!name || [...name].length > 60) return err(400, 'INVALID_INPUT', '요청 내용이 규칙에 맞지 않습니다.', { path: 'name', reason: '1~60자여야 합니다' });
      if (mine().length >= 10) return err(409, 'TOKEN_LIMIT', '토큰은 10개까지 만들 수 있습니다.', { limit: 10 });
      const raw = 'dyh_pat_' + crypto.randomBytes(32).toString('base64url');
      const t = { id: crypto.randomUUID(), userId: user.id, name, tokenHint: raw.slice(8, 12), createdAt: now, lastUsedAt: null, revoked: false };
      state.tokens.push(t);
      return { status: 201, body: { id: t.id, name, tokenHint: t.tokenHint, createdAt: now, token: raw } };
    }
    const tm = path.match(/^\/mcp\/tokens\/([^/]+)$/);
    if (tm && method === 'DELETE') {
      const t = state.tokens.find((x) => x.id === tm[1] && x.userId === user.id);
      if (t) t.revoked = true;
      const project = state.projectTickets.find((x) => x.userId === user.id && x.connection?.tokenId === tm[1]);
      if (project) project.connection.revoked = true;
      return { status: 204, body: null };
    }
    if (path === '/mcp/setup-tickets' && method === 'POST') {
      const ticket = 'dyh_tkt_' + crypto.randomBytes(32).toString('base64url');
      state.tickets.push({ ticket, userId: user.id, at: now });
      return {
        status: 201,
        body: { ticket, expiresAt: new Date(Date.now() + state.ticketTtlMs).toISOString(), mcpUrl: 'http://cloud.test/mcp', skillUrl: 'http://cloud.test/SKILL.md' },
      };
    }
    const projectConnection = (ticket) => {
      const { connection, projectId } = ticket;
      const project = state.projects.get(projectId);
      const available = project?.owner === user.id;
      return {
        connectionId: connection.connectionId, tokenId: connection.tokenId, name: connection.name,
        state: available ? 'bound' : ticket.mode === 'new' ? 'unprovisioned' : 'unavailable', projectId: available ? projectId : null,
        projectName: available ? project.name : ticket.projectName ?? null, role: available ? (project.role ?? 'owner') : null, createdAt: connection.createdAt, boundAt: connection.boundAt,
        connectedAt: connection.connectedAt, lastUsedAt: connection.lastUsedAt,
      };
    };
    if (path === '/mcp/project-setup-tickets' && method === 'POST') {
      const project = state.projects.get(body?.projectId);
      if (body.mode !== 'new' && project?.owner !== user.id) return err(404, 'NOT_FOUND', '프로젝트를 찾을 수 없습니다.');
      if (body.mode !== 'new' && project.role === 'viewer') return err(403, 'READ_ONLY', '보기 권한만 있어 바꿀 수 없습니다.');
      const ticket = {
        ticket: 'dyh_ptkt_' + crypto.randomBytes(32).toString('base64url'),
        connectionId: crypto.randomUUID(), mode: body.mode, projectName: body.projectName, projectId: project?.id, userId: user.id,
        expiresAt: new Date(Date.now() + state.ticketTtlMs).toISOString(), connection: null,
      };
      state.projectTickets.push(ticket);
      return {
        status: 201,
        body: { ticket: ticket.ticket, connectionId: ticket.connectionId, expiresAt: ticket.expiresAt,
          mcpUrl: 'http://cloud.test/mcp', skillUrl: 'http://cloud.test/SKILL.md' },
      };
    }
    const trace = path.match(/^\/mcp\/project-setup-tickets\/([^/]+)$/);
    if (trace && method === 'GET') {
      const ticket = state.projectTickets.find((t) => t.connectionId === trace[1] && t.userId === user.id);
      if (!ticket) return err(404, 'NOT_FOUND', '연결을 찾을 수 없습니다.');
      const connection = ticket.connection && !ticket.connection.revoked ? projectConnection(ticket) : null;
      const proj = state.projects.get(ticket.projectId);
      const available = ticket.mode === 'new' || (proj?.owner === user.id && (connection || proj.role !== 'viewer'));
      const stateName = ticket.connection?.revoked ? 'revoked' : !available ? 'unavailable' :
        connection ? connection.connectedAt ? 'connected' : 'awaiting_client' :
          Date.now() >= Date.parse(ticket.expiresAt) ? 'expired' : 'pending';
      return { status: 200, body: {
        connectionId: ticket.connectionId, state: stateName, expiresAt: ticket.expiresAt, connection,
      } };
    }
    if (path === '/mcp/project-connections' && method === 'GET') {
      const connections = state.projectTickets.filter((t) => t.userId === user.id && t.connection && !t.connection.revoked)
        .map(projectConnection).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.connectionId.localeCompare(b.connectionId));
      return { status: 200, body: { connections } };
    }
    const m = path.match(/^\/projects\/([^/]+)(\/.*)?$/);
    const p = m && state.projects.get(m[1]);
    // 권한 없는 프로젝트와 없는 프로젝트는 같은 404 본문(H-ARCH-02)
    if (!p || p.owner !== user.id) return err(404, 'NOT_FOUND', '프로젝트를 찾을 수 없습니다.');
    const rest = m[2] || '';
    if (!rest && method === 'GET') return { status: 200, body: dto(p, user.id) };
    if (rest === '/document' && method === 'GET') return { status: 200, body: docDto(p) };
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
      setDocument(p, {
        ...body, title: p.name, fileKey: 'legacy-' + body.documentId, documentRevision: 1,
        createdAt: now, updatedAt: now, frames: docFrames(body.frames, now, user),
      }, true);
      return { status: 200, body: docDto(p) };
    }
    const files = documentsOf(p);
    if (rest === '/documents' && method === 'GET') {
      const requested = Number(query.get('limit') ?? '50');
      const limit = Math.min(requested, state.documentPageSize ?? 100);
      const cursor = query.get('cursor');
      const rows = [...files.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) ||
        a.documentId.localeCompare(b.documentId));
      const offset = cursor ? rows.findIndex((row) => cursor === p.id + '/' + row.documentId) + 1 : 0;
      if (!Number.isInteger(requested) || requested < 1 || requested > 100 || (cursor && !offset))
        return err(400, 'INVALID_INPUT', '잘못된 목록 페이지입니다.');
      const documents = rows.slice(offset, offset + limit).map((f) => fileSummary(p, f));
      return { status: 200, body: { documents,
        nextCursor: offset + limit < rows.length ? p.id + '/' + documents.at(-1).documentId : null } };
    }
    const dm = rest.match(/^\/documents\/([^/]+)$/);
    const doc = dm && files.get(dm[1]);
    if (dm && method === 'GET') return doc
      ? { status: 200, body: detail(p, doc) }
      : err(404, 'NOT_FOUND', '문서를 찾을 수 없습니다.');
    if ((rest === '/documents' && method === 'POST') || (dm && method === 'PATCH')) {
      const create = method === 'POST';
      const required = create ? ['operationId', 'documentId', 'kind', 'fileKey', 'title', 'specVersion', 'variants', 'frames']
        : ['operationId', 'title', 'baseDocumentRevision'];
      if (!body || required.length !== Object.keys(body).length || required.some((k) => !(k in body)) ||
          !uuid.test(body.operationId) || !validTitle(body.title))
        return err(400, 'INVALID_INPUT', '잘못된 문서 요청입니다.');
      if (!create && !doc) return err(404, 'NOT_FOUND', '문서를 찾을 수 없습니다.');
      const serialized = JSON.stringify([method, rest, body]);
      const ops = p.documentOps ??= new Map();
      const prior = ops.get(body.operationId);
      if (prior) return prior.serialized === serialized
        ? { status: 200, body: prior.result, replay: true }
        : err(409, 'OPERATION_CONFLICT', '같은 작업 키로 다른 요청을 보냈습니다.');
      let result;
      if (create) {
        if (!uuid.test(body.documentId) || !/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(body.fileKey) ||
            !['single', 'spec'].includes(body.kind) || !Array.isArray(body.variants) || !body.frames?.length)
          return err(400, 'INVALID_INPUT', '잘못된 문서 요청입니다.');
        const duplicate = [...files.values()].find((file) => file.fileKey === body.fileKey);
        if (duplicate) return err(409, 'FILE_KEY_EXISTS', '이미 있는 파일 키입니다.', { documentId: duplicate.documentId });
        if (files.has(body.documentId)) return err(409, 'ID_CONFLICT', '이미 있는 문서 ID입니다.');
        for (const [i, f] of body.frames.entries()) {
          const bad = check(p.id, f.content, `frames[${i}].content`);
          if (bad) return bad;
        }
        const file = { ...body, title: body.title.trim(), documentRevision: 1,
          createdAt: now, updatedAt: now, frames: docFrames(body.frames, now, user) };
        setDocument(p, file, false);
        result = detail(p, file);
      } else {
        if (!Number.isSafeInteger(body.baseDocumentRevision) || body.baseDocumentRevision < 1)
          return err(400, 'INVALID_INPUT', '잘못된 리비전입니다.');
        if (doc.documentRevision !== body.baseDocumentRevision)
          return err(409, 'DOCUMENT_REVISION_CONFLICT', '문서가 먼저 변경되었습니다.', { currentDocumentRevision: doc.documentRevision });
        if (doc.title !== body.title.trim()) {
          doc.title = body.title.trim();
          changed(p, doc, now);
        }
        result = { file: fileSummary(p, doc) };
      }
      ops.set(body.operationId, { serialized, result });
      return { status: create ? 201 : 200, body: result };
    }
    const revisionHeader = headers['x-dyh-documents'];
    const frameRoute = rest.match(/^\/documents\/([^/]+)\/frames\//);
    const frameDoc = frameRoute && files.get(frameRoute[1]);
    if (frameRoute) {
      if (revisionHeader !== undefined && revisionHeader !== '2') return err(400, 'INVALID_INPUT', '잘못된 파일 접근 모드입니다.');
      if (!revisionHeader && frameRoute[1] !== p.documentId)
        return err(409, 'DOCUMENT_REPLACED', '문서가 새로 바뀌었습니다.', { currentDocumentId: p.documentId });
      if (!frameDoc) return err(404, 'NOT_FOUND', '문서를 찾을 수 없습니다.');
    }
    // F6-2 R17~R19
    const hm = rest.match(/^\/documents\/([^/]+)\/frames\/([^/]+)\/([^/]+)\/history(?:\/([^/]+)(\/restore)?)?$/);
    if (hm) {
      const f = frameDoc.frames.get(hm[2] + '/' + hm[3]);
      if (!f) return err(404, 'NOT_FOUND', '프레임을 찾을 수 없습니다.');
      const items = f.history ?? [];
      if (!hm[4] && method === 'GET')
        return {
          status: 200,
          body: {
            current: { revision: f.revision, updatedAt: f.updatedAt, updatedBy: f.updatedBy ?? null, source: f.source ?? 'user' },
            items: [...items].reverse().map((h) => ({
              revision: h.revision,
              createdAt: h.createdAt,
              author: h.author,
              source: h.source,
              contentBytes: JSON.stringify(h.content).length,
            })),
          },
        };
      const h = items.find((x) => String(x.revision) === hm[4]);
      if (!hm[5] && method === 'GET') {
        if (!h) return err(404, 'NOT_FOUND', '이력을 찾을 수 없습니다.');
        return { status: 200, body: { revision: h.revision, createdAt: h.createdAt, author: h.author, source: h.source, content: h.content } };
      }
      if (hm[5] && method === 'POST') {
        if (f.revision === body.baseRevision + 1 && f.lastSaveId === body.saveId)
          return { status: 200, body: { revision: f.revision, updatedAt: f.updatedAt }, replay: true };
        if (f.revision !== body.baseRevision)
          return err(409, 'REVISION_CONFLICT', '다른 사람이 먼저 저장했습니다.', { currentRevision: f.revision, updatedAt: f.updatedAt, updatedBy: f.updatedBy ?? null, source: f.source ?? 'user' });
        if (!h) return err(404, 'NOT_FOUND', '이력을 찾을 수 없습니다.');
        snapshot(f, now);
        Object.assign(f, { content: JSON.parse(JSON.stringify(h.content)), revision: f.revision + 1, lastSaveId: body.saveId, updatedAt: now, updatedBy: { id: user.id, displayName: user.displayName }, source: 'user' });
        changed(p, frameDoc, now);
        return { status: 200, body: { revision: f.revision, updatedAt: now } };
      }
    }
    const fm = rest.match(/^\/documents\/([^/]+)\/frames\/([^/]+)\/([^/]+)$/);
    if (fm && method === 'GET') {
      const f = frameDoc.frames.get(fm[2] + '/' + fm[3]);
      if (!f) return err(404, 'NOT_FOUND', '프레임을 찾을 수 없습니다.');
      const { label: _l, kind: _k, baseStateId: _b, actions: _a, ...head } = summary(f);
      return { status: 200, body: { documentId: frameDoc.documentId, ...head, content: f.content } };
    }
    if (fm && method === 'PUT') {
      const f = frameDoc.frames.get(fm[2] + '/' + fm[3]);
      if (!f) return err(404, 'NOT_FOUND', '프레임을 찾을 수 없습니다.');
      if (f.revision === body.baseRevision + 1 && f.lastSaveId === body.saveId)
        return { status: 200, body: { revision: f.revision, updatedAt: f.updatedAt }, replay: true };
      if (f.revision !== body.baseRevision)
        return err(409, 'REVISION_CONFLICT', '다른 사람이 먼저 저장했습니다.', { currentRevision: f.revision, updatedAt: f.updatedAt, updatedBy: f.updatedBy ?? null, source: f.source ?? 'user' });
      const bad = check(p.id, body.content, 'content');
      if (bad) return bad;
      snapshot(f, now);
      Object.assign(f, { content: body.content, revision: f.revision + 1, lastSaveId: body.saveId, updatedAt: now, updatedBy: { id: user.id, displayName: user.displayName }, source: 'user' });
      changed(p, frameDoc, now);
      return { status: 200, body: { revision: f.revision, updatedAt: now } };
    }
    if (rest === '/assets/missing' && method === 'POST') {
      const have = state.assets.get(p.id) || new Map();
      return { status: 200, body: { missing: body.sha256.filter((h) => !have.has(h)) } };
    }
    const am = rest.match(/^\/assets\/([0-9a-f]{64})$/);
    if (am && method === 'GET') {
      const a = (state.assets.get(p.id) || new Map()).get(am[1]);
      if (!a) return err(404, 'NOT_FOUND', '이미지를 찾을 수 없습니다.');
      return { status: 200, raw: a.raw, type: a.type };
    }
    if (am && method === 'PUT') {
      if (!['image/webp', 'image/png', 'image/svg+xml'].includes(type))
        return err(415, 'UNSUPPORTED_MEDIA_TYPE', '지원하지 않는 이미지 형식입니다.');
      if (crypto.createHash('sha256').update(raw).digest('hex') !== am[1])
        return err(400, 'ASSET_HASH_MISMATCH', '이미지 내용이 주소와 다릅니다.');
      const have = state.assets.get(p.id) || new Map();
      state.assets.set(p.id, have);
      const existed = have.has(am[1]);
      have.set(am[1], { type, size: raw.length, raw: Buffer.from(raw) });
      return { status: existed ? 200 : 201, body: { sha256: am[1], size: raw.length } };
    }
    p.parts ??= new Map();
    if (rest === '/parts' && method === 'GET') {
      const list = [...p.parts.values()].sort((a, b) => (a.createdAt > b.createdAt ? -1 : a.createdAt < b.createdAt ? 1 : a.id < b.id ? 1 : -1));
      return { status: 200, body: { parts: list.map(partSummary) } };
    }
    const pm = rest.match(/^\/parts\/([^/]+)$/);
    if (pm && method === 'GET') {
      const x = p.parts.get(pm[1]);
      return x ? { status: 200, body: { id: x.id, nodes: x.nodes } } : err(404, 'NOT_FOUND', '파츠를 찾을 수 없습니다.');
    }
    if (pm && method === 'PUT') {
      const existing = p.parts.get(pm[1]);
      if (existing) return { status: 200, body: partSummary(existing), replay: true };
      for (const other of state.projects.values())
        if (other !== p && other.parts?.has(pm[1])) return err(409, 'ID_CONFLICT', '이미 쓰인 파츠 id입니다.');
      if (p.parts.size >= state.partLimit) return err(409, 'PART_LIMIT', '파츠 개수 한도입니다.', { limit: state.partLimit });
      const bad = check(p.id, { t: body.thumbnailAsset, n: body.nodes }, 'part');
      if (bad) return bad;
      const x = { id: pm[1], ...body, createdAt: now, createdBy: { id: user.id, displayName: user.displayName } };
      p.parts.set(x.id, x);
      return { status: 201, body: partSummary(x) };
    }
    if (pm && method === 'DELETE') {
      const had = p.parts.delete(pm[1]);
      return { status: 204, body: null, replay: !had };
    }
    return err(404, 'NOT_FOUND', '찾을 수 없습니다.');
  }

  await route(page, state, base);
  return state;
}

/** 페이지 요청을 상태 객체의 처리기로 보낸다(여러 페이지가 한 서버를 공유) */
async function route(page, state, base) {
  await page.route(base + '/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS')
      return route.fulfill({
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE',
          'Access-Control-Allow-Headers': 'Authorization,Content-Type,Accept,X-DYH-Documents',
        },
      });
    const url = new URL(req.url());
    const method = req.method(), path = url.pathname.replace('/api/v1', '');
    const raw = req.postDataBuffer() || Buffer.alloc(0);
    const type = req.headers()['content-type'] || '';
    const text = type.includes('json') ? raw.toString('utf8') : null;
    const entry = { method, path, search: url.search, body: text, type, documentsVersion: req.headers()['x-dyh-documents'], status: null, outcome: 'ok', user: null };
    state.log.push(entry);
    const action = state.hooks.map((h) => h(entry)).find(Boolean);
    if (action === 'drop-before') {
      entry.outcome = 'dropped-before';
      return route.abort('connectionreset');
    }
    const token = (req.headers()['authorization'] || '').replace(/^Bearer /, '');
    const who = token.match(/^fake:([^:]+):\d+$/);
    const user = who && state.users[who[1]];
    entry.user = who ? who[1] : null;
    let res;
    if (!user || state.unauthorized)
      res = { status: 401, body: { error: { code: 'UNAUTHORIZED', message: '로그인이 필요합니다.', detail: null } } };
    else if (state.forward) res = await state.forward(entry, url.search, req.headers(), raw);
    else {
      let body = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        res = { status: 400, body: { error: { code: 'INVALID_INPUT', message: '요청 형식이 올바르지 않습니다.', detail: null } } };
      }
      res ??= state.handle(method, path, user, body, raw, type, req.headers(), url.searchParams);
    }
    entry.status = res.status;
    if (res.replay) entry.outcome = 'replay';
    if (action === 'drop-after') {
      entry.outcome = 'dropped-after'; // 서버는 커밋했지만 응답이 사라짐
      return route.abort('connectionreset');
    }
    await state.beforeResponse?.(entry);
    if (res.raw)
      return route.fulfill({
        status: res.status,
        headers: {
          'Cache-Control': 'private, max-age=31536000, immutable',
          'Content-Security-Policy': 'sandbox',
          'Content-Disposition': 'attachment',
          'Access-Control-Allow-Origin': '*',
        },
        contentType: res.type,
        body: res.raw,
      }).catch(() => undefined);
    return route.fulfill({
      status: res.status,
      headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' },
      contentType: 'application/json; charset=utf-8',
      body: res.body === null ? '' : JSON.stringify(res.body),
    }).catch(() => undefined);
  });
}

module.exports = { installFakeCloud };
