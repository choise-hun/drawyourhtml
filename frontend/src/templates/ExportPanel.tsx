// TPL-3c 통합 내보내기(명세 §5.2-3·6, 시안 정할 것 3 후보 A, 화면계약_TPL_AI규칙.md §9-2).
// 왼쪽 담긴 내용, 가운데 ZIP 파일 목록, 오른쪽 고른 파일 본문. 파일·본문·ZIP은 package.ts가 만든 것 하나를 같이 쓴다.
import React, { useState } from 'react';
import { Icon, Svg } from '../TopTabBar';
import type { Item } from './catalog';
import { CONFIG_BIG_NOTE, CONFIG_FILE, configTooBig } from './config';
import { CopyBody, FileTabs, download, tabId } from './FileViews';
import { KIT_ROOT, KIT_ZIP, kitFiles, zipBytes } from './package';
import { MODEL_LABEL, TRACK_LABEL, type RuleSet } from './rules';
import type { Selection } from './selection';
import type { UserTheme } from './userThemes';

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const dirOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1) || KIT_ROOT + '/';

export function ExportPanel({ set, selection, themes, items, catalogVersion, headRef, onNote }: {
  set: RuleSet;
  selection: Selection;
  themes: UserTheme[];
  /** 내 테마까지 합친 목록 */
  items: Item[];
  catalogVersion: number;
  headRef: React.RefObject<HTMLHeadingElement | null>;
  onNote: (note: string) => void;
}) {
  const [active, setActive] = useState<string | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const kit = kitFiles({ set, selection, themes, items, catalogVersion });
  const file = kit.files.find((f) => f.path === active) ?? kit.files[0];
  const tooBig = configTooBig(kit.files.find((f) => f.path === CONFIG_FILE)!.body);

  const ask = (name: string, data: BlobPart, type: string) => {
    const text = `${name} 내려받기를 요청했어요`;
    download(data, name, type);
    setResult({ ok: true, text });
    onNote(text);
  };
  const takeKit = () => {
    setResult(null);
    try {
      ask(KIT_ZIP, zipBytes(kit.files), 'application/zip');
    } catch {
      setResult({ ok: false, text: '패키지를 만들지 못했어요. 파일을 골라 복사하거나 `이 파일 저장`으로 받아 주세요' });
    }
  };
  const takeOne = () => ask(nameOf(file.path), file.body,
    file.path.endsWith('.json') ? 'application/json' : 'text/markdown;charset=utf-8');
  const rows: [string, string][] = [
    ['모델', set.targets.map((m) => MODEL_LABEL[m]).join(', ') || '없음'],
    ['만들 내용', set.tracks.map((t) => TRACK_LABEL[t]).join(', ') || '없음'],
    ['규칙 팩', set.packs.length + '개'],
    ['내 규칙', set.custom.length + '개'],
    ['테마', kit.theme?.title ?? '고르지 않음'],
    ['내 테마', themes.length + '개'],
    ['파일', kit.files.length + '개'],
  ];

  return (
    <div className="tpl-bag" data-layout-ignore="G1: 본문 세로 스크롤 아래로 이어지는 내보내기">
      <div className="tpl-bag-head">
        <h2 ref={headRef} tabIndex={-1}>통합 내보내기</h2>
        <div className="asm-actions">
          <button className="asm-import kit-download" disabled={kit.blocked.length > 0} onClick={takeKit}>패키지 다운로드</button>
        </div>
      </div>
      {result && !result.ok && <p role="alert" className="rule-error">{result.text}</p>}
      <div className="asm kit-asm open">
        <section className="asm-left" aria-labelledby="kit-sum" data-align-group="asm:top">
          <h3 id="kit-sum">담긴 내용</h3>
          <dl className="kit-sum">
            {rows.map(([name, value]) => (
              <React.Fragment key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </React.Fragment>
            ))}
          </dl>
          {kit.blocked.length > 0 && (
            <div className="asm-added">
              <p>이대로는 패키지를 내려받을 수 없어요</p>
              <ul>{kit.blocked.map((i) => <li key={i.code + i.ids.join()}>{i.message}</li>)}</ul>
            </div>
          )}
          {tooBig && <p className="rule-error">{CONFIG_BIG_NOTE}</p>}
          {result?.ok && <p className="rule-note">{result.text}</p>}
          <p className="rule-note">내려받은 파일은 브라우저 밖에 남아요. 로그인·프로젝트·요청 내용은 담지 않아요.</p>
        </section>
        <section className="asm-mid kit-files" aria-labelledby="kit-list" data-align-group="asm:top">
          <h3 id="kit-list">패키지 파일</h3>
          <FileTabs label="패키지 파일" panel="kit-panel" className="kit-list" vertical active={file.path} onPick={setActive}
            align="kit-file:left,height" items={kit.files.map((f) => ({ id: f.path, text: nameOf(f.path), group: dirOf(f.path) }))} />
        </section>
        <section id="kit-panel" className="asm-out kit-out rule-panel" role="tabpanel" aria-labelledby={tabId('kit-panel', file.path)}
          data-align-group="asm:top">
          <h3>{file.path}</h3>
          <CopyBody key={file.path} name={nameOf(file.path)} body={file.body} rows={24} icon>
            <button className="rule-icon" aria-label="이 파일 저장" title="이 파일 저장" onClick={takeOne}><Svg>{Icon.save}</Svg></button>
          </CopyBody>
        </section>
      </div>
    </div>
  );
}
