import { useLayoutEffect, useRef, useState } from 'react';
import type { Editor } from './canvas/editor';
import { boundsOf } from './canvas/annotations';
import { Menu } from './ProjectMenu';

export function ElementMenu({ editor }: { editor: Editor }) {
  const [server,setServer] = useState({port:8080,model:'local'});
  const [at, setAt] = useState<{ x: number; y: number; point: ReturnType<Editor['scenePoint']>; resize?: boolean; local?: boolean }>();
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
  if (at.local) return <LocalDialog editor={editor} server={server} remember={setServer} close={() => close(true)} />;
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
    { type: 'item', label: '로컬 AI 편집', disabled: !editor.localSelection.targets.length,
      onSelect: () => setAt({ ...at, local: true }) },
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

type LocalServer = { port: number; model: string };
function LocalDialog({editor, close, server, remember}: {
  editor: Editor; close: () => void; server: LocalServer; remember: (next: LocalServer) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const active = useRef<AbortController | null>(null);
  const [selection] = useState(() => editor.localSelection);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector('input')?.focus();
    return () => {
      active.current?.abort();
      dialog.close();
    };
  }, []);
  return <dialog ref={ref} className="name-dialog element-size" aria-label="로컬 AI 편집"
    data-canvas-keys="off" onCancel={close} onKeyDown={ev => ev.stopPropagation()}>
    <form onSubmit={async ev => {
      ev.preventDefault();
      if (active.current) return;
      const data = new FormData(ev.currentTarget);
      const job = active.current = new AbortController();
      const signal = AbortSignal.any([job.signal,AbortSignal.timeout(60000)]);
      setError('');
      setBusy(true);
      try {
        const port = Number(data.get('port')), model = String(data.get('model')).trim();
        await editor.localEdit(selection.targets,String(data.get('request')),port,model,signal);
        remember({port,model});
        close();
      } catch (err) {
        if (!job.signal.aborted) setError(signal.aborted ? '응답 시간이 지났어요. 다시 시도해 주세요.' :
          err instanceof Error && err.constructor === Error ? err.message :
          '이 기기의 AI 서버와 브라우저의 연결 권한을 확인해 주세요.');
      } finally {
        active.current = null;
        if (!job.signal.aborted) setBusy(false);
      }
    }}>
      <h2>로컬 AI 편집</h2>
      <p>이 기기(127.0.0.1)에 요소 {selection.targets.length}개의 위치·크기와 요청을 보내고 바로 적용해요.</p>
      <label className="name-field" data-align-group="localEdit:left,right">편집 요청
        <input name="request" maxLength={2000} required placeholder="오른쪽으로 20px 이동" defaultValue={selection.prompt} disabled={busy} />
      </label>
      <label className="name-field" data-align-group="localEdit:left,right">모델 이름
        <input name="model" required maxLength={128} defaultValue={server.model} disabled={busy} />
      </label>
      <label className="name-field" data-align-group="localEdit:left,right">포트 (OpenAI 호환)
        <input name="port" type="number" required min="1024" max="65535" defaultValue={server.port} disabled={busy} />
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="cloud-dialog-actions">
        <button type="button" onClick={close}>취소</button>
        <button type="submit" className="primary" disabled={busy}>{busy ? '편집 중…' : '바로 적용'}</button>
      </div>
    </form>
  </dialog>;
}
