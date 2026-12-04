// IndexedDB 저장소 `drawyourhtml_v1` (진행_F2.md §2.3, v2는 F4-2 명세 §1).
// 트랜잭션 안에서는 이미 직렬화된 값만 쓴다: 이미지 해석·iframe 렌더 같은 비동기 I/O를 넣지 않는다.
import type { SerializedBoard, SerializedLeaf } from './serialize';
import type { GroupInfo } from '../model';
import type { FrameAction } from '../import/spec';

export const DB_NAME = 'drawyourhtml_v1';
export const DB_VERSION = 2;
/** v1 작업 공간을 옮긴 문서의 고정 식별자(R9) */
export const LEGACY_DOCUMENT = 'legacy';

export type Project = {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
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
  revision: number;
  updatedAt: number;
};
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
      if (event.oldVersion >= 1 && event.oldVersion < 2) migrateV1(req.transaction!);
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
  async createProject(name: string, now = Date.now()) {
    const project: Project = {
      id: crypto.randomUUID(),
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
  /** 프로젝트와 그 파츠·작업 공간·프레임을 한 트랜잭션으로 지운다. */
  async deleteProject(id: string) {
    const tx = this.db.transaction(
      ['projects', 'parts', 'workspaces', 'frames'],
      'readwrite'
    );
    tx.objectStore('projects').delete(id);
    tx.objectStore('workspaces').delete(id);
    for (const name of ['parts', 'frames']) {
      const cursor = tx
        .objectStore(name)
        .index('projectId')
        .openKeyCursor(IDBKeyRange.only(id));
      cursor.onsuccess = () => {
        const c = cursor.result;
        if (c) {
          tx.objectStore(name).delete(c.primaryKey);
          c.continue();
        }
      };
    }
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
  /** 파츠를 쓴다. 지워진 프로젝트면 쓰지 않고 실패로 알린다. */
  async putPart(part: Part) {
    const tx = this.db.transaction(['projects', 'parts'], 'readwrite');
    let missing = false;
    const getReq = tx.objectStore('projects').get(part.projectId);
    getReq.onsuccess = () => {
      if (getReq.result) tx.objectStore('parts').put(part);
      else missing = true;
    };
    await done(tx);
    if (missing) throw new StorageError('프로젝트를 찾을 수 없어요.');
  }
  async deletePart(id: string) {
    const tx = this.db.transaction('parts', 'readwrite');
    tx.objectStore('parts').delete(id);
    await done(tx);
  }
  async getWorkspace(projectId: string) {
    const tx = this.db.transaction('workspaces');
    return (
      (await request<Workspace | undefined>(
        tx.objectStore('workspaces').get(projectId)
      )) ?? null
    );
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
  /**
   * 프레임을 쓴다(F4-2 §2 저장소). 프로젝트가 있고, 작업 공간의 지금 문서가 이 프레임의 문서이고,
   * 저장된 같은 프레임의 리비전이 `expectedRevision`일 때만 `revision + 1`로 쓰고 그 값을 돌려준다.
   * 다른 탭이 먼저 쓴 프레임·교체된 문서는 `conflict` 실패다. 프로젝트 `updatedAt`도 함께 올린다.
   */
  async putFrame(frame: FrameRecord, expectedRevision: number) {
    await saveGate.wait?.();
    const tx = this.db.transaction(['projects', 'workspaces', 'frames'], 'readwrite');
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
      const metaReq = tx.objectStore('workspaces').get(frame.projectId);
      metaReq.onsuccess = () => {
        const meta = metaReq.result as Workspace | undefined;
        if (meta?.documentId !== frame.documentId)
          return fail(new StorageError(CONFLICT_MESSAGE, false, true));
        const frameReq = frames.get(frameKeyPath(frame));
        frameReq.onsuccess = () => {
          const current = frameReq.result as FrameRecord | undefined;
          if (!current || current.revision !== expectedRevision)
            return fail(new StorageError(CONFLICT_MESSAGE, false, true));
          frames.put(next);
          projects.put({ ...project, updatedAt: frame.updatedAt });
        };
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
    const tx = this.db.transaction(['projects', 'workspaces', 'frames'], 'readwrite');
    const projects = tx.objectStore('projects'),
      store = tx.objectStore('frames');
    let failure: unknown = null;
    const fail = (err: unknown) => {
      try {
        tx.abort();
        failure = err;
      } catch {
        // 이미 커밋(또는 중단)된 트랜잭션: 커밋된 교체는 완료된 저장으로 둔다(§1.4).
      }
    };
    const stop = () => fail(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    const projectReq = projects.get(meta.projectId);
    projectReq.onsuccess = () => {
      const project = projectReq.result as Project | undefined;
      if (!project) return fail(new StorageError(MISSING_PROJECT));
      const metaReq = tx.objectStore('workspaces').get(meta.projectId);
      metaReq.onsuccess = () => {
        const current = metaReq.result as Workspace | undefined;
        if ((current?.documentId ?? null) !== expectedDocumentId)
          return fail(new StorageError(CONFLICT_MESSAGE, false, true));
        const cursor = store.index('projectId').openCursor(IDBKeyRange.only(meta.projectId));
        cursor.onsuccess = () => {
          const c = cursor.result;
          if (!c) return;
          if ((c.value as FrameRecord).documentId !== meta.documentId) c.delete();
          c.continue();
        };
        for (const f of frames) store.put(f);
        tx.objectStore('workspaces').put(meta);
        projects.put({ ...project, updatedAt: meta.updatedAt });
      };
    };
    try {
      await done(tx);
    } catch (err) {
      throw failure ?? err;
    } finally {
      signal.removeEventListener('abort', stop);
    }
  }
  /**
   * 마지막으로 연 프레임만 기록한다(F4-2 §2.3, R10): 리비전·프로젝트 `updatedAt`은 바꾸지 않고,
   * 탭 사이에서는 마지막 쓰기가 이긴다. 문서가 바뀌었으면 쓰지 않는다.
   */
  async putActiveFrame(projectId: string, documentId: string, activeFrame: FrameKey) {
    const tx = this.db.transaction('workspaces', 'readwrite');
    const store = tx.objectStore('workspaces');
    let matched = false;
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
}

/**
 * v1 → v2 이관(F4-2 §1.1·§1.2). `versionchange` 트랜잭션 안에서 커서로 돌며 레거시 레코드를
 * v2 메타 + `single/default` 프레임 한 장으로 바꾼다. 디코딩·외부 I/O 없음. 실패하면 업그레이드 전체가
 * 롤백되고 다음 열기에서 다시 시도한다.
 */
function migrateV1(tx: IDBTransaction) {
  const frames = tx.objectStore('frames');
  const cursor = tx.objectStore('workspaces').openCursor();
  cursor.onsuccess = () => {
    const c = cursor.result;
    if (!c) return;
    const old = c.value as LegacyWorkspace | Workspace;
    if (!('documentId' in old)) {
      const { meta, frame } = legacyToV2(old);
      frames.put(frame);
      c.update(meta);
    }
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
