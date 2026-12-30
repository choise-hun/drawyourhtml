// EDIT-3 시험 공용: 사용자 첨부(영상 플레이어 화면)를 흉내 낸 시안과 문서 좌표 조작
const { expect } = require('@playwright/test');
const { setRenderWidth } = require('./project-ui');

const hook = (page, name, ...args) => page.evaluate(([n, a]) => window.__DYH_TEST__[n](...a), [name, args]);
const text = (x, y, size, value) =>
  `<div style="position:absolute;left:${x}px;top:${y}px;font-size:${size}px;line-height:1.2;white-space:nowrap">${value}</div>`;
const PLAYER =
  '<style>body{margin:0;height:450px;background:#fafaf8;font-family:sans-serif}</style>' +
  text(552, 146, 40, '0:14') + text(695, 146, 40, '0:22') + text(700, 228, 40, '1.0') + text(712, 315, 40, '×0');

/** 첨부 재현(V3): 영역 네 곳과 요청 세 개. 좌표는 문서 px */
const V3 = [
  { rects: [[546, 139, 103, 56], [690, 139, 103, 56]], at: [552, 112], note: '각각 클릭 가능. 클릭하면 구간 적용' },
  { rects: [[501, 251, 66, 28]], at: [505, 212], note: '크기 키우고 클릭해서 속도 설정' },
  { rects: [[702, 309, 89, 63]], at: [420, 384], note: '클릭 가능. 반복 켜졌으면 진한 검정, 꺼졌으면 더 연한 회색' },
];

async function openPlayer(page) {
  await setRenderWidth(page, 1280);
  await page.locator('input[type=file]').setInputFiles({ name: 'player.html', mimeType: 'text/html', buffer: Buffer.from(PLAYER) });
  await expect(page.locator('.layer')).toHaveCount(4);
}
const button = (page, name) => page.getByRole('button', { name, exact: true });
const panel = (page) => page.getByRole('region', { name: 'AI 표시 목록' });
const palette = (page) => page.getByRole('toolbar', { name: 'AI에게만 표시' });
const rows = (page) => panel(page).locator('li > button');
const note = (page) => page.getByRole('textbox', { name: '글 입력' });
const marks = (page) => hook(page, 'annotations');

/** 문서 px → 화면 px */
async function screen(page, x, y) {
  const { zoom, offset } = await hook(page, 'viewState');
  const b = await page.locator('.upper-canvas').boundingBox();
  return [b.x + offset[0] + x * zoom, b.y + offset[1] + y * zoom];
}
async function drag(page, x, y, w, h) {
  const a = await screen(page, x, y), b = await screen(page, x + w, y + h);
  await page.mouse.move(...a);
  await page.mouse.down();
  await page.mouse.move(...b, { steps: 4 });
  await page.mouse.up();
}
const click = async (page, x, y) => page.mouse.click(...(await screen(page, x, y)));
async function request(page, { rects, at, note: words }) {
  for (const r of rects) await drag(page, ...r);
  await click(page, ...at);
  await note(page).fill(words);
  await note(page).press('Control+Enter');
}
module.exports = { hook, V3, openPlayer, button, panel, palette, rows, note, marks, screen, drag, click, request };
