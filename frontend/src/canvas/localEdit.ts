import type { Leaf } from '../model';
import { boundsOf } from './annotations';
import { fitText } from './drawing';

const limits = {
  dx: [-16384,16384], dy: [-16384,16384], width: [1,16384], height: [1,16384],
  radius: [0,8192], gapX: [0,16384], gapY: [0,16384],
};
type Command = Partial<Record<keyof typeof limits, number>> & {fill?: string; color?: string; group?: 'join' | 'split'};
const invalid = '적용할 수 없는 명령이에요. 이동 거리, 크기, 간격이나 색을 구체적으로 적어 주세요.';

function parseEdit(raw: string): Command {
  let value;
  try { value = JSON.parse(raw); } catch { throw Error(invalid); }
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length)
    throw Error(invalid);
  if (Object.keys(value).length === 1 && (value.group === 'join' || value.group === 'split')) return value;
  for (const [key,v] of Object.entries(value)) {
    if (key === 'fill' || key === 'color') {
      if (typeof v !== 'string' || !/^#[a-f0-9]{6}$/i.test(v)) throw Error(invalid);
    } else {
      if (!Object.hasOwn(limits,key) || typeof v !== 'number' || !Number.isFinite(v)) throw Error(invalid);
      const [min,max] = limits[key as keyof typeof limits];
      if (v < min || v > max) throw Error(invalid);
    }
  }
  if (value.gapX !== undefined && value.gapY !== undefined) throw Error(invalid);
  return value;
}

function unitsOf(targets: Leaf[]) {
  const groups = new Map<string, Leaf[]>();
  for (const n of targets) {
    const key = n.groupId ? 'g'+n.groupId : 'n'+n.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(n);
  }
  return [...groups.values()].map(members => ({ members, ...boundsOf(members) }));
}

// Work on copies. A bad command or a single invalid resulting box rejects the whole edit.
export function editSelection(targets: Leaf[], cmd: Command) {
  const units = unitsOf(targets);
  const b = boundsOf(targets);
  const sx = (cmd.width ?? b.w) / b.w, sy = (cmd.height ?? b.h) / b.h;
  const gap = cmd.gapX ?? cmd.gapY;
  const axis = cmd.gapX !== undefined ? 'x' : 'y';
  if (gap !== undefined) {
    if (units.length < 2 || cmd.width !== undefined || cmd.height !== undefined) throw Error(invalid);
    units.sort((a,b) => a[axis]-b[axis]);
  }
  const hasSurface = (n: Leaf) => n.kind !== 'text' && n.kind !== 'image' &&
    (!n.drawing || n.drawing.type === 'ellipse' || n.drawing.type === 'textBox');
  if ((cmd.color && !targets.some(n => n.text)) ||
      (cmd.fill && !targets.some(hasSurface)) ||
      (cmd.radius !== undefined && !targets.some(n => hasSurface(n) && n.drawing?.type !== 'ellipse')))
    throw Error(invalid);
  const edits = new Map<Leaf,Leaf>();
  let cursor = b[axis];
  for (const unit of units) {
    const offset = gap === undefined ? 0 : cursor - unit[axis];
    cursor += (axis === 'x' ? unit.w : unit.h) + (gap ?? 0);
    for (const n of unit.members) {
      const r = n.bbox;
      const bbox = { ...r, x: b.x + (r.x-b.x)*sx + (cmd.dx ?? 0) + (axis==='x' ? offset : 0),
        y: b.y + (r.y-b.y)*sy + (cmd.dy ?? 0) + (axis==='y' ? offset : 0), w:r.w*sx, h:r.h*sy };
      const style = {...n.style};
      if (hasSurface(n)) {
        if (cmd.fill) style.fill = cmd.fill;
        if (cmd.radius !== undefined && n.drawing?.type !== 'ellipse') style.radius = cmd.radius;
      }
      let next = {...n, bbox, style, text:n.text && cmd.color ? {...n.text,color:cmd.color} : n.text};
      if (n.drawing?.type === 'textBox' && (cmd.width || cmd.height))
        next = fitText({...next,drawing:{...n.drawing,minHeight:cmd.height ? bbox.h : n.drawing.minHeight}});
      const {x,y,w,h} = next.bbox;
      if (![x,y,w,h].every(Number.isFinite) || Math.abs(x)>32768 || Math.abs(y)>32768 ||
          w<=0 || h<=0 || w>16384 || h>16384) throw Error(invalid);
      if (x!==r.x || y!==r.y || w!==r.w || h!==r.h || style.fill!==n.style.fill ||
          style.radius!==n.style.radius || next.text?.color!==n.text?.color) edits.set(n,next);
    }
  }
  if (!edits.size) throw Error(invalid);
  return edits;
}

export async function requestEdit(targets: Leaf[], prompt: string, port: number, model: string, signal: AbortSignal) {
  if (!Number.isInteger(port) || port<1024 || port>65535 || !model.trim() || !prompt.trim()) throw Error(invalid);
  const units = unitsOf(targets);
  const geometry = { count:units.length, bounds:boundsOf(targets),
    items:units.slice(0,32).map(({x,y,w,h})=>({x,y,w,h})) };
  const response = await fetch('http://127.0.0.1:'+port+'/v1/chat/completions', {
    method:'POST', signal, credentials:'omit', redirect:'error', referrerPolicy:'no-referrer',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({model:model.trim(), temperature:0, stream:false, max_tokens:256,
      response_format:{type:'json_object'}, messages:[
        {role:'system',content:'Return only one JSON object for editing the selection. Include ONLY explicitly requested changes. dx,dy: relative pixels (right/down positive). width,height: new total pixels. gapX OR gapY: new horizontal or vertical spacing between items, incompatible with width/height. radius: corner pixels. All numbers, except fill (background) and color (text) are #RRGGBB strings. To group or ungroup return only {"group":"join"} or {"group":"split"}. No other keys. Unsupported: {}.'},
        {role:'user',content:JSON.stringify({geometry,request:prompt})}
      ]})
  });
  if (!response.ok) throw Error('로컬 AI 응답 오류 ('+response.status+'). 모델 이름과 포트를 확인해 주세요.');
  const reader = response.body?.getReader();
  if (!reader) throw Error(invalid);
  const decoder = new TextDecoder();
  let body = '', size = 0;
  for (;;) {
    const {done,value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 65536) {
      await reader.cancel();
      throw Error(invalid);
    }
    body += decoder.decode(value,{stream:true});
  }
  const choice = JSON.parse(body + decoder.decode())?.choices?.[0];
  if (choice?.finish_reason && choice.finish_reason !== 'stop') throw Error(invalid);
  const message = choice?.message?.content;
  if (typeof message !== 'string' || message.length>4096) throw Error(invalid);
  return parseEdit(message);
}
