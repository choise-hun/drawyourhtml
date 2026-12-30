// IndexedDB 저장소 `drawyourhtml_v1` (진행_F2.md §2.3, v2는 F4-2 명세 §1, v3 `links`·`sync`는 F5-3 명세 E6).
// 트랜잭션 안에서는 이미 직렬화된 값만 쓴다: 이미지 해석·iframe 렌더 같은 비동기 I/O를 넣지 않는다.
import type { SerializedBoard, SerializedLeaf } from './serialize';
import type { Annotation, GroupInfo } from '../model';
import type { FrameAction } from '../import/spec';
import type { PartSummary } from '../cloud/api';

export const DB_NAME = 'drawyourhtml_v1';
export const DB_VERSION = 6;
/** 로그아웃 뒤 이 기기의 클라우드 사본 보관 기간(F5-3 B2·E2) */
export const HIDDEN_KEEP_MS = 7 * 24 * 3600 * 1000;
/** v1 작업 공간을 옮긴 문서의 고정 식별자(R9) */
export const LEGACY_DOCUMENT = 'legacy';

export type Project = {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  activeDocumentId?: string;
  /**
   * 충돌 사본·사라진 클라우드 작업을 원래 계정에 귀속한다(F5-4 §4). 연결 없이 로컬에 두되 이 계정으로 로그인했을 때만
   * 목록·직접 선택·파츠·올리기 후보에 보인다. 일반 로컬 프로젝트는 키 없음.
   */
  recoveredForUserId?: string;
  /**
   * Home 카드 미리보기(F6-1 D6): 앱이 정적 렌더로 만든 PNG data URL(가로 ≤ 480, 세로 ≤ 720). 기존·원격 항목에는 없을 수 있다.
   * `putThumbnail`만 쓰고, 문서 교체는 지운다(이전 문서 그림을 보이지 않게).
   */
  thumbnailDataUrl?: string;
};
export type Part = {
  id: string;
  projectId: string;
  name: string;
  sourceKind: 'html' | 'selection';
  thumbnailDataUrl: string;
  width: number;
  height: number;
  nodes: SerializedLeaf[];
  createdAt: number;
  updatedAt: number;
};
/** v1 작업 공간 레코드(이관 입력). */
export type LegacyWorkspace = {
  projectId: string;
  board: SerializedBoard | null;
  nodes: SerializedLeaf[];
  /** 그룹 이름표(F3-2). F3 이전 저장본에는 없다. */
  groups?: GroupInfo[];
  updatedAt: number;
};
export type VariantId = 'A' | 'B' | 'C';
export type FrameKey = { variantId: 'single' | VariantId; stateId: string };
/** v2 작업 공간 = 지금 문서의 메타(프레임은 `frames` 스토어에 따로). */
export type Workspace = {
  projectId: string;
  documentId: string;
  kind: 'single' | 'spec';
  specVersion: 1 | null;
  /** `stateLabels`는 `stateIds`와 같은 순서의 상태 라벨(사용자 결정 2026-12-03: 열 때 프레임을 다 읽지 않게) */
  variants: {
    id: VariantId;
    label: string;
    recommended: boolean;
    stateIds: string[];
    stateLabels: string[];
  }[];
  activeFrame: FrameKey;
  updatedAt: number;
};
export type DocumentRecord = Workspace & {
  fileKey: string;
  title: string;
  createdAt: number;
  documentRevision: number;
  serverDocumentRevision?: number;
  pendingCreate?: { body: string; localRevisions: Record<string, number> };
};
export type DocumentSummary = Pick<DocumentRecord, 'documentId' | 'title' | 'updatedAt'>;

export type FrameRecord = FrameKey & {
  projectId: string;
  documentId: string;
  label: string;
  kind: 'screen' | 'overlay';
  baseStateId: string | null;
  actions: FrameAction[];
  board: SerializedBoard | null;
  nodes: SerializedLeaf[];
  groups: GroupInfo[];
  /** AI 표시(EDIT-3, DB v6). 표시가 없으면 키가 없다 */
  annotations?: Annotation[];
  revision: number;
  updatedAt: number;
};
/** 클라우드 연결(F5-3 E2). 행이 있으면 클라우드 프로젝트 */
export type Link = {
  projectId: string;
  userId: string;
  role: 'owner' | 'editor' | 'viewer';
  collaborationAccess?: 'revoked' | 'write-held';
  collaborationRevokedAt?: number;
  serverDocumentId: string | null;
  /** 문서 교체(R7) 본문이 담은 프레임별 로컬 revision — 첫 전송 전에 커밋하고 재시도 때 유지(E11) */
  pendingDocument: null | {
    documentId: string;
    localRevisions: Record<string, number>;
    /** 응답 확정 전 새 가져오기로 교체된, 이 기기의 R7 대상 ID */
    supersededIds?: string[];
  };
  uploadedAt: number;
  hiddenAt: number | null;
  blocked: null | 'conflict';
  /** 문서 차단 사유(F5-4 §4). 문구에만 쓰고 조치 기준은 R6·R8로 다시 읽는다. 없으면 기존 blocked 행 */
  conflictInfo?: ConflictInfo | null;
  /** 없으면(과거 v3 연결) 첫 스캔에서 기존 로컬 파츠를 업로드 대기로 표시한다 */
  partsInitialized?: boolean;
  /** 파츠 작업 큐(§8). 없으면 빈 맵 */
  partOps?: Record<string, PartOp>;
  /** R13 요청 중 완료되어 큐에서 사라진 파츠 변경까지 감지한다. 기존 연결은 0부터 시작한다. */
  partsRevision?: number;
  /** 마지막 전체 R13 성공 요약(이 프로젝트에만 표시) */
  remoteParts?: PartSummary[];
};
export type ConflictInfo = {
  code: 'REVISION_CONFLICT' | 'DOCUMENT_CONFLICT' | 'DOCUMENT_REPLACED';
  detail: null | {
    currentRevision?: number;
    currentDocumentId?: string | null;
    updatedAt?: string | null;
    updatedBy?: { id: string; displayName: string } | null;
    source?: 'user' | 'ai' | null;
  };
};
/** 미전송 put의 body는 null. 최초 R15 전에 자산 준비가 끝난 JSON 원문을 커밋하고 같은 원문만 재생한다. */
export type PartOp = { kind: 'put'; body: string | null; deleteAfterPut: boolean } | { kind: 'delete' };
/** 보낸 적 있거나 보내는 중인 R9 본문 원문(E9: 한 saveId에는 평생 한 본문) */
export type Pending = { saveId: string; baseRevision: number; localRevision: number; body: string };
export type SyncRecord = FrameKey & {
  projectId: string;
  documentId: string;
  serverRevision: number;
  syncedLocalRevision: number;
  pending: Pending | null;
  blocked: null | 'conflict';
  conflictInfo?: ConflictInfo | null;
};
export const frameKeyString = (k: FrameKey) => k.variantId + '/' + k.stateId;
export const frameKeyPath = (f: { projectId: string; documentId: string } & FrameKey) => [
  f.projectId,
  f.documentId,
  f.variantId,
  f.stateId,
];

