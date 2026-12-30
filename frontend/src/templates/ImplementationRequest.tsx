// TPL-1d `AI 구현 요청` 창(명세 §6.2·§6.3, 시안 정할 것 4 후보 A): 파일(PNG+JSON) 또는 MCP 읽기 지시를 만든다.
// 입력과 결과는 이 창 안에만 있다. 파일·프레임·계정이 바뀌면 App이 창을 닫아 함께 버린다.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { HistoryTarget } from '../store/session';
import type { Annotation } from '../model';
import { FileError } from '../export/download';
import {
  COMMAND_MAX,
  attachmentNames,
  buildHandoff,
  commandLength,
  commandOk,
  goalFrom,
  type HandoffFrame,
  type SavedImage,
} from './handoff';

export type McpRead = { target: HistoryTarget } | { blocked: string };

const copiedFile = (count: string) => `복사했어요. 외부 AI에 붙여 넣고 ${count} 파일을 함께 첨부해 주세요.`;
const COPIED_MCP = '복사했어요. drawyourhtml MCP를 연결한 외부 AI에 붙여 넣어 주세요.';
const COPY_FAILED = '복사하지 못했어요. 아래 전문을 직접 선택해 복사해 주세요.';
const same = (a: HistoryTarget, b: HistoryTarget) =>
  a.projectId === b.projectId && a.documentId === b.documentId && a.serverRevision === b.serverRevision &&
  a.key.variantId === b.key.variantId && a.key.stateId === b.key.stateId;

