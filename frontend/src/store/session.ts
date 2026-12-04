// 프로젝트 생성·전환·삭제, 자동 저장(W-01), 문서 교체와 프레임 전환(F4-2)을 맡는다.
// - 프로젝트 작업은 줄을 세워 하나씩 돌리고, 세대 번호로 밀려난 작업의 늦은 결과를 버린다.
// - 자동 저장은 편집 뒤 500ms 디바운스, 전환·페이지 숨김·떠나기 직전에는 즉시 flush.
// - 프레임 쓰기는 한 줄(`chain`)로 직렬화한다: 다음 쓰기는 앞 쓰기가 커밋한 리비전을 기대값으로 쓴다.
// - `token`은 편집기에 열린 프레임이 바뀔 때마다 는다(A→B→A 구별). 늦은 저장 결과는 같은 token일 때만 반영한다.
// - 클라우드(F5-3): 로그인 중에는 로컬 프로젝트 + 이 사용자의 클라우드 프로젝트만 보인다(E2). 로컬 저장이 끝난 뒤
//   반영 줄에 신호만 준다(E1). 클라우드 프로젝트의 생성·이름·삭제는 서버 먼저(E16), 로그인 전환은 프로젝트 작업 줄로(E18).
import type { Editor, EditorState } from '../canvas/editor';
import type { Board, Leaf } from '../model';
import type { ImportedDocument } from '../import/spec';
import {
  CONFLICT_MESSAGE,
  Store,
  StorageError,
  type FrameKey,
  type FrameRecord,
  type Part,
  type Project,
  type Link,
  type Workspace,
} from './db';
import { recompose, restore, serializeBoard, serializeLeaf } from './serialize';
import type { CloudApi } from '../cloud/api';
import type { CloudUser } from '../cloud/auth';
import { CloudSync, describe } from '../cloud/sync';

export const ACTIVE_KEY = 'dyh:activeProjectId';
export const DEFAULT_PROJECT = '기본 프로젝트';
export const RESTORE_FAILED = '저장된 작업을 불러오지 못했어요';
const DELAY = 500;

/**
 * `off`: 저장소를 쓸 수 없음 · `pending`: 디바운스 대기 · `saving`: 쓰는 중 · `error`: 마지막 쓰기 실패 ·
 * `conflict`: 다른 탭이 같은 프레임(또는 문서)을 먼저 썼다(재시도로 덮어쓰지 않는다, F4-2 §2.4)
 */
export type SaveStatus = 'off' | 'saved' | 'pending' | 'saving' | 'error' | 'conflict';
/** 프레임 레코드에서 편집 상태를 뺀 값 */
export type FrameMeta = Omit<FrameRecord, 'board' | 'nodes' | 'groups' | 'revision' | 'updatedAt'>;
/**
 * 세션 메모리의 프레임 한 장. 지금 프레임이 아니면 `state`는 떠날 때의 편집 상태(이력 포함)다.
 * `revision`은 이 상태가 대응하는 커밋 리비전, `base`는 오버레이 합성에 쓴 참조 화면(바뀌면 재합성).
 */
type Slot = {
  meta: FrameMeta;
  state: EditorState;
  revision: number;
  base?: { board: Board; nodes: Leaf[] };
};
export type Switching = { phase: 'saving' | 'loading'; target: FrameKey };

const keyOf = (k: FrameKey) => k.variantId + '/' + k.stateId;
const same = (a: FrameKey, b: FrameKey) =>
  a.variantId === b.variantId && a.stateId === b.stateId;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 세션에 연결할 로그인 정보. 반영 줄(`CloudSync`)은 세션이 저장소와 함께 만든다. */
export type CloudLogin = { user: CloudUser; api: CloudApi };
export type CloudBinding = CloudLogin & { sync: CloudSync };