export const QUOTA_MESSAGE =
  '저장 공간이 부족해요. 쓰지 않는 파츠나 프로젝트를 지운 뒤 다시 시도해 주세요.';
export const CONFLICT_MESSAGE =
  '다른 탭에서 이 화면을 먼저 저장했어요. 새로고침하면 그 내용을 불러와요.';
export const BLOCKED_MESSAGE = '다른 탭의 drawyourhtml을 닫고 새로고침해 주세요.';
const MISSING_PROJECT = '프로젝트를 찾을 수 없어요.';

/**
 * 저장소 실패. `quota`이면 용량 안내 문구, `conflict`이면 다른 탭이 먼저 쓴 것(재시도로 덮어쓰지 않는다).
 */
export class StorageError extends Error {
  constructor(
    message: string,
    readonly quota = false,
    readonly conflict = false
  ) {
    super(message);
    this.name = 'StorageError';
  }
}

/** E2E가 프레임 저장 시작(트랜잭션을 만들기 전)을 붙잡아 순서를 정한다. 운영에서는 항상 null. */
export const saveGate: { wait: null | (() => Promise<void>) } = { wait: null };
function wrap(err: unknown): StorageError {
  if (err instanceof StorageError) return err;
  const name = (err as DOMException | null)?.name;
  if (name === 'QuotaExceededError') return new StorageError(QUOTA_MESSAGE, true);
  return new StorageError(
    '저장소 오류: ' + ((err as Error | null)?.message || name || String(err))
  );
}

function request<T>(req: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(wrap(req.error));
  });
}
function done(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    // abort는 쓰기 실패(용량 초과 포함)로 끝난 경우다. tx.error가 원인이다.
    tx.onabort = tx.onerror = () =>
      reject(wrap(tx.error || new DOMException('트랜잭션 중단', 'AbortError')));
  });
}

