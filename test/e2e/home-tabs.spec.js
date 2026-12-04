// F6-1 표적 동작(명세 §6 T1·T2·T5·T6, §4.2 썸네일): 탭 생성·전환·닫기·마지막 탭 → Home, `dyh:openTabs` 복원·손상 키,
// Home 카드 열기(중복 탭 없음), 비활성 프로젝트 이름 수정·삭제(열린 캔버스는 그대로).
const { test, expect } = require('@playwright/test');

const sample =
  '<style>body{margin:0;background:#abcdee;height:300px}button{position:absolute;left:30px;top:20px;width:120px;height:48px}</style><button>담기</button>';
const hook = (p, name, ...args) => p.evaluate(([n, a]) => window.__DYH_TEST__[n](...a), [name, args]);
async function idle(p) {
  await p.waitForFunction(() => window.__DYH_TEST__);
  return hook(p, 'projectsIdle');
}
const tabs = (p) => p.getByRole('tablist', { name: '열린 프로젝트' }).getByRole('tab');
async function create(p, name) {
  await p.locator('header.tabbar').getByRole('button', { name: '새 프로젝트' }).click();
  const dialog = p.getByRole('dialog', { name: '새 프로젝트' });
  await dialog.getByRole('textbox').fill(name);
  await dialog.getByRole('button', { name: '만들기' }).click();
  await expect(p.getByRole('tab', { name, selected: true })).toBeVisible();
  await idle(p);
}
const card = (p, name) => p.locator('.home-card').filter({ has: p.getByText(name, { exact: true }) });

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await idle(page);
});

test('탭 생성·전환·닫기·마지막 탭 Home·새로고침 복원(T1·T2·T5)', async ({ page }) => {
  await expect(tabs(page)).toHaveText(['기본 프로젝트']);
  await page.locator('input[type=file]').setInputFiles({ name: 'a.html', mimeType: 'text/html', buffer: Buffer.from(sample) });
  await expect(page.locator('.layer')).toHaveCount(1);
  await expect.poll(() => hook(page, 'saveStatus')).toBe('saved');
  const first = await hook(page, 'activeProject');
  await create(page, '둘째');
  await expect(tabs(page)).toHaveText(['기본 프로젝트', '둘째']);

  // Home: 캔버스는 숨고 카드 2개. 저장된 프로젝트에는 썸네일(앱이 만든 PNG)이 생긴다.
  await page.getByRole('button', { name: '홈' }).click();
  await expect(page.getByRole('heading', { name: '프로젝트' })).toBeVisible();
  await expect(page.getByRole('tab', { selected: true })).toHaveCount(0);
  await expect(page.locator('.home-card')).toHaveCount(2);
  await expect(card(page, '기본 프로젝트').locator('img')).toHaveAttribute('src', /^data:image\/png;base64,/);
  await expect(card(page, '둘째').locator('img')).toHaveCount(0);

  // 이미 열린 프로젝트 카드는 탭을 새로 만들지 않고 활성화만(T5)
  await card(page, '기본 프로젝트').locator('.home-open').click();
  await expect(page.getByRole('tab', { name: '기본 프로젝트', selected: true })).toBeVisible();
  await expect(tabs(page)).toHaveCount(2);
  expect(await hook(page, 'activeProject')).toBe(first);
  await expect(page.locator('.layer')).toHaveCount(1);

  // 새로고침: 열린 탭과 활성 탭 복원(T2)
  await page.reload();
  await idle(page);
  await expect(tabs(page)).toHaveText(['기본 프로젝트', '둘째']);
  await expect(page.getByRole('tab', { name: '기본 프로젝트', selected: true })).toBeVisible();

  // 비활성 탭 닫기: 목록에서만 닫고 데이터는 남는다. 초점은 인접 탭으로.
  await page.getByRole('tab', { name: '둘째' }).hover();
  await page.getByRole('button', { name: '둘째 탭 닫기' }).click();
  await expect(tabs(page)).toHaveText(['기본 프로젝트']);
  await expect(page.getByRole('tab', { name: '기본 프로젝트' })).toBeFocused();
  // 마지막 탭 닫기 → Home, 프로젝트 2개는 그대로(T1)
  await page.getByRole('button', { name: '기본 프로젝트 탭 닫기' }).click();
  await expect(page.getByRole('heading', { name: '프로젝트' })).toBeVisible();
  await expect(page.getByRole('button', { name: '홈' })).toBeFocused();
  await expect(tabs(page)).toHaveCount(0);
  await expect(page.locator('.home-card')).toHaveCount(2);
  expect(await page.evaluate(() => localStorage.getItem('dyh:openTabs'))).toBe('[]');

  // 정상 빈 배열이면 Home으로 시작, 손상된 키면 최근 프로젝트 탭으로 시작
  await page.reload();
  await idle(page);
  await expect(page.getByRole('heading', { name: '프로젝트' })).toBeVisible();
  await page.evaluate(() => localStorage.setItem('dyh:openTabs', '{깨짐'));
  await page.reload();
  await idle(page);
  await expect(tabs(page)).toHaveCount(1);
  await expect(tabs(page).and(page.getByRole('tab', { selected: true }))).toHaveCount(1);
});

test('Home 카드 메뉴: 비활성 프로젝트 이름 수정·삭제(T6)', async ({ page }) => {
  await create(page, '둘째');
  const second = await hook(page, 'activeProject');
  await page.getByRole('button', { name: '홈' }).click();
  await expect(page.locator('.home-card')).toHaveCount(2);

  // 이름 수정: 창은 입력 전체 선택으로 열리고, 공백만이면 막는다. 바꾸면 카드·탭 이름이 함께 바뀐다.
  await page.getByRole('button', { name: '기본 프로젝트 메뉴' }).click();
  await page.getByRole('menuitem', { name: '이름 수정' }).click();
  const dialog = page.getByRole('dialog', { name: '이름 변경' });
  const field = dialog.getByRole('textbox');
  await expect(field).toBeFocused();
  await field.fill('   ');
  await field.press('Enter');
  await expect(dialog.getByRole('alert')).toHaveText('이름을 입력해 주세요.');
  await field.fill('첫째');
  await field.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: '기본 프로젝트 메뉴' })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: '첫째' })).toBeVisible();
  expect(await hook(page, 'activeProject')).toBe(second);

  // 삭제: 그 카드·탭만 사라지고 Home 유지, 열려 있던 프로젝트는 그대로
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: '첫째 메뉴' }).click();
  await page.getByRole('menuitem', { name: '삭제' }).click();
  await expect(page.locator('.home-card')).toHaveCount(1);
  await expect(page.getByRole('tab', { name: '첫째' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '프로젝트' })).toBeVisible();
  expect(await hook(page, 'activeProject')).toBe(second);
  // 마지막 1개는 삭제할 수 없다
  await page.getByRole('button', { name: '둘째 메뉴' }).click();
  await expect(page.getByRole('menuitem', { name: '삭제' })).toHaveAttribute('aria-disabled', 'true');
});
