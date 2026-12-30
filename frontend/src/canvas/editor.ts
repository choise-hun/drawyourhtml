import {
  Canvas,
  Rect,
  Point,
  FabricImage,
  Textbox,
  ActiveSelection,
  Group,
  util,
  type FabricObject,
} from 'fabric';
import { editSelection, requestEdit } from './localEdit';
import { AligningGuidelines } from './aligning.mjs';
import { drawNames, makeLeaf, erased, fitText, type DrawTool } from './drawing';
import { objectFor, setBackdrop } from './objects';
import { MARK_COLOR, boundsOf, detach, hitAnnotation, mapLeaves, pickedLeaves, leavesOf, shifted, type Picked } from './annotations';
import { blurBackdrop, glassKey } from './glass.mjs';
import { alignBoxes, type AlignMode } from './align.mjs';
import {
  expandSelection,
  groupNodes,
  nextGroupName,
  tidy,
  ungroupNodes,
} from './groups.mjs';
import { plain, type Annotation, type Leaf, type Board, type GroupInfo, type TypeStyle } from '../model';
/** 실행 취소 한 단계가 되돌리는 값. AI 표시도 시안 편집과 같은 이력을 쓴다(EDIT-3). */
type Step = { nodes: Leaf[]; annotations: Annotation[] };
/** 프레임별로 따로 두는 편집 상태(F4-2 §2 이력). 보드·리프·AI 표시·실행 취소/다시 실행·그룹 이름표. */
export type EditorState = Step & {
  board?: Board;
  past: Step[];
  future: Step[];
  names: Map<string, string>;
};
/** 맞춤선이 붙는 거리. `AligningGuidelines`가 `margin / zoom`으로 바꿔 쓰므로 화면 px다(FR-SNP-01). */
export const SNAP_MARGIN = 4;
const zoomSteps = [10, 15, 25, 33, 50, 67, 75, 100, 125, 150, 200, 300, 400].map(n => n / 100);