export class Store {
  private constructor(private db: IDBDatabase) {
    // 다른 탭이 새 버전으로 열면 이 연결을 닫아 업그레이드를 막지 않는다.
    db.onversionchange = () => db.close();
  }
  /** `onBlocked`: 다른 탭의 이전 버전 연결이 업그레이드를 막고 있을 때 */
  static async open(name = DB_NAME, onBlocked?: (message: string) => void) {
    if (typeof indexedDB === 'undefined')
      throw new StorageError('이 브라우저에서는 저장소를 쓸 수 없어요.');
    const req = indexedDB.open(name, DB_VERSION);
    req.onblocked = () => onBlocked?.(BLOCKED_MESSAGE);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      if (!db.objectStoreNames.contains('projects'))
        db.createObjectStore('projects', { keyPath: 'id' }).createIndex(
          'updatedAt',
          'updatedAt'
        );
      if (!db.objectStoreNames.contains('parts')) {
        const parts = db.createObjectStore('parts', { keyPath: 'id' });
        parts.createIndex('projectId', 'projectId', { unique: false });
        parts.createIndex('updatedAt', 'updatedAt');
      }
      if (!db.objectStoreNames.contains('workspaces'))
        db.createObjectStore('workspaces', { keyPath: 'projectId' });
      if (!db.objectStoreNames.contains('frames'))
        db
          .createObjectStore('frames', {
            keyPath: ['projectId', 'documentId', 'variantId', 'stateId'],
          })
          .createIndex('projectId', 'projectId', { unique: false });
      if (!db.objectStoreNames.contains('links'))
        db.createObjectStore('links', { keyPath: 'projectId' }).createIndex('userId', 'userId', {
          unique: false,
        });
      if (!db.objectStoreNames.contains('sync'))
        db
          .createObjectStore('sync', {
            keyPath: ['projectId', 'documentId', 'variantId', 'stateId'],
          })
          .createIndex('projectId', 'projectId', { unique: false });
      if (event.oldVersion >= 4) return;
      db.createObjectStore('documents', { keyPath: ['projectId', 'documentId'] })
        .createIndex('projectId', 'projectId');
      if (event.oldVersion) migrateDocuments(req.transaction!);
    };
    return new Store(await request(req));
  }
  close() {
    this.db.close();
  }
  /** 만든 순서로 프로젝트 목록을 준다(자동 저장마다 드롭다운 순서가 바뀌지 않게). */
  async listProjects() {
    const tx = this.db.transaction('projects');
    const all = await request<Project[]>(tx.objectStore('projects').getAll());
    return all.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
  }
  async createProject(name: string, now = Date.now(), id: string = crypto.randomUUID()) {
    const project: Project = {
      id,
      name,
      createdAt: now,
      updatedAt: now,
    };
    const tx = this.db.transaction('projects', 'readwrite');
    tx.objectStore('projects').add(project);
    await done(tx);
    return project;
  }
  async renameProject(id: string, name: string, now = Date.now()) {
    const tx = this.db.transaction('projects', 'readwrite'),
      store = tx.objectStore('projects');
    const project = await request<Project | undefined>(store.get(id));
    if (!project) throw new StorageError('프로젝트를 찾을 수 없어요.');
    const next = { ...project, name, updatedAt: now };
    store.put(next);
    await done(tx);
    return next;
  }
  /** 프로젝트와 그 파츠·작업 공간·프레임·클라우드 연결·동기화 기록을 한 트랜잭션으로 지운다. */
  async deleteProject(id: string) {
    const tx = this.db.transaction(PROJECT_STORES, 'readwrite');
    removeProject(tx, id);
    await done(tx);
  }
  countParts(projectId: string) {
    const tx = this.db.transaction('parts');
    return request(tx.objectStore('parts').index('projectId').count(projectId));
  }
  /** 프로젝트의 파츠를 최근 것부터 준다. */
  async listParts(projectId: string) {
    const tx = this.db.transaction('parts');
    const all = await request<Part[]>(
      tx.objectStore('parts').index('projectId').getAll(projectId)
    );
    return all.sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? 1 : -1));
  }
  /** 파츠를 쓴다. 지워진 프로젝트면 쓰지 않고 실패로 알린다. 커밋 전에 `signal`이 취소되면 중단한다. */
  async putPart(part: Part, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const tx = this.db.transaction(['projects', 'parts'], 'readwrite');
    const result = signal ? this.abortable(tx, signal).done : done(tx);
    let missing = false;
    const getReq = tx.objectStore('projects').get(part.projectId);
    getReq.onsuccess = () => {
      if (getReq.result) tx.objectStore('parts').put(part);
      else missing = true;
    };
    await result;
    if (missing) throw new StorageError('프로젝트를 찾을 수 없어요.');
  }
  /** 파츠 기본 키는 전역 id라 소속 프로젝트를 같은 트랜잭션에서 다시 확인한다(F5-4 P4). */
  async deletePart(id: string, projectId?: string) {
    const tx = this.db.transaction('parts', 'readwrite');
    const store = tx.objectStore('parts');
    const req = store.get(id);
    req.onsuccess = () => {
      const part = req.result as Part | undefined;
      if (part && (projectId === undefined || part.projectId === projectId)) store.delete(id);
    };
    await done(tx);
  }
  async getPart(id: string, projectId: string) {
    const tx = this.db.transaction('parts');
    const part = await request<Part | undefined>(tx.objectStore('parts').get(id));
    return part?.projectId === projectId ? part : null;
  }
  async getWorkspace(projectId: string) {
    const tx = this.db.transaction('workspaces');
    return (
      (await request<Workspace | undefined>(
        tx.objectStore('workspaces').get(projectId)
      )) ?? null
    );
  }
  async listDocuments(projectId: string): Promise<DocumentSummary[]> {
    const tx = this.db.transaction('documents');
    const rows = await request<DocumentRecord[]>(tx.objectStore('documents').index('projectId').getAll(projectId));
    rows.sort((a, b) => b.updatedAt - a.updatedAt || (a.documentId < b.documentId ? -1 : 1));
    return rows.map(({ documentId, title, updatedAt }) => ({ documentId, title, updatedAt }));
  }

  async getDocument(projectId: string, documentId: string) {
    const tx = this.db.transaction('documents');
    return (await request<DocumentRecord | undefined>(
      tx.objectStore('documents').get([projectId, documentId])
    )) ?? null;
  }

  async getActiveDocument(projectId: string) {
    const tx = this.db.transaction(['projects', 'workspaces', 'documents']);
    const project = await request<Project | undefined>(tx.objectStore('projects').get(projectId));
    if (!project?.activeDocumentId)
      return (await request<Workspace | undefined>(tx.objectStore('workspaces').get(projectId))) ?? null;
    const doc = await request<DocumentRecord | undefined>(
      tx.objectStore('documents').get([projectId, project.activeDocumentId])
    );
    if (!doc) throw new StorageError('마지막으로 열었던 시안 파일을 찾을 수 없어요.');
    return doc;
  }

  insertDocument(meta: DocumentRecord, frames: FrameRecord[], signal: AbortSignal, userId?: string) {
    return this.withDocumentWrite(meta.projectId, signal, () =>
      this.selectDocument(meta, signal, (tx) => {
        tx.objectStore('documents').add(meta);
        for (const frame of frames) tx.objectStore('frames').add(frame);
      }, userId)
    );
  }

  /** R2 요청 중 다른 탭에서 파일을 추가하지 못하게 한다. IDB 트랜잭션은 각각의 로컬 쓰기에서만 연다. */
  withDocumentWrite<T>(projectId: string, signal: AbortSignal, write: () => Promise<T>): Promise<T> {
    const locks = globalThis.navigator?.locks;
    return locks ? locks.request('dyh-documents:' + projectId, { signal }, write) : write();
  }

  putActiveDocument(meta: DocumentRecord, signal: AbortSignal, userId?: string) {
    return this.selectDocument(meta, signal, undefined, userId);
  }

  /** 선택 포인터와 레거시 활성 메타를 함께 기록한다. 클라우드 연결과 같은 쓰기 잠금을 쓴다. */
  private async selectDocument(
    meta: DocumentRecord,
    signal: AbortSignal,
    insert?: (tx: IDBTransaction) => void,
    userId?: string
  ) {
    signal.throwIfAborted();
    const tx = this.db.transaction(['projects', 'workspaces', 'documents', 'frames', 'links'], 'readwrite');
    const projects = tx.objectStore('projects');
    const fail = this.abortable(tx, signal);
    const projectReq = projects.get(meta.projectId);
    projectReq.onsuccess = () => {
      const project = projectReq.result as Project | undefined;
      if (!project) return fail.stop(new StorageError(MISSING_PROJECT));
      const link = tx.objectStore('links').get(meta.projectId);
      link.onsuccess = () => {
        const bound = link.result as Link | undefined;
        if (userId ? (!bound || bound.userId !== userId || bound.hiddenAt || bound.collaborationAccess === 'revoked' || (insert && (bound.role === 'viewer' || !!bound.collaborationAccess))) : bound)
          return fail.stop(new StorageError(CONFLICT_MESSAGE, false, true));
        const commit = () => {
          tx.objectStore('workspaces').put(meta);
          const { thumbnailDataUrl: _old, ...rest } = project;
          projects.put({
            ...rest,
            activeDocumentId: meta.documentId,
            updatedAt: insert ? meta.updatedAt : project.updatedAt,
          });
        };
        if (insert) {
          insert(tx);
          commit();
          return;
        }
        const current = tx.objectStore('documents').get([meta.projectId, meta.documentId]);
        current.onsuccess = () => {
          const row = current.result as DocumentRecord | undefined;
          if (row?.documentRevision !== meta.documentRevision ||
              frameKeyString(row.activeFrame) !== frameKeyString(meta.activeFrame))
            return fail.stop(new StorageError(CONFLICT_MESSAGE, false, true));
          commit();
        };
      };
    };
    await fail.done;
  }

  private abortable(tx: IDBTransaction, signal: AbortSignal) {
    let failure: unknown;
    const stop = (err: unknown) => {
      try {
        tx.abort();
        failure = err;
      } catch {
        // 커밋 또는 중단이 끝난 트랜잭션은 그대로 둔다.
      }
    };
    const abort = () => stop(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    return {
      stop,
      done: done(tx).catch((err) => { throw failure ?? err; })
        .finally(() => signal.removeEventListener('abort', abort)),
    };
  }

  /** 한 프레임을 읽는다. 문서 메타와 함께 읽어야 할 때는 `getWorkspace`를 먼저 부른다. */
  async getFrame(projectId: string, documentId: string, key: FrameKey) {
    const tx = this.db.transaction('frames');
    return (
      (await request<FrameRecord | undefined>(
        tx.objectStore('frames').get(frameKeyPath({ projectId, documentId, ...key }))
      )) ?? null
    );
  }
  /** 여러 프레임을 한 읽기 트랜잭션에서 읽는다(비교 모달, F4-3 §2). 없는 키는 결과에서 빠진다. */
  async getFrames(projectId: string, documentId: string, keys: FrameKey[]) {
    const tx = this.db.transaction('frames');
    const store = tx.objectStore('frames');
    const found = await Promise.all(
      keys.map((key) =>
        request<FrameRecord | undefined>(
          store.get(frameKeyPath({ projectId, documentId, ...key }))
        )
      )
    );
    return found.filter((r): r is FrameRecord => !!r);
  }
  async preserveCollaborationFrame(frame: FrameRecord, userId: string) {
    await this.atomic(frame.projectId, (s, w) => {
      const source = s.documents.find((doc) => doc.documentId === frame.documentId);
      if (!source || !s.link || s.link.userId !== userId)
        throw new StorageError('보류본을 저장하지 못했어요.');
      const id = crypto.randomUUID();
      const { pendingCreate, serverDocumentRevision, ...doc } = source;
      w.add('documents', { ...doc, documentId: id, fileKey: 'file-' + id, updatedAt: frame.updatedAt });
      for (const row of s.frames.filter((item) => item.documentId === frame.documentId)) {
        const sameFrame = frameKeyString(row) === frameKeyString(frame);
        w.add('frames', { ...(sameFrame ? frame : row), documentId: id });
      }
      if (!s.frames.some((row) => row.documentId === frame.documentId && frameKeyString(row) === frameKeyString(frame)))
        w.add('frames', { ...frame, documentId: id });
      if (s.link.collaborationAccess !== 'revoked') w.put('links', { ...s.link, collaborationAccess: 'write-held' });
    });
  }

  /**
   * 프레임을 쓴다(F4-2 §2 저장소). 프로젝트에 해당 문서가 남아 있고,
   * 저장된 같은 프레임의 리비전이 `expectedRevision`일 때만 `revision + 1`로 쓰고 그 값을 돌려준다.
   * 다른 탭이 먼저 쓴 프레임·교체된 문서는 `conflict` 실패다. 프로젝트 `updatedAt`도 함께 올린다.
   */
  async putFrame(frame: FrameRecord, expectedRevision: number, access?: { userId: string; holding: boolean }) {
    await saveGate.wait?.();
    const tx = this.db.transaction(['projects', 'workspaces', 'documents', 'frames', 'links'], 'readwrite');
    const projects = tx.objectStore('projects'),
      frames = tx.objectStore('frames');
    let failure: StorageError | null = null;
    const fail = (err: StorageError) => {
      failure = err;
      tx.abort();
    };
    const next = { ...frame, revision: expectedRevision + 1 };
    const projectReq = projects.get(frame.projectId);
    projectReq.onsuccess = () => {
      const project = projectReq.result as Project | undefined;
      if (!project) return fail(new StorageError(MISSING_PROJECT));
      const docs = tx.objectStore('documents');
      const save = (doc?: DocumentRecord) => {
        const frameReq = frames.get(frameKeyPath(frame));
        frameReq.onsuccess = () => {
          const current = frameReq.result as FrameRecord | undefined;
          if (!current || current.revision !== expectedRevision)
            return fail(new StorageError(CONFLICT_MESSAGE, false, true));
          frames.put(next);
          if (doc) docs.put({
            ...doc,
            updatedAt: Math.max(doc.updatedAt, frame.updatedAt),
            documentRevision: doc.documentRevision + 1,
          });
          projects.put({ ...project, updatedAt: Math.max(project.updatedAt, frame.updatedAt) });
        };
      };
      const loadDocument = () => {
        const file = docs.get([frame.projectId, frame.documentId]);
        file.onsuccess = () => {
          const doc = file.result as DocumentRecord | undefined;
          if (doc) {
            save(doc);
            return;
          }
          const metaReq = tx.objectStore('workspaces').get(frame.projectId);
          metaReq.onsuccess = () => {
            if ((metaReq.result as Workspace | undefined)?.documentId !== frame.documentId)
              fail(new StorageError(CONFLICT_MESSAGE, false, true));
            else save();
          };
        };
      };
      const request = tx.objectStore('links').get(frame.projectId);
      request.onsuccess = () => {
        const link = request.result as Link | undefined;
        if (access ? !link || link.userId !== access.userId || link.hiddenAt ||
          (!access.holding && (link.role === 'viewer' || !!link.collaborationAccess)) : !!link)
          return fail(new StorageError('프로젝트에 쓸 수 없어요.'));
        loadDocument();
      };
    };
    try {
      await done(tx);
    } catch (err) {
      throw failure ?? err;
    }
    return next.revision;
  }
  /**
   * 문서를 통째로 바꾼다(F4-2 §1.3): 프로젝트 존재·지금 문서 식별자(`expectedDocumentId`, 없으면 null)를
   * 같은 트랜잭션에서 확인하고, 새 프레임 전체 추가 + 메타 교체 + 이전 문서 프레임 삭제 + 프로젝트 시간을
   * 함께 커밋한다. 커밋 전에 `signal`이 취소되면 트랜잭션을 abort한다.
   */
  async replaceDocument(
    meta: Workspace,
    frames: FrameRecord[],
    expectedDocumentId: string | null,
    signal: AbortSignal
  ) {
    signal.throwIfAborted();
    const tx = this.db.transaction(['projects', 'workspaces', 'documents', 'frames'], 'readwrite');
    const projects = tx.objectStore('projects'),
      store = tx.objectStore('frames');
    const fail = this.abortable(tx, signal);
    const projectReq = projects.get(meta.projectId);
    projectReq.onsuccess = () => {
      const project = projectReq.result as Project | undefined;
      if (!project) return fail.stop(new StorageError(MISSING_PROJECT));
      const metaReq = tx.objectStore('workspaces').get(meta.projectId);
      metaReq.onsuccess = () => {
        const current = metaReq.result as Workspace | undefined;
        if ((current?.documentId ?? null) !== expectedDocumentId)
          return fail.stop(new StorageError(CONFLICT_MESSAGE, false, true));
        const cursor = store.index('projectId').openCursor(IDBKeyRange.only(meta.projectId));
        cursor.onsuccess = () => {
          const c = cursor.result;
          if (!c) return;
          if ((c.value as FrameRecord).documentId === expectedDocumentId) c.delete();
          c.continue();
        };
        for (const f of frames) store.put(f);
        const docs = tx.objectStore('documents');
        if (expectedDocumentId) docs.delete([meta.projectId, expectedDocumentId]);
        docs.add(documentRecord(meta, frames[0]?.board?.source.fileName ?? project.name, false));
        tx.objectStore('workspaces').put(meta);
        // 이전 문서의 썸네일은 새 문서에 맞지 않는다(F6-1 §4.2): 새 그림이 생길 때까지 자리 표시를 쓴다.
        const { thumbnailDataUrl: _old, ...rest } = project;
        projects.put({ ...rest, activeDocumentId: meta.documentId, updatedAt: meta.updatedAt });
      };
    };
    await fail.done;
  }
  /**
   * Home 썸네일만 기록한다(F6-1 §4.2). 프로젝트가 있고, 지금 문서가 `documentId`이고, 그 프레임 리비전이 `revision`일 때만
   * 쓰고 `true`. 이름·수정 시각·프레임·동기화 기록은 바꾸지 않는다(늦은 그림이 삭제된 행을 다시 만들지 않는다).
   */
  async putThumbnail(projectId: string, url: string, at: { documentId: string; key: FrameKey; revision: number }) {
    const tx = this.db.transaction(['projects', 'workspaces', 'frames'], 'readwrite');
    const projects = tx.objectStore('projects');
    let wrote = false;
    const projectReq = projects.get(projectId);
    projectReq.onsuccess = () => {
      const project = projectReq.result as Project | undefined;
      if (!project) return;
      const metaReq = tx.objectStore('workspaces').get(projectId);
      metaReq.onsuccess = () => {
        if ((metaReq.result as Workspace | undefined)?.documentId !== at.documentId) return;
        const frameReq = tx.objectStore('frames').get(frameKeyPath({ projectId, documentId: at.documentId, ...at.key }));
        frameReq.onsuccess = () => {
          if ((frameReq.result as FrameRecord | undefined)?.revision !== at.revision) return;
          projects.put({ ...project, thumbnailDataUrl: url });
          wrote = true;
        };
      };
    };
    await done(tx);
    return wrote;
  }
  /**
   * 마지막으로 연 프레임만 기록한다(F4-2 §2.3, R10): 리비전·프로젝트 `updatedAt`은 바꾸지 않고,
   * 탭 사이에서는 마지막 쓰기가 이긴다. 해당 파일이 사라졌으면 쓰지 않는다.
   */
  async putActiveFrame(projectId: string, documentId: string, activeFrame: FrameKey) {
    const tx = this.db.transaction(['workspaces', 'documents'], 'readwrite');
    const store = tx.objectStore('workspaces');
    const docs = tx.objectStore('documents');
    let matched = false;
    const file = docs.get([projectId, documentId]);
    file.onsuccess = () => {
      const row = file.result as DocumentRecord | undefined;
      if (row) {
        docs.put({ ...row, activeFrame });
        matched = true;
      }
    };
    const req = store.get(projectId);
    req.onsuccess = () => {
      const meta = req.result as Workspace | undefined;
      if (meta?.documentId !== documentId) return;
      matched = true;
      store.put({ ...meta, activeFrame });
    };
    await done(tx);
    if (!matched) throw new StorageError(CONFLICT_MESSAGE, false, true);
  }

  // ── 클라우드 연결·동기화 기록(F5-3 §3). 트랜잭션 안에는 이미 만든 값만 쓴다(인코딩·해시·fetch 금지).
  async listAllLinks() {
    const tx = this.db.transaction('links');
    return request<Link[]>(tx.objectStore('links').getAll());
  }
  async listLinks(userId: string) {
    const tx = this.db.transaction('links');
    return request<Link[]>(tx.objectStore('links').index('userId').getAll(userId));
  }
  async getLink(projectId: string) {
    const tx = this.db.transaction('links');
    return (await request<Link | undefined>(tx.objectStore('links').get(projectId))) ?? null;
  }
  /** 연결을 쓴다. 지워진 프로젝트면 쓰지 않고 실패로 알린다. */
  async putLink(link: Link) {
    const tx = this.db.transaction(['projects', 'links'], 'readwrite');
    let missing = false;
    const req = tx.objectStore('projects').get(link.projectId);
    req.onsuccess = () => {
      if (req.result) tx.objectStore('links').put(link);
      else missing = true;
    };
    await done(tx);
    if (missing) throw new StorageError(MISSING_PROJECT);
  }
  private async updateLink(projectId: string, change: (l: Link) => Link | null) {
    const tx = this.db.transaction('links', 'readwrite');
    const store = tx.objectStore('links');
    let out: Link | null = null;
    const req = store.get(projectId);
    req.onsuccess = () => {
      const cur = req.result as Link | undefined;
      const next = cur && change(cur);
      if (next) store.put((out = next));
    };
    await done(tx);
    return out;
  }
  /**
   * 로컬 문서 id를 바꾼다(F5-3 E14 — v1 이관 문서 `'legacy'`는 서버 UUID 계약에 맞지 않는다).
   * 그 프로젝트의 지금 문서 프레임을 새 id로 옮기고 메타를 바꾼다. 프레임 revision·내용 불변.
   */
  async rekeyDocument(projectId: string, toId: string) {
    await this.atomic(projectId, (s, w) => {
      const from = LEGACY_DOCUMENT;
      const doc = s.documents.find((item) => item.documentId === from);
      if (!doc || !s.project || s.link) return;
      const next = { ...doc, documentId: toId, fileKey: 'file-' + toId };
      w.add('documents', next);
      w.delete('documents', [projectId, from]);
      if (s.project.activeDocumentId === from || s.meta?.documentId === from) w.selectDocument(s.project, next);
      for (const frame of s.frames) if (frame.documentId === from) {
        w.add('frames', { ...frame, documentId: toId });
        w.delete('frames', frameKeyPath(frame));
      }
      for (const row of s.sync) if (row.documentId === from) {
        w.add('sync', { ...row, documentId: toId });
        w.delete('sync', frameKeyPath(row));
      }
    });
  }
  /** 로그아웃: 그 사용자의 연결을 숨긴다(이미 숨긴 것은 처음 시각 유지, E2) */
  async hideLinks(userId: string, now = Date.now()) {
    await this.eachLink(userId, (l) => (l.hiddenAt ? null : { ...l, hiddenAt: now }));
  }
  async unhideLinks(userId: string) {
    await this.eachLink(userId, (l) => (l.hiddenAt ? { ...l, hiddenAt: null } : null));
  }
  private async eachLink(userId: string, change: (l: Link) => Link | null) {
    const tx = this.db.transaction('links', 'readwrite');
    const cursor = tx.objectStore('links').index('userId').openCursor(IDBKeyRange.only(userId));
    cursor.onsuccess = () => {
      const c = cursor.result;
      if (!c) return;
      const next = change(c.value as Link);
      if (next) c.update(next);
      c.continue();
    };
    await done(tx);
  }
  /**
   * 숨긴 지 7일이 지난 다른 사용자(`exceptUserId` 아닌)의 클라우드 사본을 한 트랜잭션으로 지운다(E2, 앱을 열 때만).
   * 지운 프로젝트 id를 돌려준다.
   */
  async purgeHidden(exceptUserId: string | null, now = Date.now()) {
    const tx = this.db.transaction(PROJECT_STORES, 'readwrite');
    const removed: string[] = [];
    const cursor = tx.objectStore('links').openCursor();
    cursor.onsuccess = () => {
      const c = cursor.result;
      if (!c) return;
      const l = c.value as Link;
      const expired = l.collaborationAccess === 'revoked' && l.collaborationRevokedAt !== undefined &&
        now - l.collaborationRevokedAt > HIDDEN_KEEP_MS;
      if (expired || (l.userId !== exceptUserId && l.hiddenAt !== null && now - l.hiddenAt > HIDDEN_KEEP_MS)) {
        removed.push(l.projectId);
        removeProject(tx, l.projectId);
      }
      c.continue();
    };
    await done(tx);
    return removed;
  }
  async listSync(projectId: string, documentId: string) {
    const tx = this.db.transaction('sync');
    // 같은 파일의 복합 키 범위만 읽는다. 배열 키는 프레임의 문자열 variantId보다 뒤에 정렬된다.
    const range = IDBKeyRange.bound([projectId, documentId], [projectId, documentId, []]);
    return request<SyncRecord[]>(tx.objectStore('sync').getAll(range));
  }

  async getSync(key: SyncKey) {
    const tx = this.db.transaction('sync');
    return request<SyncRecord | undefined>(tx.objectStore('sync').get(frameKeyPath(key)));
  }
  /**
   * 보낼 R9 본문을 먼저 커밋한다(E9). 그 사이 로컬 프레임이 다시 저장돼 revision이 `expectLocalRevision`이 아니면
   * 쓰지 않고 false. 이미 다른 pending이 있으면(다른 탭) 덮어쓰지 않고 false.
   */
  async setPending(key: SyncKey, pending: Pending, expectLocalRevision: number, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const tx = this.db.transaction(['frames', 'sync'], 'readwrite');
    const result = signal ? this.abortable(tx, signal).done : done(tx);
    const sync = tx.objectStore('sync');
    let ok = false;
    const fReq = tx.objectStore('frames').get(frameKeyPath(key));
    fReq.onsuccess = () => {
      const f = fReq.result as FrameRecord | undefined;
      if (!f || f.revision !== expectLocalRevision) return;
      const sReq = sync.get(frameKeyPath(key));
      sReq.onsuccess = () => {
        const rec = sReq.result as SyncRecord | undefined;
        if (!rec || rec.pending || rec.blocked) return;
        sync.put({ ...rec, pending });
        ok = true;
      };
    };
    await result;
    return ok;
  }
  /** pending의 saveId가 같을 때만 확정한다(E9). */
  async settlePending(key: SyncKey, saveId: string, revision: number, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const tx = this.db.transaction('sync', 'readwrite');
    const result = signal ? this.abortable(tx, signal).done : done(tx);
    const sync = tx.objectStore('sync');
    let ok = false;
    const req = sync.get(frameKeyPath(key));
    req.onsuccess = () => {
      const rec = req.result as SyncRecord | undefined;
      if (rec?.pending?.saveId !== saveId) return;
      sync.put({
        ...rec,
        serverRevision: revision,
        syncedLocalRevision: rec.pending.localRevision,
        pending: null,
      });
      ok = true;
    };
    await result;
    return ok;
  }
  setPendingDocument(projectId: string, pendingDocument: Link['pendingDocument']) {
    return this.updateLink(projectId, (l) => ({ ...l, pendingDocument }));
  }
  /**
   * 문서 교체(R7) 확정(E11): 연결의 서버 문서를 바꾸고 대응표를 비우며, 옛 문서 동기화 행을 지우고
   * 새 프레임마다 R7 생성 기준과 로컬 대응표 값을 기록한다. 대응표가 이 문서 것이 아니면 false.
   */
  async settleDocument(
    projectId: string,
    documentId: string,
    revisions: (FrameKey & { revision: number })[]
  ) {
    const tx = this.db.transaction(['links', 'sync'], 'readwrite');
    const links = tx.objectStore('links'),
      sync = tx.objectStore('sync');
    let ok = false;
    const req = links.get(projectId);
    req.onsuccess = () => {
      const link = req.result as Link | undefined;
      const map = link?.pendingDocument;
      if (!link || map?.documentId !== documentId) return;
      ok = true;
      links.put({ ...link, serverDocumentId: documentId, pendingDocument: null });
      const cursor = sync.index('projectId').openCursor(IDBKeyRange.only(projectId));
      cursor.onsuccess = () => {
        const c = cursor.result;
        if (!c) {
          for (const r of revisions)
            sync.put({
              projectId,
              documentId,
              variantId: r.variantId,
              stateId: r.stateId,
              // R7 재생은 현재 revision을 돌려준다. 로컬 본문에 대응하는 건 생성 시점(1)이다.
              serverRevision: 1,
              syncedLocalRevision: map.localRevisions[frameKeyString(r)] ?? 0,
              pending: null,
              blocked: r.revision > 1 ? 'conflict' : null,
            } satisfies SyncRecord);
          return;
        }
        if ((c.value as SyncRecord).documentId === documentId) c.delete();
        c.continue();
      };
    };
    await done(tx);
    return ok;
  }
  /** 409 충돌: 프레임(키) 또는 문서·프로젝트 전체(프로젝트 id)를 막는다. 자동 재시도 금지(K4) */
  async setBlocked(target: SyncKey | string, conflictInfo: ConflictInfo | null = null) {
    if (typeof target === 'string') {
      await this.updateLink(target, (l) => ({ ...l, blocked: 'conflict', conflictInfo }));
      return;
    }
    const tx = this.db.transaction('sync', 'readwrite');
    const sync = tx.objectStore('sync');
    const req = sync.get(frameKeyPath(target));
    req.onsuccess = () => {
      const rec = req.result as SyncRecord | undefined;
      if (rec) sync.put({ ...rec, blocked: 'conflict', conflictInfo });
    };
    await done(tx);
  }

  /**
   * 한 프로젝트의 행 전체(프로젝트·메타·연결·프레임·동기화·파츠)를 한 쓰기 트랜잭션에서 읽고 `decide`가 조건을 확인한 뒤
   * 같은 트랜잭션에 쓴다(F5-4 §4 커밋 경계). `decide`가 던지면 트랜잭션을 중단하고 그 오류를 던진다.
   * `decide` 안에서는 이미 만든 값만 쓴다(HTTP·해시·디코딩 금지). `signal`이 커밋 전에 취소되면 중단한다.
   */
  async atomic<R>(projectId: string, decide: (snap: Snap, w: Writer) => R, signal?: AbortSignal): Promise<R> {
    signal?.throwIfAborted();
    const tx = this.db.transaction(PROJECT_STORES, 'readwrite');
    let failure: unknown = null,
      result: R | undefined;
    const fail = (err: unknown) => {
      failure ??= err;
      try {
        tx.abort();
      } catch {
        // 이미 끝난 트랜잭션
      }
    };
    const stop = () => fail(signal!.reason);
    signal?.addEventListener('abort', stop, { once: true });
    const snap: Snap = { frames: [], sync: [], parts: [], documents: [] };
    let left = 7;
    const got = () => {
      if (--left) return;
      try {
        result = decide(snap, writer(tx));
      } catch (err) {
        fail(err);
      }
    };
    const one = <K extends 'project' | 'meta' | 'link'>(name: string, key: K) => {
      const req = tx.objectStore(name).get(projectId);
      req.onsuccess = () => {
        (snap as Record<string, unknown>)[key] = req.result ?? undefined;
        got();
      };
    };
    const all = <K extends 'frames' | 'sync' | 'parts' | 'documents'>(name: string, key: K) => {
      const req = tx.objectStore(name).index('projectId').getAll(projectId);
      req.onsuccess = () => {
        (snap as Record<string, unknown>)[key] = req.result;
        got();
      };
    };
    one('projects', 'project');
    one('workspaces', 'meta');
    one('links', 'link');
    all('frames', 'frames');
    all('sync', 'sync');
    all('parts', 'parts');
    all('documents', 'documents');
    try {
      await done(tx);
    } catch (err) {
      throw failure ?? err;
    } finally {
      signal?.removeEventListener('abort', stop);
    }
    if (failure) throw failure;
    return result as R;
  }
}