function message(err: unknown) {
  if (err instanceof StorageError) return err.message;
  if (err instanceof Error && err.name === 'CloudError') return describe(err);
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
function fresh(board: Board): EditorState {
  return { board, nodes: board.original, past: [], future: [], names: new Map() };
}

export class ProjectSession {
  projects: Project[] = [];
  active: Project | null = null;
  /** 지금 프로젝트의 파츠(최근 것부터). 프로젝트를 열 때 작업 공간과 함께 바꾼다. */
  parts: Part[] = [];
  /** 지금 문서 메타(F4-2). 문서가 없는 프로젝트면 null */
  doc: Workspace | null = null;
  status: SaveStatus = 'off';
  /** 프로젝트 작업(부팅·전환·생성·이름 바꾸기·삭제·문서 교체)이 도는 중 */
  busy = false;
  /** 프레임 전환 중(저장 → 불러오기). 그동안 후보·상태·편집을 잠근다. */
  switching: Switching | null = null;
  /** 끝난 저장 수(성공·실패 모두). E2E가 늦은 저장을 기다리는 데 쓴다. */
  savesSettled = 0;
  /** 자동 저장 디바운스(ms). E2E만 바꾼다. */
  delay = DELAY;
  private store?: Store;
  private gen = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private chain: Promise<unknown> = Promise.resolve();
  private timer?: ReturnType<typeof setTimeout>;
  private saved: { board?: Board; nodes: Leaf[] } = { nodes: [] };
  private token = 0;
  private frame: Slot | null = null;
  private slots = new Map<string, Slot>();
  private disposed = false;
  /** 로그인 중이면 연결(F5-3). 로그아웃·비로그인이면 null */
  cloud: CloudBinding | null = null;
  /** 저장소의 모든 클라우드 연결(보이는지와 무관) */
  private links = new Map<string, Link>();
  /** 시계(E2 7일 판정). E2E만 바꾼다. */
  now = () => Date.now();

  constructor(
    private editor: Editor,
    private notify: () => void,
    private onError: (message: string) => void,
    /** 전환 직전에 진행 중인 가져오기 등을 취소한다. */
    private interrupt: () => void
  ) {}

  /** 줄에 선 프로젝트 작업이 모두 끝날 때까지 기다린다(가져오기 시작 전에 쓴다). */
  idle() {
    return this.queue.then(() => undefined);
  }
  get unsaved() {
    if (this.status === 'off') return this.editor.dirty;
    return this.status !== 'saved';
  }
  /** 편집기에 열린 프레임(문서가 없으면 null). 불러오기에 실패했으면 문서의 활성 키 */
  get frameKey(): FrameKey | null {
    if (this.frame) return { variantId: this.frame.meta.variantId, stateId: this.frame.meta.stateId };
    return this.doc?.activeFrame ?? null;
  }
  /** 편집기에 열린 표준 문서 프레임의 메타(동작·종류·base). 일반 HTML·이관 작업·미열림이면 null(F4-3) */
  get frameMeta(): FrameMeta | null {
    if (this.doc?.kind !== 'spec' || !this.frame) return null;
    return this.frame.meta;
  }
  /** 테스트·진단용 요약 */
  frameState() {
    return {
      kind: this.doc?.kind ?? null,
      documentId: this.doc?.documentId ?? null,
      active: this.frameKey,
      revision: this.frame?.revision ?? null,
      switching: this.switching,
      status: this.status,
    };
  }

  private run<T>(op: (gen: number) => Promise<T>): Promise<T | undefined> {
    const gen = ++this.gen;
    this.busy = true;
    this.notify();
    const next = this.queue.then(async () => {
      if (gen !== this.gen || this.disposed) return undefined; // 더 새 작업에 밀렸다.
      try {
        return await op(gen);
      } catch (err) {
        if (gen === this.gen && !this.disposed) this.onError(message(err));
        return undefined;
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

  /** `login`: 앱 시작 때 복원한 로그인(없으면 null). 로그인 확인이 끝날 때까지 이 작업이 줄 맨 앞에서 기다린다. */
  boot(login: Promise<CloudLogin | null> = Promise.resolve(null)) {
    return this.run(async (gen) => {
      try {
        this.store = await Store.open(undefined, (text) => this.onError(text));
      } catch (err) {
        this.status = 'off';
        this.onError(message(err) + ' 자동 저장 없이 편집해요.');
        return;
      }
      const who = await login.catch(() => null);
      // 숨긴 지 7일 지난 다른 사용자의 클라우드 사본은 앱을 열 때만 지운다(E2).
      await this.store.purgeHidden(who?.user.id ?? null, this.now());
      if (who) await this.store.unhideLinks(who.user.id);
      if (gen !== this.gen) return;
      this.bind(who);
      const projects = await this.reload(gen);
      await this.cloud?.sync.load();
      if (gen !== this.gen) return;
      const last = recall();
      await this.open(projects.find((p) => p.id === last) ?? this.latest(), gen);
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
      const cloud = this.cloud;
      let project: Project;
      if (cloud) {
        // 로그인 중에는 클라우드에 만든다(B3): 서버가 받아야 로컬에도 만든다.
        const id = crypto.randomUUID();
        await cloud.api.createProject(id, name);
        project = await store.createProject(name, this.now(), id);
        const link: Link = {
          projectId: id,
          userId: cloud.user.id,
          role: 'owner',
          serverDocumentId: null,
          pendingDocument: null,
          uploadedAt: this.now(),
          hiddenAt: null,
          blocked: null,
        };
        await store.putLink(link);
        this.links.set(id, link);
        cloud.sync.linked(link);
        cloud.sync.saved(id);
      } else project = await store.createProject(name);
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
      if (this.linkOf(current.id)) await this.cloud!.api.renameProject(current.id, name);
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
      // 클라우드 프로젝트는 서버에서 먼저 지운다(E16). 실패하면 로컬은 그대로(이미 서버에 없으면 404 → 로컬만 지운다).
      if (this.linkOf(target.id))
        await this.cloud!.api.deleteProject(target.id).catch((err: { status?: number }) => {
          if (err?.status !== 404) throw err;
        });
      this.interrupt();
      // 지우는 프로젝트에 늦은 자동 저장이 쓰이지 않게 저장을 멈춘다(쓰기 트랜잭션도 프로젝트 존재를 확인한다).
      clearTimeout(this.timer);
      this.token++;
      this.active = null;
      try {
        await store.deleteProject(target.id);
      } catch (err) {
        this.active = target;
        this.changed();
        throw err;
      }
      this.projects = this.projects.filter((p) => p.id !== target.id);
      this.links.delete(target.id);
      this.cloud?.sync.forget(target.id);
      if (gen !== this.gen) return;
      await this.open(this.latest(), gen);
    });
  }

  private need() {
    if (!this.store) throw new StorageError('저장소를 쓸 수 없어요.');
    return this.store;
  }

  /** 클라우드 연결이 있는 프로젝트면 그 연결(보이는 것만) */
  linkOf(projectId: string | undefined) {
    const l = projectId ? this.links.get(projectId) : undefined;
    return l && this.cloud && l.userId === this.cloud.user.id && !l.hiddenAt ? l : null;
  }
  /** 보이는 프로젝트(E2): 연결 없음, 또는 로그인한 사용자의 숨기지 않은 연결 */
  private visible(p: Project) {
    return !this.links.has(p.id) || !!this.linkOf(p.id);
  }
  /** 프로젝트·연결을 다시 읽어 보이는 목록을 만든다. 하나도 없으면 기본 프로젝트(로컬)를 만든다. */
  private async reload(gen: number) {
    const store = this.need();
    const [all, links] = await Promise.all([store.listProjects(), store.listAllLinks()]);
    this.links = new Map(links.map((l) => [l.projectId, l]));
    let projects = all.filter((p) => this.visible(p));
    if (!projects.length) projects = [await store.createProject(DEFAULT_PROJECT, this.now())];
    if (gen === this.gen) this.projects = projects;
    return projects;
  }
  private latest() {
    return [...this.projects].sort((a, b) => b.updatedAt - a.updatedAt)[0];
  }
  private bind(login: CloudLogin | null) {
    this.cloud?.sync.dispose();
    this.cloud = login && {
      ...login,
      sync: new CloudSync(this.need(), login.api, login.user, this.notify),
    };
  }

  /**
   * 로그인·로그아웃 전환(E18). flush → (로그아웃이면 그 사용자 연결 숨김 / 로그인이면 숨김 해제) → 보이는 목록 다시 계산 →
   * 지금 프로젝트가 안 보이게 됐으면 최근 프로젝트를 연다. 진행 중 반영은 끊고 pending은 남긴다.
   */
  setCloud(login: CloudLogin | null) {
    if (this.cloud && this.cloud.user.id !== login?.user.id) this.cloud.sync.dispose();
    return this.run(async (gen) => {
      const store = this.need(),
        prev = this.cloud;
      if ((prev?.user.id ?? null) === (login?.user.id ?? null) && !prev?.sync.stopped) return;
      // 저장 실패가 로그아웃을 막지는 않는다(로컬 데이터는 그대로 남는다).
      await this.flush();
      if (prev) await store.hideLinks(prev.user.id, this.now());
      if (login) await store.unhideLinks(login.user.id);
      if (gen !== this.gen) return;
      this.bind(login);
      await this.reload(gen);
      await this.cloud?.sync.load();
      if (gen !== this.gen) return;
      if (!this.active || !this.projects.some((p) => p.id === this.active!.id)) {
        this.interrupt();
        await this.open(this.latest(), gen);
      }
    });
  }

  /** 올릴 대상(E13): 연결 없는 보이는 프로젝트 중 문서나 파츠가 있는 것(만든 순서) */
  async uploadCandidates() {
    const store = this.need();
    const out: Project[] = [];
    for (const p of this.projects) {
      if (this.links.has(p.id)) continue;
      if ((await store.getWorkspace(p.id)) || (await store.countParts(p.id)) > 0) out.push(p);
    }
    return out;
  }
  /**
   * 올리기 전 준비부터 서버 반영과 연결 목록 갱신까지 프로젝트 작업 줄에서 처리한다(E14).
   */
  upload(ids: string[], progress: (count: number) => void) {
    const cloud = this.cloud;
    return this.run(async (gen) => {
      if (!cloud || cloud !== this.cloud || cloud.sync.stopped) return;
      const store = this.need();
      let count = 0;
      try {
        return await cloud.sync.upload(ids, async (id) => {
          progress(++count);
          if (this.active?.id === id && !(await this.flush()))
            throw new StorageError('올리기 준비가 다른 작업에 밀렸어요. 다시 시도해 주세요.');
          const meta = await store.getWorkspace(id);
          if (meta && !UUID_RE.test(meta.documentId)) {
            await store.rekeyDocument(id, crypto.randomUUID());
            if (gen === this.gen && this.active?.id === id) await this.open(this.active, gen);
          }
        });
      } finally {
        const links = await store.listAllLinks();
        this.links = new Map(links.map((l) => [l.projectId, l]));
      }
    });
  }

  /**
   * 프레임 하나를 편집 상태로 만든다. 세션 메모리의 상태가 저장된 리비전과 같으면 그것(이력 포함)을 쓰고,
   * 아니면 저장본을 복원한다. 오버레이는 참조 화면을 먼저 풀어 그 위에 합성한다(참조가 바뀌었으면 재합성).
   */
  private async resolve(
    doc: Workspace,
    key: FrameKey,
    slots = this.slots,
    read = (k: FrameKey) => this.store!.getFrame(doc.projectId, doc.documentId, k)
  ): Promise<Slot> {
    const memo = slots.get(keyOf(key));
    const record = this.store ? await read(key) : null;
    if (this.store && !record) throw new StorageError('프레임을 찾을 수 없어요.');
    const meta: FrameMeta = record
      ? {
          projectId: record.projectId,
          documentId: record.documentId,
          variantId: record.variantId,
          stateId: record.stateId,
          label: record.label,
          kind: record.kind,
          baseStateId: record.baseStateId,
          actions: record.actions,
        }
      : memo!.meta;
    if (!record && !memo) throw new StorageError('프레임을 찾을 수 없어요.');
    let base: Slot['base'];
    if (meta.kind === 'overlay' && meta.baseStateId) {
      const parent = await this.resolve(
        doc,
        { variantId: meta.variantId, stateId: meta.baseStateId },
        slots,
        read
      );
      if (!parent.state.board) throw new StorageError('참조 화면이 비어 있어요.');
      base = { board: parent.state.board, nodes: parent.state.nodes };
    }
    if (memo?.state.board && (!record || memo.revision === record.revision)) {
      if (
        base &&
        (memo.base?.board !== base.board || memo.base?.nodes !== base.nodes)
      ) {
        // 참조 화면이 바뀌었다: 합성 배경만 새로 만든다. 이 캐시는 실행 취소·저장 상태를 만들지 않는다(§2.5).
        const board = await recompose(memo.state.board, base.board, base.nodes);
        const next: Slot = { ...memo, state: { ...memo.state, board }, base };
        slots.set(keyOf(key), next);
        return next;
      }
      return memo;
    }
    const r = record!;
    const restored = r.board ? await restore(r.board, r.nodes, undefined, base) : null;
    return {
      meta,
      revision: r.revision,
      state: {
        board: restored?.board,
        nodes: restored?.nodes ?? [],
        past: [],
        future: [],
        names: new Map(r.groups.map((g) => [g.id, g.name])),
      },
      base,
    };
  }

  /** 편집기에 프레임을 연다. 저장 기준선·상태를 함께 바꾼다. */
  private show(slot: Slot | null) {
    this.token++;
    this.frame = slot;
    if (slot) this.slots.set(keyOf(slot.meta), slot);
    if (slot?.state.board) this.editor.resume(slot.state);
    else this.editor.clear();
    clearTimeout(this.timer);
    this.timer = undefined;
    this.saved = { board: this.editor.board, nodes: this.editor.nodes };
    this.status = this.store ? 'saved' : 'off';
  }

  /** 프로젝트의 마지막 작업 공간을 편집기에 연다. 세대가 바뀌었으면 아무것도 바꾸지 않는다. */
  private async open(project: Project, gen: number) {
    const store = this.need();
    const [doc, parts] = await Promise.all([
      store.getWorkspace(project.id),
      store.listParts(project.id),
    ]);
    let slot: Slot | null = null,
      failure: unknown = null;
    const slots = new Map<string, Slot>();
    if (doc) {
      try {
        slot = await this.resolve(doc, doc.activeFrame, slots);
      } catch (err) {
        failure = err;
      }
    }
    if (gen !== this.gen || this.disposed) return;
    this.active = project;
    this.parts = parts;
    this.doc = doc;
    this.slots = slots;
    remember(project.id);
    this.show(slot);
    if (failure)
      // 깨진 저장본을 빈 캔버스로 덮어쓰지 않도록 프레임을 열지 않는다(저장 대상 없음, §2.6).
      this.onError(RESTORE_FAILED + ': ' + message(failure));
    this.notify();
  }

  /** 편집기 내용이 바뀌었다는 신호. 디바운스 뒤 저장한다. */
  changed() {
    if (!this.active || !this.store || !this.frame) return;
    // 충돌은 새로고침 전까지 유지한다: 재시도로 상대 탭의 저장을 덮어쓰지 않는다(R7).
    if (this.status === 'conflict') return;
    clearTimeout(this.timer);
    if (this.editor.board === this.saved.board && this.editor.nodes === this.saved.nodes) {
      this.timer = undefined;
      if (this.status === 'pending') this.status = 'saved';
    } else {
      this.status = 'pending';
      this.timer = setTimeout(() => void this.flush(), this.delay);
    }
    this.notify();
  }

  /**
   * 대기 중인 변경을 바로 쓴다. 앞서 시작된 쓰기가 끝난 뒤 그때의 최신 편집분을 쓴다(같은 프레임의 쓰기 직렬화).
   * 저장 실패·충돌이면 `false`.
   */
  flush(): Promise<boolean> {
    clearTimeout(this.timer);
    this.timer = undefined;
    const job = this.chain.then(() => this.write());
    this.chain = job.catch(() => false);
    return job;
  }

  /** `다시 시도`: 최신 스냅샷부터 다시 쓴다. 충돌 상태에서는 쓰지 않는다. 성공해도 다른 프레임으로 옮기지 않는다. */
  retry() {
    if (this.status === 'conflict') return Promise.resolve(false);
    return this.flush();
  }

  private async write(): Promise<boolean> {
    const project = this.active,
      store = this.store,
      slot = this.frame;
    if (!project || !store || !slot) return true;
    const { board, nodes } = this.editor;
    if (board === this.saved.board && nodes === this.saved.nodes) return true;
    if (this.status === 'conflict') return false;
    let record: FrameRecord;
    try {
      record = {
        ...slot.meta,
        board: board ? serializeBoard(board) : null,
        nodes: board ? nodes.map(serializeLeaf) : [],
        groups: board ? this.editor.groupList() : [],
        revision: slot.revision,
        updatedAt: Date.now(),
      };
    } catch (err) {
      this.status = 'error';
      this.onError(message(err));
      this.notify();
      return false;
    }
    const token = this.token;
    this.status = 'saving';
    this.notify();
    try {
      const revision = await store.putFrame(record, slot.revision);
      // 로컬 커밋이 끝났으니 반영 줄에 알린다(프레임이 바뀌었어도 커밋된 내용은 올려야 한다, E1).
      this.cloud?.sync.saved(project.id);
      if (token !== this.token) return true;
      slot.revision = revision;
      this.saved = { board, nodes };
      const p = this.projects.find((x) => x.id === project.id);
      if (p) p.updatedAt = record.updatedAt;
      this.status =
        this.editor.board === board && this.editor.nodes === nodes ? 'saved' : 'pending';
      return true;
    } catch (err) {
      if (token !== this.token) return false;
      if (err instanceof StorageError && err.conflict) {
        this.status = 'conflict';
        clearTimeout(this.timer);
        this.timer = undefined;
        this.onError(CONFLICT_MESSAGE);
      } else {
        this.status = 'error';
        this.onError(message(err));
      }
      return false;
    } finally {
      this.savesSettled++;
      if (!this.disposed) this.notify();
    }
  }

  /**
   * 후보·상태를 바꾼다(F4-2 §2.2·§2.3). 잠금 → 지금 프레임 flush → 타깃(필요하면 base) 복원 → 함께 반영.
   * 저장·복원에 실패하면 지금 프레임·이력·수정분을 그대로 두고 `false`. 같은 항목 재선택은 무동작(`true`).
   */
  switchFrame(
    variantId: FrameKey['variantId'],
    stateId: string,
    /** false면 활성 키를 저장하지 않는다(미리보기 이동은 메모리만, F4-3 R11) */
    persist = true
  ): Promise<boolean> {
    const doc = this.doc,
      current = this.frameKey,
      target: FrameKey = { variantId, stateId };
    if (!doc || doc.kind !== 'spec' || this.switching || this.busy) return Promise.resolve(false);
    if (!doc.variants.some((v) => v.id === variantId && v.stateIds.includes(stateId)))
      return Promise.resolve(false);
    if (this.frame && current && same(current, target)) return Promise.resolve(true);
    const token = this.token;
    this.switching = { phase: 'saving', target };
    this.editor.setLocked(true);
    this.notify();
    const job = this.queue.then(async () => {
      try {
        // 이전 문서·다른 프로젝트에 묶인 요청이면 지금 상태를 유지한다.
        if (this.disposed || this.doc !== doc || token !== this.token) return false;
        if (!(await this.flush())) return false;
        if (this.doc !== doc || token !== this.token) return false;
        this.switching = { phase: 'loading', target };
        this.notify();
        if (this.frame)
          this.slots.set(keyOf(this.frame.meta), {
            ...this.frame,
            state: this.editor.snapshot(),
          });
        let slot: Slot;
        try {
          slot = await this.resolve(doc, target);
        } catch (err) {
          if (this.doc === doc && token === this.token && !this.disposed)
            this.onError(RESTORE_FAILED + ': ' + message(err));
          return false;
        }
        if (this.disposed || this.doc !== doc || token !== this.token) return false;
        // 활성 키가 커밋되기 전에는 캔버스·이력·선택을 바꾸지 않는다.
        if (persist && this.store) {
          try {
            await this.store.putActiveFrame(doc.projectId, doc.documentId, target);
          } catch (err) {
            if (!this.disposed && this.doc === doc && token === this.token)
              this.onError(message(err));
            return false;
          }
        }
        if (this.disposed || this.doc !== doc || token !== this.token) return false;
        this.editor.setLocked(false);
        this.show(slot);
        this.doc = { ...doc, activeFrame: target };
        return true;
      } finally {
        this.switching = null;
        this.editor.setLocked(false);
        if (!this.disposed) this.notify();
      }
    });
    this.queue = job.catch(() => undefined);
    return job;
  }

  /** 미리보기 → 편집 복귀 때 지금 활성 키를 한 번 기록한다(F4-3 R11). 리비전·updatedAt 불변. */
  async persistActive(): Promise<boolean> {
    const doc = this.doc,
      key = this.frameKey;
    if (!doc || doc.kind !== 'spec' || !this.frame || !key || this.busy || this.switching)
      return false;
    return (await this.run(async (gen) => {
      await this.store?.putActiveFrame(doc.projectId, doc.documentId, key);
      return !this.disposed && gen === this.gen;
    })) === true;
  }

  /**
   * 비교 모달용 읽기(F4-3 §2). 지금 후보(`skip`)를 뺀, `stateId`를 가진 후보마다 카드 로더를 돌려준다.
   * 해당 후보의 프레임을 한 읽기 트랜잭션에서 모두 읽고, 세션 메모리 사본으로 복원·합성한다(저장소·메모리 쓰기 없음).
   * 로더 실패는 그 카드만의 실패다.
   */
  async compareSources(stateId: string, skip: FrameKey['variantId']) {
    const doc = this.doc;
    if (!doc || doc.kind !== 'spec') return [];
    const targets = doc.variants.filter((v) => v.id !== skip && v.stateIds.includes(stateId));
    const keys = targets.flatMap((v) =>
      v.stateIds.map((id): FrameKey => ({ variantId: v.id, stateId: id }))
    );
    const records = this.store
      ? await this.store.getFrames(doc.projectId, doc.documentId, keys)
      : [];
    const byKey = new Map(records.map((r) => [keyOf(r), r]));
    const slots = new Map(this.slots);
    const read = async (k: FrameKey) => byKey.get(keyOf(k)) ?? null;
    return targets.map((v) => ({
      variantId: v.id,
      load: async () => {
        const slot = await this.resolve(doc, { variantId: v.id, stateId }, slots, read);
        if (!slot.state.board) throw new StorageError('비어 있는 프레임이에요.');
        return { board: slot.state.board, nodes: slot.state.nodes };
      },
    }));
  }

  /**
   * 문서를 통째로 바꾼다(가져오기, F4-2 §1.3·§1.4). 대기 중인 자동 저장은 보류하고 시작된 쓰기는 끝까지 기다린다.
   * 커밋되면 보류분·옛 이력을 버리고 새 문서를 연다. 실패·취소면 보류분을 다시 예약하고 `false`.
   */
  replaceDocument(document: ImportedDocument, signal: AbortSignal): Promise<boolean> {
    return this.run(() => this.replace(document, signal)).then((ok) => ok ?? false);
  }

  private async replace(document: ImportedDocument, signal: AbortSignal) {
    const project = this.active,
      store = this.store;
    if (store && !project) return false;
    const projectId = project?.id ?? '';
    clearTimeout(this.timer);
    this.timer = undefined;
    this.editor.setLocked(true);
    let committed = false;
    try {
      await this.chain;
      signal.throwIfAborted();
      const documentId = crypto.randomUUID(),
        now = Date.now();
      const items =
        document.kind === 'single'
          ? [
              {
                variantId: 'single' as const,
                stateId: 'default',
                label: '',
                kind: 'screen' as const,
                baseStateId: null,
                actions: [],
                board: document.board,
              },
            ]
          : document.variants.flatMap((v) =>
              v.frames.map((f) => ({ ...f, variantId: v.id, board: f.board }))
            );
      const slots = new Map<string, Slot>();
      const frames: FrameRecord[] = items.map((f) => {
        const meta: FrameMeta = {
          projectId,
          documentId,
          variantId: f.variantId,
          stateId: f.stateId,
          label: f.label,
          kind: f.kind,
          baseStateId: f.baseStateId,
          actions: f.actions,
        };
        slots.set(keyOf(meta), { meta, state: fresh(f.board), revision: 0 });
        return {
          ...meta,
          board: serializeBoard(f.board),
          nodes: f.board.original.map(serializeLeaf),
          groups: [],
          revision: 0,
          updatedAt: now,
        };
      });
      // 오버레이의 합성 기준(가져온 base 원본) — 이후 base가 수정되면 재진입 때 다시 합성한다.
      for (const slot of slots.values())
        if (slot.meta.kind === 'overlay' && slot.meta.baseStateId) {
          const base = slots.get(slot.meta.variantId + '/' + slot.meta.baseStateId)!;
          slot.base = { board: base.state.board!, nodes: base.state.nodes };
        }
      const pick =
        document.kind === 'single'
          ? null
          : (document.variants.find((v) => v.recommended) ?? document.variants[0]);
      const activeFrame: FrameKey = pick
        ? { variantId: pick.id, stateId: 'default' }
        : { variantId: 'single', stateId: 'default' };
      const meta: Workspace = {
        projectId,
        documentId,
        kind: document.kind,
        specVersion: document.kind === 'spec' ? 1 : null,
        variants:
          document.kind === 'spec'
            ? document.variants.map((v) => ({
                id: v.id,
                label: v.label,
                recommended: v.recommended,
                stateIds: v.frames.map((f) => f.stateId),
                stateLabels: v.frames.map((f) => f.label),
              }))
            : [],
        activeFrame,
        updatedAt: now,
      };
      if (store) await store.replaceDocument(meta, frames, this.doc?.documentId ?? null, signal);
      committed = true;
      if (project) this.cloud?.sync.saved(project.id);
      if (this.disposed || (project && this.active?.id !== project.id)) return true;
      if (project) {
        const p = this.projects.find((x) => x.id === project.id);
        if (p) p.updatedAt = now;
      }
      this.doc = meta;
      this.slots = slots;
      this.editor.setLocked(false);
      this.show(slots.get(keyOf(activeFrame))!);
      return true;
    } catch (err) {
      if (!signal.aborted) this.onError(message(err));
      return false;
    } finally {
      this.editor.setLocked(false);
      // 실패·취소: 보류했던 수정분을 다시 예약한다(R8).
      if (!committed) this.changed();
      if (!this.disposed) this.notify();
    }
  }

  dispose() {
    void this.flush();
    this.cloud?.sync.dispose();
    this.disposed = true;
    this.gen++;
    clearTimeout(this.timer);
    void this.queue.then(() => this.store?.close());
  }
}
