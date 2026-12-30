import { useLayoutEffect, useRef, useState } from 'react';
import type { Editor } from './canvas/editor';
import { boundsOf } from './canvas/annotations';
import { Menu } from './ProjectMenu';

export function ElementMenu({ editor }: { editor: Editor }) {
  const [at, setAt] = useState<{ x: number; y: number; point: ReturnType<Editor['scenePoint']>; resize?: boolean }>();
  useLayoutEffect(() => {
    const canvas = editor.canvas.upperCanvasEl;
    const open = (event: MouseEvent) => {
      if (!editor.elementContext(event)) return;
      event.preventDefault();
      setAt({ x: event.clientX, y: event.clientY, point: editor.scenePoint(event.clientX, event.clientY) });
    };
    // AI 표시가 캔버스에서 pointerdown 전파를 막기 전에 바깥 클릭을 처리한다.
    const dismiss = (event: PointerEvent) => {
      if (event.target === canvas) setAt(undefined);
    };
    document.addEventListener('pointerdown', dismiss, true);
    canvas.addEventListener('contextmenu', open);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      canvas.removeEventListener('contextmenu', open);
    };
  }, [editor]);
  if (!at || !editor.editingElementsAllowed) return null;
  const selected = editor.selectedElements;
  const empty = !selected.length;
  const close = (focus: boolean) => {
    setAt(undefined);
    if (focus) editor.canvas.upperCanvasEl.focus({ preventScroll: true });
  };
  if (at.resize) {
    if (empty) return null;
    const box = boundsOf(selected);
    const n = selected[0];
    const font = editor.picked && n.kind === 'text' ? n.text?.fontSize : undefined;
    return <SizeDialog width={box.w} height={box.h} font={font} close={() => close(true)}
      apply={(w,h) => editor.resizeElements(w,h)} />;
  }
  return <Menu label={editor.picked ? 'AI 표시 요소 편집' : '시안 요소 편집'} x={at.x} y={at.y} onClose={close} entries={[
    { type: 'item', label: '잘라내기', disabled: empty, onSelect: () => editor.elementAction('cut') },
    { type: 'item', label: '복사', disabled: empty, onSelect: () => editor.elementAction('copy') },
    { type: 'item', label: '붙여넣기', disabled: !editor.canPaste,
      onSelect: () => editor.elementAction('paste', at.point) },
    { type: 'separator' },
    { type: 'item', label: '크기 조정', disabled: empty, onSelect: () => setAt({ ...at, resize: true }) },
    { type: 'item', label: '삭제', disabled: empty, onSelect: () => editor.elementAction('delete') },
  ]} />;
}

function SizeDialog({ width, height, font, apply, close }: {
  width: number; height: number; font?: number;
  apply: (w: number, h: number) => void; close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector('input')?.select();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className="name-dialog element-size" aria-label="크기 조정"
    data-canvas-keys="off" onCancel={close} onKeyDown={ev => ev.stopPropagation()}>
    <form onSubmit={ev => {
      ev.preventDefault();
      const values = new FormData(ev.currentTarget);
      apply(Number(values.get('width')), Number(values.get('height') ?? 1));
      close();
    }}>
      <h2>크기 조정</h2>
      <label className="name-field" data-align-group="elementSize:left,right">
        {font === undefined ? '너비 (px)' : '글자 크기 (px)'}
        <input type="number" name="width" min="1" step="any" required defaultValue={font ?? width} />
      </label>
      {font === undefined && <label className="name-field" data-align-group="elementSize:left,right">
        높이 (px)
        <input type="number" name="height" min="1" step="any" required defaultValue={height} />
      </label>}
      <div className="cloud-dialog-actions">
        <button type="button" onClick={close}>취소</button>
        <button type="submit" className="primary">적용</button>
      </div>
    </form>
  </dialog>;
}