/** `atomic`이 읽은 한 프로젝트의 행 */
export type Snap = {
  project?: Project;
  meta?: Workspace;
  link?: Link;
  frames: FrameRecord[];
  sync: SyncRecord[];
  parts: Part[];
  documents: DocumentRecord[];
};
export type StoreName = 'documents' | 'projects' | 'parts' | 'workspaces' | 'frames' | 'links' | 'sync';
/** `atomic` 안에서 쓰는 도구. `removeProject`는 그 프로젝트의 모든 행을 지운다 */
export type Writer = {
  put(store: StoreName, value: unknown): void;
  add(store: StoreName, value: unknown): void;
  delete(store: StoreName, key: IDBValidKey): void;
  removeProject(id: string): void;
  selectDocument(project: Project, meta: DocumentRecord): void;
};
function writer(tx: IDBTransaction): Writer {
  return {
    put: (name, value) => {
      if (name === 'workspaces') mirrorLegacyWorkspace(tx, (value as Workspace).projectId, value as Workspace);
      tx.objectStore(name).put(value);
    },
    add: (name, value) => void tx.objectStore(name).add(value),
    delete: (name, key) => {
      if (name === 'workspaces') mirrorLegacyWorkspace(tx, String(key));
      tx.objectStore(name).delete(key);
    },
    removeProject: (id) => removeProject(tx, id),
    selectDocument: (project, meta) => {
      tx.objectStore('workspaces').put(meta);
      const { thumbnailDataUrl: _old, ...rest } = project;
      tx.objectStore('projects').put({ ...rest, activeDocumentId: meta.documentId });
    },
  };
}

