// TPL-3 파일 탭과 본문 복사(AI 규칙·DESIGN.md 탭·통합 내보내기가 같이 쓴다, 명세 §5.2-6).
// 보이는 본문과 복사하는 본문은 같은 문자열이고, 늦게 끝난 복사는 바뀐 파일 위에 결과를 남기지 않는다.
import React, { useRef, useState } from 'react';
import { Icon, Svg } from '../TopTabBar';

type TabsProps = {
  label: string;
  items: { id: string; text: string; group?: string }[];
  active: string;
  onPick: (id: string) => void;
  /** 본문 요소의 id. 탭 id는 여기에서 만든다 */
  panel: string;
  className?: string;
  vertical?: boolean;
  /** 탭 하나의 배치 약속(data-align-group) */
  align?: string;
};

export const tabId = (panel: string, id: string) => panel + '-tab-' + id.replace(/\W/g, '-');

/** WAI-ARIA 탭: 화살표·Home·End로 옮기면 바로 고른다. group이 바뀌는 자리에는 폴더 이름을 적는다 */
export function FileTabs({ label, items, active, onPick, panel, className = 'rule-tabs', vertical, align }: TabsProps) {
  const refs = useRef(new Map<string, HTMLButtonElement | null>());
  const move = (ev: React.KeyboardEvent) => {
    const at = items.findIndex((i) => i.id === active);
    const [prev, next] = vertical ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
    const to = { [next]: at + 1, [prev]: at - 1, Home: 0, End: items.length - 1 }[ev.key];
    if (to === undefined || at < 0) return;
    ev.preventDefault();
    const hit = items[(to + items.length) % items.length];
    onPick(hit.id);
    refs.current.get(hit.id)?.focus();
  };
  return (
    <div className={className} role="tablist" aria-label={label} aria-orientation={vertical ? 'vertical' : undefined} onKeyDown={move}>
      {items.map((i, n) => (
        <React.Fragment key={i.id}>
          {i.group && i.group !== items[n - 1]?.group && <p role="presentation">{i.group}</p>}
          <button id={tabId(panel, i.id)} role="tab" aria-selected={i.id === active} aria-controls={panel} data-align-group={align}
            tabIndex={i.id === active ? 0 : -1} ref={(el) => { refs.current.set(i.id, el); }} onClick={() => onPick(i.id)}>
            {i.text}
          </button>
        </React.Fragment>
      ))}
    </div>
  );
}

/** 읽기 전용 본문과 `선택 파일 복사`. name은 알림에 적는 파일 이름이다. icon이면 상자 없는 아이콘 버튼으로 둔다 */
export function CopyBody({ name, body, rows = 16, icon, children }: {
  name: string; body: string; rows?: number; icon?: boolean; children?: React.ReactNode;
}) {
  const [copied, setCopied] = useState<{ name: string; body: string; ok: boolean } | null>(null);
  const shown = useRef<HTMLTextAreaElement>(null), seq = useRef(0);
  /** 비동기 복사가 끝났을 때 지금 보이는 파일을 읽는다 */
  const latest = useRef({ name, body });
  latest.current = { name, body };
  const copy = async () => {
    const at = { name, body }, mine = ++seq.current;
    setCopied(null);
    let ok = true;
    try {
      await navigator.clipboard.writeText(at.body);
    } catch {
      ok = false;
    }
    if (mine !== seq.current || latest.current.name !== at.name || latest.current.body !== at.body) return;
    setCopied({ ...at, ok });
    if (!ok) {
      shown.current?.focus();
      shown.current?.select();
    }
  };
  const note = copied && copied.name === name && copied.body === body ? copied : null;
  return (
    <>
      <textarea ref={shown} readOnly rows={rows} className="rule-body" aria-label={name + ' 내용'} value={body} />
      <div className="rule-actions">
        <button className={icon ? 'rule-icon' : 'rule-apply'} aria-label={icon ? '선택 파일 복사' : undefined}
          title={icon ? '선택 파일 복사' : undefined} onClick={() => void copy()}>
          {icon ? <Svg>{Icon.copy}</Svg> : '선택 파일 복사'}
        </button>
        {children}
      </div>
      {note?.ok && <p role="status" className="rule-note">{note.name}를 복사했어요</p>}
      {note && !note.ok && <p role="alert" className="rule-error">복사하지 못했어요. 위 본문이 선택돼 있으니 직접 복사해 주세요</p>}
    </>
  );
}

/** 내려받기를 요청한다. 실제 디스크 저장은 브라우저 설정을 따르므로 '저장했어요'라고 쓰지 않는다 */
export function download(data: BlobPart, name: string, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
