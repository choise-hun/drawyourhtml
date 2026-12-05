// 클라우드 반영 줄(F5-3 E9~E15, §6 + F5-4). 로컬 저장이 먼저 끝난 뒤 서버에 반영한다(K1).
// - 프로젝트마다 Web Locks로 한 번에 하나(탭끼리도). 문서 교체 대기분(R7) → 더러운 프레임(R9) → 파츠 큐(R15·R16) 순서.
// - 한 saveId에는 평생 한 본문(E9): 보내기 전에 pending 원문을 IndexedDB에 커밋하고 실패하면 같은 원문을 다시 보낸다.
// - 409는 막고 자동 재시도하지 않는다(K4). 진행 중 반영은 dispose()로 끊고 pending은 남긴다(다시 로그인하면 이어서).
// - F5-4: 다른 기기의 프로젝트 설치·갱신(R1·R3·R6·R8·R12·R13·R14), 충돌 해결(최신 불러오기·덮어쓰기),
//   연결 오류의 지수 대기 재시도(1·2·4·8·16·32·60초), 서버에서 사라진 프로젝트 정리, 파츠 큐.
//   HTTP·해시·디코딩은 트랜잭션 밖에서 끝내고, 반영은 `Store.atomic`에서 조건을 다시 확인한 뒤 커밋한다.
import { CloudApi, CloudError, type DocumentDto, type DocumentPutBody, type FrameSummary, type PartSummary, type ProjectDto } from './api';
import type { CloudUser } from './auth';
import { prepareAsset, readAsset } from './assets';
import {
  assetRef,
  checkDocument,
  collectDataUrls,
  fromServerContent,
  fromServerLeaves,
  leafDataUrls,
  toServerContent,
  toServerLeaves,
  type AssetReader,
} from './content';
import {
  frameDirty,
  frameKeyPath,
  frameKeyString,
  snapDirty,
  type ConflictInfo,
  type FrameKey,
  type FrameRecord,
  type Link,
  type Part,
  type PartOp,
  type Pending,
  type Project,
  type Snap,
  type Store,
  type SyncKey,
  type SyncRecord,
  type Workspace,
  type Writer,
} from '../store/db';

export type SyncStatus = 'local' | 'synced' | 'syncing' | 'offline' | 'error' | 'conflict' | 'expired';
export type UploadResult = {
  uploaded: number;
  total: number;
  stop: null | { projectName: string; code: string; message: string };
  /** 너무 크거나 규칙에 안 맞아 건너뛴 프로젝트(E15) */
  skipped: { projectName: string; code: string }[];
};
type Outcome = 'ok' | 'conflict' | Error;
/** 충돌 창 대상(§6). `key`가 없으면 문서 충돌 */
export type ConflictTarget = { projectId: string; documentId: string; key: FrameKey | null; info: ConflictInfo | null };
/** 파츠 목록 행(§2 session): 원격 요약만 있으면 `cached:false`, 썸네일은 읽은 뒤 채운다 */
export type PartRow = {
  id: string;
  projectId: string;
  name: string;
  thumbnailDataUrl: string | null;
  createdAt: number;
  cached: boolean;
  width: number;
  height: number;
};

/** 연결 오류 뒤 다시 시도할 간격(초, §7). 이후 60초 고정 */
export const BACKOFF = [1, 2, 4, 8, 16, 32, 60];
const MB = 1024 * 1024;
/** 사용자에게 보일 클라우드 오류 문구(F5-3 §5) */
export function describe(err: unknown, projectName = ''): string {
  if (!(err instanceof CloudError)) return '클라우드 작업에 실패했어요: ' + (err instanceof Error ? err.message : String(err));
  const d = (err.detail ?? {}) as { limit?: number; usedBytes?: number; limitBytes?: number };
  switch (err.code) {
    case 'NETWORK':
      return '인터넷에 연결된 뒤 다시 시도해 주세요.';
    case 'UNAUTHORIZED':
      return '로그인이 만료됐어요. 다시 로그인해 주세요.';
    case 'PROJECT_LIMIT':
      return `프로젝트는 ${d.limit ?? 10}개까지 올릴 수 있어요.`;
    case 'PART_LIMIT':
      return `파츠는 프로젝트마다 ${d.limit ?? 200}개까지 올릴 수 있어요.`;
    case 'QUOTA_EXCEEDED':
      return `저장 공간 한도를 넘었어요(사용 ${((d.usedBytes ?? 0) / MB).toFixed(1)} MB / 한도 ${((d.limitBytes ?? 0) / MB).toFixed(1)} MB).`;
    case 'PAYLOAD_TOO_LARGE':
      return projectName ? `'${projectName}'은 너무 커서 올리지 못했어요.` : '너무 커서 올리지 못했어요.';
    case 'OWNER_ONLY':
      return '소유자만 삭제할 수 있어요.';
    case 'READ_ONLY':
      return '이 프로젝트를 바꿀 권한이 없어요. 이 기기의 작업은 그대로 있어요.';
    default:
      return err.message;
  }
}

/** 문서의 프레임 키(후보 → 상태 순서) */
export function frameKeys(meta: Pick<Workspace, 'kind' | 'variants'>): FrameKey[] {
  return meta.kind === 'single'
    ? [{ variantId: 'single', stateId: 'default' }]
    : meta.variants.flatMap((v) => v.stateIds.map((stateId): FrameKey => ({ variantId: v.id, stateId })));
}

const isConflict = (err: unknown, ...codes: string[]) =>
  err instanceof CloudError && err.status === 409 && codes.includes(err.code);
/** 연결 실패·서버 일시 오류: 지수 대기 자동 재시도 대상(§7) */
export const transient = (err: unknown) => err instanceof CloudError && (err.status === 0 || err.status >= 500);
const notFound = (err: unknown) => err instanceof CloudError && err.status === 404;
const isAbort = (err: unknown) => (err as Error | null)?.name === 'AbortError';
const sameKey = (a: FrameKey, b: FrameKey) => a.variantId === b.variantId && a.stateId === b.stateId;
const conflictOf = (err: unknown): ConflictInfo => ({
  code: (err as CloudError).code as ConflictInfo['code'],
  detail: ((err as CloudError).detail as ConflictInfo['detail']) ?? null,
});
/** 서버 시각 → ms(파싱 불가면 지금) */
const ms = (iso: string | null | undefined) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? Date.now() : t;
};
/** 복구 사본 이름(§6): 다시 올릴 수 있게 앞부분을 줄여 100 코드 포인트 이내 */
export function copyName(name: string) {
  const tail = ' (이 기기 사본)';
  const room = 100 - [...tail].length;
  return [...name].slice(0, room).join('') + tail;
}
function hidden(op: PartOp | undefined) {
  return op?.kind === 'delete' || (op?.kind === 'put' && op.deleteAfterPut);
}
function checkParts(parts: unknown[]): PartSummary[] {
  const seen = new Set<string>();
  for (const [i, p] of parts.entries()) {
    const at = `parts[${i}]`;
    const x = p as PartSummary;
    if (!x || typeof x.id !== 'string' || seen.has(x.id) || typeof x.name !== 'string') throw new CloudError(0, 'INVALID_RESPONSE', at + ' 모양이 아니에요.', null);
    if (!Number.isSafeInteger(x.width) || x.width < 1 || !Number.isSafeInteger(x.height) || x.height < 1)
      throw new CloudError(0, 'INVALID_RESPONSE', at + ' 크기가 올바르지 않아요.', null);
    assetRef(x.thumbnailAsset, at + '.thumbnailAsset');
    seen.add(x.id);
  }
  return parts as PartSummary[];
}

/** 받아 둔 원격 문서(검증·디코딩 완료). `meta`가 null이면 서버에 문서가 없다 */
type RemoteDoc = {
  dto: DocumentDto;
  frames: (FrameRecord & { serverRevision: number })[];
};
/** E2E 전용: 복구 사본 트랜잭션을 실패시킨다(운영에서는 항상 false) */
export const recoverGate = { fail: false };
/** 재시도 간격 단위(ms). E2E만 바꾼다(시간 주입, §10 D5) */
export const syncClock = { unit: 1000 };