/** 기존 클라우드 스냅샷/복구 사본은 단일 파일이며 같은 트랜잭션에서 메타를 동기화한다. */
function mirrorLegacyWorkspace(tx: IDBTransaction, projectId: string, meta?: Workspace) {
  const prev = tx.objectStore('workspaces').get(projectId);
  const docs = tx.objectStore('documents');
  prev.onsuccess = () => {
    const old = prev.result as Workspace | undefined;
    if (old && old.documentId !== meta?.documentId) docs.delete([projectId, old.documentId]);
    const projects = tx.objectStore('projects');
    const req = projects.get(projectId);
    req.onsuccess = () => {
      const p = req.result as Project | undefined;
      if (!p) return;
      if (p.activeDocumentId !== meta?.documentId) projects.put({ ...p, activeDocumentId: meta?.documentId });
      if (!meta) return;
      const row = docs.get([projectId, meta.documentId]);
      row.onsuccess = () => {
        const record = row.result as DocumentRecord | undefined;
        docs.put(record ? { ...record, ...meta } : documentRecord(meta, p.name, true));
      };
    };
  };
}

/** 프레임 한 장이 서버와 맞지 않는가(로컬 변경·pending·차단·대응 행 없음) */
export function frameDirty(frame: FrameRecord | undefined, row: SyncRecord | undefined) {
  if (!frame) return false;
  return !row || !!row.pending || !!row.blocked || frame.revision > row.syncedLocalRevision;
}
/**
 * 서버에 아직 반영되지 않은 로컬 작업이 있는가(F5-4 §4 더러움 판정 중 저장소 부분). 디바운스·저장 중·flush 실패는
 * 세션이 따로 본다. 연결이 없으면 로컬 프로젝트라 false.
 */
