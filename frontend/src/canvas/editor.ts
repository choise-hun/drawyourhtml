import {
  Canvas,
  Point,
  FabricImage,
  Textbox,
  ActiveSelection,
  util,
  type FabricObject,
} from 'fabric';
import { objectFor } from './objects';
import { plain, type Leaf, type Board } from '../model';
export class Editor {
  canvas: Canvas;
  board?: Board;
  nodes: Leaf[] = [];
  tool: 'select' | 'mask' | 'pan' = 'select';
  private past: Leaf[][] = [];
  private future: Leaf[][] = [];
  private space = false;
  private pan?: Point;
  private start?: Point;
  private end?: Point;
  private observer: ResizeObserver;
  private events = new AbortController();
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
    }));
    this.observer = new ResizeObserver(() => {
      c.setDimensions({ width: host.clientWidth, height: host.clientHeight });
    });
    this.observer.observe(host);
    for (const event of [
      'selection:created',
      'selection:updated',
      'selection:cleared',
    ] as const)
      c.on(event, notify);
    // Fabric finalizes the current transform after firing object:modified.
    // Rebuilding the selection inside that event would recursively finalize it.
    c.on('object:modified', () => queueMicrotask(() => this.capture()));
    c.on('text:editing:exited', ({ target }) => {
      const n = this.nodes.find((n) => n.id === target.dyh?.id);
      if (
        n?.text &&
        target instanceof Textbox &&
        n.text.content !== target.text
      )
        this.update(n.id, { text: { ...n.text, content: target.text } });
    });
    c.on('mouse:dblclick', ({ target }) => {
      const n = this.active;
      if (target && !(target instanceof Textbox) && n?.text) {
        const pos = new Point(n.bbox.x, n.bbox.y).transform(
          c.viewportTransform
        );
        this.onGroupText?.(n, pos.x, pos.y, c.getZoom());
      }
    });
    c.on('mouse:wheel', ({ e, viewportPoint }) => {
      e.preventDefault();
      if (e.ctrlKey)
        c.zoomToPoint(
          viewportPoint,
          Math.max(0.1, Math.min(4, c.getZoom() * Math.exp(-e.deltaY * 0.002)))
        );
      else c.relativePan(new Point(-e.deltaX, -e.deltaY));
      notify();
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
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }
  get dirty() {
    return !!this.board && this.nodes !== this.board.original;
  }
  /** `nodes`를 주면 자동 저장에서 복구한 편집 상태로 연다(실행 취소 기록은 비운다). */
  load(board: Board, nodes = board.original) {
    this.board = board;
    this.past = [];
    this.future = [];
    this.nodes = nodes;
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
    this.board = undefined;
    this.past = [];
    this.future = [];
    this.nodes = [];
    this.canvas.backgroundImage = undefined;
    this.setTool('select');
    this.draw([]);
    this.fit();
    this.onChange?.();
  }
  fit() {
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
    c.requestRenderAll();
    this.notify();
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
      }
    }
    this.nodes.forEach((node, index) => {
      let entry = this.rendered.get(node.id);
      if (entry?.node !== node) {
        if (entry) c.remove(entry.object);
        entry = { node, object: objectFor(node) };
        this.rendered.set(node.id, entry);
        c.add(entry.object);
      }
      if (c.item(index) !== entry.object) c.moveObjectTo(entry.object, index);
    });
    this.select(ids);
  }
  private commit(next: Leaf[], ids = this.ids) {
    this.past.push(this.nodes);
    if (this.past.length > 50) this.past.shift();
    this.future = [];
    this.nodes = next;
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
    if (!this.board || !leaves.length) return;
    this.setTool('select');
    this.commit(
      [...this.nodes, ...leaves],
      leaves.map((n) => n.id)
    );
  }
  update(id: string, patch: Partial<Leaf>) {
    this.commit(
      this.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)),
      [id]
    );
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
        return {
          ...n,
          bbox: {
            ...n.bbox,
            x: n.bbox.x + b.left - o.left,
            y: n.bbox.y + b.top - o.top,
            w: Math.max(1, (n.bbox.w * b.width) / o.width),
            h: Math.max(1, (n.bbox.h * b.height) / o.height),
          },
        };
      }),
      ids
    );
  }
  undo(redo = false) {
    const from = redo ? this.future : this.past,
      to = redo ? this.past : this.future;
    if (from.length) {
      const ids = this.ids;
      to.push(this.nodes);
      this.nodes = from.pop()!;
      this.draw(ids);
      this.onChange?.();
    }
  }
  setTool(tool: 'mask' | 'select' | 'pan') {
    this.start = undefined;
    this.end = undefined;
    this.tool = tool;
    this.canvas.skipTargetFind = tool !== 'select' || this.space;
    this.canvas.selection = !this.canvas.skipTargetFind;
    this.canvas.defaultCursor =
      tool === 'mask'
        ? 'crosshair'
        : tool === 'pan' || this.space
          ? 'grab'
          : 'default';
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
    if (e.defaultPrevented || window.innerWidth < 1150) return;
    if (
      (e.target as HTMLElement)?.closest(
        'input,textarea,select,[contenteditable=true]'
      ) ||
      (this.canvas.getActiveObject() as Textbox)?.isEditing
    )
      return;
    const key = e.key.toLowerCase(),
      mod = e.ctrlKey || e.metaKey;
    if (e.code === 'Space') {
      e.preventDefault();
      this.space = true;
      this.setTool(this.tool);
      return;
    }
    if (mod && key === 'z') {
      e.preventDefault();
      this.undo(e.shiftKey);
      return;
    }
    if (!mod && (key === 'm' || key === 'v')) {
      this.setTool(key === 'm' ? 'mask' : 'select');
      return;
    }
    const ids = this.ids;
    if (!ids.length) return;
    const selected = (n: Leaf) => ids.includes(n.id);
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
    const moves: Record<string, [number, number]> = {
      arrowleft: [-1, 0],
      arrowright: [1, 0],
      arrowup: [0, -1],
      arrowdown: [0, 1],
    };
    if (moves[key]) {
      e.preventDefault();
      const [dx, dy] = moves[key],
        d = e.shiftKey ? 10 : 1;
      this.commit(
        this.nodes.map((n) =>
          selected(n)
            ? {
                ...n,
                bbox: { ...n.bbox, x: n.bbox.x + d * dx, y: n.bbox.y + d * dy },
              }
            : n
        )
      );
    }
  };
  dispose() {
    this.events.abort();
    this.observer.disconnect();
    void this.canvas.dispose();
  }
}
