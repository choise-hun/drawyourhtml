// DEF-005: 격리 첫 계층(sandboxDocument 정리)을 E2E와 따로 검증한다.
// sandbox 속성·CSP 중 다른 겹이 막아 주더라도, 정리 단계가 약해지면 이 테스트가 실패해야 한다.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { registerHooks } = require('node:module');
const { pathToFileURL } = require('node:url');

// 앱 TS 모듈(확장자 없는 상대 import, ESM)을 Node 타입 제거로 그대로 읽는다.
const SRC = pathToFileURL(path.join(__dirname, '..', 'frontend', 'src')).href;
registerHooks({
  resolve(spec, ctx, next) {
    try {
      return next(spec, ctx);
    } catch (err) {
      if (/^\.\.?\//.test(spec) && !/\.[cm]?[jt]sx?$/.test(spec))
        return next(spec + '.ts', ctx);
      throw err;
    }
  },
  load(url, ctx, next) {
    const out = next(url, ctx);
    return url.startsWith(SRC) && url.endsWith('.ts')
      ? { ...out, format: 'module-typescript' }
      : out;
  },
});
const load = () => import(SRC + '/import/sandbox.ts');

const EVIL = [
  '<!doctype html><html><head>',
  '<base href="https://example.org/">',
  '<meta http-equiv="refresh" content="0;url=https://example.org/">',
  '<link rel="stylesheet" href="https://example.org/a.css">',
  '<script>parent.document.title="x"</script>',
  '<script src="https://example.org/a.js"></script>',
  '<style>@import url(https://example.org/b.css);body{background:url(https://example.org/bg.png)}</style>',
  '</head><body onload="alert(1)">',
  '<img src="https://example.org/i.png" onerror="alert(2)" srcset="https://example.org/i2.png 2x">',
  '<img src="data:image/png;base64,AAAA" alt="local">',
  '<a href="#top" onclick="alert(3)">안</a><a href="https://example.org/x">밖</a>',
  '<p style="background-image:url(https://example.org/p.png)" onmouseover="alert(4)">문단</p>',
  '<iframe srcdoc="<script>alert(5)</script>"></iframe><object data="https://example.org/o"></object>',
  '<embed src="https://example.org/e"><template><script>alert(6)</script></template>',
  '<form action="https://example.org/f"><button formaction="https://example.org/g">보내기</button></form>',
  '<svg><foreignObject><div>x</div></foreignObject><animate attributeName="href" to="javascript:alert(7)"/></svg>',
  '<noscript><img src="https://example.org/n.png"></noscript>',
  '</body></html>',
].join('');

test('DEF-005: 스크립트·이벤트 속성·내장 문서·이동 요소를 지운다', async () => {
  const { sandboxDocument } = await load();
  const { html, scripts } = sandboxDocument(EVIL);
  assert.equal(scripts, 2, '스크립트 수는 경고 문구용으로 센다');
  for (const tag of ['script', 'base', 'link', 'iframe', 'object', 'embed', 'template', 'noscript', 'foreignobject', 'animate'])
    assert.doesNotMatch(html, new RegExp('<' + tag + '\\b', 'i'), tag + ' 남음');
  assert.doesNotMatch(html, /\son[a-z]+=/i, 'on* 속성 남음');
  assert.doesNotMatch(html, /\s(srcdoc|action|formaction)=/i, '문서·전송 속성 남음');
  assert.doesNotMatch(html, /http-equiv="refresh"/i, 'meta refresh 남음');
});

test('DEF-005: 외부 URL을 지우고 차단 목록에 모은다 (data: 이미지·# 링크는 남긴다)', async () => {
  const { sandboxDocument } = await load();
  const { html, blocked } = sandboxDocument(EVIL);
  assert.doesNotMatch(html, /example\.org/, '외부 URL이 문서에 남음');
  assert.match(html, /<img src="data:image\/png;base64,AAAA" alt="local">/);
  assert.match(html, /<a href="#top">안<\/a>/);
  for (const url of [
    'https://example.org/a.css',
    'https://example.org/b.css',
    'https://example.org/bg.png',
    'https://example.org/i.png',
    'https://example.org/p.png',
  ])
    assert.ok(blocked.has(url), url + ' 차단 기록 없음');
  // 요소째 지우는 태그(object 등)는 속성을 보기 전에 빠지므로 차단 수에 넣지 않는다.
  // 바깥 링크(a href)는 이동만 막고 차단 수에는 넣지 않는다(외부 요청이 아니다).
  assert.ok(!blocked.has('https://example.org/x'));
});

test('DEF-005: 머리 맨 앞에 CSP meta 한 개를 넣는다', async () => {
  const { sandboxDocument } = await load();
  for (const input of [EVIL, '<p>본문만</p>']) {
    const { html } = sandboxDocument(input);
    const metas = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/g) || [];
    assert.equal(metas.length, 1);
    assert.match(html, /<head><meta http-equiv="Content-Security-Policy"/);
    const csp = metas[0];
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /img-src data:/);
    assert.doesNotMatch(csp, /script-src/);
    assert.match(csp, /base-uri 'none'/);
    assert.match(csp, /form-action 'none'/);
  }
});
