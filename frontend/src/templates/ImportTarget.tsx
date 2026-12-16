// TPL-1c 가져올 대상 고르기(명세 §6.1·§6.3): 편집 가능한 프로젝트나 새 프로젝트. 저장은 App이 세션에 맡긴다.
import React, { useLayoutEffect, useRef, useState } from 'react';
import { NameDialog } from '../ProjectMenu';
import type { Item } from './catalog';

export type Target = { id: string } | { name: string };
export type TargetRow = { id: string; name: string; cloud: boolean };

export function ImportTarget({ item, width, projects, suggested, busy, error, returnTo, onPick, onClose }: {
  item: Item;
  width: number;
  projects: TargetRow[];
  /** 새 프로젝트 이름 기본값 */
  suggested: string;
  busy: boolean;
  error: string;
  returnTo: HTMLElement | null;
  onPick: (target: Target) => void;
  onClose: () => void;
}) {
  const [naming, setNaming] = useState(false);
  const box = useRef<HTMLDialogElement>(null),
    heading = useRef<HTMLHeadingElement>(null);
  const part = item.kind === 'part';

  useLayoutEffect(() => () => {
    if (returnTo?.isConnected) requestAnimationFrame(() => returnTo.focus());
  }, [returnTo]);
  useLayoutEffect(() => {
    if (naming) return;
    const dialog = box.current!;
    if (!dialog.open) dialog.showModal();
    heading.current?.focus();
  }, [naming]);

  if (naming)
    return (
      <NameDialog title="새 프로젝트" initial={suggested} submitLabel="만들고 가져오기" returnTo={null}
        onSubmit={async (name) => {
          onPick({ name });
          return null;
        }}
        onClose={() => setNaming(false)} />
    );
  return (
    <dialog ref={box} className="sharing-dialog tpl-target" aria-labelledby="tpl-target-title" data-canvas-keys="off"
      onCancel={(ev) => {
        ev.preventDefault();
        onClose();
      }}>
      <h2 id="tpl-target-title" ref={heading} tabIndex={-1}>
        {part ? '어느 프로젝트에 파츠를 넣을까요?' : '어느 프로젝트로 가져올까요?'}
      </h2>
      <p>
        {part
          ? `‘${item.title}’을(를) ${width}px 폭의 파츠로 저장해요.`
          : `‘${item.title}’ ${width}px을 새 시안 파일로 더해요. 기존 파일은 그대로예요.`}
      </p>
      {projects.length ? (
        <ul aria-label="편집 가능한 프로젝트">
          {projects.map((p) => (
            <li key={p.id}>
              <button disabled={busy} title={p.name} onClick={() => onPick({ id: p.id })}>
                <span>{p.name}</span>
                {p.cloud && <small>클라우드 · 공유한 사람에게도 보여요</small>}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p>편집 가능한 프로젝트를 선택해 주세요</p>
      )}
      {busy && <p role="status">가져오는 중…</p>}
      {error && <p className="share-feedback" role="alert">{error}</p>}
      <div className="invite-actions">
        <button disabled={busy} onClick={() => setNaming(true)}>새 프로젝트</button>
        <button onClick={onClose}>취소</button>
      </div>
    </dialog>
  );
}