export class Editor {
  canvas: Canvas;
  board?: Board;
  nodes: Leaf[] = [];
  /** AI에게만 보이는 표시. Fabric 객체로 넣지 않아 시안 선택·내보내기와 섞이지 않는다. */
  annotations: Annotation[] = [];
  tool: 'select' | 'mask' | 'pan' | 'zoom' | 'draw' | 'mark' = 'select';
  viewLoading = false;
  readonlyPreview = false;
  /** 전환·문서 교체 중 편집 잠금(F4-2 §2.3). 잠긴 동안 리프 변경·실행 취소·단축키를 받지 않는다. */
  locked = false;
  /**
   * 미리보기 읽기 전용(F4-3 §1). 전환 잠금(`locked`)과 따로 둔다: 전환이 끝나 잠금을 풀어도 미리보기는 계속 읽기 전용이다.
   * 리프 변경·실행 취소·단축키·대상 찾기를 막고, 맞춤은 아트보드 전체를 가운데에 둔다.
   */
  readonly = false;
  /** 보드를 열거나 비울 때마다 1씩 는다. 늦게 끝난 비동기 작업(파츠 놓기)이 같은 보드 재진입(A→B→A)도 구별한다. */
  epoch = 0;
  private past: Step[] = [];
  private future: Step[] = [];
  private space = false;
  private pan?: Point;
  private start?: Point;
  private end?: Point;
  private observer: ResizeObserver;
  private events = new AbortController();
  private guides: AligningGuidelines;
  /**
   * 그룹 이름표(id → `그룹 N`). 늘기만 한다: 풀었던 그룹도 실행 취소로 돌아올 수 있어 이름을 지우지 않는다.
   * 저장할 때는 지금 리프가 쓰는 그룹만 내보낸다(`groupList`).
   */
  private names = new Map<string, string>();
  /** 더블클릭(또는 레이어 행)으로 그룹 안에서 하나만 고른 리프 id (FR-GRP-02). */
  private solo?: string;
  /**
   * 글래스 흐림 그림(F3-3): 리프 id → 만든 요청 키와 그림(실패면 null). `Leaf`가 아니라 렌더 캐시라
   * 자동 저장·실행 취소 기록에 섞이지 않는다.
   */
  private backdrops = new Map<string, { key: string; image: HTMLCanvasElement | null }>();
  /** 리프별 마지막 흐림 요청(요청 순번 가드, 불변식 2). 더 새 요청이 있으면 이전 결과는 버린다. */
  private glassWant = new Map<string, { seq: number; key: string }>();
  private glassSeq = 0;
  /** 끝난 흐림 요청 수(버린 것·실패 포함). E2E 대기용. */
  glassSettled = 0;
  /** 흐림 그림을 만들지 못했을 때 알림 1줄(S-16). 버린(늦은) 요청의 실패는 알리지 않는다. */
  onGlassError?: (message: string) => void;
  onGroupText?: (n: Leaf, x: number, y: number, zoom: number) => void;
  /** 보드나 리프 목록이 바뀔 때(가져오기·편집·실행 취소·복구·비우기) 부른다. 자동 저장 신호. */
  onChange?: () => void;
  constructor(
    el: HTMLCanvasElement,
    host: HTMLElement,
    private notify: () => void
  ) {
    const c = (this.canvas = new Canvas(el, {
      preserveObjectStacking: true,
      uniformScaling: false,
      selectionKey: 'shiftKey',
      stopContextMenu: false,
    }));
    this.bindDrawing();
    this.observer = new ResizeObserver(() => {
      c.setDimensions({ width: host.clientWidth, height: host.clientHeight });
      // 미리보기는 패널이 접혀 무대 크기가 바뀌므로 다시 가운데 맞춘다. 편집 복귀 직후 한 번도 맞춘다.
      if (this.readonly || this.refit) {
        this.refit = false;
        this.fit();
      }
    });
    this.observer.observe(host);
    // 스냅 맞춤선(FR-SNP-01): 끌기·크기 조절 중 다른 리프와 아트보드의 가장자리·가운데에 붙는다.
    // 방향키 이동은 Fabric 변형 이벤트가 아니라 commit이라 붙지 않는다.
    this.guides = new AligningGuidelines(c, {
      margin: SNAP_MARGIN,
      width: 1,
      color: getComputedStyle(host).getPropertyValue('--accent').trim(),
      getObjectsByTarget: (target) => this.snapTargets(target),
    });
    for (const event of [
      'selection:created',
      'selection:updated',
      'selection:cleared',
    ] as const)
      c.on(event, notify);
    c.on('selection:cleared', () => (this.solo = undefined));
    // Shift+클릭·끌어 고르기로 그룹 일부만 잡혔으면 그룹 전체로 넓힌다(FR-GRP-02).
    // 선택 이벤트 안에서 선택을 다시 만들면 Fabric이 진행 중인 처리와 엉키므로 뒤로 미룬다.
    for (const event of ['selection:created', 'selection:updated'] as const)
      c.on(event, () => queueMicrotask(() => this.widen()));
    // 클릭 = 묶음 전체(FR-GRP-02). Fabric은 mouse:down:before보다 먼저 대상을 캐시하고
    // 그 대상을 선택·끌기 시작하므로, 캡처 단계에서 묶음을 먼저 선택해 두면
    // Fabric이 그 묶음(ActiveSelection)을 대상으로 잡아 첫 클릭부터 함께 끌린다.
    c.wrapperEl.addEventListener('pointerdown', (e) => this.pressGroup(e), {
      capture: true,
      signal: this.events.signal,
    });
    // Fabric이 빈 곳 클릭으로 기존 선택을 해제하기 전에 돋보기 조작을 처리한다.
    const capture = { capture: true, signal: this.events.signal };
    const lens = () => this.tool === 'zoom' && !this.readonlyPreview;
    const ready = () => this.board && !this.locked && !this.viewLoading;
    c.wrapperEl.addEventListener('pointerdown', (event) => {
      if (!lens() || !event.isPrimary) return;
      // 호환 mousedown을 막아 Space 이동도 Fabric의 선택·변형을 시작하지 않는다.
      event.preventDefault();
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      if (!ready() || (event.button !== 0 && event.button !== 2)) return;
      const point = c.getViewportPoint(event);
      if (this.space) {
        if (event.button === 0) {
          c.wrapperEl.setPointerCapture(event.pointerId);
          this.pan = point;
        }
        return;
      }
      const z = c.getZoom();
      const next = event.button === 0
        ? zoomSteps.find(step => step > z)
        : zoomSteps.filter(step => step < z).pop();
      if (next !== undefined) this.zoomAt(next, point);
    }, capture);
    c.wrapperEl.addEventListener('pointermove', (event) => {
      if (!lens() || !this.space || !this.pan || !c.wrapperEl.hasPointerCapture(event.pointerId)) return;
      const point = c.getViewportPoint(event);
      if (ready()) c.relativePan(point.subtract(this.pan));
      this.pan = point;
    }, capture);
    c.wrapperEl.addEventListener('lostpointercapture', () => {
      if (lens()) this.pan = undefined;
    }, capture);
    c.wrapperEl.addEventListener('contextmenu', (event) => {
      if (lens() && !this.space && ready()) event.preventDefault();
    }, capture);
    c.wrapperEl.addEventListener('dblclick', (event) => {
      if (lens()) event.stopPropagation();
    }, capture);
    // Fabric finalizes the current transform after firing object:modified.
    // Rebuilding the selection inside that event would recursively finalize it.
    c.on('object:modified', () => queueMicrotask(() => this.capture()));
    c.on('text:editing:exited', ({ target }) => this.commitText(target));
    c.on('mouse:dblclick', ({ e, target }) => {
      if (this.locked || this.readonly) return;
      // 묶음 안 요소 더블클릭 = 그 요소만 선택. 이미 그 요소만 골랐으면 기존 글자 편집으로 넘어간다.
      const hit = this.leafAt(e);
      if (hit?.groupId && this.solo !== hit.id) {
        this.select([hit.id]);
        return;
      }
      const n = this.active;
      if (n?.text && (n.drawing || n.origin === 'drawn')) {
        this.write(n, (text) => this.update(n.id, { text }));
        return;
      }
      if (target && !(target instanceof Textbox) && n?.text) {
        const pos = new Point(n.bbox.x, n.bbox.y).transform(
          c.viewportTransform
        );
        this.onGroupText?.(n, pos.x, pos.y, c.getZoom());
      }
    });
    c.on('mouse:wheel', ({ e, viewportPoint }) => {
      e.preventDefault();
      if (!this.board || this.locked || this.viewLoading) return;
      if (e.ctrlKey) this.zoomAt(c.getZoom() * Math.exp(-e.deltaY * 0.002), viewportPoint);
      else {
        c.relativePan(new Point(-e.deltaX, -e.deltaY));
        this.notify();
      }
    });
    c.on('mouse:down', ({ scenePoint, viewportPoint }) => {
      if (this.space || this.tool === 'pan') this.pan = viewportPoint;
      else if (this.tool === 'mask' && this.board) this.start = scenePoint;
    });
    c.on('after:render', ({ ctx }) => {
      if (!this.start || !this.end) return;
      const a = this.start.transform(c.viewportTransform),
        b = this.end.transform(c.viewportTransform);
      ctx.save();
      ctx.strokeStyle = getComputedStyle(host).getPropertyValue('--strong');
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
      ctx.restore();
    });
    c.on('mouse:move', ({ viewportPoint, scenePoint }) => {
      if (this.start) {
        this.end = scenePoint;
        c.requestRenderAll();
      }
      if (this.pan) {
        c.relativePan(viewportPoint.subtract(this.pan));
        this.pan = viewportPoint;
      }
    });
    c.on('mouse:up', ({ scenePoint }) => {
      if (this.tool === 'mark') c.skipTargetFind = true;
      this.pan = undefined;
      if (this.start && this.board) {
        const a = this.start,
          b = scenePoint;
        this.start = undefined;
        this.end = undefined;
        c.requestRenderAll();
        const { width, height } = this.board.artboard;
        if (a.x < 0 || a.y < 0 || a.x >= width || a.y >= height) return;
        const endX = Math.max(0, Math.min(width, b.x)),
          endY = Math.max(0, Math.min(height, b.y));
        const w = Math.abs(a.x - endX),
          h = Math.abs(a.y - endY);
        if (w < 1 || h < 1) return;
        const pixel = this.board.background
          .getContext('2d')!
          .getImageData(
            Math.floor((a.x * this.board.background.width) / width),
            Math.floor((a.y * this.board.background.height) / height),
            1,
            1
          ).data;
        const fill =
          '#' +
          Array.from(pixel.slice(0, 3), (v) => v.toString(16).padStart(2, '0'))
            .join('')
            .toUpperCase();
        const id = crypto.randomUUID();
        this.setTool('select');
        this.commit(
          [
            ...this.nodes,
            {
              id,
              kind: 'mask',
              name: '마스킹',
              origin: 'drawn',
              source: null,
              bbox: {
                x: Math.min(a.x, endX),
                y: Math.min(a.y, endY),
                w,
                h,
                rotation: 0,
              },
              style: { ...plain, fill },
              text: null,
            },
          ],
          [id]
        );
      }
    });
    const options = { signal: this.events.signal };
    window.addEventListener('keydown', this.key, options);
    window.addEventListener(
      'keyup',
      (e) => {
        if (e.code === 'Space') this.endPan();
      },
      options
    );
    window.addEventListener('blur', () => this.endPan(), options);
  }
  get ids() {
    return this.canvas.getActiveObjects().map((o) => o.dyh!.id);
  }
  get active() {
    const ids = this.ids;
    return ids.length === 1
      ? this.nodes.find((n) => n.id === ids[0])
      : undefined;
  }
  get canUndo() {
    return !this.locked && !this.readonly && this.past.length > 0;
  }
  get canRedo() {
    return !this.locked && !this.readonly && this.future.length > 0;
  }
  get dirty() {
    return !!this.board && (this.nodes !== this.board.original || this.annotations.length > 0);
  }
  get canGroup() {
    return this.ids.length >= 2;
  }
  get canUngroup() {
    const ids = this.ids;
    return this.nodes.some((n) => n.groupId && ids.includes(n.id));
  }
  groupName(id: string) {
    return this.names.get(id) ?? '그룹';
  }
  /** 지금 리프가 쓰는 그룹 이름표(아래 → 위 첫 등장 순). 자동 저장·내보내기에 쓴다. */
  groupList(): GroupInfo[] {
    const out = new Map<string, GroupInfo>();
    for (const n of this.nodes)
      if (n.groupId && !out.has(n.groupId))
        out.set(n.groupId, { id: n.groupId, name: this.groupName(n.groupId) });
    return [...out.values()];
  }
  /** 이름표가 없는 그룹(파츠에서 놓음·깨진 저장본)에 다음 `그룹 N`을 붙인다. */
  private nameGroups(nodes: Leaf[]) {
    for (const n of nodes)
      if (n.groupId && !this.names.has(n.groupId))
        this.names.set(n.groupId, nextGroupName(this.names.values()));
  }
  /** 지금 프레임의 편집 상태(전환으로 떠날 때 세션이 보관한다). 배열은 불변 값이라 그대로 넘긴다. */
  snapshot(): EditorState {
    return {
      board: this.board,
      nodes: this.nodes,
      annotations: this.annotations,
      past: [...this.past],
      future: [...this.future],
      names: new Map(this.names),
    };
  }
  /** 보관했던 프레임 편집 상태로 돌아간다(실행 취소 기록 포함). 보드가 없으면 비운다. */
  resume(state: EditorState) {
    if (state.board) this.open(state.board, state);
    else this.clear();
  }
  /**
   * `nodes`를 주면 자동 저장에서 복구한 편집 상태로 연다(실행 취소 기록은 비운다).
   * `groups`는 함께 저장했던 그룹 이름표.
   */
  load(board: Board, nodes = board.original, groups: GroupInfo[] = [], annotations: Annotation[] = []) {
    this.open(board, { nodes, annotations, names: new Map(groups.map((g) => [g.id, g.name])), past: [], future: [] });
  }
  private open(board: Board, { nodes, annotations, names, past, future }: EditorState) {
    this.cancelDrawing();
    this.epoch++;
    this.clip = undefined;
    this.board = board;
    this.past = past;
    this.future = future;
    this.nodes = nodes;
    this.annotations = annotations;
    this.picked = this.current = undefined;
    this.names = new Map(names);
    this.nameGroups(nodes);
    this.backdrops.clear();
    this.glassWant.clear();
    this.canvas.backgroundImage = new FabricImage(board.background, {
      scaleX: board.artboard.width / board.background.width,
      scaleY: board.artboard.height / board.background.height,
      left: 0,
      top: 0,
      originX: 'left',
      originY: 'top',
      selectable: false,
      evented: false,
    });
    this.setTool('select');
    this.draw([]);
    this.fit();
    this.onChange?.();
  }
  /** 빈 편집기로 되돌린다(보드 없는 프로젝트로 전환할 때). */
  clear() {
    this.cancelDrawing();
    this.epoch++;
    this.clip = undefined;
    this.board = undefined;
    this.past = [];
    this.future = [];
    this.nodes = [];
    this.annotations = [];
    this.picked = this.current = undefined;
    this.names = new Map();
    this.backdrops.clear();
    this.glassWant.clear();
    this.canvas.backgroundImage = undefined;
    this.setTool('select');
    this.draw([]);
    this.fit();
    this.onChange?.();
  }
  zoomAt(scale: number, point = this.canvas.getCenterPoint()) {
    if (!this.board || this.locked || this.viewLoading || Number.isNaN(scale)) return;
    this.canvas.zoomToPoint(point, Math.max(0.1, Math.min(4, scale)));
    this.notify();
  }
  fit() {
    if (this.readonly && this.board) {
      // 미리보기: 아트보드 전체가 보이게 축소하고 무대 가운데에 둔다(확대는 100%까지).
      // 수동 줌 최소치(0.1)는 적용하지 않는다: 초장형 프레임도 잘리지 않게 한다(양수 하한만 둔다).
      const { width, height } = this.board.artboard;
      const z = Math.max(
        0.001,
        Math.min(1, (this.canvas.width - 32) / width, (this.canvas.height - 32) / height)
      );
      this.canvas.setViewportTransform([
        z,
        0,
        0,
        z,
        (this.canvas.width - width * z) / 2,
        (this.canvas.height - height * z) / 2,
      ]);
      this.notify();
      return;
    }
    const z = Math.max(
      0.1,
      Math.min(
        4,
        (this.canvas.width - 32) / (this.board?.artboard.width || 1440)
      )
    );
    this.canvas.setViewportTransform([z, 0, 0, z, 16, 16]);
    this.notify();
  }
  select(ids: string[]) {
    const c = this.canvas;
    if (ids.length && this.tool === 'mark') this.picked = this.current = undefined;
    c.discardActiveObject();
    const objs = c.getObjects().filter((o) => ids.includes(o.dyh!.id));
    if (objs.length === 1) c.setActiveObject(objs[0]);
    if (objs.length > 1) {
      const selection = new ActiveSelection(objs, {
        canvas: c,
        lockRotation: true,
      });
      selection.setControlsVisibility({ mtr: false });
      c.setActiveObject(selection);
    }
    // 하나만 고른 상태는 그룹 안 개별 선택이다(묶음 클릭은 늘 2개 이상을 고른다).
    this.solo = objs.length === 1 ? ids[0] : undefined;
    c.requestRenderAll();
    this.notify();
  }
  /** 그룹 구성원 하나만 잡힌 선택을 그룹 전체로 넓힌다. 개별 선택(`solo`)은 그대로 둔다. */
  private widen() {
    const ids = this.ids;
    if (!ids.length || (ids.length === 1 && ids[0] === this.solo)) return;
    const wide = expandSelection(this.nodes, ids);
    if (wide.length !== ids.length) this.select(wide);
  }
  /** 화면 좌표 아래 맨 위 리프 */
  private leafAt(e: Event) {
    const c = this.canvas;
    const { target } = c.searchPossibleTargets(
      c.getObjects(),
      c.getScenePoint(e as PointerEvent)
    );
    return target && this.nodes.find((n) => n.id === target.dyh?.id);
  }
  // 보드 밖으로 내보내지 않는다. 리프는 불변 스냅샷이며 이미지 객체는 그대로 공유한다.
  private clip?: { mark: boolean; leaves: Leaf[] };
  get editingElementsAllowed() {
    return !!this.board && !this.locked && !this.readonly && !this.readonlyPreview && !this.viewLoading &&
      !this.space && !this.writing && !this.gesture && this.drawingEnabled &&
      (this.tool === 'select' || (this.tool === 'mark' && this.markEnabled)) &&
      !(this.canvas.getActiveObject() as Textbox)?.isEditing;
  }
  get canPaste() {
    return this.editingElementsAllowed && !!this.clip && (!this.clip.mark || this.tool === 'mark');
  }
  get selectedElements() {
    const at = this.tool === 'mark' && this.picked;
    if (at) {
      const a = this.annotations.find(a => a.id === at.id);
      return a ? pickedLeaves(a, at.part) : [];
    }
    const ids = new Set(this.ids);
    return this.nodes.filter(n => ids.has(n.id));
  }
  private insideBoard(point: Point) {
    const board = this.board?.artboard;
    return !!board && point.x >= 0 && point.y >= 0 && point.x < board.width && point.y < board.height;
  }
  elementContext(event: MouseEvent) {
    if (!this.editingElementsAllowed || event.target !== this.canvas.upperCanvasEl) return false;
    const point = this.scenePoint(event.clientX, event.clientY);
    if (!this.insideBoard(point)) return false;
    const mark = this.tool === 'mark' && !this.hidden && hitAnnotation(this.annotations, point, this.slack());
    if (mark) {
      this.current = undefined;
      this.pickMark(mark.id, mark.part);
    } else {
      const hit = this.leafAt(event);
      if (!hit && !this.canPaste) return false;
      if (!hit) {
        this.picked = this.current = undefined;
        this.select([]);
      } else if (!this.ids.includes(hit.id)) this.select(expandSelection(this.nodes, [hit.id]));
    }
    return true;
  }
  elementAction(action: 'copy' | 'cut' | 'delete' | 'paste', point?: Point) {
    if (!this.editingElementsAllowed) return false;
    if (action === 'paste') {
      if (!this.canPaste || !this.clip || (point && !this.insideBoard(point))) return false;
      const { mark, leaves } = this.clip;
      const box = boundsOf(leaves);
      const groups = new Map<string, string>();
      const copies = leaves.map(n => {
        const copy = shifted(n, point ? point.x - box.x : 10, point ? point.y - box.y : 10);
        copy.id = crypto.randomUUID();
        if (n.groupId) {
          if (!groups.has(n.groupId)) groups.set(n.groupId, crypto.randomUUID());
          copy.groupId = groups.get(n.groupId);
        }
        return copy;
      });
      if (mark) {
        const id = crypto.randomUUID();
        this.canvas.discardActiveObject();
        this.hidden = false;
        this.current = undefined;
        this.picked = { id };
        this.commitMarks([...this.annotations, {
          id, marks: copies.filter(n => !n.text), note: copies.find(n => n.text) ?? null,
        }]);
      } else {
        this.nameGroups(copies);
        this.commit([...this.nodes, ...copies], copies.map(n => n.id));
      }
      return true;
    }
    const leaves = this.selectedElements;
    if (!leaves.length) return false;
    const at = this.tool === 'mark' && this.picked;
    if (action !== 'delete') this.clip = { mark: !!at, leaves };
    if (action !== 'copy') {
      if (at) this.removeMarks(at);
      else {
        const selected = new Set(leaves);
        this.commit(this.nodes.filter(n => !selected.has(n)), []);
      }
    }
    return true;
  }
  get localSelection() {
    const note = this.tool === 'mark' && this.picked
      ? this.annotations.find(a => a.id === this.picked!.id) : undefined;
    if (!note) return { targets: this.selectedElements, prompt: '' };
    // One request may contain several marks. Prefer enclosed centers over a panel
    // behind the mark. A small mark inside an element targets the topmost hit.
    const ids = note.marks.flatMap(({bbox:m}) => {
      const inside = this.nodes.filter(({bbox:b}) =>
        b.x+b.w/2 >= m.x && b.x+b.w/2 <= m.x+m.w &&
        b.y+b.h/2 >= m.y && b.y+b.h/2 <= m.y+m.h && b.w*b.h <= m.w*m.h);
      if (inside.length) return inside.map(n => n.id);
      const hit = this.nodes.slice().reverse().find(({bbox:b}) =>
        m.x+m.w/2 >= b.x && m.x+m.w/2 <= b.x+b.w &&
        m.y+m.h/2 >= b.y && m.y+m.h/2 <= b.y+b.h);
      return hit ? [hit.id] : [];
    });
    const picked = new Set(expandSelection(this.nodes, ids));
    return { targets:this.nodes.filter(n=>picked.has(n.id)), prompt:note.note?.text?.content ?? '' };
  }
  async localEdit(targets: Leaf[], prompt: string, port: number, model: string, signal: AbortSignal) {
    const {epoch, nodes, annotations, tool} = this;
    const check = () => {
      signal.throwIfAborted();
      const current = this.localSelection.targets;
      if (!this.editingElementsAllowed || epoch !== this.epoch || nodes !== this.nodes ||
          annotations !== this.annotations || tool !== this.tool || !targets.length ||
          targets.length !== current.length || targets.some((n,i)=>n !== current[i]))
        throw Error('편집 대상이 바뀌었어요. 다시 선택해 주세요.');
    };
    check();
    const command = await requestEdit(targets,prompt,port,model,signal);
    check();
    if (command.group) {
      const ids = targets.map(n => n.id);
      if (expandSelection(nodes,ids).length !== ids.length)
        throw Error('묶음 전체를 선택해 주세요.');
      const next = command.group === 'join' ? groupNodes(nodes,ids,crypto.randomUUID()) : ungroupNodes(nodes,ids);
      if (next === nodes) throw Error('변경할 묶음이 없어요.');
      this.nameGroups(next);
      this.commit(next,this.ids);
      return;
    }
    const edits = editSelection(targets,command);
    const {width,height} = this.board!.artboard;
    for (const {bbox:b} of edits.values()) {
      if (b.x+b.w <= 0 || b.y+b.h <= 0 || b.x >= width || b.y >= height)
        throw Error('요소가 화면 밖으로 나가요. 이동 거리나 간격을 줄여 주세요.');
    }
    this.commit(nodes.map(n=>edits.get(n) ?? n), this.ids);
  }
  resizeElements(w: number, h: number) {
    const leaves = this.selectedElements;
    if (!this.editingElementsAllowed || !leaves.length || ![w,h].every(v => Number.isFinite(v) && v >= 1)) return;
    const b = boundsOf(leaves);
    const sx = w / b.w, sy = h / b.h;
    if (!Number.isFinite(sx) || !Number.isFinite(sy)) return;
    const resize = (n: Leaf): Leaf => {
      const box = n.bbox;
      const bbox = { ...box, x: b.x + (box.x - b.x) * sx, y: b.y + (box.y - b.y) * sy,
        w: leaves.length === 1 ? w : Math.max(1, box.w * sx),
        h: leaves.length === 1 ? h : Math.max(1, box.h * sy) };
      if (n.drawing?.type === 'textBox')
        return fitText({ ...n, bbox, drawing: { ...n.drawing, minHeight: bbox.h } });
      if (this.picked && n.text)
        return fitText({ ...n, bbox, text: { ...n.text, fontSize: w } });
      return { ...n, bbox };
    };
    if (this.picked) this.commitMarks(mapLeaves(this.annotations, this.picked, resize));
    else {
      const selected = new Set(leaves);
      this.commit(this.nodes.map(n => selected.has(n) ? resize(n) : n));
    }
  }
  private pressGroup(e: PointerEvent) {
    const c = this.canvas;
    if (this.tool !== 'select' || e.button || e.shiftKey || c.skipTargetFind || !this.board) return;
    // 지금 선택의 크기 조절 손잡이를 잡는 중이면 건드리지 않는다.
    if (c.getActiveObject()?.findControl(c.getViewportPoint(e))) return;
    const hit = this.leafAt(e);
    if (!hit?.groupId || hit.id === this.solo) return;
    const ids = this.ids;
    const members = this.nodes
      .filter((n) => n.groupId === hit.groupId)
      .map((n) => n.id);
    if (members.every((id) => ids.includes(id))) return;
    this.select(members);
  }
  private rendered = new Map<string, { node: Leaf; object: FabricObject }>();
  private draw(ids: string[]) {
    const c = this.canvas;
    c.discardActiveObject();
    const live = new Set(this.nodes.map((n) => n.id));
    for (const [id, entry] of this.rendered) {
      if (!live.has(id)) {
        c.remove(entry.object);
        this.rendered.delete(id);
        this.backdrops.delete(id);
      }
    }
    this.nodes.forEach((node, index) => {
      let entry = this.rendered.get(node.id);
      if (entry?.node !== node) {
        if (entry) c.remove(entry.object);
        entry = { node, object: objectFor(node, this.backdropFor(node)) };
        if (this.board && (node.drawing || node.origin === 'drawn' && node.kind !== 'mask')) {
          const { width, height } = this.board.artboard;
          entry.object.clipPath = new Rect({
            absolutePositioned: true, originX: 'left', originY: 'top',
            left: 0, top: 0, width, height, strokeWidth: 0,
          });
        }
        this.rendered.set(node.id, entry);
        c.add(entry.object);
      }
      if (c.item(index) !== entry.object) c.moveObjectTo(entry.object, index);
    });
    this.select(ids);
  }
  /**
   * 글래스 리프의 흐림 그림. 지금 키로 만든 것이 있으면 그것(실패면 null),
   * 없으면 undefined를 돌려주고 새로 만들기를 요청한다(그동안은 반투명 채움만 보인다).
   */
  private backdropFor(node: Leaf) {
    const key = glassKey(node);
    if (!key || !this.board) return undefined;
    const hit = this.backdrops.get(node.id);
    if (hit?.key === key) return hit.image;
    if (this.glassWant.get(node.id)?.key !== key) void this.requestBackdrop(node, key);
    return undefined;
  }
  private async requestBackdrop(node: Leaf, key: string) {
    const board = this.board!,
      id = node.id,
      seq = ++this.glassSeq;
    this.glassWant.set(id, { seq, key });
    let image: HTMLCanvasElement | null = null;
    try {
      image = await blurBackdrop(board, node);
    } catch {
      image = null;
    }
    this.glassSettled++;
    // 늦게 도착한 결과 버리기: 다른 보드·프로젝트로 바뀌었거나, 더 새 요청이 있거나,
    // 그 사이 상자가 지워지거나 옮겨지거나 흐림·곡률이 바뀌었으면 쓰지 않는다.
    if (this.board !== board || this.glassWant.get(id)?.seq !== seq) return;
    this.glassWant.delete(id);
    const current = this.nodes.find((n) => n.id === id);
    if (!current || glassKey(current) !== key) return;
    this.backdrops.set(id, { key, image });
    const entry = this.rendered.get(id);
    if (image && entry && setBackdrop(entry.object, image, current.bbox))
      this.canvas.requestRenderAll();
    if (!image) this.onGlassError?.('배경 흐림을 만들지 못해 반투명 채움만 보여요');
  }
  /** 테스트·진단용: 지금 키(`want`)와 적용된 흐림 그림의 키(`applied`) */
  glassStatus(id: string) {
    const n = this.nodes.find((n) => n.id === id);
    const want = n ? glassKey(n) : null,
      hit = this.backdrops.get(id);
    const state = !want
      ? 'none'
      : hit?.key !== want
        ? 'pending'
        : hit.image
          ? 'ready'
          : 'failed';
    return { state, want, applied: hit?.key ?? null };
  }
  /**
   * 잠금을 켜고 끈다. 잠긴 동안 캔버스 대상 찾기를 꺼 새 선택·끌기를 막는다. 지금 선택은 지우지 않는다
   * (전환이 실패하면 선택 값까지 그대로 남아야 한다, F4-2 §2.4).
   */
  setLocked(locked: boolean) {
    if (this.locked === locked) return;
    if (locked) this.finishWriting();
    this.locked = locked;
    this.setTool(this.tool);
  }
  private refit = false;
  private commitText(target: FabricObject) {
    const n = this.nodes.find((n) => n.id === target.dyh?.id);
    if (n?.text && target instanceof Textbox && n.text.content !== target.text)
      this.update(n.id, { text: { ...n.text, content: target.text } });
  }
  /** 그리기·AI 표시에 적던 글을 확정한다. 잠금·연결 끊김이 입력 칸을 없애기 전에 불러야 글이 사라지지 않는다. */
  finishWriting() {
    this.writing?.blur();
    const field = document.activeElement;
    if (field instanceof HTMLElement && field.matches('.annotations :is(textarea,input)')) field.blur();
  }
  /**
   * 코드에서 캔버스 글자 편집을 확정한다. `exitEditing()`은 종료 이벤트 안에서 다시 그려 떼어 낸 글자 객체를
   * Fabric이 이어서 쓰다 예외를 내므로, 이벤트 없이 끝낸 뒤 한 번만 기록한다.
   */
  finishText() {
    this.finishWriting();
    const active = this.canvas.getActiveObject();
    if (!(active instanceof Textbox) || !active.isEditing) return;
    active.exitEditingImpl();
    this.commitText(active);
  }
  /**
   * 미리보기 읽기 전용을 켜고 끈다(F4-3 §1). 켤 때는 진행 중인 글자 편집을 먼저 확정한 뒤(저장 대상 편집 1건)
   * 선택·핸들·그리던 마스킹을 지운다. 모드 전환 자체는 리프·이력을 바꾸지 않는다.
   */
  setReadonly(on: boolean) {
    if (this.readonly === on) return;
    if (on) {
      this.finishText();
      this.endPan();
      this.pan = undefined;
      this.canvas.discardActiveObject();
      this.solo = undefined;
      this.readonly = true;
      this.tool = 'select';
    } else {
      this.readonly = false;
      this.refit = true;
    }
    this.setTool(this.tool);
    this.canvas.requestRenderAll();
    this.fit();
  }
  private get step(): Step {
    return { nodes: this.nodes, annotations: this.annotations };
  }
  private record() {
    this.past.push(this.step);
    if (this.past.length > 50) this.past.shift();
    this.future = [];
  }
  private commit(next: Leaf[], ids = this.ids) {
    if (this.locked || this.readonly) return;
    this.record();
    // 삭제 등으로 구성원이 1개만 남은 그룹은 없앤다.
    this.nodes = tidy(next);
    this.draw(ids);
    this.onChange?.();
  }
  /** 화면(client) 좌표를 아트보드 기준 씬 좌표로 바꾼다(확대·이동 반영). */
  scenePoint(clientX: number, clientY: number) {
    const r = this.canvas.upperCanvasEl.getBoundingClientRect();
    return new Point(clientX - r.left, clientY - r.top).transform(
      util.invertTransform(this.canvas.viewportTransform)
    );
  }
  /** 새 리프를 맨 위에 추가하고 선택한다. 실행 취소 한 단계로 묶인다. */
  insert(leaves: Leaf[]) {
    if (!this.board || !leaves.length || this.locked || this.readonly) return;
    this.setTool('select');
    this.nameGroups(leaves);
    this.commit(
      [...this.nodes, ...leaves],
      leaves.map((n) => n.id)
    );
  }
  update(id: string, patch: Partial<Leaf>) {
    this.commit(
      this.nodes.map(n => {
        if (n.id !== id) return n;
        const next = {...n,...patch};
        if (next.drawing?.type === 'textBox') {
          if (patch.bbox && patch.bbox.h !== n.bbox.h)
            next.drawing = {...next.drawing,minHeight:patch.bbox.h};
          return fitText(next);
        }
        return patch.text && n.origin === 'drawn' ? fitText(next) : next;
      }),
      [id]
    );
  }
  /**
   * 맞춤선 기준: 끄는 대상(또는 다중 선택의 구성원)을 뺀 화면 안 리프의 바깥 상자 + 아트보드.
   * 리프가 Fabric Group(글자·아이콘 묶음)이어도 안쪽 조각이 아니라 리프 상자에 붙게 한다.
   */
  private snapTargets(target: FabricObject) {
    const moving = new Set<FabricObject>(
      target instanceof ActiveSelection ? target.getObjects() : [target]
    );
    const out = new Set<FabricObject>();
    for (const o of this.canvas.getObjects())
      if (o.visible && !moving.has(o) && o.isOnScreen()) out.add(o);
    // 배경 이미지는 아트보드와 같은 크기·원점이라 가장자리·가운데가 곧 아트보드의 것이다.
    const artboard = this.canvas.backgroundImage;
    if (artboard) out.add(artboard);
    return out;
  }
  /**
   * 선택한 리프를 정렬·분산한다(FR-ALN-01). 바뀐 값이 없으면 기록하지 않는다
   * (실행 취소 단계·자동 저장이 늘지 않음, `reorder`와 같은 규칙).
   */
  align(mode: AlignMode) {
    const ids = this.ids;
    const picked = this.nodes.filter((n) => ids.includes(n.id));
    const moved = alignBoxes(
      picked.map((n) => n.bbox),
      mode
    );
    const next = new Map(picked.map((n, i) => [n.id, moved[i]]));
    let changed = false;
    const nodes = this.nodes.map((n) => {
      const b = next.get(n.id);
      if (!b || (b.x === n.bbox.x && b.y === n.bbox.y)) return n;
      changed = true;
      return { ...n, bbox: b };
    });
    if (changed) this.commit(nodes, ids);
  }
  /**
   * 고른 리프를 새 그룹 하나로 묶는다(FR-GRP-01, `Ctrl+G`). 실행 취소 1단계.
   * 이미 그 묶음 하나뿐이면 기록하지 않는다.
   */
  group() {
    if (this.locked || this.readonly) return;
    const ids = this.ids;
    const id = crypto.randomUUID();
    const next = groupNodes(this.nodes, ids, id);
    if (next === this.nodes) return;
    this.names.set(id, nextGroupName(this.names.values()));
    this.commit(next, ids);
  }
  /** 고른 리프가 속한 그룹을 푼다(`Ctrl+Shift+G`). 요소들은 선택된 채 남는다. */
  ungroup() {
    const ids = this.ids;
    const next = ungroupNodes(this.nodes, ids);
    if (next === this.nodes) return;
    // 하나만 골라 풀어도 풀린 그룹의 모든 요소를 선택해 둔다(ungroupNodes는 같은 순서로 바뀐 것만 새 객체).
    const freed = this.nodes.filter((n, i) => n !== next[i]).map((n) => n.id);
    this.commit(next, [...new Set([...ids, ...freed])]);
  }
  private capture() {
    const ids = this.ids;
    this.canvas.discardActiveObject();
    const changed = new Map<string, FabricObject>(
      this.canvas
        .getObjects()
        .filter((o) => ids.includes(o.dyh!.id))
        .map((o) => [o.dyh!.id, o])
    );
    this.commit(
      this.nodes.map((n) => {
        const obj = changed.get(n.id);
        if (!obj) return n;
        const b = obj.getBoundingRect();
        // Compare with the untouched object: a text glyph run may sit inside its box.
        const o = objectFor(n).getBoundingRect();
        const next = {
          ...n,
          bbox: {
            ...n.bbox,
            x: n.bbox.x + b.left - o.left,
            y: n.bbox.y + b.top - o.top,
            w: Math.max(1, (n.bbox.w * b.width) / o.width),
            h: Math.max(1, (n.bbox.h * b.height) / o.height),
          },
        };
        if (next.drawing?.type === 'textBox') {
          if (Math.abs(next.bbox.h-n.bbox.h) > 0.01)
            next.drawing = {...next.drawing,minHeight:next.bbox.h};
          return fitText(next);
        }
        return next;
      }),
      ids
    );
  }
  undo(redo = false) {
    if (this.locked || this.readonly) return;
    const from = redo ? this.future : this.past,
      to = redo ? this.past : this.future;
    if (from.length) {
      const ids = this.ids;
      to.push(this.step);
      const { nodes, annotations } = from.pop()!;
      const before = this.annotations;
      if (annotations !== before) {
        this.annotations = annotations;
        this.hidden = false;
        this.settlePick();
        if (this.annotations.find((a) => a.id === this.current)?.note) this.current = undefined;
        // 글을 취소했거나 표시를 다시 실행했으면 그 요청에 이어서 적는다. 전부터 글 없이 둔 요청은 다시 열지 않는다.
        if (this.tool === 'mark')
          this.current ??= [...annotations].reverse().find((a) => {
            const prior = before.find((b) => b.id === a.id);
            return !a.note && (prior ? prior.note : redo);
          })?.id;
      }
      this.nodes = nodes;
      this.draw(ids);
      this.onChange?.();
    }
  }
  drawTool: DrawTool = 'rect';
  private drawingEnabled = false;
  private gesture?: { pointer: number; path: Point[]; shift: boolean; move?: boolean };
  private markEnabled = false;
  /** 다음 표시·글이 들어갈 요청. 없으면 새 요청을 만든다. */
  private current?: string;
  picked?: Picked;
  /** 표시 숨기기: 보기만 바꾸고 저장하지 않는다. */
  hidden = false;
  /** 미리보기·비교에서는 숨기기 설정과 관계없이 그리지 않는다. */
  private concealed = false;
  private markObjects = new WeakMap<Leaf, FabricObject>();
  private writing?: HTMLTextAreaElement;

