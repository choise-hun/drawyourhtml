// 클라우드 반영 줄(F5-3 E9~E15, §6). 로컬 저장이 먼저 끝난 뒤 서버에 반영한다(K1).
// - 프로젝트마다 Web Locks로 한 번에 하나(탭끼리도). 문서 교체 대기분(R7) → 더러운 프레임(R9) 순서.
// - 한 saveId에는 평생 한 본문(E9): 보내기 전에 pending 원문을 IndexedDB에 커밋하고 실패하면 같은 원문을 다시 보낸다.
// - 409는 막고 자동 재시도하지 않는다(K4). 진행 중 반영은 dispose()로 끊고 pending은 남긴다(다시 로그인하면 이어서).
import { CloudApi, CloudError, type DocumentPutBody } from './api';
import type { CloudUser } from './auth';
import { prepareAsset } from './assets';
import { collectDataUrls, toServerContent } from './content';
import {
  frameKeyString,
  type FrameKey,
  type FrameRecord,
  type Link,
  type Pending,
  type Store,
  type SyncKey,
  type Workspace,
} from '../store/db';

export type SyncStatus = 'local' | 'synced' | 'syncing' | 'error' | 'conflict' | 'expired';
export type UploadResult = {
  uploaded: number;
  total: number;
  stop: null | { projectName: string; code: string; message: string };
  /** 너무 크거나 규칙에 안 맞아 건너뛴 프로젝트(E15) */
  skipped: { projectName: string; code: string }[];
};
type Outcome = 'ok' | 'conflict' | Error;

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
    case 'QUOTA_EXCEEDED':
      return `저장 공간 한도를 넘었어요(사용 ${((d.usedBytes ?? 0) / MB).toFixed(1)} MB / 한도 ${((d.limitBytes ?? 0) / MB).toFixed(1)} MB).`;
    case 'PAYLOAD_TOO_LARGE':
      return projectName ? `'${projectName}'은 너무 커서 올리지 못했어요.` : '너무 커서 올리지 못했어요.';
    case 'OWNER_ONLY':
      return '소유자만 삭제할 수 있어요.';
    default:
      return err.message;
  }
}

/** 문서의 프레임 키(후보 → 상태 순서) */
export function frameKeys(meta: Workspace): FrameKey[] {
  return meta.kind === 'single'
    ? [{ variantId: 'single', stateId: 'default' }]
    : meta.variants.flatMap((v) => v.stateIds.map((stateId): FrameKey => ({ variantId: v.id, stateId })));
}

const isConflict = (err: unknown, ...codes: string[]) =>
  err instanceof CloudError && err.status === 409 && codes.includes(err.code);

export class CloudSync {
  /** 끝난 반영 시도 수(E2E 대기용) */
  settled = 0;
  private links = new Map<string, Link>();
  private state = new Map<string, 'synced' | 'syncing' | 'error' | 'conflict'>();
  private errors = new Map<string, string>();
  private running = new Map<string, Promise<Outcome>>();
  private again = new Set<string>();
  private expired = false;
  private ctl = new AbortController();