export class CloudSync {
  /** 끝난 반영 시도 수(E2E 대기용) */
  settled = 0;
  /** 서버 목록(R1). 아직 못 받았으면 null */
  remote: ProjectDto[] | null = null;
  listState: 'idle' | 'loading' | 'error' = 'idle';
  /** 서버에서 사라진(R3 404) 프로젝트를 정리해야 할 때 세션이 처리한다(flush·편집 잠금 → `cleanup`) */
  onGone: (projectId: string) => void = () => undefined;
  /** 다시 연결됨(online). 세션이 목록·열린 프로젝트를 다시 읽는다 */
  onReconnect: () => void = () => undefined;
  private links = new Map<string, Link>();
  private state = new Map<string, 'synced' | 'syncing' | 'offline' | 'error' | 'conflict'>();
  private errors = new Map<string, string>();
  private running = new Map<string, Promise<Outcome>>();
  private again = new Set<string>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private attempts = new Map<string, number>();
  /** 영구 실패한 파츠 작업(이 바인딩에서 자동 반복 금지, §6) */
  private partFailed = new Map<string, Map<string, Error>>();
  private partRetries = new Set<string>();
  private assetCache = new Map<string, Promise<string>>();
  private listSeq = 0;
  private expired = false;
  private ctl = new AbortController();
  private listen = () => this.reconnected();
  private quiet = () => this.notify();