export function snapDirty(s: Snap) {
  const link = s.link;
  if (!link) return false;
  if (link.blocked || link.pendingDocument) return true;

  if (Object.keys(link.partOps ?? {}).length) return true;
  if (!link.partsInitialized && s.parts.length) return true;
  const rows = new Map(s.sync.map((r) => [JSON.stringify(frameKeyPath(r)), r]));
  return s.frames.some((f) => frameDirty(f, rows.get(JSON.stringify(frameKeyPath(f)))));
}

export type SyncKey = { projectId: string; documentId: string } & FrameKey;
const PROJECT_STORES = ['projects', 'parts', 'workspaces', 'documents', 'frames', 'links', 'sync'];
/** 한 프로젝트의 모든 행을 지우는 요청을 주어진 트랜잭션에 넣는다. */
function removeProject(tx: IDBTransaction, id: string) {
  for (const name of ['projects', 'workspaces', 'links']) tx.objectStore(name).delete(id);
  for (const name of ['parts', 'documents', 'frames', 'sync']) {
    const cursor = tx.objectStore(name).index('projectId').openKeyCursor(IDBKeyRange.only(id));
    cursor.onsuccess = () => {
      const c = cursor.result;
      if (c) {
        tx.objectStore(name).delete(c.primaryKey);
        c.continue();
      }
    };
  }
}

