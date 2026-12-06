// 작업공간 API 클라이언트(F5-2 §4.2 R1~R16, F6-2 R17~R19, `/me`). 에러는 공통 규격 `{error:{code,message,detail}}`을
// `CloudError`로 바꾼다. 401이면 토큰을 한 번 갱신해 같은 요청을 한 번만 다시 보낸다(F5-3 E4).
import type { Auth, CloudUser } from './auth';
import type { FrameKey } from '../store/db';

export class CloudError extends Error {
  /** `status` 0 = 네트워크 실패(code `NETWORK`) */
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly detail: unknown
  ) {
    super(message);
    this.name = 'CloudError';
  }
}

export type DocumentPutBody = {
  documentId: string;
  expectedDocumentId: string | null;
  kind: 'single' | 'spec';
  specVersion: 1 | null;
  variants: { id: string; label: string; recommended: boolean; stateIds: string[]; stateLabels: string[] }[];
  frames: (FrameKey & {
    label: string;
    kind: 'screen' | 'overlay';
    baseStateId: string | null;
    actions: unknown[];
    content: object;
  })[];
};

const MISSING_CHUNK = 1000;

type Send = {
  method: string;
  path: string;
  json?: unknown;
  body?: BodyInit;
  type?: string;
  signal?: AbortSignal;
  accept?: string;
  documents?: true;
};

// F5-4 §3 읽기 DTO. 모양 검증은 받는 쪽(sync·content)이 렌더·저장 전에 한다.
export type UserRef = { id: string; displayName: string };
export type ProjectDto = {
  id: string;
  name: string;
  role: 'owner' | 'editor' | 'viewer';
  createdAt: string;
  updatedAt: string;
  documentId: string | null;
};
export type InviteRole = 'editor' | 'viewer';
export type SharingMember = {
  userId: string; displayName: string; role: ProjectDto['role']; version: string;
};
export type SharingInvite = {
  invitationId: string; email: string; role: InviteRole;
  createdAt: string; expiresAt: string; status: 'queued' | 'sent' | 'failed';
};
export type Sharing = { members: SharingMember[]; invites: SharingInvite[] };
export type VariantDto = { id: 'A' | 'B' | 'C'; label: string; recommended: boolean; stateIds: string[]; stateLabels: string[] };
export type FrameSummary = FrameKey & {
  label: string;
  kind: 'screen' | 'overlay';
  baseStateId: string | null;
  actions: { leafId: string; goto: string | null; toast: string | null }[];
  revision: number;
  updatedAt: string;
  updatedBy: UserRef | null;
  source: 'user' | 'ai';
};
export type DocumentDto = {
  documentId: string | null;
  kind: 'single' | 'spec' | null;
  specVersion: 1 | null;
  variants: VariantDto[];
  updatedAt: string | null;
  frames: FrameSummary[];
};
export type FileSummary = {
  projectId: string;
  documentId: string;
  fileKey: string;
  title: string;
  kind: 'single' | 'spec';
  documentRevision: number;
  createdAt: string;
  updatedAt: string;
  source: 'user' | 'ai';
};
export type DesignFile = Pick<DocumentDto, 'specVersion' | 'variants' | 'frames'> & { file: FileSummary };
export type DesignFileCreate = Omit<DocumentPutBody, 'expectedDocumentId'> & {
  operationId: string;
  fileKey: string;
  title: string;
};
export type FrameDto = FrameKey & {
  documentId: string;
  revision: number;
  updatedAt: string;
  updatedBy: UserRef | null;
  source: 'user' | 'ai';
  content: unknown;
};
export type PartSummary = {
  id: string;
  name: string;
  sourceKind: 'html' | 'selection';
  thumbnailAsset: string;
  width: number;
  height: number;
  createdAt: string;
  createdBy: UserRef | null;
};
export type PartDto = { id: string; nodes: unknown };
// F6-2 §3.1 이력. 모양 검증은 받는 쪽(HistoryPanel·content)이 렌더 전에 한다.
export type HistoryItem = {
  revision: number;
  createdAt: string;
  author: UserRef | null;
  source: 'user' | 'ai';
  contentBytes: number;
};
export type HistoryList = {
  current: { revision: number; updatedAt: string; updatedBy: UserRef | null; source: 'user' | 'ai' };
  items: HistoryItem[];
};
export type HistoryFrame = Omit<HistoryItem, 'contentBytes'> & { content: unknown };
// F6-3 §3.2 MCP 토큰·셋업 티켓(T1~T4). 토큰 원문은 T1 응답에만 있다.
export type McpToken = { id: string; name: string; tokenHint: string; createdAt: string; lastUsedAt: string | null };
export type McpCreatedToken = Omit<McpToken, 'lastUsedAt'> & { token: string };
export type McpTicket = { ticket: string; expiresAt: string; mcpUrl: string; skillUrl: string };
export type ProjectMcpTicket = McpTicket & { connectionId: string };
export type ProjectMcpConnection = {
  connectionId: string;
  tokenId: string;
  name: string;
  state: 'bound' | 'unprovisioned' | 'unavailable';
  projectId: string | null;
  projectName: string | null;
  role: ProjectDto['role'] | null;
  boundAt: string | null;
  createdAt: string;
  connectedAt: string | null;
  lastUsedAt: string | null;
};
export type ProjectMcpStatus = {
  connectionId: string;
  state: 'pending' | 'expired' | 'awaiting_client' | 'connected' | 'unavailable' | 'revoked';
  expiresAt: string | null;
  connection: ProjectMcpConnection | null;
};
export type PartPutBody = Omit<PartSummary, 'id' | 'createdAt' | 'createdBy'> & { nodes: unknown[] };