  constructor(
    private store: Store,
    private api: CloudApi,
    readonly user: CloudUser,
    private notify: () => void
  ) {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.listen);
      window.addEventListener('offline', this.quiet);
    }
  }

  /** 이 사용자의 보이는 연결을 읽고 각각 반영을 시작한다(앞서 못 올린 pending 포함). */
  async load() {
    const links = await this.store.listLinks(this.user.id);
    for (const l of links) if (!l.hiddenAt) this.links.set(l.projectId, l);
    for (const id of this.links.keys()) this.kick(id);
  }
  isLinked(projectId: string) {
    return this.links.has(projectId);
  }
  /** 새로 연결된(만든·올린) 프로젝트를 알린다. */
  linked(link: Link) {
    this.links.set(link.projectId, link);
  }
  forget(projectId: string) {
    this.links.delete(projectId);
    this.state.delete(projectId);
    this.errors.delete(projectId);
    this.partFailed.delete(projectId);
    this.partRetries.delete(projectId);
    clearTimeout(this.timers.get(projectId));
    this.timers.delete(projectId);
    this.attempts.delete(projectId);
    if (this.remote) this.remote = this.remote.filter((r) => r.id !== projectId);
  }
  status(projectId: string): SyncStatus {
    if (!this.links.has(projectId)) return 'local';
    if (this.expired) return 'expired';
    const st = this.state.get(projectId) ?? 'syncing';
    if (st !== 'conflict' && st !== 'error' && typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline';
    return st;
  }
  errorText(projectId: string) {
    return this.errors.get(projectId) ?? '';
  }
  /** 로컬 저장 뒤 신호. 대기 중인 재시도가 있으면 그 시각을 앞당기지 않는다(§7). */
  saved(projectId: string) {
    if (!this.links.has(projectId)) return;
    if (this.timers.has(projectId)) {
      this.state.set(projectId, 'offline');
      this.notify();
      return;
    }
    this.kick(projectId);
  }
  /** [다시 시도]: 대기 타이머를 지우고 바로 한 번(대기 간격은 성공해야 초기화) */
  retry(projectId: string) {
    if (!this.links.has(projectId)) return;
    clearTimeout(this.timers.get(projectId));
    this.timers.delete(projectId);
    if (this.partFailed.has(projectId)) this.partRetries.add(projectId);
    this.kick(projectId);
  }
  /** 대기 중인 재시도 간격(ms) — 진단·E2E */
  pendingRetries() {
    return [...this.timers.keys()].map((id) => ({ projectId: id, attempt: this.attempts.get(id) ?? 0 }));
  }

  private reconnected() {
    if (this.ctl.signal.aborted) return;
    for (const id of this.links.keys())
      if (this.timers.has(id) || this.state.get(id) === 'offline') {
        clearTimeout(this.timers.get(id));
        this.timers.delete(id);
        this.kick(id);
      }
    this.onReconnect();
    this.notify();
  }

  private schedule(id: string) {
    clearTimeout(this.timers.get(id));
    const n = this.attempts.get(id) ?? 0;
    this.attempts.set(id, n + 1);
    const wait = BACKOFF[Math.min(n, BACKOFF.length - 1)] * syncClock.unit;
    this.timers.set(
      id,
      setTimeout(() => {
        this.timers.delete(id);
        this.kick(id);
      }, wait)
    );
  }

  private kick(id: string): Promise<Outcome> {
    if (this.ctl.signal.aborted) return Promise.resolve(new Error('stopped'));
    // 401 뒤에는 같은 바인딩의 자동 요청을 멈춘다(§6). 다시 로그인하면 새 바인딩이 이어 간다.
    if (this.expired) return Promise.resolve(new CloudError(401, 'UNAUTHORIZED', '로그인이 필요해요.', null));
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      // 실제 오프라인: 송신 대신 online 이벤트를 기다린다.
      if (this.state.get(id) !== 'conflict') this.state.set(id, 'offline');
      this.notify();
      return Promise.resolve(new CloudError(0, 'NETWORK', '오프라인이에요.', null));
    }
    const busy = this.running.get(id);
    if (this.state.get(id) !== 'conflict' && (!this.partFailed.has(id) || this.partRetries.has(id)))
      this.state.set(id, 'syncing');
    this.notify();
    if (busy) {
      this.again.add(id);
      return busy;
    }
    const job = (async () => {
      let out: Outcome;
      do {
        this.again.delete(id);
        out = await this.locked(id, (signal) => this.push(id, signal));
        this.settled++;
      } while (
        this.again.has(id) && !this.ctl.signal.aborted &&
        (!(out instanceof Error) || this.isPartFailure(id, out))
      );
      return out;
    })();
    this.running.set(id, job);
    void job.then((out) => {
      this.running.delete(id);
      if (this.ctl.signal.aborted) return; // 끊긴 반영의 늦은 결과는 화면에 반영하지 않는다(불변식 2)
      this.settle(id, out);
    });
    return job;
  }

  /** 반영 결과 → 상태·재시도·정리 확인 */
  private settle(id: string, out: Outcome) {
    if (!this.links.has(id)) return;
    if (out instanceof Error) {
      if (out instanceof CloudError && out.status === 401) this.expired = true;
      this.errors.set(id, describe(out));
      if (transient(out)) {
        this.state.set(id, 'offline');
        this.schedule(id);
      } else {
        this.state.set(id, 'error');
        if (notFound(out)) void this.checkGone(id);
        if (out instanceof CloudError && out.code === 'INVALID_INPUT')
          console.warn('클라우드 본문 규칙 위반', (out.detail as { path?: string } | null)?.path);
      }
    } else {
      this.attempts.delete(id);
      this.state.set(id, out === 'conflict' ? 'conflict' : 'synced');
      this.errors.delete(id);
    }
    this.notify();
  }

  /** 프로젝트별 반영 잠금(탭끼리도 하나). 세션 줄을 기다리는 일은 이 안에서 하지 않는다. */
  private async locked<T>(id: string, fn: (signal: AbortSignal) => Promise<T>): Promise<T | Error> {
    const signal = this.ctl.signal;
    try {
      if (typeof navigator !== 'undefined' && navigator.locks)
        return await navigator.locks.request('dyh-sync:' + id, { signal }, () => fn(signal));
      return await fn(signal);
    } catch (err) {
      return err instanceof Error ? err : new Error(String(err));
    }
  }

  /** dataURL을 준비해 서버에 없는 것만 올리고 dataURL → 참조 함수를 돌려준다(E12). */
  private async upAssets(pid: string, urls: string[], signal: AbortSignal) {
    urls = [...new Set(urls)];
    const prepared = await Promise.all(urls.map((u) => prepareAsset(u)));
    signal.throwIfAborted();
    const byHex = new Map(prepared.map((p) => [p.hex, p]));
    if (byHex.size)
      for (const hex of await this.api.missingAssets(pid, [...byHex.keys()], signal))
        await this.api.putAsset(pid, hex, byHex.get(hex)!.blob, signal);
    const refs = new Map(urls.map((u, i) => [u, 'sha256:' + prepared[i].hex]));
    return (u: string) => refs.get(u)!;
  }
  private assets(pid: string, frames: Pick<FrameRecord, 'board' | 'nodes'>[], signal: AbortSignal) {
    return this.upAssets(pid, frames.flatMap(collectDataUrls), signal);
  }

  /**
   * 받은 이미지 읽기(§3.1). 바인딩 수명 동안 `(pid,hex)` 단위로 한 번만 받고, 실패·취소는 캐시에서 지운다.
   * 바인딩(=계정)이 끝나면 진행 중 요청도 끊긴다. 다른 프로젝트·계정의 자산은 재사용하지 않는다.
   */
  private reader(pid: string): AssetReader {
    return (ref, signal) => {
      const hex = ref.slice('sha256:'.length);
      const key = pid + ':' + hex;
      let job = this.assetCache.get(key);
      if (!job) {
        const own = AbortSignal.any([this.ctl.signal, signal]);
        job = this.api.getAsset(pid, hex, own).then((blob) => readAsset(blob, hex));
        this.assetCache.set(key, job);
        const drop = () => this.assetCache.get(key) === job && this.assetCache.delete(key);
        // R12 404는 R3로 확인한다(F5-4 §7, DEF-027). R3 200이면 호출한 쪽이 R6·R13으로 그 대상만 고친다.
        job.catch((err) => {
          drop();
          if (notFound(err) && !this.ctl.signal.aborted) void this.checkGone(pid);
        });
      }
      return job;
    };
  }

  /** §6 pushProject + 파츠 큐 */
  private async push(pid: string, signal: AbortSignal): Promise<Outcome> {
    const link = await this.store.getLink(pid);
    if (!link || link.userId !== this.user.id || link.hiddenAt) return 'ok';
    if (link.blocked) return 'conflict';
    const meta = await this.store.getWorkspace(pid);
    let conflict = false;
    if (meta) {
      const out = await this.pushDocument(pid, link, meta, signal);
      if (out === 'conflict-doc') return 'conflict';
      conflict = out === 'conflict';
    }
    await this.pushParts(pid, signal);
    return conflict ? 'conflict' : 'ok';
  }

  private async pushDocument(pid: string, link: Link, meta: Workspace, signal: AbortSignal) {
    const keys = frameKeys(meta),
      did = meta.documentId;
    if (link.serverDocumentId !== did) {
      // E11: 본문이 담은 프레임별 로컬 revision 대응표를 첫 전송 전에 커밋하고, 재시도 때는 다시 만들지 않는다.
      const frames = await this.store.getFrames(pid, did, keys);
      const ref = await this.assets(pid, frames, signal);
      const prior = link.pendingDocument;
      const superseded = new Set(prior?.supersededIds);
      if (prior?.documentId !== did) {
        if (prior) superseded.add(prior.documentId);
        await this.store.setPendingDocument(pid, {
          documentId: did,
          localRevisions: Object.fromEntries(frames.map((f) => [frameKeyString(f), f.revision])),
          supersededIds: [...superseded],
        });
      }
      const body: DocumentPutBody = {
        documentId: did,
        expectedDocumentId: link.serverDocumentId,
        kind: meta.kind,
        specVersion: meta.specVersion,
        variants: meta.variants.map(({ id, label, recommended, stateIds, stateLabels }) => ({
          id,
          label,
          recommended,
          stateIds,
          stateLabels,
        })),
        frames: frames.map((f) => ({
          variantId: f.variantId,
          stateId: f.stateId,
          label: f.label,
          kind: f.kind,
          baseStateId: f.baseStateId,
          actions: f.actions,
          content: toServerContent(f, ref),
        })),
      };
      while (true) {
        try {
          signal.throwIfAborted();
          const res = await this.api.putDocument(pid, body, signal);
          signal.throwIfAborted();
          await this.store.settleDocument(pid, did, res.frames);
          break;
        } catch (err) {
          signal.throwIfAborted();
          if (!isConflict(err, 'DOCUMENT_CONFLICT', 'DOCUMENT_REPLACED')) throw err;
          const current = (err as CloudError).detail as { currentDocumentId?: string | null } | null;
          const currentId = current?.currentDocumentId;
          // 이전 로컬 R7이 커밋된 경우에만 그 문서를 조건으로 다시 보낸다. 서버의 CAS는 계속 적용된다.
          if (typeof currentId === 'string' && superseded.delete(currentId)) {
            body.expectedDocumentId = currentId;
            continue;
          }
          await this.store.setBlocked(pid, conflictOf(err));
          return 'conflict-doc' as const;
        }
      }
    }
    let conflict = false;
    for (const key of keys) {
      const skey: SyncKey = { projectId: pid, documentId: did, ...key };
      // 한 프레임을 깨끗해질 때까지(보내는 사이 다시 저장되면 새 saveId로 한 번 더)
      for (let round = 0; round < 50; round++) {
        signal.throwIfAborted();
        const rec = (await this.store.listSync(pid, did)).find(
          (r) => r.variantId === key.variantId && r.stateId === key.stateId
        );
        if (!rec) break;
        if (rec.blocked) {
          conflict = true;
          break;
        }
        let pending: Pending | null = rec.pending;
        if (!pending) {
          const f = await this.store.getFrame(pid, did, key);
          if (!f || f.revision <= rec.syncedLocalRevision) break; // 깨끗함
          const ref = await this.assets(pid, [f], signal); // 인코딩·해시는 IDB 트랜잭션 밖
          const saveId = crypto.randomUUID();
          const next: Pending = {
            saveId,
            baseRevision: rec.serverRevision,
            localRevision: f.revision,
            body: JSON.stringify({ baseRevision: rec.serverRevision, saveId, content: toServerContent(f, ref) }),
          };
          if (!(await this.store.setPending(skey, next, f.revision))) continue; // 그 사이 로컬 저장됨
          pending = next;
        }
        let res: { revision: number };
        try {
          res = await this.api.putFrame(pid, did, key, pending.body, signal); // 저장된 원문 그대로(E9)
        } catch (err) {
          if (isConflict(err, 'REVISION_CONFLICT')) {
            await this.store.setBlocked(skey, conflictOf(err));
            conflict = true;
            break;
          }
          if (isConflict(err, 'DOCUMENT_REPLACED', 'DOCUMENT_CONFLICT')) {
            await this.store.setBlocked(pid, conflictOf(err));
            return 'conflict-doc' as const;
          }
          throw err; // pending 보존 → 다음 시도가 같은 본문
        }
        await this.store.settlePending(skey, pending.saveId, res.revision);
      }
    }
    return conflict ? ('conflict' as const) : ('ok' as const);
  }

  // ── 파츠 큐(§8) ──

  /** 과거 연결이면 기존 로컬 파츠를 업로드 대기로 표시하고 초기화를 함께 커밋한다(§4). */
  private async initParts(pid: string) {
    await this.store.atomic(pid, (s, w) => {
      const link = s.link;
      if (!link || link.partsInitialized || link.userId !== this.user.id) return;
      const ops: Record<string, PartOp> = { ...(link.partOps ?? {}) };
      for (const p of s.parts) ops[p.id] ??= { kind: 'put', body: null, deleteAfterPut: false };
      w.put('links', { ...link, partsInitialized: true, partOps: ops });
    });
  }

  private async pushParts(pid: string, signal: AbortSignal) {
    let link = await this.store.getLink(pid);
    if (!link) return;
    if (!link.partsInitialized) {
      await this.initParts(pid);
      link = await this.store.getLink(pid);
      if (!link) return;
    }
    const failed = this.partFailed.get(pid) ?? new Map<string, Error>();
    const retry = this.partRetries.delete(pid);
    for (const [id, op0] of Object.entries(link.partOps ?? {})) {
      signal.throwIfAborted();
      try {
        if (failed.has(id) && !retry) {
          if (op0.kind !== 'put' || !op0.deleteAfterPut) continue;
          await this.deleteAfterFailedPut(pid, id);
          failed.delete(id);
        } else if (op0.kind === 'put') {
          await this.pushPartPut(pid, id, op0, signal);
          failed.delete(id);
        }
        if ((await this.store.getLink(pid))?.partOps?.[id]?.kind === 'delete') await this.pushPartDelete(pid, id, signal);
      } catch (err) {
        if (signal.aborted) throw err;
        if (transient(err) || (err instanceof CloudError && err.status === 401)) throw err;
        // 영구 실패(ID_CONFLICT·PART_LIMIT·형식 오류 등): 로컬·큐 보존, 자동 반복 금지. 삭제 의도가 있으면 R16으로 정리한다.
        const now = (await this.store.getLink(pid))?.partOps?.[id];
        if (now?.kind === 'put' && now.deleteAfterPut) {
          await this.deleteAfterFailedPut(pid, id);
          failed.delete(id);
          try {
            await this.pushPartDelete(pid, id, signal);
            continue;
          } catch (e2) {
            if (signal.aborted || transient(e2) || (e2 instanceof CloudError && e2.status === 401)) throw e2;
            err = e2;
          }
        }
        failed.set(id, err instanceof Error ? err : new Error(String(err)));
        this.partFailed.set(pid, failed);
      }
    }
    const remaining = (await this.store.getLink(pid))?.partOps ?? {};
    for (const id of failed.keys()) if (!remaining[id]) failed.delete(id);
    const failure = failed.values().next().value;
    if (failure) throw failure;
    this.partFailed.delete(pid);
  }

  private isPartFailure(pid: string, err: Error) {
    return Array.from(this.partFailed.get(pid)?.values() ?? []).includes(err);
  }

  private deleteAfterFailedPut(pid: string, id: string) {
    return this.updateOps(pid, (ops) => {
      const op = ops[id];
      if (op?.kind === 'put' && op.deleteAfterPut) ops[id] = { kind: 'delete' };
    });
  }

  private async pushPartPut(pid: string, id: string, op: Extract<PartOp, { kind: 'put' }>, signal: AbortSignal) {
    let body = op.body;
    if (body === null) {
      const part = await this.store.getPart(id, pid);
      if (!part) {
        await this.updateOps(pid, (ops) => void delete ops[id]);
        return;
      }
      const ref = await this.upAssets(pid, [part.thumbnailDataUrl, ...leafDataUrls(part.nodes)], signal);
      const text = JSON.stringify({
        name: part.name,
        sourceKind: part.sourceKind,
        thumbnailAsset: ref(part.thumbnailDataUrl),
        width: part.width,
        height: part.height,
        nodes: toServerLeaves(part.nodes, ref),
      });
      // 최초 R15 전에 원문을 커밋한다. 그 사이 다른 탭이 커밋했으면 그 원문을 쓴다.
      body = await this.store.atomic(pid, (s, w) => {
        const cur = s.link?.partOps?.[id];
        if (!s.link || cur?.kind !== 'put') return null;
        if (cur.body !== null) return cur.body;
        w.put('links', { ...s.link, partOps: { ...s.link.partOps, [id]: { ...cur, body: text } } });
        return text;
      });
      if (body === null) return;
    } else {
      // 같은 id에 대해 다른 탭이 썼을 수 있으니 서버 참조 이미지가 있는지 다시 확인하지 않는다(같은 원문 재생, 자산은 이미 올라감).
    }
    const summary = await this.api.putPart(pid, id, body, signal); // 같은 id·같은 원문만 재생(201→200)
    await this.store.atomic(pid, (s, w) => {
      const cur = s.link?.partOps?.[id];
      if (!s.link || cur?.kind !== 'put' || cur.body !== body) return;
      const ops = { ...s.link.partOps };
      if (cur.deleteAfterPut) ops[id] = { kind: 'delete' };
      else delete ops[id];
      const remote = (s.link.remoteParts ?? []).filter((p) => p.id !== id);
      w.put('links', {
        ...s.link,
        partOps: ops,
        partsRevision: (s.link.partsRevision ?? 0) + 1,
        remoteParts: cur.deleteAfterPut ? remote : [summary, ...remote],
      });
    });
  }

  private async pushPartDelete(pid: string, id: string, signal: AbortSignal) {
    await this.api.deletePart(pid, id, signal); // 없어도 204 → 재생 가능
    await this.store.atomic(pid, (s, w) => {
      if (!s.link || s.link.partOps?.[id]?.kind !== 'delete') return;
      const ops = { ...s.link.partOps };
      delete ops[id];
      w.put('links', {
        ...s.link,
        partOps: ops,
        partsRevision: (s.link.partsRevision ?? 0) + 1,
        remoteParts: (s.link.remoteParts ?? []).filter((p) => p.id !== id),
      });
      if (s.parts.some((p) => p.id === id)) w.delete('parts', id);
    });
  }

  private updateOps(pid: string, change: (ops: Record<string, PartOp>) => void) {
    return this.store.atomic(pid, (s, w) => {
      if (!s.link) return;
      const ops = { ...(s.link.partOps ?? {}) };
      change(ops);
      w.put('links', { ...s.link, partOps: ops });
    });
  }

  /** 연결 프로젝트에 파츠 저장 + put 표시를 함께 커밋한다(§8 등록). 연결이 없으면 로컬 저장만. */
  async addPart(part: Part) {
    const pid = part.projectId;
    await this.store.atomic(pid, (s, w) => {
      if (!s.project) throw new Error('프로젝트를 찾을 수 없어요.');
      w.put('parts', part);
      if (s.link && s.link.userId === this.user.id)
        w.put('links', {
          ...s.link,
          partsRevision: (s.link.partsRevision ?? 0) + 1,
          partOps: { ...(s.link.partOps ?? {}), [part.id]: { kind: 'put', body: null, deleteAfterPut: false } },
        });
    });
    this.saved(pid);
  }

  /**
   * 파츠 삭제(§8): 미전송 put은 행·큐를 함께 지운다. 전송 가능성이 생긴 put은 숨기고 deleteAfterPut, 확정·원격 파츠는
   * delete 큐. 로컬 행은 확정 204 뒤에 지운다.
   */
  async removePart(pid: string, id: string) {
    await this.store.atomic(pid, (s, w) => {
      if (!s.link || s.link.userId !== this.user.id) {
        if (s.parts.some((p) => p.id === id)) w.delete('parts', id);
        return;
      }
      const ops = { ...(s.link.partOps ?? {}) };
      const cur = ops[id];
      // body가 null이면 아직 보낸 적 없다(원문은 보내기 전에 커밋한다).
      if (cur?.kind === 'put' && cur.body === null) {
        delete ops[id];
        if (s.parts.some((p) => p.id === id)) w.delete('parts', id);
      } else if (cur?.kind === 'put') ops[id] = { ...cur, deleteAfterPut: true };
      else ops[id] = { kind: 'delete' };
      w.put('links', { ...s.link, partOps: ops, partsRevision: (s.link.partsRevision ?? 0) + 1 });
    });
    this.saved(pid);
  }

  /** 이 프로젝트의 파츠 표시 행: 완전한 로컬 + 원격 요약(삭제 대기는 숨김), 최신 생성순·id 동률 */
  async partRows(pid: string): Promise<PartRow[]> {
    const [parts, link] = await Promise.all([this.store.listParts(pid), this.store.getLink(pid)]);
    const ops = link?.userId === this.user.id ? (link.partOps ?? {}) : {};
    const rows = new Map<string, PartRow>();
    for (const p of parts)
      if (!hidden(ops[p.id]))
        rows.set(p.id, {
          id: p.id,
          projectId: pid,
          name: p.name,
          thumbnailDataUrl: p.thumbnailDataUrl,
          createdAt: p.createdAt,
          cached: true,
          width: p.width,
          height: p.height,
        });
    if (link?.userId === this.user.id)
      for (const r of link.remoteParts ?? [])
        if (!rows.has(r.id) && !hidden(ops[r.id]))
          rows.set(r.id, {
            id: r.id,
            projectId: pid,
            name: r.name,
            thumbnailDataUrl: null,
            createdAt: ms(r.createdAt),
            cached: false,
            width: r.width,
            height: r.height,
          });
    return [...rows.values()].sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1));
  }

  /** 원격 요약 행의 썸네일(R12, 해당 프로젝트만) */
  async thumbnail(pid: string, id: string, signal: AbortSignal) {
    const link = await this.store.getLink(pid);
    const r = link?.userId === this.user.id ? link.remoteParts?.find((p) => p.id === id) : undefined;
    if (!r) throw new CloudError(404, 'NOT_FOUND', '파츠를 찾을 수 없어요.', null);
    return this.reader(pid)(assetRef(r.thumbnailAsset, 'thumbnailAsset'), signal);
  }

  /** R13 목록 갱신. 요청 전 큐 스냅샷과 다르면(그 사이 로컬 등록·삭제·확정) 덮지 않는다. */
  async refreshParts(pid: string, signal: AbortSignal) {
    const before = await this.store.getLink(pid);
    if (!before || before.userId !== this.user.id || before.hiddenAt) return false;
    const snapshot = JSON.stringify(before.partOps ?? {});
    const parts = checkParts(await this.api.listParts(pid, signal));
    signal.throwIfAborted();
    return this.store.atomic(
      pid,
      (s, w) => {
        const link = s.link;
        if (
          !link || link.userId !== this.user.id || link.hiddenAt || link.uploadedAt !== before.uploadedAt ||
          (link.partsRevision ?? 0) !== (before.partsRevision ?? 0) ||
          JSON.stringify(link.partOps ?? {}) !== snapshot
        ) return false;
        const ids = new Set(parts.map((p) => p.id));
        const ops = link.partOps ?? {};
        // 서버에서 사라진 확정 파츠의 로컬 캐시는 지운다. 미전송 등록(큐에 있음)은 보존한다.
        if (link.partsInitialized)
          for (const p of s.parts) if (!ids.has(p.id) && !ops[p.id]) w.delete('parts', p.id);
        w.put('links', { ...link, remoteParts: parts });
        return true;
      },
      signal
    );
  }

  /**
   * 원격 요약만 있는 파츠를 받는다(§8 놓기): R14 → 리프 자산 R12 → 복원용 레코드. 받은 완전 레코드는 저장해 다시 쓴다.
   * 응답 id가 요약 id와 다르면 실패.
   */
  async loadPart(pid: string, id: string, signal: AbortSignal): Promise<Part> {
    const local = await this.store.getPart(id, pid);
    if (local) return local;
    const link = await this.store.getLink(pid);
    const summary = link?.userId === this.user.id ? link.remoteParts?.find((p) => p.id === id) : undefined;
    if (!summary) throw new CloudError(404, 'NOT_FOUND', '파츠를 찾을 수 없어요.', null);
    const dto = await this.api.getPart(pid, id, signal).catch((err) => {
      if (notFound(err) && !signal.aborted) void this.checkGone(pid); // R14 404 → R3(DEF-027), 목록은 세션이 R13으로 고친다
      throw err;
    });
    if (dto?.id !== id) throw new CloudError(0, 'INVALID_RESPONSE', '다른 파츠가 왔어요.', null);
    const read = this.reader(pid);
    const [nodes, thumb] = await Promise.all([
      fromServerLeaves(dto.nodes, read, signal),
      read(assetRef(summary.thumbnailAsset, 'thumbnailAsset'), signal),
    ]);
    signal.throwIfAborted();
    const created = ms(summary.createdAt);
    const part: Part = {
      id,
      projectId: pid,
      name: summary.name,
      sourceKind: summary.sourceKind,
      thumbnailDataUrl: thumb,
      width: summary.width,
      height: summary.height,
      nodes,
      createdAt: created,
      updatedAt: created,
    };
    await this.store.atomic(
      pid,
      (s, w) => {
        if (!s.project || !s.link || s.link.userId !== this.user.id || hidden(s.link.partOps?.[id])) return;
        if (!s.parts.some((p) => p.id === id)) w.put('parts', part);
      },
      signal
    );
    return part;
  }

  // ── 목록·열기·갱신(§5) ──

  /** R1. 요청 순번이 최신이고 바인딩이 살아 있을 때만 반영한다. 실패하면 기존 목록 유지. */
  async refreshList(signal: AbortSignal): Promise<ProjectDto[] | null> {
    const seq = ++this.listSeq;
    this.listState = 'loading';
    this.notify();
    try {
      const list = await this.api.listProjects(AbortSignal.any([this.ctl.signal, signal]));
      if (seq !== this.listSeq || this.ctl.signal.aborted || signal.aborted) return null;
      for (const p of list)
        if (!p || typeof p.id !== 'string' || typeof p.name !== 'string' || !['owner', 'editor', 'viewer'].includes(p.role))
          throw new CloudError(0, 'INVALID_RESPONSE', '서버 목록 모양이 아니에요.', null);
      this.remote = list;
      this.listState = 'idle';
      // R1에 없는 기존 연결은 같은 계정의 R3로 다시 확인한다(§7).
      const ids = new Set(list.map((p) => p.id));
      for (const id of this.links.keys()) if (!ids.has(id)) void this.checkGone(id);
      return list;
    } catch (err) {
      if (seq === this.listSeq && !this.ctl.signal.aborted && !isAbort(err)) {
        this.listState = 'error';
        if (err instanceof CloudError && err.status === 401) this.expired = true;
      }
      return null;
    } finally {
      if (seq === this.listSeq && !this.ctl.signal.aborted) this.notify();
    }
  }

  /** R3 404만 정리 근거다(§7). 다른 오류는 아무것도 지우지 않는다. */
  private gone = new Set<string>();
  async checkGone(pid: string) {
    if (this.gone.has(pid) || this.ctl.signal.aborted) return;
    this.gone.add(pid);
    try {
      await this.api.getProject(pid, this.ctl.signal);
    } catch (err) {
      if (
        !this.ctl.signal.aborted &&
        err instanceof CloudError && err.status === 404 && err.code === 'NOT_FOUND' &&
        this.links.has(pid)
      ) {
        this.onGone(pid);
        return;
      }
    } finally {
      this.gone.delete(pid);
    }
  }

  /** R6 + 모든 R8 + R12 → 검증·디코딩 끝난 원격 문서. 다시 R6로 같은지 확인하고 한 번 재계획한다(§5-3). */
  private async readDocument(pid: string, signal: AbortSignal): Promise<RemoteDoc> {
    let missing: unknown = null;
    for (let round = 0; round < 2; round++) {
      const dto = await this.api.getDocument(pid, signal);
      checkDocument(dto);
      const frames: RemoteDoc['frames'] = [];
      if (dto.documentId) {
        const read = this.reader(pid);
        const did = dto.documentId;
        let got: ({ s: FrameSummary; content: Awaited<ReturnType<typeof fromServerContent>> } | null)[];
        try {
          got = await Promise.all(
            dto.frames.map(async (s) => {
              const f = await this.api.getFrame(pid, did, s, signal);
              if (f?.documentId !== did || !sameKey(f, s) || f.revision !== s.revision) return null;
              return { s, content: await fromServerContent(f.content, read, signal) };
            })
          );
        } catch (err) {
          // R8·R12 404(DEF-027): R3로 확인하고(자산은 리더가 건다) R6부터 다시 계획한다. 계속 없으면 그 404로 실패.
          if (!notFound(err) || signal.aborted) throw err;
          void this.checkGone(pid);
          missing = err;
          continue;
        }
        if (got.some((g) => !g)) continue; // R8이 R6 요약과 다르면 재계획
        for (const g of got) frames.push(recordOf(pid, did, g!.s, g!.content));
      }
      const again = await this.api.getDocument(pid, signal);
      checkDocument(again);
      if (sameDocument(dto, again)) return { dto, frames };
    }
    if (missing) throw missing;
    throw new CloudError(0, 'CHANGED', '서버 내용이 계속 바뀌고 있어요. 잠시 뒤 다시 시도해 주세요.', null);
  }

  /**
   * 다른 기기에서 만든 프로젝트를 이 기기에 처음 설치한다(§5-2·§5-5): 문서·프레임·파츠 요약을 받아 검증한 뒤
   * `projects, links, workspaces, frames, sync`를 한 트랜잭션으로 반영한다. 로컬에 같은 id가 있으면 덮거나 연결하지 않는다.
   */
  async install(project: ProjectDto, signal: AbortSignal): Promise<Project> {
    const pid = project.id;
    const own = AbortSignal.any([this.ctl.signal, signal]);
    const [doc, parts] = await Promise.all([this.readDocument(pid, own), this.api.listParts(pid, own).then(checkParts)]);
    own.throwIfAborted();
    const now = Date.now();
    const row: Project = { id: pid, name: project.name, createdAt: ms(project.createdAt), updatedAt: ms(project.updatedAt) };
    const link: Link = {
      projectId: pid,
      userId: this.user.id,
      role: project.role,
      serverDocumentId: doc.dto.documentId,
      pendingDocument: null,
      uploadedAt: now,
      hiddenAt: null,
      blocked: null,
      partsInitialized: true,
      partOps: {},
      remoteParts: parts,
    };
    await this.store.atomic(
      pid,
      (s, w) => {
        if (s.project || s.link) throw new CloudError(409, 'ID_CONFLICT', '이 기기에 같은 id의 프로젝트가 있어 열 수 없어요.', null);
        w.add('projects', row);
        w.put('links', link);
        writeDoc(w, pid, doc, null);
      },
      own
    );
    if (this.ctl.signal.aborted) throw new DOMException('stopped', 'AbortError');
    this.links.set(pid, link);
    this.state.set(pid, 'synced');
    return row;
  }

  /**
   * 연결된 프로젝트를 서버 최신으로 맞춘다(§5-3·§5-4). 먼저 이 기기의 대기분을 보내 자기 쓰기를 충돌로 오인하지 않게 하고,
   * 깨끗한 프레임·문서만 조건부로 교체한다. 로컬 변경과 겹친 새 revision은 막는다. `apply`는 세션이 flush한 뒤
   * 반영 트랜잭션을 실행하고 화면을 다시 여는 자리다. 반영한 것이 있으면 true.
   */
  async refresh(pid: string, signal: AbortSignal, apply: (commit: () => Promise<boolean>) => Promise<boolean>) {
    const own = AbortSignal.any([this.ctl.signal, signal]);
    const pushed = await this.locked(pid, (sig) => this.push(pid, sig));
    if (own.aborted) return false;
    this.settle(pid, pushed);
    if (pushed instanceof Error && !notFound(pushed) && !this.isPartFailure(pid, pushed)) return false;
    for (let round = 0; round < 2; round++) {
      const result = await this.refreshDocument(pid, own, apply);
      if (result !== 'changed') return result;
    }
    throw new CloudError(0, 'CHANGED', '서버 내용이 계속 바뀌고 있어요. 잠시 뒤 다시 시도해 주세요.', null);
  }

  private async refreshDocument(pid: string, own: AbortSignal, apply: (commit: () => Promise<boolean>) => Promise<boolean>) {
    let dto: DocumentDto;
    try {
      dto = await this.api.getDocument(pid, own);
      checkDocument(dto);
    } catch (err) {
      if (notFound(err)) void this.checkGone(pid);
      throw err;
    }
    const link = await this.store.getLink(pid);
    if (!link || link.userId !== this.user.id || link.hiddenAt) return false;
    let changed = false;
    if (dto.documentId && dto.documentId === link.serverDocumentId) {
      const did = dto.documentId;
      const rows = new Map((await this.store.listSync(pid, did)).map((r) => [frameKeyString(r), r]));
      const read = this.reader(pid);
      const updates: {
        sum: FrameSummary;
        localRevision: number;
        remote: { revision: number; updatedAt: string; content: Awaited<ReturnType<typeof fromServerContent>> };
      }[] = [];
      const conflicts: FrameSummary[] = [];
      for (const sum of dto.frames) {
        const row = rows.get(frameKeyString(sum));
        if (!row || sum.revision <= row.serverRevision) continue;
        const local = await this.store.getFrame(pid, did, sum);
        if (!local) continue;
        if (frameDirty(local, row)) {
          // 로컬 변경과 서버의 새 revision이 겹친다: 본문은 그대로 두고 그 프레임만 막는다.
          if (!row.blocked && !row.pending) conflicts.push(sum);
          continue;
        }
        const f = await this.api.getFrame(pid, did, sum, own).catch((err) => {
          if (notFound(err) && !own.aborted) {
            void this.checkGone(pid);
            return null;
          }
          throw err;
        });
        if (f?.documentId !== did || !sameKey(f, sum) || f.revision !== sum.revision) return 'changed';
        // R12 404(DEF-027): 리더가 R3를 걸었다. 전체 정리 없이 R6부터 다시 계획한다.
        const content = await fromServerContent(f.content, read, own).catch((err) => {
          if (notFound(err) && !own.aborted) return null;
          throw err;
        });
        if (!content) return 'changed';
        updates.push({ sum, localRevision: local.revision, remote: { ...f, content } });
      }
      if (updates.length || conflicts.length) {
        const confirmed = await this.api.getDocument(pid, own);
        checkDocument(confirmed);
        if (!sameDocument(dto, confirmed)) return 'changed';
      }
      own.throwIfAborted();
      for (const sum of conflicts) {
        await this.store.atomic(pid, (s, w) => {
          const fr = s.frames.find((x) => x.documentId === did && sameKey(x, sum));
          const sr = s.sync.find((x) => x.documentId === did && sameKey(x, sum));
          if (s.link?.userId !== this.user.id || s.link.hiddenAt || s.link.serverDocumentId !== did || s.link.blocked) return;
          if (s.meta?.documentId !== did || !fr || !sr || sr.blocked || sr.pending || sr.serverRevision >= sum.revision) return;
          if (!frameDirty(fr, sr)) return;
          w.put('sync', {
            ...sr,
            blocked: 'conflict',
            conflictInfo: { code: 'REVISION_CONFLICT', detail: { currentRevision: sum.revision, updatedAt: sum.updatedAt, updatedBy: sum.updatedBy, source: sum.source } },
          });
        }, own);
      }
      for (const { sum, localRevision, remote } of updates) {
        const ok = await apply(() =>
          this.store.atomic(
            pid,
            (s, w) => {
              const fr = s.frames.find((x) => x.documentId === did && sameKey(x, sum));
              const sr = s.sync.find((x) => x.documentId === did && sameKey(x, sum));
              if (!s.link || s.link.userId !== this.user.id || s.link.hiddenAt || s.link.serverDocumentId !== did || s.link.blocked) return false;
              if (s.meta?.documentId !== did || !fr || !sr || fr.revision !== localRevision || frameDirty(fr, sr)) return false;
              if (sr.serverRevision >= remote.revision) return false; // 이미 확정한 revision보다 오래된 읽기로 되돌리지 않는다
              const revision = fr.revision + 1;
              w.put('frames', { ...fr, ...remote.content, revision, updatedAt: ms(remote.updatedAt) });
              w.put('sync', { ...sr, serverRevision: remote.revision, syncedLocalRevision: revision, pending: null, blocked: null, conflictInfo: null });
              return true;
            },
            own
          )
        );
        changed ||= ok;
      }
    } else if (dto.documentId !== link.serverDocumentId && !link.pendingDocument && !link.blocked) {
      // 다른 기기가 문서를 바꿨다. 깨끗하면 새 문서로 교체하고, 더러우면 문서를 막는다.
      const before = await this.store.atomic(pid, (s) => ({ dirty: snapDirtyDoc(s), meta: s.meta }));
      if (before.dirty) {
        await this.store.setBlocked(pid, { code: 'DOCUMENT_REPLACED', detail: { currentDocumentId: dto.documentId } });
        this.state.set(pid, 'conflict');
        this.notify();
      } else {
        const doc = await this.readDocument(pid, own);
        const ok = await apply(() =>
          this.store.atomic(
            pid,
            (s, w) => {
              if (!s.link || s.link.userId !== this.user.id || s.link.serverDocumentId !== link.serverDocumentId) return false;
              if (s.link.pendingDocument || s.link.blocked || snapDirtyDoc(s)) return false;
              if ((s.meta?.documentId ?? null) !== (before.meta?.documentId ?? null)) return false;
              writeDoc(w, pid, doc, s);
              w.put('links', { ...s.link, serverDocumentId: doc.dto.documentId, conflictInfo: null });
              return true;
            },
            own
          )
        );
        changed ||= ok;
      }
    }
    return changed;
  }

  /** 지금 차단된 대상(문서 우선, 활성 프레임 → 문서 순서의 첫 차단 프레임, §6) */
  async conflict(pid: string, active: FrameKey | null): Promise<ConflictTarget | null> {
    const [link, meta] = await Promise.all([this.store.getLink(pid), this.store.getWorkspace(pid)]);
    if (!link || link.userId !== this.user.id || link.hiddenAt) return null;
    const did = meta?.documentId ?? link.serverDocumentId ?? '';
    if (link.blocked) return { projectId: pid, documentId: did, key: null, info: link.conflictInfo ?? null };
    if (!meta) return null;
    const rows = (await this.store.listSync(pid, meta.documentId)).filter((r) => r.blocked);
    if (!rows.length) return null;
    const order = frameKeys(meta);
    const pick =
      (active && rows.find((r) => sameKey(r, active))) ??
      order.map((k) => rows.find((r) => sameKey(r, k))).find(Boolean) ??
      rows[0];
    return {
      projectId: pid,
      documentId: meta.documentId,
      key: { variantId: pick.variantId, stateId: pick.stateId },
      info: pick.conflictInfo ?? null,
    };
  }

  /**
   * 충돌 해결(§6). `latest`: 서버 최신(프레임 또는 문서 전체)을 먼저 준비하고, 한 트랜잭션으로 현재 로컬 사본을 새 프로젝트로
   * 복제(계정 귀속)하며 원래 연결에 최신을 반영한다. `overwrite`(프레임만): R8의 revision을 base로 새 saveId·정확한 본문을
   * pending으로 원자 교체한 뒤 보낸다. 성공하면 'ok', 다시 409면 'conflict'. 호출 전에 세션이 flush한다.
   */
  async resolveConflict(target: ConflictTarget, choice: 'latest' | 'overwrite', signal: AbortSignal) {
    const pid = target.projectId;
    const own = AbortSignal.any([this.ctl.signal, signal]);
    const key = target.key,
      did = target.documentId;
    if (choice === 'overwrite' && !key) throw new Error('문서 충돌은 덮어쓸 수 없어요.');
    const frame = key && await this.api.getFrame(pid, did, key, own).catch((err) => {
      if (isConflict(err, 'DOCUMENT_REPLACED', 'DOCUMENT_CONFLICT') || notFound(err)) return 'replaced' as const;
      throw err;
    });
    if (key && frame === 'replaced') {
      // 같은 프레임이 아직 막혀 있으면 문서 충돌로 올리고, 창은 새 대상으로 갱신한다.
      await this.store.atomic(pid, (s, w) => {
        const link = s.link;
        if (!link || link.userId !== this.user.id || link.hiddenAt || link.blocked ||
            link.serverDocumentId !== did || s.meta?.documentId !== did ||
            !s.sync.some((r) => r.documentId === did && sameKey(r, key) && r.blocked)) return;
        w.put('links', { ...link, blocked: 'conflict', conflictInfo: { code: 'DOCUMENT_REPLACED', detail: null } });
      }, own);
      return 'conflict';
    }
    if (key && (!frame || frame === 'replaced' || frame.documentId !== did || !sameKey(frame, key)))
      throw new CloudError(0, 'INVALID_RESPONSE', '다른 프레임이 왔어요.', null);
    if (choice === 'overwrite' && key && frame && frame !== 'replaced') {
      const local = await this.store.getFrame(pid, did, key);
      if (!local) throw new Error('프레임을 찾을 수 없어요.');
      const ref = await this.assets(pid, [local], own);
      const saveId = crypto.randomUUID();
      const pending: Pending = {
        saveId,
        baseRevision: frame.revision,
        localRevision: local.revision,
        body: JSON.stringify({ baseRevision: frame.revision, saveId, content: toServerContent(local, ref) }),
      };
      const ok = await this.store.atomic(
        pid,
        (s, w) => {
          const fr = s.frames.find((x) => x.documentId === did && sameKey(x, key));
          const sr = s.sync.find((x) => x.documentId === did && sameKey(x, key));
          // 막힌 행의 옛 pending은 409로 거절된 원문이다(커밋됐다면 재생 200). 새 saveId·본문으로 원자 교체한다.
          if (!s.link || s.link.blocked || s.link.serverDocumentId !== did || !fr || !sr || !sr.blocked) return false;
          if (fr.revision !== local.revision) return false; // 그 사이 편집: 다시 계산
          w.put('sync', { ...sr, pending, blocked: null, conflictInfo: null });
          return true;
        },
        own
      );
      if (!ok) throw new Error('그 사이 내용이 바뀌었어요. 다시 시도해 주세요.');
      this.state.set(pid, 'syncing');
      const out = await this.kick(pid);
      if (out instanceof Error) throw out;
      return out;
    }
    // latest
    if (key && frame && frame !== 'replaced') {
      const content = await fromServerContent(frame.content, this.reader(pid), own);
      own.throwIfAborted();
      await this.locked(pid, () =>
        this.store.atomic(
          pid,
          (s, w) => {
            const fr = s.frames.find((x) => x.documentId === did && sameKey(x, key));
            const sr = s.sync.find((x) => x.documentId === did && sameKey(x, key));
            if (!s.project || !s.link || s.link.userId !== this.user.id || s.meta?.documentId !== did || !fr || !sr || !sr.blocked)
              throw new Error('그 사이 내용이 바뀌었어요. 다시 시도해 주세요.');
            this.copy(s, w);
            const revision = fr.revision + 1;
            w.put('frames', { ...fr, ...content, revision, updatedAt: ms(frame.updatedAt) });
            // 이 프레임의 차단만 푼다. 다른 프레임과 파츠 pending은 그대로.
            w.put('sync', { ...sr, serverRevision: frame.revision, syncedLocalRevision: revision, pending: null, blocked: null, conflictInfo: null });
          },
          own
        )
      ).then((r) => {
        if (r instanceof Error) throw r;
      });
    } else {
      const doc = await this.readDocument(pid, own);
      own.throwIfAborted();
      await this.locked(pid, () =>
        this.store.atomic(
          pid,
          (s, w) => {
            if (!s.project || !s.link || s.link.userId !== this.user.id || !s.link.blocked)
              throw new Error('그 사이 내용이 바뀌었어요. 다시 시도해 주세요.');
            this.copy(s, w);
            writeDoc(w, pid, doc, s);
            // 폐기되는 문서의 pending·차단만 지운다. 파츠 큐는 유지.
            w.put('links', {
              ...s.link,
              serverDocumentId: doc.dto.documentId,
              pendingDocument: null,
              blocked: null,
              conflictInfo: null,
            });
          },
          own
        )
      ).then((r) => {
        if (r instanceof Error) throw r;
      });
    }
    this.state.set(pid, 'syncing');
    const out = await this.kick(pid);
    if (out instanceof Error && !transient(out)) throw out;
    return out instanceof Error ? 'ok' : out;
  }

  /** 복구 사본(§6): 현재 로컬 문서·프레임·완전한 파츠를 새 id로 복제하고 원래 계정에 귀속한다. 연결·sync 없음. */
  private copy(s: Snap, w: Writer) {
    if (recoverGate.fail) throw new Error('복구 사본을 만들지 못했어요(테스트).');
    const id = crypto.randomUUID(),
      did = crypto.randomUUID(),
      now = Date.now();
    w.add('projects', { id, name: copyName(s.project!.name), createdAt: now, updatedAt: now, recoveredForUserId: this.user.id } satisfies Project);
    if (s.meta) {
      w.put('workspaces', { ...s.meta, projectId: id, documentId: did, updatedAt: now });
      for (const f of s.frames) if (f.documentId === s.meta.documentId) w.put('frames', { ...f, projectId: id, documentId: did });
    }
    const ops = s.link?.partOps ?? {};
    for (const p of s.parts) if (!hidden(ops[p.id])) w.put('parts', { ...p, id: crypto.randomUUID(), projectId: id });
    return id;
  }

  /**
   * 서버에서 사라진 프로젝트 정리(§7). 세션이 flush·편집 배타 잠금을 확보한 뒤 부른다. 깨끗하면 이 기기 사본을 지우고,
   * 더러우면 연결·sync를 끊고 계정 귀속 필드로 로컬 작업을 남긴다. 숨긴(삭제 요청한) 파츠는 되살리지 않는다.
   */
  async cleanup(pid: string): Promise<'removed' | 'kept' | 'none'> {
    const out = await this.store.atomic(pid, (s, w) => {
      if (!s.link || s.link.userId !== this.user.id) return 'none' as const;
      if (!snapDirty(s)) {
        w.removeProject(pid);
        return 'removed' as const;
      }
      w.delete('links', pid);
      for (const r of s.sync) w.delete('sync', frameKeyPath(r));
      const ops = s.link.partOps ?? {};
      for (const p of s.parts) if (hidden(ops[p.id])) w.delete('parts', p.id);
      w.put('projects', { ...s.project!, recoveredForUserId: this.user.id });
      return 'kept' as const;
    });
    if (out !== 'none') this.forget(pid);
    return out;
  }

  /**
   * 올리기(E14·E15): 만든 순서대로 하나씩. `beforeEach`(세션 줄: flush·문서 id 교체)가 끝난 뒤 R2 → 연결 커밋 → 반영 줄.
   * 상한·네트워크 오류면 멈추고, 너무 크거나 규칙 위반이면 그 프로젝트만 건너뛴다. 기존 로컬 파츠는 연결과 함께 큐에 넣는다.
   */
  async upload(projectIds: string[], beforeEach: (id: string) => Promise<void>): Promise<UploadResult> {
    const signal = this.ctl.signal;
    const result: UploadResult = { uploaded: 0, total: projectIds.length, stop: null, skipped: [] };
    const names = new Map((await this.store.listProjects()).map((p) => [p.id, p.name]));
    for (const id of projectIds) {
      const projectName = names.get(id) ?? '';
      try {
        const link = await this.store.withDocumentWrite(id, signal, async () => {
          signal.throwIfAborted();
          await beforeEach(id);
          signal.throwIfAborted();
          await this.api.createProject(id, projectName, signal);
          return this.store.atomic(id, (s, w) => {
            if (!s.project) throw new Error('프로젝트를 찾을 수 없어요.');
            if (s.link) return s.link;
            if (s.documentCount > 1)
              throw new Error('여러 시안 파일을 담은 프로젝트는 아직 올릴 수 없어요.');
            const ops: Record<string, PartOp> = {};
            for (const p of s.parts) ops[p.id] = { kind: 'put', body: null, deleteAfterPut: false };
            const l: Link = {
              projectId: id,
              userId: this.user.id,
              role: 'owner',
              serverDocumentId: null,
              pendingDocument: null,
              uploadedAt: Date.now(),
              hiddenAt: null,
              blocked: null,
              partsInitialized: true,
              partOps: ops,
            };
            w.put('links', l);
            if (s.project.recoveredForUserId) {
              const { recoveredForUserId: _r, ...plain } = s.project;
              w.put('projects', plain);
            }
            return l;
          });
        });
        this.linked(link);
        const out = await this.kick(id);
        if (out instanceof Error) throw out;
        result.uploaded++;
      } catch (err) {
        if (signal.aborted) break;
        const code = err instanceof CloudError ? err.code : 'ERROR';
        if (['PAYLOAD_TOO_LARGE', 'INVALID_INPUT', 'ASSET_MISSING', 'ID_CONFLICT'].includes(code)) {
          result.skipped.push({ projectName, code });
          continue;
        }
        result.stop = { projectName, code, message: describe(err, projectName) };
        break;
      }
    }
    return result;
  }

  dispose() {
    this.ctl.abort();
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.assetCache.clear();
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.listen);
      window.removeEventListener('offline', this.quiet);
    }
  }

  get stopped() {
    return this.ctl.signal.aborted;
  }
  get signal() {
    return this.ctl.signal;
  }
}