export function documentRecord(meta: Workspace, title: string, migrated: boolean): DocumentRecord {
  return {
    ...meta,
    fileKey: meta.documentId === LEGACY_DOCUMENT ? LEGACY_DOCUMENT :
      (migrated ? 'legacy-' : 'file-') + meta.documentId,
    title: [...title.replace(/\p{Cc}/gu, '').trim()].slice(0, 100).join('') || '시안 파일',
    createdAt: meta.updatedAt,
    documentRevision: 1,
  };
}

/** v1~v3의 현재 문서를 하나의 versionchange 트랜잭션 안에서 v4 목록에 등록한다. */
function migrateDocuments(tx: IDBTransaction) {
  const frames = tx.objectStore('frames');
  const projects = tx.objectStore('projects');
  const docs = tx.objectStore('documents');
  const cursor = tx.objectStore('workspaces').openCursor();
  cursor.onsuccess = () => {
    const c = cursor.result;
    if (!c) return;
    const old = c.value as LegacyWorkspace | Workspace;
    let meta: Workspace;
    if ('documentId' in old) {
      meta = old;
    } else {
      const converted = legacyToV2(old);
      meta = converted.meta;
      frames.put(converted.frame);
      c.update(meta);
    }
    const req = projects.get(meta.projectId);
    req.onsuccess = () => {
      const p = req.result as Project | undefined;
      if (!p) return;
      docs.add(documentRecord(meta, p.name, true));
      projects.put({ ...p, activeDocumentId: meta.documentId });
    };
    c.continue();
  };
}

export function legacyToV2(old: LegacyWorkspace): { meta: Workspace; frame: FrameRecord } {
  const key: FrameKey = { variantId: 'single', stateId: 'default' };
  return {
    meta: {
      projectId: old.projectId,
      documentId: LEGACY_DOCUMENT,
      kind: 'single',
      specVersion: null,
      variants: [],
      activeFrame: key,
      updatedAt: old.updatedAt,
    },
    frame: {
      projectId: old.projectId,
      documentId: LEGACY_DOCUMENT,
      ...key,
      label: '',
      kind: 'screen',
      baseStateId: null,
      actions: [],
      board: old.board,
      nodes: old.board ? old.nodes : [],
      groups: old.groups ?? [],
      revision: 0,
      updatedAt: old.updatedAt,
    },
  };
}