  constructor(
    private store: Store,
    private api: CloudApi,
    readonly user: CloudUser,
    private notify: () => void
  ) {}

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
  }
  status(projectId: string): SyncStatus {
    if (!this.links.has(projectId)) return 'local';
    if (this.expired) return 'expired';
    return this.state.get(projectId) ?? 'syncing';
  }
  errorText(projectId: string) {
    return this.errors.get(projectId) ?? '';
  }
  saved(projectId: string) {
    if (this.links.has(projectId)) this.kick(projectId);
  }
  retry(projectId: string) {
    if (this.links.has(projectId)) this.kick(projectId);
  }

  private kick(id: string): Promise<Outcome> {
    if (this.ctl.signal.aborted) return Promise.resolve(new Error('stopped'));
    const busy = this.running.get(id);
    if (this.state.get(id) !== 'conflict') this.state.set(id, 'syncing');
    this.notify();
    if (busy) {
      this.again.add(id);
      return busy;
    }
    const job = (async () => {
      let out: Outcome;
      do {
        this.again.delete(id);
        out = await this.locked(id);
        this.settled++;
      } while (this.again.has(id) && !this.ctl.signal.aborted);
      return out;
    })();
    this.running.set(id, job);
    void job.then((out) => {
      this.running.delete(id);
      if (this.ctl.signal.aborted) return; // 끊긴 반영의 늦은 결과는 화면에 반영하지 않는다(불변식 2)
      if (out instanceof Error) {
        if (out instanceof CloudError && out.status === 401) this.expired = true;
        this.state.set(id, 'error');
        this.errors.set(id, describe(out));
        if (out instanceof CloudError && out.code === 'INVALID_INPUT')
          console.warn('클라우드 본문 규칙 위반', (out.detail as { path?: string } | null)?.path);
      } else {
        this.state.set(id, out === 'conflict' ? 'conflict' : 'synced');
        this.errors.delete(id);
      }
      this.notify();
    });
    return job;
  }

  private async locked(id: string): Promise<Outcome> {
    const signal = this.ctl.signal;
    try {
      if (typeof navigator !== 'undefined' && navigator.locks)
        return await navigator.locks.request('dyh-sync:' + id, { signal }, () => this.push(id, signal));
      return await this.push(id, signal);
    } catch (err) {
      return err instanceof Error ? err : new Error(String(err));
    }
  }

  /** 프레임들이 담은 이미지를 준비해 서버에 없는 것만 올리고 dataURL → 참조 함수를 돌려준다(E12). */
  private async assets(pid: string, frames: Pick<FrameRecord, 'board' | 'nodes'>[], signal: AbortSignal) {
    const urls = [...new Set(frames.flatMap(collectDataUrls))];
    const prepared = await Promise.all(urls.map((u) => prepareAsset(u)));
    signal.throwIfAborted();
    const byHex = new Map(prepared.map((p) => [p.hex, p]));
    if (byHex.size)
      for (const hex of await this.api.missingAssets(pid, [...byHex.keys()], signal))
        await this.api.putAsset(pid, hex, byHex.get(hex)!.blob, signal);
    const refs = new Map(urls.map((u, i) => [u, 'sha256:' + prepared[i].hex]));
    return (u: string) => refs.get(u)!;
  }

  /** §6 pushProject */
  private async push(pid: string, signal: AbortSignal): Promise<Outcome> {
    const link = await this.store.getLink(pid);
    if (!link || link.userId !== this.user.id || link.hiddenAt) return 'ok';
    if (link.blocked) return 'conflict';
    const meta = await this.store.getWorkspace(pid);
    if (!meta) return 'ok';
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
          await this.store.setBlocked(pid);
          return 'conflict';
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
            await this.store.setBlocked(skey);
            conflict = true;
            break;
          }
          if (isConflict(err, 'DOCUMENT_REPLACED', 'DOCUMENT_CONFLICT')) {
            await this.store.setBlocked(pid);
            return 'conflict';
          }
          throw err; // pending 보존 → 다음 시도가 같은 본문
        }
        await this.store.settlePending(skey, pending.saveId, res.revision);
      }
    }
    return conflict ? 'conflict' : 'ok';
  }

  /**
   * 올리기(E14·E15): 만든 순서대로 하나씩. `beforeEach`(세션 줄: flush·문서 id 교체)가 끝난 뒤 R2 → 연결 커밋 → 반영 줄.
   * 상한·네트워크 오류면 멈추고, 너무 크거나 규칙 위반이면 그 프로젝트만 건너뛴다.
   */
  async upload(projectIds: string[], beforeEach: (id: string) => Promise<void>): Promise<UploadResult> {
    const signal = this.ctl.signal;
    const result: UploadResult = { uploaded: 0, total: projectIds.length, stop: null, skipped: [] };
    const names = new Map((await this.store.listProjects()).map((p) => [p.id, p.name]));
    for (const id of projectIds) {
      const projectName = names.get(id) ?? '';
      try {
        signal.throwIfAborted();
        await beforeEach(id);
        signal.throwIfAborted();
        await this.api.createProject(id, projectName, signal);
        let link = await this.store.getLink(id);
        if (!link) {
          link = {
            projectId: id,
            userId: this.user.id,
            role: 'owner',
            serverDocumentId: null,
            pendingDocument: null,
            uploadedAt: Date.now(),
            hiddenAt: null,
            blocked: null,
          };
          await this.store.putLink(link);
        }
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
  }

  get stopped() {
    return this.ctl.signal.aborted;
  }
}