const HEX_RE = /^[0-9a-f]{64}$/;
const UUID_PATH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 경로에 넣는 값은 형식을 먼저 확인한다(경로 조작·다른 리소스 호출 방지). */
function seg(value: string, re: RegExp = UUID_PATH) {
  if (!re.test(value)) throw new CloudError(400, 'INVALID_INPUT', '잘못된 식별자예요.', null);
  return value;
}
export const STATE_RE = /^[a-z0-9-]{1,64}$/;
function rev(n: number) {
  if (!Number.isSafeInteger(n) || n < 1) throw new CloudError(400, 'INVALID_INPUT', '잘못된 식별자예요.', null);
  return String(n);
}

async function failure(res: Response): Promise<CloudError> {
  let code = 'HTTP_' + res.status,
    message = '서버 요청에 실패했어요(' + res.status + ').',
    detail: unknown = null;
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string; detail?: unknown } };
    if (body?.error?.code) {
      code = body.error.code;
      message = body.error.message || message;
      detail = body.error.detail ?? null;
    }
  } catch {
    // 규격 밖 응답(프록시 오류 페이지 등)은 상태 코드만으로 판단한다.
  }
  return new CloudError(res.status, code, message, detail);
}

async function send(
  fetchImpl: typeof fetch,
  base: string,
  token: string,
  { method, path, json, body, type, signal, accept, documents }: Send
) {
  const headers: Record<string, string> = { Authorization: 'Bearer ' + token, Accept: accept ?? 'application/json' };
  if (documents) headers['X-DYH-Documents'] = '2';
  if (json !== undefined) headers['Content-Type'] = 'application/json';
  else if (type) headers['Content-Type'] = type;
  try {
    return await fetchImpl(base + path, {
      method,
      headers,
      body: json !== undefined ? (typeof json === 'string' ? json : JSON.stringify(json)) : body,
      signal,
      cache: 'no-store',
    });
  } catch (err) {
    if (signal?.aborted || (err as Error)?.name === 'AbortError') throw err;
    throw new CloudError(0, 'NETWORK', '인터넷 연결을 확인해 주세요.', null);
  }
}

