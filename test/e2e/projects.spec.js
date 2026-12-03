// F2-1: IndexedDB 프로젝트 저장소 · 프로젝트 생성/전환/삭제 · 자동 저장 새로고침 복구(W-01)
const { test, expect } = require('@playwright/test');
const sample =
  '<style>*{box-sizing:border-box}body{margin:0;background:#abcdee;height:400px}button{position:absolute;left:30px;top:20px;width:120px;height:48px;background:#fafafa}p{position:absolute;top:100px;left:30px}</style><button>담기</button><p>설명</p>';
const input = (p) => p.locator('input[type=file]');
const hook = (p, name) => p.evaluate((n) => window.__DYH_TEST__[n](), name);
const scene = (p) => hook(p, 'getScene');
async function idle(p) {
  await p.waitForFunction(() => window.__DYH_TEST__);
  return hook(p, 'projectsIdle');
}
const picker = (p) => p.getByRole('combobox', { name: '프로젝트' });
// 시각에 따라 바뀌는 값을 뺀 장면 비교용 요약
const shape = (s) => s && { source: s.source, nodes: s.nodes, removed: s.removed };
async function saved(p) {
  await expect.poll(() => hook(p, 'saveStatus')).toBe('saved');
  await expect(p.locator('.save-state')).toHaveText('저장됨');
}
async function upload(p, name = 'demo.html', html = sample) {
  await input(p).setInputFiles({ name, mimeType: 'text/html', buffer: Buffer.from(html) });
  await expect.poll(async () => (await scene(p))?.source.fileName).toBe(name);
}
test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('toolbar')).toBeVisible();
  await idle(page);
});

test('편집 내용 자동 저장 후 새로고침 복구', async ({ page }) => {
  await expect(picker(page)).toHaveValue(/.+/);
  await expect(picker(page).locator('option:checked')).toHaveText('기본 프로젝트');
  await upload(page);
  await page.locator('.layer').last().click();
  await page.keyboard.press('Shift+ArrowRight');
  await expect
    .poll(async () => (await scene(page)).nodes.map((n) => n.change.status))
    .toEqual(['modified', 'unchanged']);
  await saved(page);
  const before = shape(await scene(page));
  expect(before.nodes[0].bbox.x).toBeCloseTo(40, 0);

  await page.reload();
  const id = await idle(page);
  expect(shape(await scene(page))).toEqual(before);
  expect(await page.evaluate(() => localStorage.getItem('dyh:activeProjectId'))).toBe(id);
  // 복구는 실행 취소 기록 없이 시작하고, 편집하지 않은 리프는 원본으로 판정된다.
  await expect(page.getByRole('button', { name: '실행 취소' })).toBeDisabled();
  await expect(page.locator('.save-state')).toHaveText('저장됨');
});

test('프로젝트 생성·전환·이름·삭제', async ({ page }) => {
  const remove = page.getByRole('button', { name: '삭제' });
  await expect(remove).toBeDisabled(); // 마지막 1개는 삭제할 수 없다.
  await upload(page);
  await saved(page);
  const first = shape(await scene(page));

  page.once('dialog', (d) => d.accept('두번째'));
  await page.getByRole('button', { name: '새 프로젝트' }).click();
  await idle(page);
  await expect(picker(page).locator('option:checked')).toHaveText('두번째');
  expect(await scene(page)).toBeNull();
  await expect(remove).toBeEnabled();

  await picker(page).selectOption({ label: '기본 프로젝트' });
  await idle(page);
  expect(shape(await scene(page))).toEqual(first);

  page.once('dialog', (d) => d.accept('메인 시안'));
  await page.getByRole('button', { name: '이름' }).click();
  await idle(page);
  await expect(picker(page).locator('option:checked')).toHaveText('메인 시안');

  await picker(page).selectOption({ label: '두번째' });
  await idle(page);
  let question = '';
  page.once('dialog', (d) => {
    question = d.message();
    d.accept();
  });
  await remove.click();
  // 확인창은 파츠 수를 센 뒤에 뜬다: 화면 결과를 먼저 기다린다.
  await expect(picker(page).locator('option')).toHaveText(['메인 시안']);
  await idle(page);
  expect(question).toContain('파츠 0개와 저장된 작업이 함께 삭제됩니다');
  await expect(remove).toBeDisabled();

  await page.reload();
  await idle(page);
  await expect(picker(page).locator('option')).toHaveText(['메인 시안']);
  expect(shape(await scene(page))).toEqual(first);
});