export function ImplementationRequest({ frame, version, syncKey, annotations, initial, preview, onSaveFiles, readMcp, returnTo, onClose }: {
  frame: HandoffFrame;
  /** 편집 내용 판. 바뀌면 앞서 저장한 파일 정보를 버린다 */
  version: number;
  /** 저장·동기화 상태. 바뀌면 MCP 대상을 다시 확인한다 */
  syncKey: string;
  /** 지금 프레임의 AI 표시. 고른 것만 전달한다 */
  annotations: Annotation[];
  /** `표시로 요청`으로 열면 글이 있는 요청을 미리 고른다. 일반 진입은 고르지 않는다 */
  initial: boolean;
  preview: (requests: Annotation[]) => Promise<string>;
  /** 지금 프레임의 PNG+JSON(고른 요청이 있으면 합성 PNG+요청 JSON도) 저장. 그 사이 화면이 바뀌면 저장하지 않고 null */
  onSaveFiles: (alive: () => boolean, requests: Annotation[]) => Promise<SavedImage | null>;
  /** `refresh`면 서버의 최신 revision을 받은 뒤 확인한다 */
  readMcp: (refresh: boolean) => Promise<McpRead>;
  returnTo: HTMLElement | null;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState(''),
    [ids, setIds] = useState(() => new Set(initial ? annotations.filter((a) => a.note).map((a) => a.id) : [])),
    [scope, setScope] = useState(''),
    [method, setMethod] = useState<'file' | 'mcp'>('file'),
    [saved, setSaved] = useState<{ image: SavedImage; key: string } | null>(null),
    [mcp, setMcp] = useState<McpRead | null>(null),
    [busy, setBusy] = useState(false),
    [status, setStatus] = useState(''),
    [error, setError] = useState(''),
    [shot, setShot] = useState(''),
    [merged, setMerged] = useState('');
  const requests = annotations.filter((a) => a.note && ids.has(a.id));
  // 고른 요청이나 화면이 바뀌면 앞서 저장한 파일과 합성 그림은 더 이상 맞지 않는다.
  const key = [version, ...requests.map((a) => a.id)].join('/');
  const auto = goalFrom(requests);
  const goal = typed || auto;
  const box = useRef<HTMLDialogElement>(null),
    first = useRef<HTMLTextAreaElement>(null),
    alive = useRef(true),
    lock = useRef(false),
    seq = useRef(0);

  useLayoutEffect(() => {
    alive.current = true;
    const dialog = box.current!;
    if (!dialog.open) dialog.showModal();
    first.current?.focus();
    return () => {
      alive.current = false;
      if (returnTo?.isConnected) requestAnimationFrame(() => returnTo.focus());
    };
  }, [returnTo]);
  useEffect(() => {
    let live = true;
    setShot('');
    preview([]).then((url) => live && setShot(url), () => undefined);
    return () => {
      live = false;
    };
  }, [version]);
  useEffect(() => {
    let live = true;
    setMerged('');
    if (requests.length) preview(requests).then((url) => live && setMerged(url), () => undefined);
    return () => {
      live = false;
    };
  }, [key, annotations]);
  useEffect(() => {
    if (method !== 'mcp' || lock.current) return;
    void check(false);
  }, [method, syncKey]);

  /** 늦게 도착한 확인 결과는 버린다 */
  async function check(refresh: boolean) {
    const mine = ++seq.current;
    let next: McpRead;
    try {
      next = await readMcp(refresh);
    } catch {
      next = { blocked: '동기화 상태를 확인하지 못했어요. 다시 확인해 주세요' };
    }
    if (!alive.current || mine !== seq.current) return null;
    setMcp(next);
    return next;
  }

  const image = saved && saved.key === key ? saved.image : null;
  const target = mcp && 'target' in mcp ? mcp.target : null;
  const command = { goal, scope };
  const text = method === 'file'
    ? buildHandoff(command, frame, { method, image }, requests)
    : target ? buildHandoff(command, frame, { method, target }, requests) : '';
  const ready = commandOk(goal) && commandOk(scope) && !busy;

  async function copy(body: string, done: string) {
    try {
      await navigator.clipboard.writeText(body);
      if (alive.current) setStatus(done);
    } catch {
      if (alive.current) setError(COPY_FAILED);
    }
  }
  async function run(job: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setStatus('');
    setError('');
    try {
      await job();
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  const saveAndCopy = () => run(async () => {
    let next: SavedImage | null;
    try {
      next = await onSaveFiles(() => alive.current, requests);
    } catch (err) {
      if (alive.current)
        setError(err instanceof FileError
          ? err.message + '. 저장한 파일은 없어요. 다시 시도해 주세요.'
          : '파일을 저장하지 못했어요. 다시 시도해 주세요.');
      return;
    }
    if (!alive.current) return;
    if (!next) {
      setError('화면이 바뀌어 저장하지 않았어요. 다시 눌러 주세요.');
      return;
    }
    setSaved({ image: next, key });
    await copy(buildHandoff(command, frame, { method: 'file', image: next }, requests), copiedFile(requests.length ? '네' : '두'));
  });
  const copyMcp = () => run(async () => {
    const shown = target;
    const next = await check(true);
    if (!shown || !next || !('target' in next)) return;
    if (!same(shown, next.target)) {
      setError('파일이 변경됐어요. 내용을 확인하고 다시 복사해 주세요.');
      return;
    }
    await copy(buildHandoff(command, frame, { method: 'mcp', target: next.target }, requests), COPIED_MCP);
  });
  const pick = (next: 'file' | 'mcp') => {
    if (next === method) return;
    seq.current++;
    setMcp(null);
    setStatus('');
    setError('');
    setMethod(next);
  };
  const field = (id: string, label: string, value: string, set: (v: string) => void, placeholder: string,
    ref?: React.Ref<HTMLTextAreaElement>) => {
    const n = commandLength(value);
    return (
      <div className="impl-field">
        <label htmlFor={id}>{label}</label>
        <textarea id={id} ref={ref} rows={Math.max(2, Math.min(6, value.split('\n').length))} value={value} placeholder={placeholder} disabled={busy}
          aria-describedby="impl-guide" aria-invalid={n > COMMAND_MAX} onChange={(ev) => {
            set(ev.target.value);
            setStatus('');
            setError('');
          }} />
        {n > COMMAND_MAX && (
          <p role="alert">
            공백을 빼고 {COMMAND_MAX}자까지 쓸 수 있어요 (지금 {n}자)
            {id === 'impl-goal' && requests.length > 1 && '. 요청을 나눠 선택해 여러 번 보내 주세요'}
          </p>
        )}
      </div>
    );
  };

  return (
    <dialog ref={box} className="sharing-dialog impl-dialog" aria-labelledby="impl-title" data-canvas-keys="off"
      // 창 위에 놓은 파일이 편집기의 가져오기로 넘어가지 않게 여기서 멈춘다
      onDragOver={(ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        ev.dataTransfer.dropEffect = 'none';
      }}
      onDrop={(ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      }}
      onCancel={(ev) => {
        ev.preventDefault();
        onClose();
      }}>
      <div className="share-head">
        <h2 id="impl-title">AI 구현 요청</h2>
        <button aria-label="닫기" onClick={onClose}>×</button>
      </div>
      <div className="impl-frame">
        {shot ? <img src={shot} alt="지금 프레임 미리보기" /> : <span className="impl-shot" />}
        <p>
          <strong>{frame.fileName}</strong>
          <span>{frame.state ? `${frame.state.candidateLabel} · ${frame.state.stateLabel}` : '단일 화면'}</span>
          <span>{frame.width}×{frame.height}</span>
        </p>
      </div>
      {annotations.length > 0 && (
        <fieldset className="impl-marks" disabled={busy}>
          <legend>화면 요청 표시 · {requests.length}개 선택</legend>
          {annotations.map((a, i) => (
            <label key={a.id}>
              <input type="checkbox" checked={!!a.note && ids.has(a.id)} disabled={!a.note}
                onChange={(ev) => {
                  const next = new Set(ids);
                  if (ev.target.checked) next.add(a.id);
                  else next.delete(a.id);
                  setIds(next);
                  setSaved(null);
                  setStatus('');
                  setError('');
                }} />
              <span>{i + 1}. {a.note?.text!.content ?? '글 없음 — 글을 적으면 전달할 수 있어요'}</span>
            </label>
          ))}
          {merged && <img src={merged} alt="고른 요청을 합친 미리보기" />}
          {merged && <p>시안을 옮겼다면 표시 위치가 맞는지 확인해 주세요</p>}
        </fieldset>
      )}
      <h3>AI에게 보낼 구현 명령</h3>
      <p id="impl-guide">여기에 적은 내용이 아래 복사 지시의 최상단 명령으로 외부 AI에게 그대로 전달돼요</p>
      {field('impl-goal', '구현 목표', goal, setTyped, '예: 예약 관리 화면을 예약 목록 페이지에 구현해 주세요', first)}
      {field('impl-scope', '대상 저장소 내 범위', scope, setScope, '예: 예약 목록 페이지와 그 컴포넌트만')}
      <div className="tpl-choice" role="group" aria-label="전달 방법">
        <button aria-pressed={method === 'file'} disabled={busy} onClick={() => pick('file')}>파일 (PNG+JSON)</button>
        <button aria-pressed={method === 'mcp'} disabled={busy} onClick={() => pick('mcp')}>MCP 읽기</button>
      </div>
      {method === 'mcp' && !target && (
        <div className="share-feedback" role="status">
          {mcp && 'blocked' in mcp ? mcp.blocked : '동기화 상태를 확인하는 중…'}
          {mcp && (
            <div className="invite-actions">
              <button disabled={busy} onClick={() => void check(true)}>다시 확인</button>
              <button onClick={() => pick('file')}>파일로 전달</button>
            </div>
          )}
        </div>
      )}
      {text && (
        <div className="impl-field">
          <label htmlFor="impl-text">복사할 전문</label>
          <textarea id="impl-text" rows={8} readOnly value={text} onFocus={(ev) => ev.target.select()} />
        </div>
      )}
      <p>
        {method === 'mcp'
          ? target ? `rev ${target.serverRevision} (동기화됨) · 첨부 파일 없음` : ''
          : image ? '첨부: ' + attachmentNames(image, requests.length > 0).join(' + ')
            : '첨부: 화면 PNG + 장면 JSON' + (requests.length ? ' + 요청 합성 PNG + 요청 JSON' : '')}
      </p>
      {status && <p className="share-feedback" role="status">{status}</p>}
      {error && <p className="share-feedback" role="alert">{error}</p>}
      {!(commandOk(goal) && commandOk(scope)) && <p>구현 목표와 범위를 모두 적으면 복사할 수 있어요</p>}
      <div className="invite-actions">
        {method === 'file' ? (
          <button className="primary" disabled={!ready} onClick={() => void saveAndCopy()}>
            {image ? '파일 다시 저장 + 지시 복사' : '파일 저장 + 지시 복사'}
          </button>
        ) : (
          <button className="primary" disabled={!ready || !target} onClick={() => void copyMcp()}>
            MCP 지시 복사
          </button>
        )}
        <button onClick={onClose}>취소</button>
      </div>
    </dialog>
  );
}