/** 문서 부분만의 더러움(파츠 큐 제외, §5-4: 파츠 미반영만 있으면 깨끗한 문서를 갱신할 수 있다) */
function snapDirtyDoc(s: Snap) {
  return snapDirty({ ...s, parts: [], link: s.link && { ...s.link, partOps: {}, partsInitialized: true } });
}

function sameDocument(a: DocumentDto, b: DocumentDto) {
  if (a.documentId !== b.documentId || a.kind !== b.kind || a.specVersion !== b.specVersion || a.updatedAt !== b.updatedAt) return false;
  if (a.frames.length !== b.frames.length || JSON.stringify(a.variants) !== JSON.stringify(b.variants)) return false;
  const rev = new Map(a.frames.map((f) => [frameKeyString(f), f.revision]));
  return b.frames.every((f) => rev.get(frameKeyString(f)) === f.revision);
}

function recordOf(
  pid: string,
  did: string,
  s: FrameSummary,
  content: Pick<FrameRecord, 'board' | 'nodes' | 'groups'>
): RemoteDoc['frames'][number] {
  return {
    projectId: pid,
    documentId: did,
    variantId: s.variantId,
    stateId: s.stateId,
    label: s.label,
    kind: s.kind,
    baseStateId: s.baseStateId,
    actions: s.actions.map((a) => ({ leafId: a.leafId, goto: a.goto, toast: a.toast })),
    ...content,
    revision: 1,
    updatedAt: ms(s.updatedAt),
    serverRevision: s.revision,
  };
}

