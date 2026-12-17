// TPL-1c 적재(명세 §3.1·§6.1): 배포 목록의 원본을 읽어 버전을 대조하고, 기존 가져오기 경로로 편집 입력을 만든다.
// 저장은 하지 않는다(세션이 맡는다). 외부 URL은 받지 않고 리소스 키로만 읽는다.
import { parse, serialize, type DefaultTreeAdapterTypes as AST } from 'parse5';
import { importDocument, importFile } from '../import/read';
import { sandboxDocument } from '../import/sandbox';
import { frameHtml, parseSpec, type ImportedDocument, type SpecPlan } from '../import/spec';
import type { Leaf } from '../model';
import { SOURCE_INVALID, type Item } from './catalog';

export type Prepared = { kind: 'document'; document: ImportedDocument } | { kind: 'part'; leaves: Leaf[] };

const invalid = () => Error(SOURCE_INVALID);

export async function loadSource(item: Item, signal: AbortSignal): Promise<string> {
  const res = await fetch('/templates/sources/' + item.sourceKey + '.html', { signal });
  if (!res.ok) throw invalid();
  const text = await res.text();
  // 없는 파일에 앱 화면(200)을 돌려주는 호스팅에서도 다른 문서를 원본으로 쓰지 않는다
  const root = parse(text).childNodes.find((n): n is AST.Element => 'tagName' in n && n.tagName === 'html');
  if (root?.attrs.find((a) => a.name === 'data-dyh-template')?.value !== item.sourceKey + '@' + item.version)
    throw invalid();
  return text;
}

/** 편집 입력을 만든다. 모든 프레임이 준비되기 전에는 아무것도 돌려주지 않는다. */
export async function prepareTemplate(item: Item, width: number, signal: AbortSignal): Promise<Prepared> {
  if ((item.kind !== 'screen' && item.kind !== 'part') || !item.widths?.includes(width)) throw invalid();
  const text = await loadSource(item, signal);
  const file = new File([text], item.title + '.html', { type: 'text/html' });
  try {
    if (item.kind === 'part') {
      const board = await importFile(file, width, signal);
      if (!board.original.length) throw invalid();
      return { kind: 'part', leaves: board.original };
    }
    const document = await importDocument(file, width, signal);
    if (item.format === 'spec-v1' ? document.kind !== 'spec' || document.width !== width : document.kind !== 'single')
      throw invalid();
    return { kind: 'document', document };
  } catch (err) {
    if (signal.aborted) throw err;
    throw invalid();
  }
}

export type Source = { text: string; plan: SpecPlan | null };

export function readPreview(text: string): Source {
  return { text, plan: parseSpec(sandboxDocument(text).tree) };
}

/** 미리보기 문서. overlay 상태는 base 위에 겹쳐 두 장이다. */
export function previewLayers({ text, plan }: Source, variantId: string, stateId: string): string[] {
  const { tree } = sandboxDocument(text);
  if (plan) {
    const fresh = parseSpec(tree)!;
    const variant = fresh.variants.find((v) => v.id === variantId) ?? fresh.variants[0];
    const state = variant.states.find((s) => s.id === stateId) ?? variant.states.find((s) => s.id === 'default')!;
    return (state.base ? [state.base, state] : [state]).map((s) => frameHtml(tree, fresh, variant, s));
  }
  const html = tree.childNodes.find((n) => 'tagName' in n && n.tagName === 'html') as AST.Element;
  const body = html.childNodes.find((n) => 'tagName' in n && n.tagName === 'body') as AST.Element;
  body.attrs = [...body.attrs.filter((a) => a.name !== 'data-tpl-state'), { name: 'data-tpl-state', value: stateId }];
  return [serialize(tree)];
}