test('가져오는 중 프로젝트 전환은 가져오기를 취소한다', async ({ page }) => {
  // 가져오기 모듈 청크를 붙잡아 두면 전환이 반드시 가져오기 도중에 일어난다.
  let release;
  const gate = new Promise((r) => (release = r));
  await page.route(/\/assets\/read-[^/]+\.js$/, async (route) => {
    await gate;
    await route.continue();
  });
  page.once('dialog', (d) => d.accept('두번째'));
  await page.getByRole('button', { name: '새 프로젝트' }).click();
  await idle(page);
  await picker(page).selectOption({ label: '기본 프로젝트' });
  await idle(page);

  const settled = await hook(page, 'importsSettled');
  await input(page).setInputFiles({ name: 'late.html', mimeType: 'text/html', buffer: Buffer.from(sample) });
  await expect(page.getByText('가져오는 중…')).toBeVisible();
  await picker(page).selectOption({ label: '두번째' });
  await idle(page);
  release();
  await expect.poll(() => hook(page, 'importsSettled')).toBeGreaterThan(settled);
  expect(await scene(page)).toBeNull();
  await expect(page.getByText('HTML 파일을 끌어 놓거나 선택')).toBeVisible();
  await picker(page).selectOption({ label: '기본 프로젝트' });
  await idle(page);
  expect(await scene(page)).toBeNull();
});

test('저장 공간 부족(QuotaExceededError) 시 저장 실패 표찰을 보여 주고 전환·생성으로 미저장 편집을 잃지 않는다(DEF-010)', async ({ page }) => {
  page.once('dialog', (d) => d.accept('두번째'));
  await page.getByRole('button', { name: '새 프로젝트' }).click();
  await idle(page);
  await picker(page).selectOption({ label: '기본 프로젝트' });
  await idle(page);

  await page.evaluate(() => {
    const origPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'workspaces') {
        const tx = this.transaction;
        Object.defineProperty(tx, 'error', {
          configurable: true,
          value: new DOMException('Quota exceeded', 'QuotaExceededError'),
        });
        tx.abort();
        return origPut.apply(this, args);
      }
      return origPut.apply(this, args);
    };
  });
  await upload(page);
  await page.locator('.layer').last().click();
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => hook(page, 'saveStatus')).toBe('error');
  await expect(page.locator('.save-state')).toHaveText('저장 실패');
  await expect(
    page.getByText('저장 공간이 부족해요. 쓰지 않는 파츠나 프로젝트를 지운 뒤 다시 시도해 주세요.')
  ).toBeVisible();

  // 선행 flush 실패 시 전환·새 프로젝트 생성을 중단해 현재 편집과 실패 상태를 지킨다(DEF-010).
  await picker(page).selectOption({ label: '두번째' });
  await idle(page);
  await expect(picker(page).locator('option:checked')).toHaveText('기본 프로젝트');
  await expect(page.locator('.save-state')).toHaveText('저장 실패');
  expect((await scene(page)).nodes[0].bbox.x).toBeCloseTo(40, 0);

  page.once('dialog', (d) => d.accept('세번째'));
  await page.getByRole('button', { name: '새 프로젝트' }).click();
  await idle(page);
  await expect(picker(page).locator('option')).toHaveText(['기본 프로젝트', '두번째']);
  expect((await scene(page)).nodes[0].bbox.x).toBeCloseTo(40, 0);
});
