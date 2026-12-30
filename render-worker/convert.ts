import { importedGroups } from '../frontend/src/model';
import { importDocument } from '../frontend/src/import/read';
import { serializeBoard } from '../frontend/src/store/serialize';
import { collectDataUrls, toServerContent } from '../frontend/src/cloud/content';
import { prepareAsset } from '../frontend/src/cloud/assets';

export async function convert({html, viewportWidth = 1440}: {html: string; viewportWidth?: number}) {
  const file = new File([html], 'design.html', {type: 'text/html'});
  const doc = await importDocument(file, viewportWidth, new AbortController().signal);
  const variants = doc.kind === 'spec' ? doc.variants.map(v => ({
    id: v.id, label: v.label, recommended: v.recommended,
    stateIds: v.frames.map(f => f.stateId), stateLabels: v.frames.map(f => f.label)
  })) : [];
  const items = doc.kind === 'spec' ? doc.variants.flatMap(v => v.frames.map(f => ({...f, variantId: v.id}))) :
    [{ variantId: 'single', stateId: 'default', label: '', kind: 'screen', baseStateId: null, actions: [], board: doc.board }];
  const assets = new Map<string, {sha256: string; mime: string; data: string}>();
  const warnings = new Set<string>();
  const frames = [];
  for (const {board, ...meta} of items) {
    const serialized = serializeBoard(board);
    const rec = {board: serialized, nodes: serialized.original, groups: importedGroups(board)};
    const refs = new Map<string, string>();
    for (const url of collectDataUrls(rec)) {
      const {hex, mime, blob} = await prepareAsset(url);
      refs.set(url, 'sha256:' + hex);
      if (!assets.has(hex)) {
        const reader = new FileReader();
        const data = await new Promise<string>((resolve, reject) => {
          reader.onload = () => resolve(String(reader.result).split(',')[1]);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
        assets.set(hex, {sha256: hex, mime, data});
      }
    }
    for (const w of board.warnings) warnings.add(w);
    frames.push({...meta, content: toServerContent(rec, url => refs.get(url)!)});
  }
  return {kind: doc.kind, specVersion: doc.kind === 'spec' ? 1 : null, variants, frames,
    warnings: [...warnings], assets: [...assets.values()]};
}
