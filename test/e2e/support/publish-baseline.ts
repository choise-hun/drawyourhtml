import {collectDataUrls, toServerContent} from '../../../frontend/src/cloud/content';
import {prepareAsset} from '../../../frontend/src/cloud/assets';
import type {FrameRecord} from '../../../frontend/src/store/db';

export async function frame(record: FrameRecord) {
  const refs = new Map<string,string>();
  for (const url of collectDataUrls(record)) refs.set(url,'sha256:' + (await prepareAsset(url)).hex);
  return {variantId:record.variantId,stateId:record.stateId,kind:record.kind,label:record.label,
    baseStateId:record.baseStateId,actions:record.actions,content:toServerContent(record,url => refs.get(url)!)};
}
