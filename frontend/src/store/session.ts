import { importedGroups } from '../model';
// 프로젝트 생성·전환·삭제, 자동 저장(W-01), 문서 교체와 프레임 전환(F4-2)을 맡는다.
// - 프로젝트 작업은 줄을 세워 하나씩 돌리고, 세대 번호로 밀려난 작업의 늦은 결과를 버린다.
// - 자동 저장은 편집 뒤 500ms 디바운스, 전환·페이지 숨김·떠나기 직전에는 즉시 flush.
// - 프레임 쓰기는 한 줄(`chain`)로 직렬화한다: 다음 쓰기는 앞 쓰기가 커밋한 리비전을 기대값으로 쓴다.
// - `token`은 편집기에 열린 프레임이 바뀔 때마다 는다(A→B→A 구별). 늦은 저장 결과는 같은 token일 때만 반영한다.
// - 클라우드(F5-3): 로그인 중에는 로컬 프로젝트 + 이 사용자의 클라우드 프로젝트만 보인다(E2). 로컬 저장이 끝난 뒤
//   반영 줄에 신호만 준다(E1). 클라우드 프로젝트의 생성·이름·삭제는 서버 먼저(E16), 로그인 전환은 프로젝트 작업 줄로(E18).
// - 버전 이력(F6-2 §5.1): 미리보기는 지금 편집 상태를 보관하고 이력 본문을 읽기 전용으로 띄운다(그동안 저장·서버 반영 0).
//   프레임·프로젝트를 바꾸기 전에는 늘 보관한 상태로 되돌린다. 복원은 R19 뒤 기존 갱신 경로(R6·R8)로 받는다.
import type { Editor, EditorState } from '../canvas/editor';
import type { Board, Leaf } from '../model';
import type { ImportedDocument } from '../import/spec';
import {
  CONFLICT_MESSAGE,
  Store,
  StorageError,
  frameDirty,
  frameKeyString,
  documentRecord,
  type DocumentSummary,
  type DocumentRecord,
  type FrameKey,
  type FrameRecord,
  type Part,
  type Project,
  type Link,
  type Workspace,
} from './db';
import { recompose, restore, serializeBoard, serializeLeaf } from './serialize';
import { renderStatic } from '../export/download';
import { CloudError, type CloudApi, type HistoryList, type ProjectDto } from '../cloud/api';
import { readAsset } from '../cloud/assets';
import { fromServerContent, type AssetReader } from '../cloud/content';
import type { CloudUser } from '../cloud/auth';
import { CloudSync, describe, transient, type CollaborationFile, type ConflictTarget, type PartRow } from '../cloud/sync';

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
export type FrameMeta = Omit<FrameRecord, 'board' | 'nodes' | 'groups' | 'annotations' | 'revision' | 'updatedAt'>;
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

/** 상단 프로젝트 목록 항목(F5-4 §9): 로컬·연결·원격 전용 */
export type Listing = { id: string; name: string; kind: 'device' | 'cloud' | 'remote' | 'blocked' };
export const OPEN_FAILED = '프로젝트를 열지 못했어요';
export const GONE_TEXT = '클라우드에서 프로젝트를 열 수 없어요';
export const KEPT_TEXT = '작업을 이 기기 프로젝트로 남겼어요';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 세션에 연결할 로그인 정보. 반영 줄(`CloudSync`)은 세션이 저장소와 함께 만든다. */
export type CloudLogin = { user: CloudUser; api: CloudApi };
export type CloudBinding = CloudLogin & { sync: CloudSync };
/** ID 지정 프로젝트 명령(F6-1 §4.1)의 결과. 취소·숨김 대상은 `error: ''`(따로 알릴 것 없음). */
export type Outcome = { ok: true } | { ok: false; error: string };
/** 이력 대상(F6-2): 활성 클라우드 프레임과 이 기기가 아는 서버 revision. `dirty`면 서버에 아직 안 올라간 로컬 변경이 있다 */
export type HistoryTarget = { projectId: string; documentId: string; key: FrameKey; serverRevision: number; dirty: boolean };
export const sameHistoryTarget = (a: HistoryTarget | null, b: HistoryTarget | null) =>
  !!a && !!b && a.projectId === b.projectId && a.documentId === b.documentId && same(a.key, b.key);
const fail = (error: string): Outcome => ({ ok: false, error });
/** Home 썸네일 최대 크기(F6-1 §4.2)와 저장 뒤 렌더까지의 디바운스 */
const THUMB_W = 480,
  THUMB_H = 720,
  THUMB_DELAY = 800;
/** 계약된 404(`NOT_FOUND` 봉투)만 "서버에 없음"으로 본다. 규격 밖 HTML 404·프록시 오류는 아니다. */
function notFound(err: unknown) {
  const e = err as { name?: string; status?: number; code?: string } | null;
  return e?.name === 'CloudError' && e.status === 404 && e.code === 'NOT_FOUND';
}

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
  return { board, nodes: board.original, annotations: [], past: [], future: [], names: new Map() };
}

export class ProjectSession {
  projects: Project[] = [];
  active: Project | null = null;
  /** 지금 프로젝트의 완전한 파츠(최근 것부터, 삭제 대기 제외). 프로젝트를 열 때 작업 공간과 함께 바꾼다. */
  parts: Part[] = [];
  /** 파츠 탭 표시 행: 완전한 로컬 + 아직 받지 않은 원격 요약(F5-4 §8) */
  partRows: PartRow[] = [];
  /** 원격 파츠 목록(R13) 갱신 상태 */
  partsState: 'loading' | 'error' | null = null;
  /** 원격 썸네일(파츠 id → dataURL) */
  thumbs = new Map<string, string>();
  /** 원격 프로젝트를 여는 중(§9 `프로젝트를 불러오는 중…`) */
  opening: string | null = null;
  /** 마지막으로 열지 못한 원격 프로젝트 id([다시 시도]) */
  openFailed: string | null = null;
  openError = '';
  /** 서버 프로젝트 사라짐 안내(§9, role=status) */
  notice = '';
  /** 지금 문서 메타(F4-2). 문서가 없는 프로젝트면 null */
  doc: Workspace | null = null;
  documents: DocumentSummary[] = [];
  private documentSlots = new Map<string, Map<string, Slot>>();
  private documentJob?: AbortController;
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
  private saved: Pick<EditorState, 'board' | 'nodes' | 'annotations'> = { nodes: [], annotations: [] };
  private token = 0;
  private frame: Slot | null = null;
  private slots = new Map<string, Slot>();
  private disposed = false;
  /** 로그인 중이면 연결(F5-3). 로그아웃·비로그인이면 null */
  cloud: CloudBinding | null = null;
  // 권한 확인 중의 UI 잠금은 메모리에 두고, 철회·쓰기 보류는 계정의 Link에도 남긴다.
  private accessSuspended = new Set<string>();
  private revoked = new Set<string>();
  private accessBus: BroadcastChannel | null = null;
  private accessCheck = new Map<string, AbortController>();
  private projectLoad: AbortController | null = null;
  private remoteFile: CollaborationFile | null = null;
  private update: { pid: string; did: string; token: number; revision: number } | null = null;
  private updateJob: AbortController | null = null;
  collaborationError = '';
  collaborationLoading = false;
  revokedActive: string | null = null;

  get collaborationBlocked() {
    const id = this.active?.id;
    return !!id && (this.accessSuspended.has(id) || this.revoked.has(id) || this.linkOf(id)?.collaborationAccess === 'revoked');
  }

  get collaborationUpdate() {
    const next = this.update;
    return next && next.pid === this.active?.id && next.did === this.doc?.documentId && next.token === this.token ? next : null;
  }

  get heldDraft() {
    return this.linkOf(this.active?.id)?.collaborationAccess === 'write-held';
  }

  canWriteProject(pid: string) {
    const link = this.links.get(pid);
    return !link || (!!this.linkOf(pid) && link.role !== 'viewer' && !link.collaborationAccess && !this.accessSuspended.has(pid));
  }

  canDeleteProject(pid: string) {
    return this.canWriteProject(pid) && (!this.linkOf(pid) || this.linkOf(pid)?.role === 'owner');
  }

  showProjectThumbnail(pid: string) {
    return !this.links.has(pid) || (this.linkOf(pid)?.role === 'owner' && this.canShowSharingSummary(pid));
  }

  canShowSharingSummary(pid: string) {
    return !this.revoked.has(pid) && !this.accessSuspended.has(pid) && !this.linkOf(pid)?.collaborationAccess;
  }

  private freezeAccess(pid: string, cloud: CloudBinding) {
    if (cloud !== this.cloud) return;
    cloud.sync.pauseWrites(pid);
    if (this.accessSuspended.has(pid)) return;
    this.accessSuspended.add(pid);
    if (this.active?.id === pid) {
      this.interrupt();
      this.refreshCtl?.abort();
      this.updateJob?.abort();
      this.documentJob?.abort();
      this.partsCtl?.abort();
      this.thumbCtl.abort();
      this.thumbCtl = new AbortController();
      this.dropThumb(pid);
      this.endHistoryPreview(false);
      this.editor.setReadonly(true);
      clearTimeout(this.timer);
      this.timer = undefined;
      if (!this.remoteFile && this.unsaved && this.links.get(pid)?.role !== 'viewer') {
        void this.holdLiveDraft(pid).then((saved) => {
          if (!saved && this.active?.id === pid) return this.keepDraft(pid);
        }).catch((error) => this.onError(message(error)));
      }
    }
    this.notify();
  }

  markAccessPending(pid: string) {
    if (this.cloud && this.linkOf(pid)?.role !== 'owner' && this.linkOf(pid)) this.freezeAccess(pid, this.cloud);
  }

  /** 전송을 멈춘 뒤 캔버스와 이미 시작된 IndexedDB 커밋을 보존한다. */
  private async holdLiveDraft(pid: string) {
    if (this.active?.id !== pid || this.remoteFile) return true;
    const job = this.chain.then(() => this.active?.id !== pid || this.write(true));
    this.chain = job.catch(() => false);
    return job;
  }

  private async confirmRevoked(pid: string, cloud: CloudBinding, signal: AbortSignal) {
    if (signal.aborted || cloud !== this.cloud || this.revoked.has(pid)) return;
    if (!this.links.has(pid)) {
      cloud.sync.forget(pid);
      this.notify();
      return;
    }
    this.freezeAccess(pid, cloud);
    this.revoked.add(pid);
    this.projects = this.projects.filter((project) => project.id !== pid);
    cloud.sync.forget(pid);
    if (this.active?.id === pid && !this.parked) this.revokedActive = pid;
    this.notice = '찾을 수 없는 프로젝트예요';
    this.notify();
    try {
      const saved = await this.holdLiveDraft(pid);
      if (!saved && this.active?.id === pid) await this.keepDraft(pid);
      const stored = await cloud.sync.confirmAccess(pid, null, cloud.sync.signal);
      if (stored && cloud === this.cloud) this.links.set(pid, stored);
    } finally {
      if (cloud === this.cloud) {
        this.accessBus?.postMessage(pid);
        this.notify();
      }
    }
  }