  allowDrawing(enabled: boolean) {
    this.drawingEnabled = enabled;
    if (!enabled && this.tool !== 'mark') {
      this.cancelDrawing();
      if (this.tool === 'draw') this.setTool('select');
    }
  }
  allowAnnotating(enabled: boolean) {
    this.markEnabled = enabled;
    if (!enabled && this.tool === 'mark') this.setTool('select');
  }
  /** 지금 도구가 `그리기`(시안 요소) 또는 `AI 표시`인지 */
  private get inking() {
    return this.tool === 'draw' || this.tool === 'mark';
  }
  private get inkEnabled() {
    return this.tool === 'mark' ? this.markEnabled : this.drawingEnabled;
  }
  chooseDrawing(tool: DrawTool, mode: 'draw' | 'mark' = 'draw') {
    if (!(mode === 'mark' ? this.markEnabled : this.drawingEnabled)) return;
    this.cancelDrawing();
    this.drawTool = tool;
    if (mode === 'mark') {
      this.canvas.discardActiveObject();
      this.hidden = false;
    }
    this.setTool(mode);
    this.canvas.requestRenderAll();
  }

  // ── AI 표시(EDIT-3) ──
  get markLocked() {
    return !this.markEnabled || this.locked || this.readonly;
  }
  /** `표시 추가` 중인 요청 id */
  get adding() {
    const a = this.annotations.find((a) => a.id === this.current);
    return a?.note ? a.id : undefined;
  }
  /** 사라진 요청·표시를 가리키는 선택을 정리한다. */
  private settlePick() {
    const find = (id?: string) => this.annotations.find((a) => a.id === id);
    if (!find(this.current)) this.current = undefined;
    const a = find(this.picked?.id);
    if (!a) this.picked = undefined;
    else if (!pickedLeaves(a, this.picked!.part).length) this.picked = { id: a.id };
  }
  private commitMarks(next: Annotation[]) {
    if (this.markLocked) return;
    this.record();
    this.annotations = next.filter((a) => a.marks.length || a.note);
    this.settlePick();
    this.canvas.requestRenderAll();
    this.notify();
    this.onChange?.();
  }
  /** 요청(또는 그 안의 하나)을 고른다. 고칠 수 있으면 표시 도구로 바꿔 캔버스에서도 이어서 조작한다. */
  pickMark(id?: string, part?: string) {
    if (id && !this.markLocked && this.tool !== 'mark') this.chooseDrawing('rect', 'mark');
    if (id) this.canvas.discardActiveObject();
    if (this.current !== id) this.current = undefined;
    this.picked = id ? { id, part } : undefined;
    if (id) this.hidden = false;
    this.canvas.requestRenderAll();
    this.notify();
  }
  hideMarks(hidden: boolean) {
    this.hidden = hidden;
    this.canvas.requestRenderAll();
    this.notify();
  }
  concealMarks(on: boolean) {
    if (this.concealed === on) return;
    this.concealed = on;
    this.canvas.requestRenderAll();
  }
  /** 이미 글이 있는 요청에 표시를 더 붙인다. */
  addMarks(id: string) {
    const tool = ['text', 'textBox', 'erase'].includes(this.drawTool) ? 'rect' : this.drawTool;
    this.chooseDrawing(tool, 'mark');
    this.picked = undefined;
    this.current = id;
    this.notify();
  }
  editMarks(at: Picked, fn: (n: Leaf) => Leaf) {
    this.commitMarks(mapLeaves(this.annotations, at, (n) => (n.text ? fitText(fn(n)) : fn(n))));
  }
  removeMarks(at: Picked) {
    const out = detach(this.annotations, at);
    if (out) this.commitMarks(out.rest);
  }
  /** 고른 하나를 새 요청으로 떼어 낸다. */
  separateMark(at: Picked) {
    const out = detach(this.annotations, at);
    if (!out || this.markLocked) return;
    const id = crypto.randomUUID();
    this.picked = { id };
    this.commitMarks([...out.rest, { id, marks: out.marks, note: out.note }]);
  }
  /** 고른 것을 다른 요청에 옮겨 붙인다. 글은 요청마다 하나라 둘 다 글이 있으면 받지 않는다. */
  connectMark(at: Picked, to: string) {
    const out = detach(this.annotations, at);
    const target = this.annotations.find((a) => a.id === to);
    if (!out || !target || to === at.id || (out.note && target.note) || this.markLocked) return;
    this.picked = { id: to };
    this.commitMarks(
      out.rest.map((a) =>
        a.id === to ? { ...a, marks: [...a.marks, ...out.marks], note: a.note ?? out.note } : a
      )
    );
  }
  /** 속성 칸에서 글을 고치거나, 글 없는 요청에 첫 글을 붙인다. 공백만이면 바꾸지 않는다. */
  noteText(id: string, content: string) {
    const a = this.annotations.find((a) => a.id === id);
    if (!a || !content.trim() || content === a.note?.text!.content) return;
    const { x, y, h } = boundsOf(leavesOf(a));
    const note = a.note ?? this.newMark('text', [new Point(x, y + h + 8)])!;
    this.setNote(id, note, { ...note.text!, content });
  }
  private newMark(tool: DrawTool, path: Point[], shift = false) {
    return makeLeaf(tool, path, shift, undefined, MARK_COLOR);
  }
  /** 글을 확정한다. `id`가 없으면 글만 있는 새 요청이다. 글이 시안 밖으로 잘리지 않게 안으로 당긴다. */
  private setNote(id: string | undefined, leaf: Leaf, text: TypeStyle) {
    const { width, height } = this.board!.artboard;
    let note = fitText({ ...leaf, text });
    if (note.bbox.w > width)
      note = fitText({
        ...note,
        kind: 'box',
        name: drawNames.textBox,
        bbox: { ...note.bbox, w: width },
        drawing: { type: 'textBox', padding: 8, minHeight: note.bbox.h },
      });
    const inside = (v: number, size: number, max: number) => Math.max(0, Math.min(v, max - size));
    const b = note.bbox;
    note = { ...note, bbox: { ...b, x: inside(b.x, b.w, width), y: inside(b.y, b.h, height) } };
    this.current = undefined;
    this.commitMarks(
      id
        ? this.annotations.map((a) => (a.id === id ? { ...a, note } : a))
        : [...this.annotations, { id: crypto.randomUUID(), marks: [], note }]
    );
  }
  private startNote(leaf: Leaf) {
    const open = this.annotations.find((a) => a.id === this.current && !a.note)?.id;
    this.write(leaf, (text) => this.setNote(open, leaf, text));
  }
  private slack() {
    return 5 / this.canvas.getZoom();
  }
  /** 표시 도구에서 끌지 않고 누른 자리: 글 쓰기 → 표시 고르기 → 고르기 끝내기 순으로 정한다. */
  private pressMark(p: Point, event: PointerEvent) {
    const open = this.annotations.find((a) => a.id === this.current);
    const hit = this.hidden ? null : hitAnnotation(this.annotations, p, this.slack());
    if (!open && !hit && this.drawTool !== 'text') {
      const leaf = this.leafAt(event);
      if (leaf) {
        const ids = expandSelection(this.nodes, [leaf.id]);
        return this.select(event.shiftKey ? [...new Set([...this.ids, ...ids])] : ids);
      }
      if (this.ids.length) return this.select([]);
    }
    this.canvas.discardActiveObject();
    if (open?.note) this.current = undefined;
    else if (!open && hit) {
      const same = this.picked?.id === hit.id && this.picked.part === hit.part;
      if (!same) this.picked = { id: hit.id };
    } else if (!open && this.picked) this.picked = undefined;
    else {
      this.hidden = false;
      return this.startNote(this.newMark('text', [p])!);
    }
    this.canvas.requestRenderAll();
    this.notify();
  }
  private endMark(g: { path: Point[]; shift: boolean; move?: boolean }, event: PointerEvent) {
    const a = g.path[0],
      b = g.path[g.path.length - 1];
    const zoom = this.canvas.getZoom();
    const free = !g.move && (this.drawTool === 'pen' || this.drawTool === 'highlighter');
    const still = free
      ? g.path.every((p) => Math.hypot(p.x - a.x, p.y - a.y) * zoom < 4)
      : Math.hypot(b.x - a.x, b.y - a.y) * zoom < 4;
    if (!still || this.current || this.drawTool === 'text') this.hidden = false;
    if (g.move && !still && this.picked)
      return this.commitMarks(mapLeaves(this.annotations, this.picked, (n) => shifted(n, b.x - a.x, b.y - a.y)));
    if (this.drawTool === 'erase' && !g.move) {
      const next = this.annotations.map((r) => {
        const marks = r.marks.filter((n) => !erased(n, g.path));
        return marks.length === r.marks.length ? r : { ...r, marks };
      });
      if (next.some((r, i) => r !== this.annotations[i])) this.commitMarks(next);
      return;
    }
    if (still || this.drawTool === 'text') return this.pressMark(a, event);
    const leaf = this.newMark(this.drawTool, g.path, g.shift);
    if (!leaf) return;
    this.canvas.discardActiveObject();
    this.picked = undefined;
    if (leaf.text) {
      if (this.adding) this.current = undefined;
      return this.startNote(leaf);
    }
    const id = this.current ?? crypto.randomUUID();
    const next = this.current
      ? this.annotations.map((r) => (r.id === id ? { ...r, marks: [...r.marks, leaf] } : r))
      : [...this.annotations, { id, marks: [leaf], note: null }];
    this.current = id;
    this.commitMarks(next);
  }
  private inside(ctx: CanvasRenderingContext2D, paint: () => void) {
    ctx.save();
    ctx.transform(...this.canvas.viewportTransform);
    if (this.board) {
      ctx.beginPath();
      ctx.rect(0, 0, this.board.artboard.width, this.board.artboard.height);
      ctx.clip();
    }
    paint();
    ctx.restore();
  }
  private paintMarks(ctx: CanvasRenderingContext2D) {
    if (this.hidden || this.concealed || !this.annotations.length) return;
    const g = this.gesture?.move ? this.gesture.path : null;
    const dx = g ? g[g.length - 1].x - g[0].x : 0,
      dy = g ? g[g.length - 1].y - g[0].y : 0;
    const { picked } = this;
    this.inside(ctx, () => {
      for (const a of this.annotations)
        for (const n of leavesOf(a)) {
          let object = this.markObjects.get(n);
          if (!object) {
            // 캐시 그림은 화면 배율을 몰라 확대하면 흐려진다. 매번 바로 그린다.
            object = objectFor(n);
            for (const o of [object, ...(object instanceof Group ? object.getObjects() : [])]) o.objectCaching = false;
            this.markObjects.set(n, object);
          }
          const on = picked?.id === a.id && (!picked.part || picked.part === n.id);
          ctx.save();
          if (on) ctx.translate(dx, dy);
          ctx.globalAlpha = picked && picked.id !== a.id ? 0.35 : 1;
          object.render(ctx);
          ctx.restore();
        }
      const a = this.annotations.find((a) => a.id === picked?.id);
      if (!a) return;
      const b = boundsOf(pickedLeaves(a, picked!.part));
      const z = this.canvas.getZoom(),
        pad = 4 / z;
      ctx.strokeStyle = getComputedStyle(this.canvas.wrapperEl).getPropertyValue('--accent').trim();
      ctx.lineWidth = 1 / z;
      ctx.setLineDash([4 / z, 3 / z]);
      ctx.strokeRect(b.x + dx - pad, b.y + dy - pad, b.w + 2 * pad, b.h + 2 * pad);
    });
  }
  private cancelDrawing() {
    const active = this.gesture;
    this.gesture = undefined;
    if (active) {
      const el = this.canvas.wrapperEl;
      if (el.hasPointerCapture(active.pointer)) el.releasePointerCapture(active.pointer);
      this.canvas.requestRenderAll();
    }
    const input = this.writing;
    this.writing = undefined;
    input?.remove();
    return !!active || !!input;
  }
  private write(n: Leaf, done: (text: TypeStyle) => void) {
    if (!this.inkEnabled || !n.text) return;
    const epoch = this.epoch;
    const c = this.canvas;
    const z = c.getZoom();
    const p = new Point(n.bbox.x,n.bbox.y).transform(c.viewportTransform);
    const input = this.writing = document.createElement('textarea');
    input.className = 'inline-edit';
    input.setAttribute('aria-label','글 입력');
    input.value = n.text.content;
    input.wrap = n.drawing ? 'soft' : 'off';
    Object.assign(input.style, { left:p.x+'px', top:p.y+'px', fontSize:n.text.fontSize*z+'px',
      width: Math.max(64,n.bbox.w*z)+'px', minHeight:Math.max(48,n.bbox.h*z)+'px' });
    input.oninput = () => {
      if (!n.drawing) {
        input.style.width = '64px';
        input.style.width = Math.max(64,input.scrollWidth+6)+'px';
      }
      input.style.height = 'auto';
      input.style.height = input.scrollHeight+6+'px';
    };
    input.onkeydown = event => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        this.cancelDrawing();
      } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        input.blur();
      }
    };
    input.onblur = () => {
      if (this.writing !== input) return;
      this.cancelDrawing();
      if (this.epoch !== epoch || !this.inkEnabled || !input.value.trim() ||
          input.value === n.text!.content) return;
      done({...n.text!,content:input.value});
    };
    c.wrapperEl.append(input);
    input.focus();
  }
  private bindDrawing() {
    const c = this.canvas, el = c.wrapperEl;
    // 캡처 단계에서 처리해 Fabric이 아래 리프의 이동을 시작하지 않게 한다.
    const options = { capture:true, signal:this.events.signal };
    const sample = (ev: MouseEvent) => this.scenePoint(ev.clientX,ev.clientY);
    el.addEventListener('pointerdown', ev => {
      if (!this.inking || this.space || ev.target === this.writing) return;
      // 선택한 요소와 손잡이는 기본 모드와 같은 Fabric 변형을 사용한다.
      // 표시 선·글이 겹치거나 새 위치에서 그리기를 시작하면 표시 도구가 우선한다.
      if (this.tool === 'mark' && ev.isPrimary && !ev.button && this.editingElementsAllowed) {
        const active = c.getActiveObject();
        if (active && (this.hidden || !hitAnnotation(this.annotations, sample(ev), this.slack())) &&
            (active.findControl(c.getViewportPoint(ev)) || this.ids.includes(this.leafAt(ev)?.id ?? ''))) {
          c.skipTargetFind = false;
          return;
        }
      }
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (this.writing) { this.writing.blur(); return; }
      // 여기서 기본 동작을 막아 초점이 옮겨지지 않는다. 속성 칸에 적던 글을 먼저 확정한다.
      if (this.tool === 'mark' && document.activeElement instanceof HTMLElement) document.activeElement.blur();
      if (!this.inkEnabled || this.locked || !this.board || !ev.isPrimary || ev.button !== 0) return;
      const p = sample(ev);
      if (!this.insideBoard(p)) return;
      el.setPointerCapture(ev.pointerId);
      this.gesture = { pointer:ev.pointerId, path:[p], shift:ev.shiftKey };
      if (this.tool !== 'mark') return;
      // 고른 표시의 선이나 글을 끌면 옮긴다.
      const a = this.annotations.find(a => a.id === this.picked?.id);
      this.gesture.move = !this.hidden && !!a && this.drawTool !== 'erase' && !!hitAnnotation(
        [{...a, marks:pickedLeaves(a,this.picked!.part), note:null}], p, this.slack());
    },options);
    el.addEventListener('dblclick', ev => {
      if (this.tool !== 'mark' || this.space || ev.target === this.writing) return;
      ev.stopImmediatePropagation();
      if (this.markLocked || this.writing || this.hidden) return;
      const hit = hitAnnotation(this.annotations, sample(ev), this.slack());
      const a = hit && this.annotations.find(a => a.id === hit.id);
      if (!a) return;
      // 시안 그룹과 같은 관례: 더블클릭은 하나만 고르고, 이미 그 글만 골랐으면 고친다.
      if (this.picked?.part !== hit.part) this.pickMark(hit.id,hit.part);
      else if (a.note?.id === hit.part) this.write(a.note, text => this.setNote(a.id,a.note!,text));
    },options);
    const move = (ev:PointerEvent) => {
      const g = this.gesture;
      if (!g || g.pointer !== ev.pointerId || !this.board) return;
      const {width,height} = this.board.artboard;
      const p = sample(ev);
      p.x = Math.max(0,Math.min(width,p.x));
      p.y = Math.max(0,Math.min(height,p.y));
      if (!p.eq(g.path[g.path.length-1])) {
        if (g.path.length > 1 && !['pen','highlighter','erase'].includes(this.drawTool)) g.path.pop();
        g.path.push(p);
      }
      g.shift = ev.shiftKey;
      c.requestRenderAll();
      return g;
    };
    el.addEventListener('pointermove',move,options);
    el.addEventListener('pointerup', ev => {
      const g = move(ev);
      if (!g) return;
      this.cancelDrawing();
      if (!this.inkEnabled || this.locked || this.readonly || !this.inking) return;
      if (this.tool === 'mark') return this.endMark(g, ev);
      const tool = this.drawTool;
      if (tool === 'erase') {
        const next = this.nodes.filter(n => !erased(n,g.path));
        if (next.length !== this.nodes.length) this.commit(next,[]);
        return;
      }
      const leaf = makeLeaf(tool,g.path,g.shift);
      if (!leaf) return;
      if (leaf.text) this.write(leaf, text => this.insert([fitText({...leaf,text})]));
      else if (tool === 'pen' || tool === 'highlighter') this.commit([...this.nodes,leaf],[leaf.id]);
      else this.insert([leaf]);
    },options);
    for (const type of ['lostpointercapture','pointercancel'] as const)
      el.addEventListener(type, ev => {
        if (this.gesture?.pointer === ev.pointerId) this.cancelDrawing();
      },options);
    c.on('after:render',({ctx})=>{
      // 위쪽(선택 상자) 캔버스와 내보내기 캔버스에는 그리지 않는다.
      if (ctx === c.getContext()) this.paintMarks(ctx);
      const g = this.gesture;
      if (!g || g.move) return;
      const leaf = this.tool === 'mark' ? this.newMark(this.drawTool,g.path,g.shift)
        : makeLeaf(this.drawTool,g.path,g.shift);
      if (!leaf || this.drawTool === 'text') return;
      this.inside(ctx, () => objectFor(leaf).render(ctx));
    });
  }
  setTool(tool: Editor['tool']) {
    if (this.locked || this.readonly || this.space || tool !== this.tool) this.cancelDrawing();
    this.start = undefined;
    this.end = undefined;
    if (this.tool !== tool) {
      this.pan = undefined;
      this.picked = this.current = undefined;
      this.canvas.requestRenderAll();
    }
    this.tool = tool;
    this.canvas.skipTargetFind =
      tool !== 'select' || this.space || this.locked || this.readonly;
    this.canvas.selection = !this.canvas.skipTargetFind;
    this.canvas.defaultCursor =
      tool === 'mask' || tool === 'draw' || tool === 'mark'
        ? 'crosshair'
        : tool === 'pan' || this.space
          ? 'grab'
          : tool === 'zoom' ? 'zoom-in' : 'default';
    this.notify();
  }
  reorder(front: boolean, extreme: boolean) {
    const ids = this.ids,
      selected = (n: Leaf) => ids.includes(n.id);
    const next = [...this.nodes];
    if (extreme)
      next.sort(
        (a, b) => (front ? 1 : -1) * (Number(selected(a)) - Number(selected(b)))
      );
    else {
      const step = front ? 1 : -1;
      for (
        let i = front ? next.length - 2 : 1;
        front ? i >= 0 : i < next.length;
        i -= step
      ) {
        if (selected(next[i]) && !selected(next[i + step]))
          [next[i], next[i + step]] = [next[i + step], next[i]];
      }
    }
    if (next.some((n, i) => n !== this.nodes[i])) this.commit(next);
  }
  private endPan() {
    if (this.space) {
      this.space = false;
      this.pan = undefined;
      this.setTool(this.tool);
    }
  }
  private key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || window.innerWidth < 1150 || this.locked || this.readonlyPreview || e.isComposing) return;
    // 입력 칸·시안 전환 줄(`data-canvas-keys="off"`)의 키는 캔버스 단축키로 보내지 않는다(F4-2 §3).
    if (
      (e.target as HTMLElement)?.closest?.(
        'input,textarea,select,[contenteditable=true],[data-canvas-keys=off]'
      ) ||
      (this.canvas.getActiveObject() as Textbox)?.isEditing
    )
      return;
    const key = e.key.toLowerCase(),
      mod = e.ctrlKey || e.metaKey;
    if (key === 'escape' && this.inking && this.cancelDrawing()) return;
    if (key === 'escape' && (this.tool === 'zoom' || this.inking)) {
      this.setTool('select');
      return;
    }
    if (e.code === 'Space') {
      if ((e.target as HTMLElement)?.closest?.('[role=toolbar] button:focus-visible')) return;
      e.preventDefault();
      this.space = true;
      this.setTool(this.tool);
      return;
    }
    if (this.readonly) return;
    if (mod && key === 'z') {
      e.preventDefault();
      this.undo(e.shiftKey);
      return;
    }
    if (!mod && (key === 'm' || key === 'v')) {
      this.setTool(key === 'm' ? 'mask' : 'select');
      return;
    }
    const moves: Record<string, [number, number]> = {
      arrowleft: [-1, 0],
      arrowright: [1, 0],
      arrowup: [0, -1],
      arrowdown: [0, 1],
    };
    const step = e.shiftKey ? 10 : 1;
    if (mod && !e.altKey && !e.shiftKey && ['c','x','v'].includes(key)) {
      if (this.elementAction(key === 'c' ? 'copy' : key === 'x' ? 'cut' : 'paste')) e.preventDefault();
      return;
    }
    if (this.tool === 'mark' && !this.ids.length) {
      const at = this.picked;
      if (!at || mod) return;
      if (key === 'delete' || key === 'backspace') {
        e.preventDefault();
        this.removeMarks(at);
      } else if (moves[key]) {
        e.preventDefault();
        const [dx, dy] = moves[key];
        this.commitMarks(mapLeaves(this.annotations, at, (n) => shifted(n, step * dx, step * dy)));
      }
      return;
    }
    const ids = this.ids;
    if (!ids.length) return;
    const selected = (n: Leaf) => ids.includes(n.id);
    if (this.tool === 'mark' && mod) return;
    if (mod && key === 'd' && this.drawingEnabled) {
      const chosen = this.nodes.filter(selected);
      if (!chosen.every(n => n.drawing || n.origin === 'drawn' && ['box','text'].includes(n.kind))) return;
      e.preventDefault();
      const copies = chosen.map(({groupId, ...n}) => ({
        ...n,id:crypto.randomUUID(),bbox:{...n.bbox,x:n.bbox.x+10,y:n.bbox.y+10},
      }));
      this.insert(copies);
      return;
    }
    if (mod && key === 'g') {
      // 브라우저 '다음 찾기'(Ctrl+G)를 막는다.
      e.preventDefault();
      if (e.shiftKey) this.ungroup();
      else this.group();
      return;
    }
    if (key === 'delete' || key === 'backspace') {
      e.preventDefault();
      this.commit(
        this.nodes.filter((n) => !selected(n)),
        []
      );
      return;
    }
    if (mod && ['BracketRight', 'BracketLeft'].includes(e.code)) {
      e.preventDefault();
      this.reorder(e.code === 'BracketRight', e.shiftKey);
      return;
    }
    if (moves[key]) {
      e.preventDefault();
      const [dx, dy] = moves[key];
      this.commit(this.nodes.map((n) => (selected(n) ? shifted(n, step * dx, step * dy) : n)));
    }
  };
  dispose() {
    this.cancelDrawing();
    this.events.abort();
    this.guides.dispose();
    this.observer.disconnect();
    void this.canvas.dispose();
  }
}
