import React, { useState, useRef, useEffect, useReducer } from 'react';
import { Editor } from './canvas/editor';
import { download, sceneFor } from './export/download';
import { Inspector } from './Inspector';

export function App() {
  const [inline, setInline] = useState<{
    id: string;
    value: string;
    x: number;
    y: number;
    width: number;
    size: number;
  } | null>(null);
  const [layers, setLayers] = useState(true),
    [width, setWidth] = useState(1440);
  const [busy, setBusy] = useState(false),
    [saving, setSaving] = useState(false);
  const [error, setError] = useState(''),
    [warnings, setWarnings] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null),
    stage = useRef<HTMLElement>(null),
    file = useRef<HTMLInputElement>(null);
  const editor = useRef<Editor | null>(null),
    pending = useRef<AbortController | null>(null),
    exportLock = useRef(false),
    settled = useRef(0);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const e = new Editor(canvas.current!, stage.current!, refresh);
    editor.current = e;
    e.onGroupText = (n, x, y, z) =>
      setInline({
        id: n.id,
        value: n.text!.content,
        x,
        y,
        width: n.bbox.w * z,
        size: n.text!.fontSize * z,
      });
    const leave = (event: BeforeUnloadEvent) => {
      if (e.dirty) {
        event.preventDefault();
        event.returnValue = true;
      }
    };
    window.addEventListener('beforeunload', leave);
    if (import.meta.env.MODE === 'test')
      Object.assign(window, {
        __DYH_TEST__: {
          getScene: () => (e.board ? sceneFor(e.board, e.nodes) : null),
          getCanvasJSON: () => e.canvas.toObject(),
          // Finished imports, including cancelled ones: lets E2E wait for a late result.
          importsSettled: () => settled.current,
        },
      });
    refresh();
    return () => {
      pending.current?.abort();
      e.dispose();
      window.removeEventListener('beforeunload', leave);
    };
  }, []);
  const e = editor.current,
    board = e?.board;
  async function open(input?: File) {
    if (!input || !e) return;
    if (e.board && !confirm('현재 편집 내용이 사라집니다. 계속할까요?')) return;
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError('');
    setWarnings(false);
    try {
      const { importFile } = await import('./import/read');
      request.signal.throwIfAborted();
      const data = await importFile(input, width, request.signal);
      if (!request.signal.aborted) e.load(data);
    } catch (err) {
      if (!request.signal.aborted)
        setError(
          '가져오기에 실패했어요: ' +
            (err instanceof Error ? err.message : String(err))
        );
    } finally {
      settled.current++;
      if (pending.current === request) {
        setBusy(false);
        pending.current = null;
      }
    }
  }
  async function save() {
    if (!board || !e || busy || exportLock.current) return;
    exportLock.current = true;
    setSaving(true);
    setError('');
    try {
      await download(board, e.nodes);
    } catch (err) {
      setError('내보내기에 실패했어요: ' + String(err));
    } finally {
      exportLock.current = false;
      setSaving(false);
    }
  }
  return (
    <main>
      <div className="mobile">데스크톱(폭 1150px 이상)에서 열어 주세요</div>
      <div
        className="desktop"
        onDragOver={(ev) => ev.preventDefault()}
        onDrop={(ev) => {
          ev.preventDefault();
          void open(ev.dataTransfer.files[0]);
        }}
      >
        <header>
          <button
            aria-label="레이어 패널"
            aria-expanded={layers}
            onClick={() => setLayers(!layers)}
          >
            ◧
          </button>
          <span className="filename">
            {board?.source.fileName || 'Draw your HTML'}
          </span>
          <select
            aria-label="렌더 폭"
            value={width}
            onChange={(ev) => setWidth(+ev.target.value)}
          >
            {[390, 768, 1280, 1440, 1920].map((v) => (
              <option key={v} value={v}>
                {v}px
              </option>
            ))}
          </select>
          <input
            type="file"
            hidden
            ref={file}
            accept=".html,.htm"
            onChange={(ev) => {
              void open(ev.target.files?.[0]);
              ev.target.value = '';
            }}
          />
          <button onClick={() => file.current?.click()}>가져오기</button>
          <span className="spacer" />
          {!!board?.warnings.length && (
            <button
              aria-expanded={warnings}
              onClick={() => setWarnings(!warnings)}
            >
              경고 {board.warnings.length}
            </button>
          )}
          <output>{Math.round((e?.canvas.getZoom() || 1) * 100)}%</output>
          <button
            className="primary"
            disabled={!board || busy || saving}
            onClick={save}
          >
            내보내기
          </button>
        </header>
        {warnings && (
          <div className="notice">
            <ul>
              {board?.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
            <button onClick={() => setWarnings(false)}>닫기</button>
          </div>
        )}
        {error && (
          <div className="notice" role="alert">
            {error} <button onClick={() => setError('')}>닫기</button>
          </div>
        )}
        <div className="workspace">
          {layers && (
            <aside className="layers" data-align-group="panels:top">
              <div className="section-title">
                LAYERS <span>{e?.nodes.length || 0}</span>
              </div>
              {e?.nodes
                .slice()
                .reverse()
                .map((n) => (
                  <button
                    key={n.id}
                    className="layer"
                    aria-pressed={e.ids.includes(n.id)}
                    onClick={() => e.select([n.id])}
                  >
                    {n.name}
                  </button>
                ))}
              {board && <p className="locked">배경 · 잠김</p>}
            </aside>
          )}
          <section className="stage" ref={stage}>
            <canvas ref={canvas} />
            {inline && (
              <input
                className="inline-edit"
                aria-label="캔버스 글자"
                autoFocus
                defaultValue={inline.value}
                style={{
                  left: inline.x,
                  top: inline.y,
                  width: Math.max(64, inline.width),
                  fontSize: inline.size,
                }}
                onBlur={(ev) => {
                  const n = e?.nodes.find((n) => n.id === inline.id);
                  if (n?.text && ev.target.value !== n.text.content)
                    e?.update(n.id, {
                      text: { ...n.text, content: ev.target.value },
                    });
                  setInline(null);
                }}
                onKeyDown={(ev) => {
                  if (ev.key === 'Enter') ev.currentTarget.blur();
                  if (ev.key === 'Escape') {
                    ev.currentTarget.value = inline.value;
                    ev.currentTarget.blur();
                  }
                }}
              />
            )}
            {(!board || busy) && (
              <div className="empty">
                <h1>
                  {busy ? '가져오는 중…' : 'HTML 파일을 끌어 놓거나 선택'}
                </h1>
                <p>
                  {busy
                    ? '배경과 편집할 객체를 분리하고 있어요.'
                    : '.html 또는 .htm · 최대 5MB'}
                </p>
                {busy ? (
                  <button
                    onClick={() => {
                      pending.current?.abort();
                      pending.current = null;
                      setBusy(false);
                    }}
                  >
                    가져오기 취소
                  </button>
                ) : (
                  <button
                    className="primary"
                    onClick={() => file.current?.click()}
                  >
                    HTML 파일 선택
                  </button>
                )}
              </div>
            )}
            <nav role="toolbar" aria-label="편집 도구">
              <button
                aria-label="선택"
                title="선택 (V)"
                aria-pressed={e?.tool === 'select'}
                onClick={() => e?.setTool('select')}
              >
                <svg aria-hidden="true" viewBox="0 0 16 16">
                  <path d="M3.5 2.5l8.5 5.2-3.7 1.1-1.6 3.7z" />
                </svg>
                V
              </button>
              <button
                aria-label="마스킹"
                title="마스킹 (M)"
                aria-pressed={e?.tool === 'mask'}
                onClick={() => e?.setTool('mask')}
              >
                <svg aria-hidden="true" viewBox="0 0 16 16">
                  <path d="M2.5 3.5h11v9h-11z" />
                </svg>
                M
              </button>
              <button
                aria-label="이동"
                title="이동 (Space)"
                aria-pressed={e?.tool === 'pan'}
                onClick={() => e?.setTool('pan')}
              >
                <svg aria-hidden="true" viewBox="0 0 16 16">
                  <path d="M8 2v12M2 8h12M8 2l-2 2m2-2 2 2" />
                </svg>
              </button>
              <button
                aria-label="맨 앞으로"
                title="맨 앞으로"
                disabled={!e?.ids.length}
                onClick={() => e?.reorder(true, true)}
              >
                <svg aria-hidden="true" viewBox="0 0 16 16">
                  <path d="M2.5 5.5h7v7h-7zM6.5 5V2.5h7v7H10" />
                </svg>
              </button>
              <button
                aria-label="실행 취소"
                disabled={!e?.canUndo}
                onClick={() => e?.undo()}
              >
                ↶
              </button>
              <button
                aria-label="다시 실행"
                disabled={!e?.canRedo}
                onClick={() => e?.undo(true)}
              >
                ↷
              </button>
              <button onClick={() => e?.fit()}>폭 맞춤</button>
            </nav>
          </section>
          <aside className="properties" data-align-group="panels:top">
            <div className="section-title">속성</div>
            <Inspector editor={e} />
          </aside>
        </div>
      </div>
    </main>
  );
}