  async checkCollaboration(pid: string, signal: AbortSignal, lock = false, readHead = true) {
    const cloud = this.cloud;
    if (!cloud || signal.aborted || this.revoked.has(pid)) return false;
    const linked = this.linkOf(pid);
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
    if (lock && linked && linked.role !== 'owner') this.freezeAccess(pid, cloud);
    try {
      if (linked?.role !== 'owner' && linked && !navigator.onLine)
        throw new CloudError(0, 'NETWORK', '프로젝트 연결이 끊겼어요', null);
      const project = await cloud.api.getProject(pid, deadline).catch(async (err) => {
        if (!signal.aborted && cloud === this.cloud) {
          if (notFound(err)) await this.confirmRevoked(pid, cloud, signal);
          else if (linked?.role !== 'owner' && linked) this.freezeAccess(pid, cloud);
        }
        throw err;
      });
      signal.throwIfAborted();
      if (cloud !== this.cloud || project.id !== pid) return false;
      if (!linked) return true;
      const changed = await this.validateMember(project, cloud, deadline);
      if (changed === null || signal.aborted || cloud !== this.cloud) return false;
      if (!readHead) return true;
      const did = this.doc?.documentId;
      const key = this.frameKey;
      if (this.parked || this.active?.id !== pid || !did || !key || !this.isPublishedDocument) return true;
      const token = this.token;
      const [head, row] = await Promise.all([
        cloud.sync.collaborationHead(pid, did, key, deadline),
        this.need().getSync({ projectId: pid, documentId: did, ...key }),
      ]);
      if (!deadline.aborted && cloud === this.cloud && this.active?.id === pid && this.doc?.documentId === did && token === this.token) {
        const current = this.remoteFile?.frames.get(frameKeyString(key))?.serverRevision ?? row?.serverRevision;
        if (head && current !== undefined && head.revision > current &&
            (!this.collaborationUpdate || this.collaborationUpdate.revision < head.revision)) {
          this.update = { pid, did, token, revision: head.revision };
          this.collaborationError = '';
          this.notify();
        }
      }
      return true;
    } catch (err) {
      if (signal.aborted || cloud !== this.cloud) return false;
      // Only the R3 check above can confirm project loss. File/asset errors stay at their own layer.
      if (linked?.role !== 'owner' && linked && !navigator.onLine) this.freezeAccess(pid, cloud);
      return false;
    }
  }

  private async validateMember(project: ProjectDto, cloud: CloudBinding, signal: AbortSignal): Promise<boolean | null> {
    const pid = project.id;
    const old = this.links.get(pid);
    if (!old || old.userId !== cloud.user.id || old.hiddenAt) return null;
    const roleChanged = old.role !== project.role || old.collaborationAccess === 'revoked';
    if (!roleChanged && !this.accessSuspended.has(pid)) return false;
    if (roleChanged && !this.revoked.has(pid)) this.freezeAccess(pid, cloud);
    if (roleChanged && this.active?.id === pid && old.role !== 'viewer' &&
        !await this.holdLiveDraft(pid)) await this.keepDraft(pid);
    signal.throwIfAborted();
    if (cloud !== this.cloud) return null;
    const link = await cloud.sync.confirmAccess(pid, project.role, signal);
    if (!link || cloud !== this.cloud || signal.aborted) return null;
    this.links.set(pid, link);
    this.revoked.delete(pid);
    const current = () => !signal.aborted && cloud === this.cloud && this.active?.id === pid;
    const readOnly = link.role === 'viewer' || !!link.collaborationAccess;
    if (current() && !this.parked && (roleChanged || old.collaborationAccess !== link.collaborationAccess ||
        this.accessSuspended.has(pid) && (readOnly ? !this.remoteFile : !!this.remoteFile))) {
      const previous = this.remoteFile;
      clearTimeout(this.timer);
      if (readOnly) {
        const did = this.doc?.documentId;
        const documents = await cloud.sync.fileList(pid, signal);
        const selected = documents.find((row) => row.documentId === did) ?? documents[0];
        const file = selected ? await cloud.sync.collaborationFile(pid, selected.documentId, signal,
          selected.documentId === did ? this.doc ?? undefined : undefined, link.role === 'viewer') : null;
        const parts = await cloud.sync.readOnlyParts(pid, signal);
        if (current()) {
          this.documents = documents;
          this.parts = [];
          this.partRows = parts;
        }
        if (!current()) return null;
        await this.displayRemote(file, signal, current);
        if (!current()) return null;
      } else if (previous) {
        await cloud.sync.adoptReadOnlyFile(pid, previous.meta.documentId, signal);
        if (!current()) return null;
        // open()이 IndexedDB에서 슬롯을 다시 읽을 때 원격 전용 슬롯을 재사용하지 않게 한다.
        await this.open(this.active!, this.gen, false);
        if (!current() || this.remoteFile) return null;
      }
    }
    this.accessSuspended.delete(pid);
    if (current()) this.editor.setReadonly(this.readOnlyProject || !!this.historyView);
    if (roleChanged || old.collaborationAccess !== link.collaborationAccess) this.accessBus?.postMessage(pid);
    if (link.role === 'editor' && !link.collaborationAccess) cloud.sync.saved(pid);
    this.notify();
    return roleChanged;
  }

  private async displayRemote(file: CollaborationFile | null, signal: AbortSignal, current: () => boolean) {
    const slots = new Map<string, Slot>();
    const slot = file && await this.resolve(file.meta, file.meta.activeFrame, slots,
      async (key) => file.frames.get(frameKeyString(key)) ?? null);
    signal.throwIfAborted();
    if (!current()) return;
    this.remoteFile = file;
    this.doc = file?.meta ?? null;
    this.slots = slots;
    this.documentSlots.clear();
    this.show(slot);
  }

  private async recheckMembership(pid: string, cloud: CloudBinding) {
    if (cloud !== this.cloud || this.accessCheck.has(pid)) return;
    const ctl = new AbortController();
    this.accessCheck.set(pid, ctl);
    const signal = AbortSignal.any([ctl.signal, cloud.sync.signal]);
    try {
      const project = await cloud.api.getProject(pid, signal).catch(async (err) => {
        if (!signal.aborted && cloud === this.cloud) {
          if (notFound(err)) await this.confirmRevoked(pid, cloud, signal);
          else if (this.linkOf(pid)?.role !== 'owner') this.freezeAccess(pid, cloud);
        }
        return null;
      });
      if (project && project.id === pid) await this.validateMember(project, cloud, signal);
    } catch (err) {
      if (!signal.aborted) this.onError(message(err));
    } finally {
      if (this.accessCheck.get(pid) === ctl) this.accessCheck.delete(pid);
    }
  }

  /** 저장 알림은 메타만 읽는다. 이 조작에서만 본문을 받아 기존의 깨끗한 프레임 반영 경계를 쓴다. */
  async applyCollaborationUpdate() {
    const next = this.collaborationUpdate;
    const cloud = this.cloud;
    const frame = this.frameKey;
    if (!next || !cloud || !frame || this.collaborationLoading || this.collaborationBlocked || this.historyView) return;
    const ctl = new AbortController();
    const signal = AbortSignal.any([ctl.signal, cloud.sync.signal]);
    this.updateJob = ctl;
    this.collaborationLoading = true;
    this.collaborationError = '';
    this.notify();
    const current = () => !signal.aborted && this.cloud === cloud && this.active?.id === next.pid &&
      this.doc?.documentId === next.did && this.token === next.token && !this.collaborationBlocked;
    try {
      const file = this.remoteFile && await cloud.sync.collaborationFile(next.pid, next.did, signal, this.doc ?? this.remoteFile.meta);
      const project = await cloud.api.getProject(next.pid, signal);
      if (!current()) return;
      if (project.role !== this.linkOf(next.pid)?.role) {
        await this.validateMember(project, cloud, signal);
        return;
      }
      if (file) {
        if ((file.frames.get(frameKeyString(frame))?.serverRevision ?? 0) < next.revision)
          throw new Error('새 내용을 불러오지 못했어요.');
        await this.serial(async () => {
          if (current()) await this.displayRemote(file, signal, current);
        });
      } else {
        await cloud.sync.refresh(next.pid, signal, async (commit) => {
          if (!current()) return false;
          const latest = await cloud.api.getProject(next.pid, signal);
          if (latest.role !== this.linkOf(next.pid)?.role) {
            if (current()) await this.validateMember(latest, cloud, signal);
            return false;
          }
          return this.serial(async () => {
            if (!current() || this.historyView || this.switching) return false;
            this.editor.setLocked(true);
            try {
              if (!await this.holdLiveDraft(next.pid)) throw new StorageError('현재 편집을 먼저 보존해야 해요.');
            if (!current()) return false;
              const changed = await commit();
              if (changed && current()) await this.open(this.active!, this.gen, false);
              return changed;
            } finally {
              this.editor.setLocked(false);
            }
          }).then((ok) => ok === true);
        }, next.did, false, frame);
      }
      if (this.update === next && (current() || this.active?.id === next.pid && this.doc?.documentId === next.did)) this.update = null;
    } catch (err) {
      if (current()) {
        this.collaborationError = '새 내용을 불러오지 못했어요.';
        void this.recheckMembership(next.pid, cloud);
      }
    } finally {
      if (this.updateJob === ctl) {
        this.updateJob = null;
        this.collaborationLoading = false;
        this.notify();
      }
    }
  }

  /** 저장소의 모든 클라우드 연결(보이는지와 무관) */
  private links = new Map<string, Link>();
  /** 시계(E2 7일 판정). E2E만 바꾼다. */
  now = () => Date.now();
  /** 저장소의 모든 프로젝트 id(숨김 포함): 원격 항목과 id가 겹치면 덮거나 연결하지 않는다(§4) */
  private allIds = new Set<string>();
  private openCtl: AbortController | null = null;
  private refreshCtl: AbortController | null = null;
  private partsCtl: AbortController | null = null;
  private thumbCtl = new AbortController();
  private editLock: { pid: string; release: () => void; done: Promise<void> } | null = null;
  /**
   * Home에 있는 동안(F6-1 §4.1): 지금 프로젝트는 저장을 마친 뒤 편집 공유 잠금을 내려놓는다(다른 탭이 정리·삭제할 수 있게).
   * 편집기로 돌아올 때 `enter`가 다시 잡는다.
   */
  private parked = false;
  /** 프로젝트별 최신 썸네일 요청 순번(늦은 그림 버리기) */
  private thumbSeq = new Map<string, number>();
  private thumbTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** 끝난 썸네일 작업 수(성공·버림·실패). E2E 대기용 */
  thumbsSettled = 0;
  /**
   * 이력 미리보기 중(F6-2 §5.1): 보던 대상·revision과 되돌아갈 편집 상태. `token`이 바뀌었으면(프레임이 바뀜) 되돌리지 않는다.
   * 이 동안 `changed`·`write`는 아무것도 쓰지 않고, 서버 반영은 미뤘다가 끝날 때 다시 확인한다.
   */
  historyView: { target: HistoryTarget; revision: number; state: EditorState; token: number } | null = null;
  private historyDeferred = false;
  private historyAssets = new Map<string, Promise<string>>();

