import React, { useRef, useState } from 'react';
import type { Part } from './store/db';

export const PART_MIME = 'application/x-dyh-part';

/**
 * 좌측 `파츠` 탭 (진행_F2.md §2.3). 등록 작업과 취소는 App이 맡고(프로젝트 전환 때 함께 취소),
 * 이 패널은 목록·검색·삭제와 등록 버튼 상태만 그린다.
 */
export function PartsPanel(props: {
  parts: Part[];
  /** 저장소를 쓸 수 있고 프로젝트 작업이 돌지 않을 때 */
  ready: boolean;
  /** 저장소를 아예 쓸 수 없음 */
  off: boolean;
  registering: boolean;
  hasSelection: boolean;
  onRegisterHtml: (file: File) => void;
  onSaveSelection: () => void;
  onCancel: () => void;
  onDelete: (part: Part) => void;
}) {
  const { parts, ready, off, registering } = props;
  const [query, setQuery] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const q = query.trim().toLowerCase();
  const shown = q ? parts.filter((p) => p.name.toLowerCase().includes(q)) : parts;
  return (
    <div
      role="tabpanel"
      id="panel-parts"
      aria-labelledby="tab-parts"
      className="parts"
    >
      {off && (
        <p className="hint" role="note">
          이 브라우저에서는 저장소를 쓸 수 없어 파츠를 등록할 수 없어요.
        </p>
      )}
      <input
        type="file"
        hidden
        ref={file}
        accept=".html,.htm"
        aria-label="HTML 파츠 파일"
        onChange={(ev) => {
          const f = ev.target.files?.[0];
          ev.target.value = '';
          if (f) props.onRegisterHtml(f);
        }}
      />
      <button
        className="part-action"
        disabled={!ready || registering}
        onClick={() => file.current?.click()}
      >
        + HTML 파츠 등록
      </button>
      <button
        className="part-action"
        disabled={!ready || registering || !props.hasSelection}
        title={props.hasSelection ? undefined : '캔버스에서 요소를 먼저 선택해 주세요'}
        onClick={props.onSaveSelection}
      >
        선택 요소 저장
      </button>
      {registering && (
        <div className="part-busy" role="status">
          <span>파츠 등록 중…</span>
          <button onClick={props.onCancel}>등록 취소</button>
        </div>
      )}
      {parts.length > 0 && (
        <input
          type="search"
          className="part-search"
          aria-label="파츠 검색"
          placeholder="파츠 검색…"
          value={query}
          onChange={(ev) => setQuery(ev.target.value)}
        />
      )}
      {!parts.length ? (
        <div className="part-empty">
          <p>등록된 파츠가 없어요</p>
          <p className="hint">
            자주 쓰는 버튼·카드 HTML을 등록하거나 캔버스에서 고른 요소를 저장해 두세요.
          </p>
        </div>
      ) : !shown.length ? (
        <p className="hint" role="status">
          ‘{query.trim()}’에 맞는 파츠가 없어요
        </p>
      ) : (
        <ul className="part-grid" aria-label="파츠 목록">
          {shown.map((p) => (
            <li
              key={p.id}
              className="part"
              draggable
              title={p.name}
              onDragStart={(ev) => {
                ev.dataTransfer.setData(PART_MIME, p.id);
                ev.dataTransfer.effectAllowed = 'copy';
              }}
            >
              <span className="part-thumb">
                <img src={p.thumbnailDataUrl} alt="" draggable={false} />
              </span>
              <span
                className="part-name"
                data-layout-ignore="G3: 파츠 카드 높이 고정을 위한 한 줄 말줄임(전체 이름은 카드 title)"
              >
                {p.name}
              </span>
              <button
                className="part-delete"
                aria-label={`${p.name} 삭제`}
                title="파츠 삭제"
                disabled={!ready}
                onClick={() => props.onDelete(p)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
