// 프로젝트 생성·전환·삭제와 자동 저장(W-01)을 맡는다 (진행_F2.md §2.3 에러·경합 규칙).
// - 프로젝트 작업은 줄을 세워 하나씩 돌리고, 세대 번호로 밀려난 작업의 늦은 결과를 버린다.
// - 자동 저장은 편집 뒤 500ms 디바운스, 전환·페이지 숨김·떠나기 직전에는 즉시 flush.
import type { Editor } from '../canvas/editor';
import type { Board, Leaf } from '../model';
import { Store, StorageError, type Part, type Project, type Workspace } from './db';
import { restore, serializeBoard, serializeLeaf } from './serialize';

export const ACTIVE_KEY = 'dyh:activeProjectId';
export const DEFAULT_PROJECT = '기본 프로젝트';
const DELAY = 500;

/** `off`: 저장소를 쓸 수 없음 · `pending`: 디바운스 대기 · `saving`: 쓰는 중 · `error`: 마지막 쓰기 실패 */
export type SaveStatus = 'off' | 'saved' | 'pending' | 'saving' | 'error';

function message(err: unknown) {
  if (err instanceof StorageError) return err.message;
  return '저장소 작업에 실패했어요: ' + (err instanceof Error ? err.message : String(err));
}
function remember(id: string) {
  try {
    localStorage.setItem(ACTIVE_KEY, id);
  } catch {
    // 저장 못 해도 다음 실행에서 최근 프로젝트로 폴백하므로 막지 않는다.
  }
}
function recall() {
  try {
    return localStorage.getItem(ACTIVE_KEY);
  } catch {
    return null;
  }
}

export class ProjectSession {
  projects: Project[] = [];
  active: Project | null = null;
  /** 지금 프로젝트의 파츠(최근 것부터). 프로젝트를 열 때 작업 공간과 함께 바꾼다. */
  parts: Part[] = [];
  status: SaveStatus = 'off';
  /** 프로젝트 작업(부팅·전환·생성·이름 바꾸기·삭제)이 도는 중 */
  busy = false;
  /** 끝난 저장 수(성공·실패 모두). E2E가 늦은 저장을 기다리는 데 쓴다. */
  savesSettled = 0;
  private store?: Store;
  private gen = 0;
  private queue: Promise<void> = Promise.resolve();
  private timer?: ReturnType<typeof setTimeout>;
  private saved: { board?: Board; nodes: Leaf[] } = { nodes: [] };
  private saveSeq = 0;
  private disposed = false;

  constructor(
    private editor: Editor,
    private notify: () => void,
    private onError: (message: string) => void,
    /** 전환 직전에 진행 중인 가져오기 등을 취소한다. */
    private interrupt: () => void
  ) {}

  /** 줄에 선 프로젝트 작업이 모두 끝날 때까지 기다린다(가져오기 시작 전에 쓴다). */
  idle() {
    return this.queue;
  }
  get unsaved() {
    if (this.status === 'off') return this.editor.dirty;
    return this.status !== 'saved';
  }

  private run(op: (gen: number) => Promise<void>) {
    const gen = ++this.gen;
    this.busy = true;
    this.notify();
    const next = this.queue.then(async () => {
      if (gen !== this.gen || this.disposed) return; // 더 새 작업에 밀렸다.
      try {
        await op(gen);
      } catch (err) {
        if (gen === this.gen && !this.disposed) this.onError(message(err));
      } finally {
        if (gen === this.gen && !this.disposed) {
          this.busy = false;
          this.notify();
        }
      }
    });
    this.queue = next;
    return next;
  }

  boot() {
    return this.run(async (gen) => {
      try {
        this.store = await Store.open();
      } catch (err) {
        this.status = 'off';
        this.onError(message(err) + ' 자동 저장 없이 편집해요.');
        return;
      }
      let projects = await this.store.listProjects();
      if (!projects.length)
        projects = [await this.store.createProject(DEFAULT_PROJECT)];
      if (gen !== this.gen) return;
      this.projects = projects;
      const last = recall();
      const pick =
        projects.find((p) => p.id === last) ??
        [...projects].sort((a, b) => b.updatedAt - a.updatedAt)[0];
      await this.open(pick, gen);
    });
  }

  switchTo(id: string) {
    return this.run(async (gen) => {
      const target = this.projects.find((p) => p.id === id);
      if (!target || target.id === this.active?.id) return;
      this.interrupt();
      if (!(await this.flush()) || gen !== this.gen) return;
      await this.open(target, gen);
    });
  }

  create(name: string) {
    return this.run(async (gen) => {
      const store = this.need();
      this.interrupt();
      if (!(await this.flush()) || gen !== this.gen) return;
      const project = await store.createProject(name);
      this.projects = [...this.projects, project];
      if (gen !== this.gen) return;
      await this.open(project, gen);
    });
  }

  rename(name: string) {
    return this.run(async (gen) => {
      const store = this.need(),
        current = this.active;
      if (!current) return;
      const project = await store.renameProject(current.id, name);
      if (gen !== this.gen) return;
      this.projects = this.projects.map((p) => (p.id === project.id ? project : p));
      if (this.active?.id === project.id) this.active = project;
    });
  }

  /** 지금 프로젝트의 파츠 수(삭제 확인 문구용). */
  countParts() {
    return this.store && this.active
      ? this.store.countParts(this.active.id)
      : Promise.resolve(0);
  }