  constructor(
    private editor: Editor,
    private notify: () => void,
    private onError: (message: string) => void,
    /** 전환 직전에 진행 중인 가져오기 등을 취소한다. */
    private interrupt: () => void,
    private deviceFilesEnabled = false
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

  get deviceFiles() {
    return !!(this.store && this.active && this.visible(this.active) &&
      (this.deviceFilesEnabled || this.linkOf(this.active.id)));
  }

  get readOnlyProject() {
    return !!this.active && !this.canWriteProject(this.active.id);
  }

  get isPublishedDocument() {
    const doc = this.doc;
    return !!(doc && (this.remoteFile || 'serverDocumentRevision' in doc ||
      this.linkOf(doc.projectId)?.serverDocumentId === doc.documentId));
  }

  fileContext() {
    return JSON.stringify([this.gen, this.cloud?.user.id, this.active?.id, this.doc?.documentId]);
  }

  async readDocuments(projectId: string) {
    const scope = this.fileContext();
    if (!this.deviceFiles || this.active?.id !== projectId) return null;
    const cloud = this.cloud;
    const local = await this.need().listDocuments(projectId);
    const online = cloud && this.linkOf(projectId) && navigator.onLine;
    const remote = online ? await cloud.sync.fileList(projectId, cloud.sync.signal) : [];
    const rows = new Map((this.readOnlyProject ? [] : local).map((f) => [f.documentId, f]));
    for (const row of remote) rows.set(row.documentId, row);
    if (this.disposed || scope !== this.fileContext()) return null;
    this.documents = [...rows.values()].sort((a, b) => b.updatedAt - a.updatedAt ||
      a.documentId.localeCompare(b.documentId));
    this.notify();
    return this.documents;
  }

  private rememberDocument() {
    if (!this.doc) return;
    if (this.frame)
      this.slots.set(keyOf(this.frame.meta), { ...this.frame, state: this.editor.snapshot() });
    this.documentSlots.set(this.doc.documentId, this.slots);
  }

  openDocument(projectId: string, documentId: string): Promise<boolean> {
    if (!this.deviceFiles || this.active?.id !== projectId || this.busy || this.switching || this.collaborationBlocked)
      return Promise.resolve(false);
    if (this.frame && this.doc?.documentId === documentId) return Promise.resolve(true);
    this.refreshCtl?.abort();
    return this.run(async (gen) => {
      const job = new AbortController();
      this.documentJob = job;
      this.editor.setLocked(true);
      try {
        const store = this.need();
        if (!(await this.flush())) return false;
        job.signal.throwIfAborted();
        const cloud = this.linkOf(projectId) ? this.cloud : null;
        const signal = cloud ? AbortSignal.any([job.signal, cloud.sync.signal]) : job.signal;
        if (cloud && this.readOnlyProject) {
          const target = await cloud.sync.collaborationFile(projectId, documentId, signal);
          const current = await cloud.api.getProject(projectId, signal);
          if (current.role !== this.linkOf(projectId)?.role || signal.aborted || gen !== this.gen) return false;
          await this.displayRemote(target, signal, () => gen === this.gen && cloud === this.cloud);
          return gen === this.gen && this.doc?.documentId === documentId;
        }
        let doc = await store.getDocument(projectId, documentId);
        if (!doc && cloud) {
          await cloud.sync.cacheFile(projectId, documentId, signal);
          doc = await store.getDocument(projectId, documentId);
        }
        if (!doc) throw new StorageError('시안 파일을 찾을 수 없어요.');
        const slots = new Map(this.documentSlots.get(documentId));
        const slot = await this.resolve(doc, doc.activeFrame, slots);
        await store.putActiveDocument(doc, signal, cloud?.user.id);
        if (this.disposed || gen !== this.gen) return false;
        this.interrupt();
        this.rememberDocument();
        this.dropThumb(projectId);
        if (this.active) this.active.thumbnailDataUrl = undefined;
        this.doc = doc;
        this.slots = slots;
        this.editor.setLocked(false);
        this.show(slot);
        if (slot.state.board)
          this.queueThumb(projectId, documentId, doc.activeFrame, slot.revision, slot.state.board, slot.state.nodes);
        return true;
      } finally {
        this.documentJob = undefined;
        this.editor.setLocked(false);
      }
    }).then((ok) => {
      if (ok && !this.readOnlyProject && this.active?.id === projectId && this.doc?.documentId === documentId)
        void this.refreshActive(projectId);
      return ok === true;
    });
  }

  /** 링크는 계정 권한과 정확한 파일을 서버에서 확인한 뒤에만 편집기로 전환한다. */
  async openCloudFile(projectId: string, documentId: string): Promise<'opened' | 'login' | 'missing' | 'failed' | 'cancelled'> {
    const cloud = this.cloud;
    if (!cloud || cloud.sync.stopped) return 'cancelled';
    this.cancelOpen();
    const ctl = new AbortController();
    this.openCtl = ctl;
    const signal = AbortSignal.any([ctl.signal, cloud.sync.signal]);
    const gen = this.gen;
    try {
      const project = await cloud.api.getProject(projectId, signal);
      if (project.id !== projectId) return 'missing';
      const local = await this.need().getLink(projectId);
      if (local && (local.userId !== cloud.user.id || local.hiddenAt)) return 'missing';
      if (!local && this.allIds.has(projectId)) return 'missing';
      if (local) {
        if (local.collaborationAccess === 'revoked') {
          const verified = await cloud.sync.confirmAccess(projectId, project.role, signal);
          if (!verified || signal.aborted || cloud !== this.cloud || this.gen !== gen) return 'cancelled';
          this.links.set(projectId, verified);
          this.revoked.delete(projectId);
        }
        await cloud.sync.cacheFile(projectId, documentId, signal, project.role);
      } else {
        await cloud.sync.install(project, signal, documentId);
      }
      if (signal.aborted || this.gen !== gen || this.cloud !== cloud) return 'cancelled';
      const outcome = await this.run(async (activeGen) => {
        if (signal.aborted || this.cloud !== cloud) return false;
        if (!(await this.flush()) || signal.aborted || activeGen !== this.gen) return false;
        const store = this.need();
        const projects = await this.reload(activeGen);
        const target = projects.find((p) => p.id === projectId);
        const doc = await store.getDocument(projectId, documentId);
        if (!target || !doc || activeGen !== this.gen) return false;
        await store.putActiveDocument(doc, signal, cloud.user.id);
        if (signal.aborted || activeGen !== this.gen) return false;
        this.interrupt();
        this.parked = false;
        await this.open(target, activeGen);
        return this.active?.id === projectId && this.doc?.documentId === documentId;
      });
      return outcome ? 'opened' : signal.aborted ? 'cancelled' : 'failed';
    } catch (err) {
      if (signal.aborted || this.cloud !== cloud || this.gen !== gen) return 'cancelled';
      if (err instanceof CloudError && err.status === 401) return 'login';
      if (err instanceof CloudError && [403, 404].includes(err.status)) return 'missing';
      return 'failed';
    } finally {
      if (this.openCtl === ctl) this.openCtl = null;
    }
  }

  private run<T>(op: (gen: number) => Promise<T>): Promise<T | undefined> {
    this.projectLoad?.abort();
    this.documentJob?.abort();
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
      if (!this.active && gen === this.gen) {
        const local = this.projects.find((p) => !this.links.has(p.id)) ??
          await this.need().createProject(DEFAULT_PROJECT, this.now());
        await this.reload(gen);
        await this.open(local, gen);
      }
      void this.refreshList();
    });
  }

  /** 드롭다운 항목: 보이는 로컬·연결 프로젝트(만든 순서) + 서버에만 있는 본인 소유 프로젝트(R1 순서) */
  get listing(): Listing[] {
    const out: Listing[] = this.projects.map((p) => ({
      id: p.id,
      name: p.name,
      kind: this.linkOf(p.id) ? 'cloud' : 'device',
    }));
    const remote = this.cloud?.sync.remote;
    if (remote)
      for (const r of remote)
        if (!this.projects.some((p) => p.id === r.id))
          {
            const cached = this.links.get(r.id);
            const sameRevoked = cached?.userId === this.cloud?.user.id && cached?.collaborationAccess === 'revoked';
            if (!this.revoked.has(r.id) || sameRevoked)
              out.push({ id: r.id, name: r.name, kind: this.allIds.has(r.id) && !sameRevoked ? 'blocked' : 'remote' });
          }
    return out;
  }
  get listState() {
    return this.cloud?.sync.listState ?? 'idle';
  }

  /** R1 다시 읽기(드롭다운 열기·재연결). 실시간 폴링은 없다. */
  async refreshList(signal?: AbortSignal) {
    const cloud = this.cloud;
    if (!cloud || cloud.sync.stopped) return false;
    const list = await cloud.sync.refreshList(signal ?? cloud.sync.signal);
    if (cloud !== this.cloud || signal?.aborted) return false;
    this.notify();
    return list !== null;
  }

  /**
   * 서버에만 있는 프로젝트를 연다(§5-2): 지금 편집을 flush하고 문서·파츠를 받아 검증한 뒤 원자적으로 설치하고 연다.
   * 받는 동안 기존 캔버스를 그대로 두고, 대상 전환·Esc로 취소한다. 실패하면 아무것도 바꾸지 않는다.
   */
  openRemote(id: string) {
    const cloud = this.cloud;
    const dto: ProjectDto | undefined = cloud?.sync.remote?.find((r) => r.id === id);
    const old = this.links.get(id);
    const rejoining = old?.userId === cloud?.user.id && old?.collaborationAccess === 'revoked';
    if (!cloud || !dto || this.allIds.has(id) && !rejoining) return Promise.resolve();
    this.openCtl?.abort();
    const ctl = new AbortController();
    this.openCtl = ctl;
    this.opening = id;
    this.openFailed = null;
    this.notify();
    // 받는 동안은 프로젝트 줄 밖에서 기다린다: 기존 캔버스·편집·드롭다운을 그대로 쓰고, 다른 대상을 고르면 취소된다.
    return (async () => {
      try {
        if (!(await this.flush())) return; // 저장이 실패하면 전환하지 않는다
        const signal = AbortSignal.any([ctl.signal, cloud.sync.signal]);
        const verified = await cloud.api.getProject(id, signal);
        if (verified.id !== id) return;
        const project = rejoining ? (await this.need().listProjects()).find((row) => row.id === id) :
          await cloud.sync.install(verified, signal);
        if (rejoining) {
          const link = await cloud.sync.confirmAccess(id, verified.role, signal);
          if (!link) return;
          this.links.set(id, link);
          this.revoked.delete(id);
        }
        if (!project) return;
        if (ctl.signal.aborted || cloud !== this.cloud) return;
        await this.run(async (gen) => {
          if (ctl.signal.aborted || cloud !== this.cloud) return;
          this.interrupt();
          // 받는 사이 이어진 편집이 있으면 전환 전에 다시 flush한다.
          if (!(await this.flush()) || gen !== this.gen) return;
          await this.reload(gen);
          await this.open(this.projects.find((p) => p.id === project.id) ?? project, gen);
        });
      } catch (err) {
        if (ctl.signal.aborted || cloud !== this.cloud || (err as Error)?.name === 'AbortError') return;
        // 실패는 드롭다운 옆에 [다시 시도]와 함께 알린다(§9). 원인은 title로.
        this.openFailed = id;
        this.openError = message(err);
      } finally {
        if (this.openCtl === ctl) {
          this.openCtl = null;
          this.opening = null;
        }
        if (!this.disposed) this.notify();
      }
    })();
  }
  /** 대기 중인 원격 열기를 취소한다(Esc·대상 전환). */
  cancelOpen() {
    if (!this.openCtl) return;
    this.openCtl.abort();
    this.openCtl = null;
    this.opening = null;
    this.notify();
  }

  /**
   * 프로젝트 작업 줄에 세대를 올리지 않고 한 칸 넣는다(백그라운드 반영·충돌 해결·정리). 사용자 작업을 밀어내지 않는다.
   */
  private serial<T>(op: () => Promise<T>): Promise<T | undefined> {
    const job = this.queue.then(async () => (this.disposed ? undefined : op()));
    this.queue = job.catch(() => undefined);
    return job;
  }

  /** 열린 클라우드 프로젝트를 서버 최신으로 맞춘다(§5). 깨끗한 프레임·문서만 바꾸고 바뀌면 화면을 다시 연다. */
  private refreshActive(pid: string, verifyAccess = false): Promise<boolean> {
    const cloud = this.cloud;
    if (!cloud || !this.linkOf(pid) || !this.canWriteProject(pid)) return Promise.resolve(false);
    this.refreshCtl?.abort();
    const ctl = new AbortController();
    this.refreshCtl = ctl;
    const documentId = this.doc?.documentId;
    const apply = (commit: () => Promise<boolean>) =>
      this.serial(async () => {
        if (ctl.signal.aborted || cloud !== this.cloud || this.active?.id !== pid || this.doc?.documentId !== documentId || this.switching || this.busy)
          return false;
        if (this.historyView) {
          // 이력 미리보기 중에는 캔버스를 바꾸지 않는다. 미리보기를 끝낼 때 다시 확인한다.
          this.historyDeferred = true;
          return false;
        }
        this.editor.setLocked(true);
        try {
          if (!(await this.flush()) || ctl.signal.aborted) return false;
          const ok = await commit();
          // 커밋을 마친 뒤 같은 프로젝트를 다시 읽으라는 요청이 와도 현재 화면에 커밋을 반영한다.
          if (ok && !cloud.sync.stopped && cloud === this.cloud && this.active?.id === pid)
            await this.open(this.active, this.gen, false);
          return ok;
        } finally {
          this.editor.setLocked(false);
        }
      }).then((ok) => ok === true);
    const refresh = async () => {
      // 창 복귀의 R3는 권한만 확인한다. 파일 head는 기존 갱신에서 한 번 읽는다.
      if (verifyAccess) {
        const allowed = await this.checkCollaboration(pid, ctl.signal, false, false);
        if (!allowed || ctl.signal.aborted || cloud !== this.cloud || this.parked ||
            this.active?.id !== pid || this.doc?.documentId !== documentId || !this.canWriteProject(pid)) return false;
      }
      const job = cloud.sync.refresh(pid, ctl.signal, apply, documentId);
      void this.refreshParts();
      await job;
      return !ctl.signal.aborted && cloud === this.cloud && !cloud.sync.stopped &&
        this.active?.id === pid && this.doc?.documentId === documentId;
    };
    return refresh().catch((err) => {
      if (!ctl.signal.aborted && cloud === this.cloud && (err as Error)?.name !== 'AbortError') this.onError(message(err));
      return false;
    });
  }

  /** 파츠 탭 재진입·재연결·재시도에서 활성 프로젝트의 목록(R13)만 갱신한다. */
  async refreshParts() {
    if (this.collaborationBlocked) return;
    const cloud = this.cloud;
    const pid = this.active?.id;
    if (!pid || !cloud || cloud.sync.stopped || !this.linkOf(pid)) return;
    this.partsCtl?.abort();
    const ctl = new AbortController();
    this.partsCtl = ctl;
    const signal = AbortSignal.any([ctl.signal, cloud.sync.signal]);
    this.partsState = 'loading';
    this.notify();
    try {
      if (this.readOnlyProject) {
        const rows = await cloud.sync.readOnlyParts(pid, signal);
        if (!signal.aborted && this.active?.id === pid && cloud === this.cloud && !this.collaborationBlocked) this.partRows = rows;
      } else {
        await cloud.sync.refreshParts(pid, signal);
        if (!signal.aborted) await this.reloadParts(pid, signal);
      }
      if (!signal.aborted) this.partsState = null;
    } catch (err) {
      if (!signal.aborted) {
        this.partsState = 'error';
        if (!transient(err)) console.warn('클라우드 파츠 목록 갱신 실패', err);
      }
    } finally {
      if (!signal.aborted) this.notify();
    }
  }

  /** 지금 프로젝트의 파츠 행을 다시 만든다. 다른 프로젝트로 바뀌었으면 무시한다. */
  private async reloadParts(pid: string, signal?: AbortSignal) {
    const store = this.store;
    if (!store) return;
    const cloud = this.cloud;
    const [parts, rows] = await Promise.all([
      store.listParts(pid),
      cloud && this.linkOf(pid) ? cloud.sync.partRows(pid) : Promise.resolve(null),
    ]);
    if (signal?.aborted || this.active?.id !== pid || cloud !== this.cloud) return;
    const shown = rows ? new Set(rows.filter((r) => r.cached).map((r) => r.id)) : null;
    this.parts = shown ? parts.filter((p) => shown.has(p.id)) : parts;
    this.partRows = rows ?? this.parts.map(rowOf);
    this.notify();
  }
  /** 원격 요약 행의 썸네일을 한 번 읽는다(R12). 프로젝트를 바꾸면 취소된다. */
  loadThumb(id: string) {
    if (this.collaborationBlocked) return;
    const cloud = this.cloud,
      pid = this.active?.id;
    if (!cloud || !pid || this.thumbs.has(id)) return;
    const signal = this.thumbCtl.signal;
    this.thumbs.set(id, '');
    cloud.sync
      .thumbnail(pid, id, signal)
      .then((url) => {
        if (!signal.aborted && this.active?.id === pid) {
          this.thumbs.set(id, url);
          this.notify();
        }
      })
      .catch((err) => {
        if (signal.aborted) return;
        // 계약된 404(DEF-027)는 같은 썸네일을 다시 묻지 않고(빈 자리 유지) R13으로 목록만 고친다. R3는 반영 줄이 건다.
        if (notFound(err)) void this.refreshParts();
        else this.thumbs.delete(id);
      });
  }
  /**
   * 놓을 파츠의 완전한 레코드(§8). 기기에 있으면 그것, 원격 요약만 있으면 R14·R12로 받는다. 오프라인이면 실패.
   */
  async partFor(id: string, signal: AbortSignal): Promise<Part | null> {
    const local = this.parts.find((p) => p.id === id);
    if (local) return local;
    const cloud = this.cloud,
      pid = this.active?.id;
    if (!cloud || !pid || !this.partRows.some((r) => r.id === id)) return null;
    const part = await cloud.sync.loadPart(pid, id, signal).catch((err) => {
      // R14·R12 404(DEF-027): R13으로 목록을 고쳐 서버에서 사라진 파츠만 뺀다(R3는 반영 줄이 건다).
      if (notFound(err) && !signal.aborted && this.active?.id === pid && cloud === this.cloud) void this.refreshParts();
      throw err;
    });
    if (this.active?.id === pid && cloud === this.cloud) void this.reloadParts(pid);
    return part;
  }

  /** 지금 클라우드 충돌 대상(충돌 창). 없으면 null */
  async conflictTarget(): Promise<ConflictTarget | null> {
    const cloud = this.cloud,
      pid = this.active?.id;
    if (!cloud || !pid || !this.linkOf(pid)) return null;
    return cloud.sync.conflict(pid, this.frameKey, this.doc?.documentId);
  }
  /**
   * 충돌 해결(§6). 편집을 잠그고 flush한 뒤 반영 줄에 맡긴다. 끝나면 목록(복구 사본)과 화면을 다시 연다.
   * 실패는 던진다(창에 남긴다). 다시 409면 'conflict'.
   */
  resolveConflict(target: ConflictTarget, choice: 'latest' | 'overwrite', signal: AbortSignal) {
    const cloud = this.cloud;
    if (!cloud || this.collaborationBlocked || this.linkOf(target.projectId)?.role === 'viewer' ||
        this.active?.id !== target.projectId || (this.doc?.documentId ?? '') !== target.documentId) return Promise.reject(new Error('다른 프로젝트로 바뀌었어요.'));
    let failure: unknown = null;
    const job = this.serial(async () => {
      if (cloud !== this.cloud || (this.doc?.documentId ?? '') !== target.documentId) return undefined;
      this.editor.setLocked(true);
      try {
        if (!(await this.flush())) throw new StorageError('이 기기에 먼저 저장하지 못했어요. 다시 시도해 주세요.');
        if (this.heldDraft) {
          if (choice !== 'latest') throw new Error('보류한 변경을 먼저 확인해 주세요.');
          const link = await cloud.sync.recoverHeld(target.projectId, target.documentId, signal);
          if (cloud === this.cloud && !signal.aborted) {
            this.links.set(link.projectId, link);
            this.remoteFile = null;
            await this.reload(this.gen);
            if (this.active?.id === link.projectId) await this.open(this.active, this.gen, false);
          }
          return 'ok';
        }
        const out = await cloud.sync.resolveConflict(target, choice, cloud.sync.writeSignal(target.projectId, signal));
        if (cloud !== this.cloud) return out;
        await this.reload(this.gen);
        if (this.active?.id === target.projectId) await this.open(this.active, this.gen, false);
        return out;
      } catch (err) {
        failure = err;
        return undefined;
      } finally {
        this.editor.setLocked(false);
        this.notify();
      }
    });
    return job.then((out) => {
      if (failure) throw failure;
      return out;
    });
  }

  // ── 버전 이력(F6-2 §5.1) ──

  /** 지금 클라우드 프레임의 이력 대상. 클라우드 연결이 없거나 프레임이 없으면 null */
  async historyTarget(): Promise<HistoryTarget | null> {
    const cloud = this.cloud,
      store = this.store,
      pid = this.active?.id,
      key = this.frameKey,
      did = this.frame?.meta.documentId;
    if (!cloud || !store || !pid || !key || !did || !this.linkOf(pid) || this.collaborationBlocked) return null;
    const remote = this.remoteFile?.frames.get(frameKeyString(key));
    if (remote) return { projectId: pid, documentId: did, key, serverRevision: remote.serverRevision, dirty: false };
    const target = await store.atomic(pid, (s) => {
      const link = s.link;
      if (!link || link.userId !== cloud.user.id || link.hiddenAt) return null;
      if (s.meta?.documentId !== did) return null;
      const fr = s.frames.find((x) => x.documentId === did && same(x, key));
      const sr = s.sync.find((x) => x.documentId === did && same(x, key));
      if (!fr || !sr) return null;
      return {
        projectId: pid,
        documentId: did,
        key,
        serverRevision: sr.serverRevision,
        dirty: frameDirty(fr, sr) || link.pendingDocument?.documentId === did,
      };
    });
    if (!target || cloud !== this.cloud || this.active?.id !== pid || this.doc?.documentId !== did || !this.frameKey || !same(this.frameKey, key)) return null;
    return { ...target, dirty: target.dirty || this.unsaved };
  }

  private lastReturn = -Infinity;
  /**
   * F6-3 E5: 창이 다시 보일 때 활성 클라우드 프로젝트의 소유자는 최소 5초 간격으로 자동 갱신한다.
   * AI가 쓴 새 revision은 기존 갱신 경로(R6/R8)로 받고, 로컬 편집과 겹치면 기존 충돌 처리(그 프레임만 막음)를 따른다.
   */
  refreshOnReturn(now = Date.now()): Promise<boolean> {
    const pid = this.active?.id;
    const cloud = this.cloud;
    if (!pid || this.parked || !cloud || cloud.sync.stopped || this.linkOf(pid)?.role !== 'owner') return Promise.resolve(false);
    if (now - this.lastReturn < 5000) return Promise.resolve(false);
    this.lastReturn = now;
    return this.refreshActive(pid, true);
  }

  /** 활성 클라우드 프로젝트를 서버 최신으로 맞춘다(이력 409 뒤 `최신 상태 불러오기`) */
  refreshHistoryTarget(): Promise<boolean> {
    const pid = this.active?.id;
    return pid && this.linkOf(pid) ? this.refreshActive(pid) : Promise.resolve(false);
  }

  /** R17 */
  loadHistory(target: HistoryTarget, signal: AbortSignal): Promise<HistoryList> {
    const cloud = this.cloud;
    if (!cloud) return Promise.reject(new Error('로그인이 필요해요.'));
    return cloud.api.listHistory(target.projectId, target.documentId, target.key, signal);
  }

  /** 이력 본문의 자산(R12) 읽기. 같은 프로젝트 안에서 한 번만 받는다 */
  private historyReader(pid: string, api: CloudApi): AssetReader {
    return (ref, signal) => {
      const hex = ref.slice('sha256:'.length);
      const key = pid + ':' + hex;
      let job = this.historyAssets.get(key);
      if (!job) {
        job = api.getAsset(pid, hex, signal).then((blob) => readAsset(blob, hex));
        this.historyAssets.set(key, job);
        job.catch(() => this.historyAssets.get(key) === job && this.historyAssets.delete(key));
      }
      return job;
    };
  }

  /**
   * 이력 한 revision을 읽기 전용으로 띄운다(R18). 처음 볼 때 지금 편집을 flush하고 편집 상태를 보관한다.
   * 대상이 바뀌었거나 취소됐으면 아무것도 바꾸지 않고 false.
   */
  async previewHistory(target: HistoryTarget, revision: number, signal: AbortSignal): Promise<boolean> {
    const cloud = this.cloud;
    if (!cloud) return false;
    if (!this.historyView && !(await this.flush())) return false;
    signal.throwIfAborted();
    const f = await cloud.api.getHistory(target.projectId, target.documentId, target.key, revision, signal);
    const content = await fromServerContent(f.content, this.historyReader(target.projectId, cloud.api), signal);
    // 오버레이 프레임은 지금 참조 화면 위에 합성한다.
    const base = this.frame?.base;
    const restored = content.board ? await restore(content.board, content.nodes, signal, base) : null;
    signal.throwIfAborted();
    const now = await this.historyTarget();
    signal.throwIfAborted();
    if (cloud !== this.cloud || !sameHistoryTarget(now, target)) return false;
    if (!this.historyView) {
      // 텍스트박스 편집 중이면 먼저 커밋(exitEditing)되게 readonly 전환 후 저장·보관한다.
      this.editor.setReadonly(true);
      // 보관하기 직전에 저장 기준선과 같아야 한다(받는 사이 편집이 이어졌으면 다시 저장한다).
      if (!this.settled) {
        if (!(await this.flush())) {
          this.editor.setReadonly(false);
          return false;
        }
        if (signal.aborted) {
          this.editor.setReadonly(false);
          signal.throwIfAborted();
        }
        if (!this.settled) {
          this.editor.setReadonly(false);
          return false;
        }
      }
      this.historyView = { target, revision, state: this.editor.snapshot(), token: this.token };
    } else {
      this.historyView = { ...this.historyView, revision };
      this.editor.setReadonly(true);
    }
    if (restored) this.editor.load(restored.board, restored.nodes, content.groups, content.annotations);
    else this.editor.clear();
    this.notify();
    return true;
  }

  /**
   * 미리보기를 끝내고 보관한 편집 상태로 돌아간다. 미리보기 동안 미룬 서버 반영이 있으면 `recheck`일 때 다시 확인한다
   * (`open`은 곧 서버 최신을 다시 확인하므로 false).
   */
  endHistoryPreview(recheck = true) {
    const view = this.historyView;
    if (!view) return;
    this.historyView = null;
    this.editor.setReadonly(false);
    if (view.token === this.token) {
      if (view.state.board) this.editor.resume(view.state);
      else this.editor.clear();
      // 되돌린 상태는 저장 기준선과 같다(보기 전에 flush했다).
      this.mark();
    }
    this.notify();
    if (this.historyDeferred) {
      this.historyDeferred = false;
      const pid = this.active?.id;
      if (recheck && pid && this.linkOf(pid)) void this.refreshActive(pid);
    }
  }

  /**
   * 이력 revision으로 복원한다(R19). 미리보기를 거두고 flush한 뒤 로컬 미반영 변경이 없을 때만 보낸다.
   * `req.base`가 있으면 그 base로 다시 보낸다(응답 유실 뒤 같은 saveId 재생). 없으면 이 기기가 아는 서버 revision을 쓰고
   * 보내기 직전에 `req.base`에 적는다. 성공하면 기존 갱신 경로로 새 revision을 받는다.
   * 'dirty' = 서버에 아직 안 올라간 로컬 변경이 있어 보내지 않았다.
   */
  async restoreHistory(
    target: HistoryTarget,
    revision: number,
    req: { saveId: string; base: number | null },
    signal: AbortSignal
  ): Promise<{ ok: true; revision: number } | { ok: false; reason: 'dirty' }> {
    const cloud = this.cloud;
    if (!cloud) throw new Error('로그인이 필요해요.');
    if (this.readOnlyProject) throw new CloudError(403, 'READ_ONLY', '보기 권한이에요.', null);
    this.endHistoryPreview();
    const writeSignal = cloud.sync.writeSignal(target.projectId, signal);
    if (!(await this.flush())) throw new StorageError('이 기기에 먼저 저장하지 못했어요. 다시 시도해 주세요.');
    const now = await this.historyTarget();
    if (!now || !sameHistoryTarget(now, target)) throw new Error('다른 프레임으로 바뀌었어요.');
    if (now.dirty) return { ok: false, reason: 'dirty' };
    if (req.base === null) req.base = now.serverRevision;
    this.editor.setLocked(true);
    try {
      const res = await cloud.api.restoreHistory(
        target.projectId,
        target.documentId,
        target.key,
        revision,
        { baseRevision: req.base, saveId: req.saveId },
        writeSignal
      );
      if (cloud === this.cloud && this.active?.id === target.projectId && this.doc?.documentId === target.documentId) {
        await this.refreshActive(target.projectId);
        if (cloud === this.cloud && this.active?.id === target.projectId && this.doc?.documentId === target.documentId) {
          const after = await this.historyTarget();
          if (!after || !sameHistoryTarget(after, target) || after.serverRevision < res.revision) {
            throw new CloudError(0, 'NETWORK', '복원된 버전을 불러오지 못했어요. 다시 시도해 주세요.', null);
          }
        }
      }
      return { ok: true, revision: res.revision };
    } finally {
      this.editor.setLocked(false);
      this.notify();
    }
  }

  /**
   * 서버에서 사라진 프로젝트(R3 404, §7). 활성이면 flush가 먼저 성공해야 하고, 편집 공유 잠금을 내려놓은 뒤
   * 같은 키의 배타 잠금을 즉시 얻을 때만 정리한다(다른 탭이 편집 중이거나 잠금 미지원이면 보존하고 다음에 다시 확인).
   */
  private gone(pid: string, cloud: CloudBinding) {
    return this.serial(async () => {
      if (cloud !== this.cloud) return;
      const active = this.active?.id === pid;
      if (active && !(await this.flush())) return;
      if (active) await this.releaseEdit();
      const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
      const out = locks
        ? await locks.request('dyh-edit:' + pid, { mode: 'exclusive', ifAvailable: true }, (lock) =>
            lock ? cloud.sync.cleanup(pid) : null
          )
        : null;
      if (cloud !== this.cloud) return;
      if (out === null || out === 'none') {
        // 정리하지 못했다: 편집을 이어 가도록 공유 잠금을 다시 잡는다(다음 열기·재연결 때 다시 확인).
        if (active && this.active?.id === pid && !this.parked) await this.holdEdit(pid);
        if (out === null) this.notice = GONE_TEXT;
        this.notify();
        return;
      }
      const gen = this.gen;
      await this.reload(gen);
      this.notice = out === 'kept' ? GONE_TEXT + '. ' + KEPT_TEXT : GONE_TEXT;
      if (active && out === 'removed' && gen === this.gen) {
        this.interrupt();
        clearTimeout(this.timer);
        this.token++;
        await this.open(this.latest(), gen);
      }
      this.notify();
    });
  }

  /** 열린 클라우드 편집기는 편집 허용 전부터 전환이 끝날 때까지 `dyh-edit:<pid>` 공유 잠금을 가진다(§4). */
  private async holdEdit(pid: string) {
    if (this.editLock?.pid === pid) return;
    await this.releaseEdit();
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    if (!locks) return;
    let release = () => undefined as void;
    const held = new Promise<void>((r) => (release = r));
    let ok = () => undefined as void;
    const granted = new Promise<void>((r) => (ok = r));
    const done = locks
      .request('dyh-edit:' + pid, { mode: 'shared' }, () => {
        ok();
        return held;
      })
      .catch(() => ok())
      .then(() => undefined);
    this.editLock = { pid, release, done };
    await granted;
  }
  private releaseEdit(): Promise<void> {
    const cur = this.editLock;
    this.editLock = null;
    if (!cur) return Promise.resolve();
    cur.release();
    return cur.done;
  }

  switchTo(id: string) {
    this.cancelOpen();
    return this.run(async (gen) => {
      const target = this.projects.find((p) => p.id === id);
      if (!target || target.id === this.active?.id) return;
      this.interrupt();
      if (!(await this.flush()) || gen !== this.gen) return;
      await this.open(target, gen);
    });
  }

  /**
   * 탭·Home 카드로 편집기에 들어간다(F6-1 §4.1). 대상이 지금 프로젝트가 아니면 지금 편집을 flush한 뒤 연다.
   * 현재 계정의 보이는 프로젝트를 이 명령 안에서 다시 확인하고, 실제로 그 프로젝트가 열렸을 때만 `true`.
   */
  enter(id: string): Promise<boolean> {
    this.cancelOpen();
    return this.run(async (gen) => {
      const target = this.projects.find((p) => p.id === id);
      if (!target) return false;
      if (this.parked) return this.enterParked(id, gen);
      if (target.id !== this.active?.id) {
        this.interrupt();
        if (!(await this.flush()) || gen !== this.gen) return false;
        await this.open(target, gen);
        if (gen !== this.gen || this.active?.id !== id) return false;
      }
      return gen === this.gen && this.active?.id === id;
    }).then((ok) => ok === true);
  }

  /** Home에서는 잠금을 풀었으므로 이전 활성 ID도 잠금 아래 저장소에서 다시 확인한다. */
  private async enterParked(id: string, gen: number) {
    const cloud = this.cloud;
    this.interrupt();
    if (!(await this.flush()) || gen !== this.gen || this.disposed) return false;
    try {
      // 다른 탭이 로컬 프로젝트를 클라우드에 연결했을 수도 있다. 연결 여부를 다시 읽기 전에 잠근다.
      if (cloud) await this.holdEdit(id);
      if (gen !== this.gen || this.disposed) return false;
      const projects = await this.reload(gen);
      if (gen !== this.gen || this.disposed) return false;
      const target = projects.find((p) => p.id === id);
      if (!target) {
        if (!this.allIds.has(id)) cloud?.sync.forget(id);
        throw new StorageError(OPEN_FAILED + '. 프로젝트를 찾을 수 없어요.');
      }

      const link = this.linkOf(id);
      if (cloud && link && !cloud.sync.isLinked(id)) cloud.sync.linked(link);
      if (cloud && link && navigator.onLine) {
        try {
          const verified = await cloud.api.getProject(id, cloud.sync.signal);
          if (gen !== this.gen || this.disposed || verified.id !== id) return false;
          await this.validateMember(verified, cloud, cloud.sync.signal);
        } catch (err) {
          if (gen !== this.gen || this.disposed) return false;
          if (notFound(err)) {
            if (link.role === 'owner') {
              this.notice = GONE_TEXT;
              void this.gone(id, cloud);
            } else await this.confirmRevoked(id, cloud, cloud.sync.signal);
            return false;
          }
          if (link.role !== 'owner') {
            this.freezeAccess(id, cloud);
            this.onError(message(err));
            return false;
          }
        }
      }
      if (gen !== this.gen || this.disposed) return false;
      await this.open(target, gen);
      if (gen !== this.gen || this.disposed || this.active?.id !== id) return false;
      this.parked = false;
      return true;
    } finally {
      if (this.parked) await this.releaseEdit();
    }
  }

  /**
   * Home으로 나간다(F6-1 §4.1): 원격 열기·가져오기 등을 취소하고 지금 편집을 flush한다. 저장에 실패하면 `false`(편집기 유지).
   * 성공하면 편집 공유 잠금을 내려놓는다.
   */
  leave(): Promise<boolean> {
    this.cancelOpen();
    return this.run(async (gen) => {
      this.interrupt();
      if (!(await this.flush()) || gen !== this.gen) return false;
      this.parked = true;
      await this.releaseEdit();
      return true;
    }).then((ok) => ok === true);
  }
  /** 부팅 직후 Home으로 시작할 때(저장할 편집 없음): 잠금만 내려놓는다. */
  park() {
    this.updateJob?.abort();
    this.endHistoryPreview();
    this.parked = true;
    void this.serial(() => (this.parked ? this.releaseEdit() : Promise.resolve()));
  }

  create(name: string) {
    this.cancelOpen();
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
          partsInitialized: true,
          partOps: {},
        };
        await store.putLink(link);
        this.links.set(id, link);
        cloud.sync.linked(link);
        cloud.sync.saved(id);
      } else project = await store.createProject(name);
      this.projects = [...this.projects, project];
      if (gen !== this.gen) return;
      await this.open(project, gen);
      return gen === this.gen && this.active?.id === project.id ? project.id : undefined;
    });
  }

  /**
   * 프로젝트 이름을 바꾼다(F6-1 §4.1, 활성·비활성 모두). UI가 잡은 ID를 이 명령 안에서 보이는 설치 프로젝트와 다시 대조한다.
   * 클라우드 프로젝트는 서버(R4)가 받은 뒤 로컬을 바꾼다. 실패 문구는 호출부(이름 창)가 보여 준다.
   */
  renameById(id: string, name: string): Promise<Outcome> {
    const cloud = this.cloud;
    return this.run(async (): Promise<Outcome> => {
      const store = this.need();
      if (cloud !== this.cloud || !this.canWriteProject(id) || !this.projects.some((p) => p.id === id)) return fail('');
      try {
        if (this.linkOf(id)) await cloud!.api.renameProject(id, name, cloud!.sync.writeSignal(id));
        const project = await store.renameProject(id, name);
        // 계정이 바뀌었으면 새 계정 화면을 이전 응답으로 고치지 않는다.
        if (cloud === this.cloud) {
          this.projects = this.projects.map((p) => (p.id === id ? project : p));
          if (this.active?.id === id) this.active = project;
        }
        return { ok: true };
      } catch (err) {
        return fail(message(err));
      }
    }).then((out) => out ?? fail(''));
  }

  /** 프로젝트의 파츠 수(삭제 확인 문구용). */
  countParts(id = this.active?.id) {
    return this.store && id ? this.store.countParts(id) : Promise.resolve(0);
  }

  /**
   * 파츠를 지금 프로젝트에 저장한다. 등록 도중 다른 프로젝트로 바뀌었으면 목록은 그대로 둔다
   * (레코드는 등록을 시작한 프로젝트 것이다). 실패는 호출자에게 던진다.
   */
  async addPart(part: Part, signal?: AbortSignal) {
    const cloud = this.cloud;
    if (!this.canWriteProject(part.projectId)) return;
    // 클라우드 프로젝트면 파츠 저장과 업로드 대기 표시를 한 트랜잭션으로(§8).
    if (cloud && this.linkOf(part.projectId)) await cloud.sync.addPart(part, signal);
    else await this.need().putPart(part, signal);
    if (
      this.active?.id === part.projectId &&
      !this.parts.some((p) => p.id === part.id)
    ) {
      this.parts = [part, ...this.parts];
      this.partRows = [rowOf(part), ...this.partRows.filter((r) => r.id !== part.id)];
    }
    this.notify();
  }

  async removePart(id: string) {
    const pid = this.active?.id,
      cloud = this.cloud;
    if (!pid || !this.canWriteProject(pid)) return;
    if (cloud && this.linkOf(pid)) await cloud.sync.removePart(pid, id);
    else await this.need().deletePart(id, pid);
    if (this.active?.id !== pid) return;
    this.parts = this.parts.filter((p) => p.id !== id);
    this.partRows = this.partRows.filter((r) => r.id !== id);
    this.notify();
  }

  /**
   * 프로젝트를 지운다(F6-1 §4.1, 활성·비활성 모두). 마지막 1개 보호와 보이는 설치 프로젝트 여부를 명령 안에서 다시 확인한다.
   * 활성이면 먼저 flush하고, 지운 뒤 `next`(보이면) 또는 최근 프로젝트를 연다. 비활성 대상은 편집기를 건드리지 않는다.
   * 클라우드 프로젝트는 `dyh-edit:<id>` 배타 잠금을 얻을 때만(다른 탭이 편집 중이 아니면) 서버(R5)를 먼저 지우고 로컬을 지운다.
   */
  removeById(id: string, next: string | null = null): Promise<Outcome> {
    const cloud = this.cloud;
    return this.run(async (gen): Promise<Outcome> => {
      const store = this.need();
      const target = this.projects.find((p) => p.id === id);
      if (cloud !== this.cloud || !target || !this.canDeleteProject(id)) return fail('');
      if (this.projects.length < 2) return fail('마지막 프로젝트는 삭제할 수 없어요.');
      const active = this.active?.id === id;
      if (active && !(await this.flush())) return fail('이 기기에 먼저 저장하지 못해 삭제하지 않았어요. 다시 시도해 주세요.');
      if (gen !== this.gen) return fail('');
      const erase = async () => {
        if (cloud && this.linkOf(id)) await this.deleteRemote(cloud, id);
        if (active) {
          this.interrupt();
          // 지우는 프로젝트에 늦은 자동 저장이 쓰이지 않게 저장을 멈춘다(쓰기 트랜잭션도 프로젝트 존재를 확인한다).
          clearTimeout(this.timer);
          this.token++;
          this.active = null;
        }
        this.dropThumb(id);
        try {
          await store.deleteProject(id);
        } catch (err) {
          if (active) {
            this.active = target;
            this.changed();
          }
          throw err;
        }
        this.projects = this.projects.filter((p) => p.id !== id);
        this.links.delete(id);
        this.allIds.delete(id);
        cloud?.sync.forget(id);
      };
      if (cloud && this.linkOf(id)) {
        const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
        if (!locks) return fail('이 브라우저에서는 클라우드 프로젝트를 안전하게 삭제할 수 없어요.');
        let got = false;
        if (active) await this.releaseEdit();
        try {
          await locks.request('dyh-edit:' + id, { mode: 'exclusive', ifAvailable: true }, async (lock) => {
            if (!lock) return;
            got = true;
            await erase();
          });
        } finally {
          // 지우지 못했으면 편집을 이어 가도록 공유 잠금을 다시 잡는다.
          if (active && this.active?.id === id && !this.parked) await this.holdEdit(id);
        }
        if (!got) return fail('다른 탭에서 이 프로젝트를 편집하고 있어 삭제하지 못했어요. 그 탭을 닫고 다시 시도해 주세요.');
      } else await erase();
      if (active && gen === this.gen)
        await this.open(this.projects.find((p) => p.id === next) ?? this.latest(), gen);
      return { ok: true };
    }).then((out) => out ?? fail(''));
  }
  /**
   * 서버 삭제(R5). 204면 끝. 계약된 404면 같은 계정 R3로 서버에 정말 없는지 확인한 뒤에만 로컬 삭제로 넘어간다
   * (서버 성공 뒤 로컬 삭제가 실패해도 다시 시도하면 이 경로로 같은 대상만 정리된다).
   */
  private async deleteRemote(cloud: CloudBinding, id: string) {
    try {
      await cloud.api.deleteProject(id);
    } catch (err) {
      if (!notFound(err)) throw err;
      try {
        await cloud.api.getProject(id);
      } catch (again) {
        if (notFound(again)) return;
        throw again;
      }
      throw err;
    }
  }

  private need() {
    if (!this.store) throw new StorageError('저장소를 쓸 수 없어요.');
    return this.store;
  }

  /** 클라우드 연결이 있는 프로젝트면 그 연결(보이는 것만) */
  linkOf(projectId: string | undefined) {
    const l = projectId ? this.links.get(projectId) : undefined;
    return l && this.cloud && l.userId === this.cloud.user.id && !l.hiddenAt &&
      l.collaborationAccess !== 'revoked' && !this.revoked.has(l.projectId) ? l : null;
  }
  /**
   * 보이는 프로젝트(E2): 연결 없음, 또는 로그인한 사용자의 숨기지 않은 연결. 복구 사본(`recoveredForUserId`)은
   * 그 계정으로 로그인했을 때만(F5-4 §4).
   */
  private visible(p: Project) {
    if (p.recoveredForUserId && p.recoveredForUserId !== this.cloud?.user.id) return false;
    return !this.links.has(p.id) || !!this.linkOf(p.id);
  }
  /** 프로젝트·연결을 다시 읽어 보이는 목록을 만든다. 하나도 없으면 기본 프로젝트(로컬)를 만든다. */
  private async reload(gen: number) {
    const store = this.need();
    const [all, links] = await Promise.all([store.listProjects(), store.listAllLinks()]);
    this.links = new Map(links.map((l) => [l.projectId, l]));
    this.allIds = new Set(all.map((p) => p.id));
    let projects = all.filter((p) => this.visible(p));
    if (!projects.length) projects = [await store.createProject(DEFAULT_PROJECT, this.now())];
    if (gen === this.gen) this.projects = projects;
    return projects;
  }
  private latest() {
    return [...this.projects].sort((a, b) => b.updatedAt - a.updatedAt)[0];
  }
  private closeAccessBus() {
    this.accessBus?.close();
    this.accessBus = null;
    for (const controller of this.accessCheck.values()) controller.abort();
    this.accessCheck.clear();
    this.updateJob?.abort();
  }

  private bind(login: CloudLogin | null) {
    this.cloud?.sync.dispose();
    this.closeAccessBus();
    this.lastReturn = -Infinity;
    this.remoteFile = null;
    this.revoked.clear();
    this.revokedActive = null;
    this.accessSuspended.clear();
    this.openCtl?.abort();
    this.refreshCtl?.abort();
    this.documentJob?.abort();
    this.partsCtl?.abort();
    this.thumbCtl.abort();
    this.thumbCtl = new AbortController();
    this.thumbs.clear();
    this.opening = null;
    this.openFailed = null;
    this.notice = '';
    this.partsState = null;
    this.releaseEdit();
    const binding: CloudBinding | null = login && {
      ...login,
      sync: new CloudSync(this.need(), login.api, login.user, this.notify),
    };
    if (binding) {
      binding.sync.onGone = (pid) => {
        if (this.linkOf(pid)?.role === 'owner') void this.gone(pid, binding);
        else void this.recheckMembership(pid, binding);
      };
      binding.sync.onRoleMismatch = (pid) => {
        if (this.linkOf(pid)?.role === 'editor') this.freezeAccess(pid, binding);
        void this.recheckMembership(pid, binding);
      };
      if (typeof BroadcastChannel !== 'undefined') {
        this.accessBus = new BroadcastChannel('dyh-collaboration:' + binding.user.id);
        this.accessBus.onmessage = ({ data }) => {
          if (typeof data !== 'string' || !this.links.has(data)) return;
          if (this.linkOf(data)) this.freezeAccess(data, binding);
          void this.recheckMembership(data, binding);
        };
      }
      binding.sync.onReconnect = () => {
        if (binding !== this.cloud) return;
        void this.refreshList();
        const pid = this.active?.id;
        if (!this.parked && pid && this.linkOf(pid)?.role === 'owner') void this.refreshActive(pid);
      };
    }
    this.cloud = binding;
  }

  /**
   * 로그인·로그아웃 전환(E18). flush → (로그아웃이면 그 사용자 연결 숨김 / 로그인이면 숨김 해제) → 보이는 목록 다시 계산 →
   * 지금 프로젝트가 안 보이게 됐으면 최근 프로젝트를 연다. 진행 중 반영은 끊고 pending은 남긴다.
   */
  setCloud(login: CloudLogin | null) {
    if (this.cloud && this.cloud.user.id !== login?.user.id) {
      // 계정이 바뀌면 진행 중인 읽기·쓰기·타이머를 바로 끊는다(늦은 응답이 새 계정 화면·IDB에 닿지 않게, §4).
      this.cloud.sync.dispose();
      this.openCtl?.abort();
      this.refreshCtl?.abort();
      this.thumbCtl.abort();
      this.opening = null;
    }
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
      } else await this.reloadParts(this.active.id);
      void this.refreshList();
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
      let holding: string | null = null;
      try {
        return await cloud.sync.upload(ids, async (id) => {
          progress(++count);
          if (this.active?.id === id && !(await this.flush()))
            throw new StorageError('올리기 준비가 다른 작업에 밀렸어요. 다시 시도해 주세요.');
          if ((await store.listDocuments(id)).some((doc) => !UUID_RE.test(doc.documentId))) {
            await store.rekeyDocument(id, crypto.randomUUID());
            if (gen === this.gen && this.active?.id === id) await this.open(this.active, gen);
          }
          if (this.active?.id === id && !this.parked) {
            // 연결이 IDB에 생기기 전부터 다른 탭의 서버 삭제 정리를 막는다.
            holding = id;
            await this.holdEdit(id);
          }
        });
      } finally {
        let linked = false;
        try {
          const links = await store.listAllLinks();
          this.links = new Map(links.map((l) => [l.projectId, l]));
          linked = !!this.linkOf(holding ?? undefined);
          if (this.active && this.linkOf(this.active.id) && gen === this.gen)
            this.documents = await store.listDocuments(this.active.id);
        } finally {
          if (holding && (!linked || cloud.sync.stopped) && this.editLock?.pid === holding)
            await this.releaseEdit();
        }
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
    read = (k: FrameKey) => this.remoteFile?.meta.documentId === doc.documentId &&
      this.remoteFile.meta.projectId === doc.projectId ?
      Promise.resolve(this.remoteFile.frames.get(frameKeyString(k)) ?? null) :
      this.store!.getFrame(doc.projectId, doc.documentId, k)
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
        annotations: r.annotations ?? [],
        past: [],
        future: [],
        names: new Map(r.groups.map((g) => [g.id, g.name])),
      },
      base,
    };
  }

  /** 편집기에 프레임을 연다. 저장 기준선·상태를 함께 바꾼다. */
  private show(slot: Slot | null) {
    // 새 프레임을 그린다: 미리보기는 되돌릴 대상 없이 끝낸다(안전망 — 보통은 그 전에 거뒀다).
    if (this.historyView) {
      this.historyView = null;
      this.editor.setReadonly(this.readOnlyProject);
    }
    this.token++;
    this.frame = slot;
    if (slot) this.slots.set(keyOf(slot.meta), slot);
    if (slot?.state.board) this.editor.resume(slot.state);
    else this.editor.clear();
    clearTimeout(this.timer);
    this.timer = undefined;
    this.mark();
    this.status = this.store ? 'saved' : 'off';
  }

  /**
   * 프로젝트의 마지막 작업 공간을 편집기에 연다. 세대가 바뀌었으면 아무것도 바꾸지 않는다.
   * 클라우드 프로젝트면 편집 공유 잠금을 먼저 잡고, 연 뒤 서버 최신을 백그라운드로 확인한다(`refresh`가 false면 생략).
   */
  private async open(project: Project, gen: number, refresh = true) {
    const store = this.need();
    // 중간에 밀려나도 미리보기 캔버스가 편집 대상으로 남지 않게 먼저 되돌린다(곧 다시 읽으므로 반영 재확인은 생략).
    this.endHistoryPreview(false);
    const cloud = this.cloud,
      linked = !!this.linkOf(project.id);
    if (this.active?.id !== project.id) {
      this.historyAssets.clear();
      this.refreshCtl?.abort();
      this.partsCtl?.abort();
      this.thumbCtl.abort();
      this.thumbCtl = new AbortController();
      this.thumbs.clear();
      this.partsState = null;
    }
    // Home에서는 편집기로 돌아가는 명령이 선점한 잠금만 유지한다.
    if (linked && (!this.parked || this.editLock?.pid === project.id)) await this.holdEdit(project.id);
    else this.releaseEdit();
    const pid = project.id;
    const before = this.linkOf(pid);
    const protectedProject = !!before && (before.role !== 'owner' || !!before.collaborationAccess);
    const load = new AbortController();
    this.projectLoad = load;
    const accountSignal = cloud ? AbortSignal.any([load.signal, cloud.sync.signal]) : undefined;
    let remote: CollaborationFile | null = null;
    let remoteDocuments: DocumentSummary[] | null = null;
    let selected: DocumentRecord | null = null;
    if (cloud && accountSignal && protectedProject) {
      const fresh = await cloud.api.getProject(pid, accountSignal).catch(async (err) => {
        if (gen !== this.gen || this.disposed || cloud !== this.cloud) return null;
        if (notFound(err)) await this.confirmRevoked(pid, cloud, accountSignal);
        else {
          this.freezeAccess(pid, cloud);
          this.onError(message(err));
        }
        return null;
      });
      if (!fresh || fresh.id !== pid || gen !== this.gen || cloud !== this.cloud)
        throw new StorageError('프로젝트 접근 권한을 확인할 수 없어요.');
      const link = await cloud.sync.confirmAccess(pid, fresh.role, accountSignal);
      if (!link || gen !== this.gen || cloud !== this.cloud) return;
      this.links.set(pid, link);
      const saved = await store.getActiveDocument(pid);
      if (link.role === 'viewer' || link.collaborationAccess || !saved) {
        remoteDocuments = await cloud.sync.fileList(pid, accountSignal);
        const picked = remoteDocuments.find((row) => row.documentId === saved?.documentId) ?? remoteDocuments[0];
        if (picked) {
          if (link.role === 'viewer' || link.collaborationAccess) {
            remote = await cloud.sync.collaborationFile(pid, picked.documentId, accountSignal,
              saved?.documentId === picked.documentId ? saved : undefined);
          } else {
            await cloud.sync.cacheFile(pid, picked.documentId, accountSignal);
            selected = await store.getDocument(pid, picked.documentId);
            if (selected) await store.putActiveDocument(selected, accountSignal, cloud.user.id);
          }
        }
      }
    }
    const readOnlyRemote = !!before && (this.linkOf(pid)?.role === 'viewer' || !!this.linkOf(pid)?.collaborationAccess);
    const [doc, parts, rows, documents] = await Promise.all([
      readOnlyRemote ? remote?.meta ?? null : selected ?? (this.deviceFilesEnabled || linked ? store.getActiveDocument(pid) : store.getWorkspace(pid)),
      readOnlyRemote ? [] : store.listParts(pid),
      cloud && linked ? readOnlyRemote && accountSignal ? cloud.sync.readOnlyParts(pid, accountSignal) :
        cloud.sync.partRows(pid) : Promise.resolve(null),
      remoteDocuments ?? (this.deviceFilesEnabled || linked ? store.listDocuments(pid) : []),
    ]);
    let slot: Slot | null = null,
      failure: unknown = null;
    const reuseSlots = !readOnlyRemote && !this.remoteFile && (this.parked || !refresh) && this.active?.id === project.id && this.doc?.documentId === doc?.documentId;
    const slots = reuseSlots ? new Map(this.slots) : new Map<string, Slot>();
    const memo = reuseSlots && this.frame ? { ...this.frame, state: this.editor.snapshot() } : null;
    if (memo) slots.set(keyOf(memo.meta), memo);
    if (doc) {
      try {
        slot = await this.resolve(doc, doc.activeFrame, slots,
          remote ? async (key) => remote.frames.get(frameKeyString(key)) ?? null :
            (key) => store.getFrame(doc.projectId, doc.documentId, key));
      } catch (err) {
        failure = err;
      }
    }
    if (gen !== this.gen || this.disposed || load.signal.aborted) return;
    if (this.projectLoad === load) this.projectLoad = null;
    if (this.active?.id !== project.id) this.documentSlots.clear();
    this.active = project;
    this.remoteFile = remote;
    this.accessSuspended.delete(pid);
    this.documents = documents;
    const shown = rows ? new Set(rows.filter((r) => r.cached).map((r) => r.id)) : null;
    this.parts = shown ? parts.filter((p) => shown.has(p.id)) : parts;
    this.partRows = rows ?? this.parts.map(rowOf);
    this.doc = doc;
    this.slots = slots;
    remember(project.id);
    // 같은 리비전을 다시 읽었으면 선택과 실행 취소 이력을 그대로 둔다.
    if (memo && slot === memo) this.frame = memo;
    else this.show(slot);
    if (failure)
      // 깨진 저장본을 빈 캔버스로 덮어쓰지 않도록 프레임을 열지 않는다(저장 대상 없음, §2.6).
      this.onError(RESTORE_FAILED + ': ' + message(failure));
    this.notify();
    this.editor.setReadonly(this.readOnlyProject);
    if (refresh && linked && !readOnlyRemote && cloud === this.cloud) this.refreshActive(project.id);
  }

  /** 편집기 내용이 저장 기준선과 같은지(불변 배열이라 참조로 비교한다) */
  private get settled() {
    const { board, nodes, annotations } = this.editor;
    return board === this.saved.board && nodes === this.saved.nodes && annotations === this.saved.annotations;
  }
  private mark({ board, nodes, annotations } = this.editor) {
    this.saved = { board, nodes, annotations };
  }

  /** 편집기 내용이 바뀌었다는 신호. 디바운스 뒤 저장한다. */
  changed() {
    if (this.readOnlyProject) return;
    if (!this.active || !this.store || !this.frame || this.historyView) return;
    // 충돌은 새로고침 전까지 유지한다: 재시도로 상대 탭의 저장을 덮어쓰지 않는다(R7).
    if (this.status === 'conflict') return;
    clearTimeout(this.timer);
    if (this.settled) {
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

  private async keepDraft(pid: string) {
    const slot = this.frame;
    if (this.active?.id !== pid || !slot) return;
    const userId = this.links.get(pid)?.userId;
    if (userId) await this.need().preserveCollaborationFrame(this.recordDraft(slot), userId);
  }

  private recordDraft(slot: Slot): FrameRecord {
    const { board, nodes, annotations } = this.editor;
    return {
      ...slot.meta,
      board: board ? serializeBoard(board) : null,
      nodes: board ? nodes.map(serializeLeaf) : [],
      groups: board ? this.editor.groupList() : [],
      ...(board && annotations.length ? { annotations } : {}),
      revision: slot.revision,
      updatedAt: Date.now(),
    };
  }

  private async write(holding = false): Promise<boolean> {
    const project = this.active,
      store = this.store,
      slot = this.frame;
    if (!project || !store || !slot || (!holding && !this.canWriteProject(project.id))) return true;
    // 이력 미리보기의 캔버스는 저장 대상이 아니다. 보기 전에 flush했으므로 쓸 것이 없다.
    if (this.historyView) return true;
    if (this.settled) return true;
    const { board, nodes, annotations } = this.editor;
    if (this.status === 'conflict') return false;
    let record: FrameRecord;
    try {
      record = this.recordDraft(slot);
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
      const userId = this.links.get(project.id)?.userId;
      const revision = await store.putFrame(record, slot.revision, userId ? { userId, holding } : undefined);
      // 로컬 커밋이 끝났으니 반영 줄에 알린다(프레임이 바뀌었어도 커밋된 내용은 올려야 한다, E1).
      if (!holding) this.cloud?.sync.saved(project.id, record.documentId);
      if (token !== this.token) return true;
      slot.revision = revision;
      this.saved = { board, nodes, annotations };
      const p = this.projects.find((x) => x.id === project.id);
      if (p) p.updatedAt = Math.max(p.updatedAt, record.updatedAt);
      if (this.deviceFiles)
        this.documents = this.documents.map((row) => row.documentId === record.documentId
          ? { ...row, updatedAt: Math.max(row.updatedAt, record.updatedAt) } : row)
          .sort((a, b) => b.updatedAt - a.updatedAt || (a.documentId < b.documentId ? -1 : 1));
      if (board && !holding) this.queueThumb(project.id, slot.meta.documentId, slot.meta, revision, board, nodes);
      this.status = this.settled ? 'saved' : 'pending';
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
    if (!doc || doc.kind !== 'spec' || this.switching || this.busy || this.editor.locked || this.collaborationBlocked) return Promise.resolve(false);
    if (!doc.variants.some((v) => v.id === variantId && v.stateIds.includes(stateId)))
      return Promise.resolve(false);
    if (this.frame && current && same(current, target)) return Promise.resolve(true);
    // 떠나는 프레임의 편집 상태를 보관하기 전에 이력 미리보기를 거둔다.
    this.endHistoryPreview();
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
        if (persist && this.store && !this.remoteFile) {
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
    if (this.remoteFile || this.readOnlyProject) return !this.collaborationBlocked;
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
    const records = this.remoteFile ? [...this.remoteFile.frames.values()] :
      this.store ? await this.store.getFrames(doc.projectId, doc.documentId, keys) : [];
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
    this.cancelOpen();
    return this.run(() => this.replace(document, signal)).then((ok) => ok ?? false);
  }

  addImportedDocument(document: ImportedDocument, signal: AbortSignal): Promise<boolean> {
    if (!this.deviceFiles || this.readOnlyProject || this.busy || this.switching) return Promise.resolve(false);
    return this.run(async (gen) => {
      const job = new AbortController();
      this.documentJob = job;
      try {
        return await this.replace(document, AbortSignal.any([signal, job.signal]), gen);
      } finally {
        this.documentJob = undefined;
      }
    }).then((ok) => ok === true);
  }

  private async replace(document: ImportedDocument, signal: AbortSignal, addAtGeneration?: number) {
    const project = this.active,
      store = this.store;
    if (store && !project || project && !this.canWriteProject(project.id)) return false;
    const projectId = project?.id ?? '';
    const add = addAtGeneration !== undefined;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.editor.setLocked(true);
    let committed = false;
    try {
      if (add) {
        if (!(await this.flush())) return false;
      } else await this.chain;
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
          groups: importedGroups(f.board),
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
      const file = documentRecord(meta, frames[0]?.board?.source.fileName ?? '시안 파일', false);
      if (add) await this.need().insertDocument(file, frames, signal, this.linkOf(projectId)?.userId);
      else if (store) await store.replaceDocument(meta, frames, this.doc?.documentId ?? null, signal);
      committed = true;
      if (project) {
        this.cloud?.sync.saved(project.id, documentId);
        this.dropThumb(project.id);
      }
      if (this.disposed || (project && this.active?.id !== project.id) ||
          (add && addAtGeneration !== this.gen)) return true;
      if (add) {
        this.rememberDocument();
        this.documents = [file, ...this.documents];
      }
      if (project) {
        const p = this.projects.find((x) => x.id === project.id);
        if (p) {
          p.updatedAt = now;
          p.thumbnailDataUrl = undefined; // 저장소에서도 지웠다(이전 문서 그림을 보이지 않게)
        }
      }
      this.doc = meta;
      this.slots = slots;
      this.editor.setLocked(false);
      const first = slots.get(keyOf(activeFrame))!;
      this.show(first);
      if (project && first.state.board)
        this.queueThumb(project.id, documentId, activeFrame, 0, first.state.board, first.state.nodes);
      return true;
    } catch (err) {
      if (!signal.aborted)
        this.onError((add ? '시안 파일을 가져오지 못했어요: ' : '') + message(err));
      return false;
    } finally {
      this.editor.setLocked(false);
      // 실패·취소: 보류했던 수정분을 다시 예약한다(R8).
      if (!committed && !add) this.changed();
      if (!this.disposed) this.notify();
    }
  }

  /**
   * 커밋된 스냅샷으로 Home 썸네일을 만든다(F6-1 §4.2). 렌더는 트랜잭션 밖에서 하고, 끝나면 같은 계정·보이는 프로젝트·
   * 최신 요청인지 본 뒤 저장소가 문서 ID·프레임 리비전을 다시 대조해 그 필드만 쓴다. 실패해도 저장 결과에는 영향이 없다.
   */
  private queueThumb(pid: string, documentId: string, key: FrameKey, revision: number, board: Board, nodes: Leaf[]) {
    const seq = (this.thumbSeq.get(pid) ?? 0) + 1;
    this.thumbSeq.set(pid, seq);
    clearTimeout(this.thumbTimers.get(pid));
    const user = this.cloud?.user.id ?? null;
    const at = { documentId, key: { variantId: key.variantId, stateId: key.stateId }, revision };
    const live = () =>
      !this.disposed &&
      this.thumbSeq.get(pid) === seq &&
      (this.cloud?.user.id ?? null) === user &&
      this.projects.some((p) => p.id === pid);
    this.thumbTimers.set(
      pid,
      setTimeout(() => {
        this.thumbTimers.delete(pid);
        void (async () => {
          try {
            if (!live() || !this.store) return;
            const { width, height } = board.artboard;
            const ratio = Math.min(1, THUMB_W / width, THUMB_H / height);
            const url = await renderStatic(board, nodes, ratio, (el) => el.toDataURL('image/png'));
            if (!live() || !this.store) return;
            if (!(await this.store.putThumbnail(pid, url, at)) || !live()) return;
            const p = this.projects.find((x) => x.id === pid);
            if (p) p.thumbnailDataUrl = url;
            this.notify();
          } catch (err) {
            // 렌더·용량 오류는 저장 실패가 아니다: 자리 표시를 그대로 쓴다.
            console.warn('프로젝트 썸네일을 만들지 못했어요', err);
          } finally {
            this.thumbsSettled++;
          }
        })();
      }, THUMB_DELAY)
    );
  }
  /** 대기 중인 썸네일 작업을 버린다(삭제·문서 교체). */
  private dropThumb(pid: string) {
    this.thumbSeq.set(pid, (this.thumbSeq.get(pid) ?? 0) + 1);
    clearTimeout(this.thumbTimers.get(pid));
    this.thumbTimers.delete(pid);
  }

  dispose() {
    for (const t of this.thumbTimers.values()) clearTimeout(t);
    void this.flush();
    this.cloud?.sync.dispose();
    this.openCtl?.abort();
    this.refreshCtl?.abort();
    this.partsCtl?.abort();
    this.thumbCtl.abort();
    this.releaseEdit();
    this.closeAccessBus();
    this.disposed = true;
    this.gen++;
    this.documentJob?.abort();
    clearTimeout(this.timer);
    void this.queue.then(() => this.store?.close());
  }
}

function rowOf(p: Part): PartRow {
  return {
    id: p.id,
    projectId: p.projectId,
    name: p.name,
    thumbnailDataUrl: p.thumbnailDataUrl,
    createdAt: p.createdAt,
    cached: true,
    width: p.width,
    height: p.height,
  };
}