/**
 * 원격 문서를 쓴다(설치·깨끗한 교체·최신 불러오기). 이전 문서의 프레임·sync 행을 지우고 새 프레임(revision 1)과
 * `serverRevision` 대응 행을 쓴다. 활성 프레임은 같은 문서에서 유효하면 유지, 아니면 추천 후보 default(없으면 첫 후보).
 */
function writeDoc(w: Writer, pid: string, doc: RemoteDoc, s: Snap | null) {
  if (s) {
    for (const f of s.frames) w.delete('frames', frameKeyPath(f));
    for (const r of s.sync) w.delete('sync', frameKeyPath(r));
  }
  const dto = doc.dto;
  if (!dto.documentId || !dto.kind) {
    if (s?.meta) w.delete('workspaces', pid);
    return;
  }
  const keys = frameKeys({ kind: dto.kind, variants: dto.variants });
  const prev = s?.meta?.documentId === dto.documentId ? s.meta.activeFrame : null;
  const pick = dto.variants.find((v) => v.recommended) ?? dto.variants[0];
  const activeFrame: FrameKey =
    prev && keys.some((k) => sameKey(k, prev))
      ? prev
      : dto.kind === 'single'
        ? { variantId: 'single', stateId: 'default' }
        : { variantId: pick.id, stateId: 'default' };
  const meta: Workspace = {
    projectId: pid,
    documentId: dto.documentId,
    kind: dto.kind,
    specVersion: dto.specVersion,
    variants: dto.variants.map(({ id, label, recommended, stateIds, stateLabels }) => ({ id, label, recommended, stateIds, stateLabels })),
    activeFrame,
    updatedAt: ms(dto.updatedAt),
  };
  w.put('workspaces', meta);
  for (const { serverRevision, ...f } of doc.frames) {
    w.put('frames', f);
    w.put('sync', {
      projectId: pid,
      documentId: dto.documentId,
      variantId: f.variantId,
      stateId: f.stateId,
      serverRevision,
      syncedLocalRevision: f.revision,
      pending: null,
      blocked: null,
    } satisfies SyncRecord);
  }
  if (s?.project) w.put('projects', { ...s.project, updatedAt: Math.max(s.project.updatedAt, meta.updatedAt) });
}
