// IndexedDB 저장소 `drawyourhtml_v1` (진행_F2.md §2.3 계약).
// 트랜잭션 안에서는 이미 직렬화된 값만 쓴다: 이미지 해석·iframe 렌더 같은 비동기 I/O를 넣지 않는다.
import type { SerializedBoard, SerializedLeaf } from './serialize';
import type { GroupInfo } from '../model';

export const DB_NAME = 'drawyourhtml_v1';
export const DB_VERSION = 1;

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
export type Workspace = {
  projectId: string;
  board: SerializedBoard | null;
  nodes: SerializedLeaf[];
  /** 그룹 이름표(F3-2). F3 이전 저장본에는 없다. */
  groups?: GroupInfo[];
  updatedAt: number;
};

export const QUOTA_MESSAGE =
  '저장 공간이 부족해요. 쓰지 않는 파츠나 프로젝트를 지운 뒤 다시 시도해 주세요.';

/** 저장소 실패. `quota`이면 사용자에게 용량 안내 문구를 보여 준다. */
export class StorageError extends Error {
  constructor(
    message: string,
    readonly quota = false
  ) {
    super(message);
    this.name = 'StorageError';
  }
}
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
  static async open(name = DB_NAME) {
    if (typeof indexedDB === 'undefined')
      throw new StorageError('이 브라우저에서는 저장소를 쓸 수 없어요.');
    const req = indexedDB.open(name, DB_VERSION);
    req.onupgradeneeded = () => {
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
  /** 프로젝트와 그 파츠·작업 공간을 한 트랜잭션으로 지운다. */
  async deleteProject(id: string) {
    const tx = this.db.transaction(
      ['projects', 'parts', 'workspaces'],
      'readwrite'
    );
    tx.objectStore('projects').delete(id);
    tx.objectStore('workspaces').delete(id);
    const cursor = tx
      .objectStore('parts')
      .index('projectId')
      .openKeyCursor(IDBKeyRange.only(id));
    cursor.onsuccess = () => {
      const c = cursor.result;
      if (c) {
        tx.objectStore('parts').delete(c.primaryKey);
        c.continue();
      }
    };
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
  /** 작업 공간을 쓰고 프로젝트 updatedAt을 함께 올린다. 지워진 프로젝트면 쓰지 않는다. */
  async putWorkspace(workspace: Workspace) {
    const tx = this.db.transaction(['projects', 'workspaces'], 'readwrite');
    const projects = tx.objectStore('projects');
    const getReq = projects.get(workspace.projectId);
    getReq.onsuccess = () => {
      const project = getReq.result as Project | undefined;
      if (!project) return; // 삭제된 프로젝트에 늦은 저장이 되살아나지 않게 한다.
      projects.put({ ...project, updatedAt: workspace.updatedAt });
      tx.objectStore('workspaces').put(workspace);
    };
    await done(tx);
  }
}
