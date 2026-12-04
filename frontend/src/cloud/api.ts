// 작업공간 API 클라이언트(F5-2 §4.2 R2·R4·R5·R7·R9·R10·R11, `/me`). 에러는 공통 규격 `{error:{code,message,detail}}`을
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

type Send = { method: string; path: string; json?: unknown; body?: BodyInit; type?: string; signal?: AbortSignal };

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
  { method, path, json, body, type, signal }: Send
) {
  const headers: Record<string, string> = { Authorization: 'Bearer ' + token, Accept: 'application/json' };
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
    if (res.status === 401) {
      token = await this.auth.refresh();
      req.signal?.throwIfAborted();
      if (token) res = await send(this.fetchImpl, this.base, token, req);
      if (!token || res.status === 401) {
        this.auth.expire();
        throw token ? await failure(res) : new CloudError(401, 'UNAUTHORIZED', '로그인이 필요해요.', null);
      }
    }
    if (!res.ok) throw await failure(res);
    return res;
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
  async renameProject(id: string, name: string) {
    await this.call({ method: 'PATCH', path: '/projects/' + id, json: { name } });
  }
  async deleteProject(id: string) {
    await this.call({ method: 'DELETE', path: '/projects/' + id });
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
      path: `/projects/${pid}/documents/${did}/frames/${key.variantId}/${key.stateId}`,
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