/** 로그인 직후 사용자 정보(F5-3 E5). 인증 객체가 만들어지기 전에 쓰므로 토큰을 직접 받는다. */
export async function fetchMe(base: string, token: string, fetchImpl: typeof fetch = fetch): Promise<CloudUser> {
  const res = await send(fetchImpl, base, token, { method: 'GET', path: '/me' });
  if (!res.ok) throw await failure(res);
  const me = (await res.json()) as CloudUser;
  return { id: me.id, email: me.email, displayName: me.displayName };
}

export class CloudApi {
  private base: string;
  private auth: Pick<Auth, 'token' | 'refresh' | 'expire'>;
  private fetchImpl: typeof fetch;

  constructor(
    base: string,
    auth: Pick<Auth, 'token' | 'refresh' | 'expire'>,
    fetchImpl: typeof fetch = (...a) => fetch(...a)
  ) {
    this.base = base;
    this.auth = auth;
    this.fetchImpl = fetchImpl;
  }

  private async call(req: Send): Promise<Response> {
    let token = await this.auth.token();
    req.signal?.throwIfAborted();
    if (!token) {
      this.auth.expire();
      throw new CloudError(401, 'UNAUTHORIZED', '로그인이 필요해요.', null);
    }
    let res = await send(this.fetchImpl, this.base, token, req);
    req.signal?.throwIfAborted();
    if (res.status === 401) {
      token = await this.auth.refresh();
      req.signal?.throwIfAborted();
      if (token) res = await send(this.fetchImpl, this.base, token, req);
      req.signal?.throwIfAborted();
      if (!token || res.status === 401) {
        this.auth.expire();
        throw token ? await failure(res) : new CloudError(401, 'UNAUTHORIZED', '로그인이 필요해요.', null);
      }
    }
    if (!res.ok) throw await failure(res);
    return res;
  }

  async getSharing(pid: string, signal: AbortSignal): Promise<Sharing> {
    return (await this.call({ method: 'GET', path: '/projects/' + seg(pid) + '/sharing', signal })).json();
  }

  async invite(pid: string, json: { invitationId: string; email: string; role: InviteRole }, signal: AbortSignal) {
    await this.call({ method: 'POST', path: '/projects/' + seg(pid) + '/invitations', json, signal });
  }

  async cancelInvite(pid: string, id: string, signal: AbortSignal) {
    await this.call({ method: 'DELETE', path: '/projects/' + seg(pid) + '/invitations/' + seg(id), signal });
  }

  async acceptInvite(token: string, signal: AbortSignal): Promise<{ projectId: string; role: ProjectDto['role'] }> {
    return (await this.call({ method: 'POST', path: '/invitations/accept', json: { token }, signal })).json();
  }

  async changeMember(pid: string, member: SharingMember, role: InviteRole, signal: AbortSignal) {
    await this.call({
      method: 'PATCH', path: '/projects/' + seg(pid) + '/members/' + seg(member.userId),
      json: { role, expectedVersion: member.version }, signal,
    });
  }

  async removeMember(pid: string, member: SharingMember, signal: AbortSignal) {
    await this.call({
      method: 'DELETE', path: '/projects/' + seg(pid) + '/members/' + seg(member.userId) +
        '?expectedVersion=' + seg(member.version), signal,
    });
  }