  /**
   * 파츠를 지금 프로젝트에 저장한다. 등록 도중 다른 프로젝트로 바뀌었으면 목록은 그대로 둔다
   * (레코드는 등록을 시작한 프로젝트 것이다). 실패는 호출자에게 던진다.
   */
  async addPart(part: Part) {
    await this.need().putPart(part);
    if (
      this.active?.id === part.projectId &&
      !this.parts.some((p) => p.id === part.id)
    )
      this.parts = [part, ...this.parts];
    this.notify();
  }

  async removePart(id: string) {
    await this.need().deletePart(id);
    this.parts = this.parts.filter((p) => p.id !== id);
    this.notify();
  }

  /** 지금 프로젝트를 지운다. 마지막 1개는 지울 수 없다. */
  remove() {
    return this.run(async (gen) => {
      const store = this.need(),
        target = this.active;
      if (!target || this.projects.length < 2) return;
      this.interrupt();
      // 지우는 프로젝트에 늦은 자동 저장이 쓰이지 않게 저장을 멈춘다.
      clearTimeout(this.timer);
      this.saveSeq++;
      this.active = null;
      try {
        await store.deleteProject(target.id);
      } catch (err) {
        this.active = target;
        this.changed();
        throw err;
      }
      this.projects = this.projects.filter((p) => p.id !== target.id);
      if (gen !== this.gen) return;
      const next = [...this.projects].sort((a, b) => b.updatedAt - a.updatedAt)[0];
      await this.open(next, gen);
    });
  }

  private need() {
    if (!this.store) throw new StorageError('저장소를 쓸 수 없어요.');
    return this.store;
  }

  /** 프로젝트의 마지막 작업 공간을 편집기에 연다. 세대가 바뀌었으면 아무것도 바꾸지 않는다. */
  private async open(project: Project, gen: number) {
    const store = this.need();
    const [workspace, parts] = await Promise.all([
      store.getWorkspace(project.id),
      store.listParts(project.id),
    ]);
    let restored: Awaited<ReturnType<typeof restore>> | null = null,
      failure: unknown = null;
    if (workspace?.board) {
      try {
        restored = await restore(workspace.board, workspace.nodes);
      } catch (err) {
        failure = err;
      }
    }
    if (gen !== this.gen || this.disposed) return;
    this.saveSeq++; // 이전 프로젝트의 늦은 저장 완료가 상태 표찰을 바꾸지 않게 한다.
    this.active = project;
    this.parts = parts;
    remember(project.id);
    if (restored) this.editor.load(restored.board, restored.nodes, workspace?.groups);
    else this.editor.clear();
    clearTimeout(this.timer);
    this.saved = { board: this.editor.board, nodes: this.editor.nodes };
    this.status = 'saved';
    if (failure)
      // 깨진 저장본을 빈 캔버스로 덮어쓰지 않도록 편집 전까지는 저장하지 않는다.
      this.onError('저장된 작업을 불러오지 못했어요: ' + message(failure));
    this.notify();
  }

  /** 편집기 내용이 바뀌었다는 신호. 디바운스 뒤 저장한다. */
  changed() {
    if (!this.active || !this.store) return;
    clearTimeout(this.timer);
    if (this.editor.board === this.saved.board && this.editor.nodes === this.saved.nodes) {
      this.timer = undefined;
      if (this.status === 'pending') this.status = 'saved';
    } else {
      this.status = 'pending';
      this.timer = setTimeout(() => void this.flush(), DELAY);
    }
    this.notify();
  }

  /** 대기 중인 변경을 바로 쓴다. 직렬화는 동기라 호출 순서대로 트랜잭션이 만들어진다. 저장 실패 시 `false`. */
  flush(): Promise<boolean> {
    clearTimeout(this.timer);
    this.timer = undefined;
    const project = this.active,
      store = this.store;
    if (!project || !store) return Promise.resolve(true);
    const { board, nodes } = this.editor;
    if (board === this.saved.board && nodes === this.saved.nodes)
      return Promise.resolve(true);
    let workspace: Workspace;
    try {
      workspace = {
        projectId: project.id,
        board: board ? serializeBoard(board) : null,
        nodes: board ? nodes.map(serializeLeaf) : [],
        groups: board ? this.editor.groupList() : [],
        updatedAt: Date.now(),
      };
    } catch (err) {
      this.status = 'error';
      this.onError(message(err));
      this.notify();
      return Promise.resolve(false);
    }
    const seq = ++this.saveSeq;
    this.status = 'saving';
    this.notify();
    return store
      .putWorkspace(workspace)
      .then(
        () => {
          if (seq !== this.saveSeq) return true;
          this.saved = { board, nodes };
          const p = this.projects.find((x) => x.id === project.id);
          if (p) p.updatedAt = workspace.updatedAt;
          this.status =
            this.editor.board === board && this.editor.nodes === nodes
              ? 'saved'
              : 'pending';
          return true;
        },
        (err) => {
          if (seq !== this.saveSeq) return false;
          this.status = 'error';
          this.onError(message(err));
          return false;
        }
      )
      .finally(() => {
        this.savesSettled++;
        if (!this.disposed) this.notify();
      });
  }

  dispose() {
    void this.flush();
    this.disposed = true;
    this.gen++;
    clearTimeout(this.timer);
    void this.queue.then(() => this.store?.close());
  }
}