  realtimeUrl(): URL {
    const url = new URL(this.base + '/realtime');
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.username || url.password || url.search || url.hash) throw new Error('실시간 연결 주소가 올바르지 않아요.');
    if (url.protocol === 'https:') url.protocol = 'wss:';
    else if (import.meta.env.DEV && local && url.protocol === 'http:') url.protocol = 'ws:';
    else throw new Error('실시간 연결에 HTTPS가 필요해요.');
    return url;
  }

  async createRealtimeTicket(projectId: string, signal: AbortSignal): Promise<{ ticket: string; expiresAt: string }> {
    const res = await this.call({ method: 'POST', path: '/projects/' + seg(projectId) + '/realtime-ticket', signal });
    return await res.json();
  }

  /** T2: 폐기 제외, 최신순 */
  async listTokens(signal?: AbortSignal): Promise<McpToken[]> {
    const res = await this.call({ method: 'GET', path: '/mcp/tokens', signal });
    return ((await res.json()) as { tokens: McpToken[] }).tokens;
  }
  /** T1: 원문은 이 응답에서만 */
  async createToken(name: string, signal?: AbortSignal): Promise<McpCreatedToken> {
    const res = await this.call({ method: 'POST', path: '/mcp/tokens', json: { name }, signal });
    return (await res.json()) as McpCreatedToken;
  }
  /** T3: 멱등 204 */
  async revokeToken(id: string, signal?: AbortSignal): Promise<void> {
    await this.call({ method: 'DELETE', path: '/mcp/tokens/' + seg(id), signal });
  }
  /** T4: 5분·1회 셋업 티켓 */
  async createTicket(signal?: AbortSignal): Promise<McpTicket> {
    const res = await this.call({ method: 'POST', path: '/mcp/setup-tickets', json: {}, signal });
    return (await res.json()) as McpTicket;
  }

  async createProjectMcpTicket(target: string | { mode: 'new'; projectName: string }, signal: AbortSignal): Promise<ProjectMcpTicket> {
    const res = await this.call({
      method: 'POST', path: '/mcp/project-setup-tickets', json: typeof target === 'string' ? { mode: 'existing', projectId: target } : target, signal
    });
    return await res.json();
  }
  async getProjectMcpStatus(connectionId: string, signal: AbortSignal): Promise<ProjectMcpStatus> {
    const res = await this.call({ method: 'GET', path: '/mcp/project-setup-tickets/' + seg(connectionId), signal });
    return await res.json();
  }
  async listProjectMcpConnections(signal: AbortSignal): Promise<ProjectMcpConnection[]> {
    const res = await this.call({ method: 'GET', path: '/mcp/project-connections', signal });
    return (await res.json()).connections;
  }

  async me(): Promise<CloudUser> {
    const me = (await (await this.call({ method: 'GET', path: '/me' })).json()) as CloudUser;
    return { id: me.id, email: me.email, displayName: me.displayName };
  }
  /** R2: 201 새로 만듦 / 200 재생 */
  async createProject(id: string, name: string, signal?: AbortSignal) {
    const res = await this.call({ method: 'POST', path: '/projects', json: { id, name }, signal });
    return { created: res.status === 201 };
  }
  async renameProject(id: string, name: string, signal?: AbortSignal) {
    await this.call({ method: 'PATCH', path: '/projects/' + id, json: { name }, signal });
  }
  async deleteProject(id: string) {
    await this.call({ method: 'DELETE', path: '/projects/' + id });
  }
  /** R1 */
  async listProjects(signal?: AbortSignal): Promise<ProjectDto[]> {
    const res = await this.call({ method: 'GET', path: '/projects', signal });
    const out = ((await res.json()) as { projects?: unknown }).projects;
    if (!Array.isArray(out)) throw new CloudError(0, 'INVALID_RESPONSE', '서버 응답 형식이 올바르지 않아요.', null);
    return out as ProjectDto[];
  }
  /** R3 */
  async getProject(pid: string, signal?: AbortSignal): Promise<ProjectDto> {
    const res = await this.call({ method: 'GET', path: '/projects/' + seg(pid), signal });
    return (await res.json()) as ProjectDto;
  }
  /** R6 */
  async getDocument(pid: string, signal?: AbortSignal): Promise<DocumentDto> {
    const res = await this.call({ method: 'GET', path: `/projects/${seg(pid)}/document`, signal });
    return (await res.json()) as DocumentDto;
  }
  async listDesignFiles(pid: string, signal?: AbortSignal, cursor?: string, limit?: number): Promise<{ documents: FileSummary[]; nextCursor: string | null }> {
    const params = new URLSearchParams();
    if (cursor !== undefined) params.set('cursor', cursor);
    if (limit !== undefined) params.set('limit', String(limit));
    const query = params.size ? '?' + params : '';
    const res = await this.call({ method: 'GET', path: `/projects/${seg(pid)}/documents${query}`, signal });
    return await res.json();
  }
  async getDesignFile(pid: string, did: string, signal?: AbortSignal): Promise<DesignFile> {
    const res = await this.call({ method: 'GET', path: `/projects/${seg(pid)}/documents/${seg(did)}`, signal });
    return await res.json();
  }
  async createDesignFile(pid: string, body: DesignFileCreate | string, signal?: AbortSignal): Promise<DesignFile> {
    const res = await this.call({ method: 'POST', path: `/projects/${seg(pid)}/documents`, json: body, signal });
    return await res.json();
  }
  async renameDesignFile(pid: string, did: string, body: { operationId: string; baseDocumentRevision: number; title: string }, signal?: AbortSignal): Promise<{ file: FileSummary }> {
    const res = await this.call({ method: 'PATCH', path: `/projects/${seg(pid)}/documents/${seg(did)}`, json: body, signal });
    return await res.json();
  }
  /** R8 */
  async getFrame(pid: string, did: string, key: FrameKey, signal?: AbortSignal): Promise<FrameDto> {
    const res = await this.call({
      method: 'GET',
      path: `/projects/${seg(pid)}/documents/${seg(did)}/frames/${seg(key.variantId, /^(single|A|B|C)$/)}/${seg(key.stateId, STATE_RE)}`,
      signal,
      documents: true,
    });
    return (await res.json()) as FrameDto;
  }
  private framePath(pid: string, did: string, key: FrameKey) {
    return `/projects/${seg(pid)}/documents/${seg(did)}/frames/${seg(key.variantId, /^(single|A|B|C)$/)}/${seg(key.stateId, STATE_RE)}`;
  }
  /** R17 */
  async listHistory(pid: string, did: string, key: FrameKey, signal?: AbortSignal): Promise<HistoryList> {
    const res = await this.call({ method: 'GET', path: this.framePath(pid, did, key) + '/history', signal, documents: true });
    const out = (await res.json()) as HistoryList;
    if (!out || typeof out.current?.revision !== 'number' || !Array.isArray(out.items))
      throw new CloudError(0, 'INVALID_RESPONSE', '서버 응답 형식이 올바르지 않아요.', null);
    return out;
  }
  /** R18 */
  async getHistory(pid: string, did: string, key: FrameKey, revision: number, signal?: AbortSignal): Promise<HistoryFrame> {
    const res = await this.call({ method: 'GET', path: this.framePath(pid, did, key) + '/history/' + rev(revision), signal, documents: true });
    return (await res.json()) as HistoryFrame;
  }
  /** R19. 본문은 보내지 않는다(서버가 스냅샷에서 복사). 응답이 사라지면 같은 saveId·base로 다시 보내 재생 200을 받는다 */
  async restoreHistory(
    pid: string,
    did: string,
    key: FrameKey,
    revision: number,
    body: { baseRevision: number; saveId: string },
    signal?: AbortSignal
  ) {
    const res = await this.call({
      method: 'POST',
      path: this.framePath(pid, did, key) + '/history/' + rev(revision) + '/restore',
      json: body,
      signal,
      documents: true,
    });
    return (await res.json()) as { revision: number; updatedAt: string };
  }
  /**
   * R12: 원시 바이트. 받은 바이트 수를 스트림으로 세어 `limit`을 넘으면 읽기를 끊는다(§3.1).
   * MIME·해시 검사는 부르는 쪽(`assets.readAsset`)이 한다.
   */
  async getAsset(pid: string, hex: string, signal?: AbortSignal, limit = 16 * 1024 * 1024): Promise<Blob> {
    const res = await this.call({
      method: 'GET',
      path: `/projects/${seg(pid)}/assets/${seg(hex, HEX_RE)}`,
      signal,
      accept: 'image/webp, image/png, image/svg+xml',
    });
    const type = (res.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
    const tooBig = () => new CloudError(413, 'PAYLOAD_TOO_LARGE', '이미지가 너무 커요.', { limitBytes: limit });
    if (!res.body) {
      const blob = await res.blob();
      if (blob.size > limit) throw tooBig();
      return new Blob([blob], { type });
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => undefined);
        throw tooBig();
      }
      chunks.push(value as Uint8Array<ArrayBuffer>);
    }
    return new Blob(chunks, { type });
  }
  /** R13 */
  async listParts(pid: string, signal?: AbortSignal): Promise<PartSummary[]> {
    const res = await this.call({ method: 'GET', path: `/projects/${seg(pid)}/parts`, signal });
    const out = ((await res.json()) as { parts?: unknown }).parts;
    if (!Array.isArray(out)) throw new CloudError(0, 'INVALID_RESPONSE', '서버 응답 형식이 올바르지 않아요.', null);
    return out as PartSummary[];
  }
  /** R14 */
  async getPart(pid: string, id: string, signal?: AbortSignal): Promise<PartDto> {
    const res = await this.call({ method: 'GET', path: `/projects/${seg(pid)}/parts/${seg(id)}`, signal });
    return (await res.json()) as PartDto;
  }
  /** R15. `body`는 IndexedDB에 먼저 커밋한 원문 그대로 보낸다(§8 같은 id·본문 재생) */
  async putPart(pid: string, id: string, body: string, signal?: AbortSignal): Promise<PartSummary> {
    const res = await this.call({ method: 'PUT', path: `/projects/${seg(pid)}/parts/${seg(id)}`, json: body, signal });
    return (await res.json()) as PartSummary;
  }
  /** R16. 204(없어도 204) — 본문을 읽지 않는다 */
  async deletePart(pid: string, id: string, signal?: AbortSignal): Promise<void> {
    await this.call({ method: 'DELETE', path: `/projects/${seg(pid)}/parts/${seg(id)}`, signal });
  }
  async putDocument(pid: string, body: DocumentPutBody, signal?: AbortSignal) {
    const res = await this.call({ method: 'PUT', path: `/projects/${pid}/document`, json: body, signal });
    const dto = (await res.json()) as { frames: (FrameKey & { revision: number })[] };
    return { frames: dto.frames.map(({ variantId, stateId, revision }) => ({ variantId, stateId, revision })) };
  }
  /** R9. `body`는 IndexedDB에 먼저 커밋한 원문 그대로 보낸다(E9) */
  async putFrame(pid: string, did: string, key: FrameKey, body: string, signal?: AbortSignal) {
    const res = await this.call({
      method: 'PUT',
      path: this.framePath(pid, did, key),
      documents: true,
      json: body,
      signal,
    });
    return (await res.json()) as { revision: number; updatedAt: string };
  }
  /** R10, 1,000개씩 나눠 묻고 없는 것만 요청 순서대로 돌려준다 */
  async missingAssets(pid: string, hex: string[], signal?: AbortSignal) {
    const out: string[] = [];
    const unique = [...new Set(hex)];
    for (let i = 0; i < unique.length; i += MISSING_CHUNK) {
      const res = await this.call({
        method: 'POST',
        path: `/projects/${pid}/assets/missing`,
        json: { sha256: unique.slice(i, i + MISSING_CHUNK) },
        signal,
      });
      out.push(...((await res.json()) as { missing: string[] }).missing);
    }
    return out;
  }
  async putAsset(pid: string, hex: string, blob: Blob, signal?: AbortSignal) {
    await this.call({ method: 'PUT', path: `/projects/${pid}/assets/${hex}`, body: blob, type: blob.type, signal });
  }
}
