// TPL-2a 후보 체크·선택함·테마(명세 §3.2, V2 선택 수 복원, V7 계정 교체 폐기, 계약 화면계약_TPL_선택함.md).
const { test, expect } = require('@playwright/test');
const { installFakeCloud } = require('./support/fake-cloud');
const { catalogWith, item } = require('./support/catalog');

const hook = (page, name, ...args) => page.evaluate(([n, a]) => window.__DYH_TEST__[n](...a), [name, args]);
const nav = (p) => p.getByRole('navigation', { name: '작업 공간' });
const check = (p, title) => p.locator('.tpl-card', { hasText: title }).getByRole('checkbox');
const chip = (p) => p.getByRole('button', { name: /^선택함 \d+개$/ });
const live = (p) => p.locator('.tpl-sr');
const bag = (p) => p.locator('.tpl-bag');
const back = (p) => p.getByRole('button', { name: '이전', exact: true });
const card = (p, name) => p.locator('.tpl-card', { hasText: name }).locator('.tpl-open');
const names = (p, section) =>
  p.getByRole('region', { name: section }).locator('li .tpl-bag-name').allTextContents();

async function open(page) {
  await page.goto('/?deviceFiles=1');
  await page.waitForFunction(() => window.__DYH_TEST__);
  await hook(page, 'projectsIdle');
  await nav(page).getByRole('button', { name: '템플릿', exact: true }).click();
  await expect(page.locator('.tpl-card').first()).toBeVisible();
}

test('TPL V2 카드 체크는 목록을 유지한 채 후보를 담고 선택 수를 알린다', async ({ page }) => {
  await open(page);
  await expect(chip(page)).toHaveAccessibleName('선택함 0개');
  await expect(check(page, '주문 목록')).toHaveAttribute('aria-checked', 'false');
  await check(page, '주문 목록').click();
  await expect(check(page, '주문 목록')).toHaveAttribute('aria-checked', 'true');
  await expect(chip(page)).toHaveAccessibleName('선택함 1개');
  await expect(chip(page)).toContainText('1');
  await expect(live(page)).toHaveText('후보에 담았어요 · 주문 목록 · 선택함 1개, 함께 필요 3개');
  await expect(page.locator('.tpl-detail')).toHaveCount(0); // 상세가 열리지 않았다
  await expect(page.getByRole('list', { name: '템플릿 목록' })).toBeVisible();
  // 같은 체크를 다시 누르면 뺀다
  await check(page, '주문 목록').click();
  await expect(check(page, '주문 목록')).toHaveAttribute('aria-checked', 'false');
  await expect(live(page)).toHaveText('후보에서 뺐어요 · 주문 목록 · 선택함 0개');
  await expect(chip(page)).toHaveAccessibleName('선택함 0개');
});

test('TPL V2 함께 필요한 부품·동작은 체크가 켜진 채 잠기고, 부모를 빼야 풀린다', async ({ page }) => {
  await open(page);
  await check(page, '주문 목록').click();
  for (const need of ['검색 바', '데이터 표', '오류와 다시 시도']) {
    await expect(check(page, need)).toHaveAttribute('aria-checked', 'true');
    await expect(check(page, need)).toHaveAttribute('aria-disabled', 'true');
  }
  await expect(page.locator('.tpl-card [role=checkbox][aria-disabled=true]')).toHaveCount(3);
  await page.locator('.tpl-card [role=checkbox][aria-disabled=true]').first().click({ force: true }); // 접근성상 비활성이어도 누르면 이유를 알린다
  await expect(live(page)).toContainText('함께 필요해서 뺄 수 없어요');
  await expect(live(page)).toContainText('먼저 주문 목록 후보를 빼세요');
  await expect(chip(page)).toHaveAccessibleName('선택함 1개');
  await check(page, '주문 목록').click();
  await expect(page.locator('.tpl-card [role=checkbox][aria-checked=true]')).toHaveCount(0);
});

test('TPL V2 상세를 다녀와도 선택 수와 체크가 그대로이고, 편집기·홈을 다녀와도 탭 안에서 남는다', async ({ page }) => {
  await open(page);
  await check(page, '주문 목록').click();
  await check(page, '서비스 소개').click();
  await expect(chip(page)).toHaveAccessibleName('선택함 2개');
  await card(page, '예약 목록').click();
  await expect(page.locator('.tpl-detail')).toBeVisible();
  await expect(chip(page)).toHaveAccessibleName('선택함 2개');
  await back(page).click();
  await expect(chip(page)).toHaveAccessibleName('선택함 2개');
  await expect(check(page, '주문 목록')).toHaveAttribute('aria-checked', 'true');
  await expect(card(page, '예약 목록')).toBeFocused();
  // 최근 항목(홈)으로 나갔다 오면 같은 탭의 선택이 남는다
  await nav(page).getByRole('button', { name: '최근 항목' }).click();
  await expect(page.locator('.templates')).toHaveCount(0);
  await nav(page).getByRole('button', { name: '템플릿', exact: true }).click();
  await expect(chip(page)).toHaveAccessibleName('선택함 2개');
  await expect(check(page, '서비스 소개')).toHaveAttribute('aria-checked', 'true');
  // 새로고침하면 탭 메모리는 비는다(저장하지 않는다 — 명세 §3.2-3)
  await page.reload();
  await hook(page, 'projectsIdle');
  await nav(page).getByRole('button', { name: '템플릿', exact: true }).click();
  await expect(chip(page)).toHaveAccessibleName('선택함 0개');
});

test('TPL 상세의 후보 버튼은 체크와 같은 선택을 바꾼다(동작은 조합에 추가)', async ({ page }) => {
  await open(page);
  await card(page, '예약 목록').click();
  const toggle = page.getByRole('button', { name: '후보에 담기' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(page.getByRole('button', { name: /후보에 담음/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(chip(page)).toHaveAccessibleName('선택함 1개');
  await expect(page.locator('.tpl-detail dd', { hasText: 'Minimal SaaS' }).first()).toBeVisible();
  await back(page).click();
  await expect(check(page, '예약 목록')).toHaveAttribute('aria-checked', 'true');
  await card(page, '로딩 골격').click();
  await page.getByRole('button', { name: '조합에 추가' }).click();
  await expect(page.getByRole('button', { name: '✓ 조합에 추가됨' })).toHaveAttribute('aria-pressed', 'true');
  await back(page).click();
  // 예약 목록이 필요로 하는 동작은 상세에서도 잠긴다
  await card(page, '빈 결과 안내').click();
  await expect(page.getByRole('button', { name: '✓ 함께 필요함' })).toHaveAttribute('aria-disabled', 'true');
});

test('TPL V2 선택함: 담은 후보·함께 필요함·빼기·빈 선택함과 브라우저 뒤로', async ({ page }) => {
  await open(page);
  await chip(page).click();
  await expect(bag(page).getByRole('heading', { name: '선택함', level: 2 })).toBeFocused();
  await expect(bag(page)).toContainText('아직 담은 후보가 없어요');
  await bag(page).getByRole('button', { name: '템플릿 찾기' }).click();
  await expect(page.getByRole('list', { name: '템플릿 목록' })).toBeVisible();

  await check(page, '주문 목록').click();
  await check(page, '예약 목록').click();
  await chip(page).click();
  await expect(chip(page)).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('navigation', { name: '템플릿 경로' })).toContainText('선택함');
  await expect(bag(page).locator('.tpl-bag-sum')).toHaveText('화면 2 · 부품 0 · 동작 0 · 함께 필요 4');
  expect(await names(page, '담은 후보')).toEqual(['주문 목록', '예약 목록']);
  expect((await names(page, '함께 필요함')).sort()).toEqual(['검색 바', '데이터 표', '빈 결과 안내', '오류와 다시 시도'].sort());
  await expect(bag(page).getByRole('button', { name: /후보에서 빼기$/ })).toHaveCount(2); // 필요한 항목에는 빼기가 없다
  await expect(bag(page).getByText('주문 목록, 예약 목록에 필요')).toHaveCount(2); // 검색 바·데이터 표

  // 하나를 빼면 그 화면만 필요하던 항목이 함께 사라지고, 초점은 다음 행의 빼기로 간다
  await bag(page).getByRole('button', { name: '주문 목록 후보에서 빼기' }).click();
  await expect(bag(page).getByRole('button', { name: '예약 목록 후보에서 빼기' })).toBeFocused();
  await expect(live(page)).toContainText('후보에서 뺐어요 · 주문 목록');
  expect(await names(page, '담은 후보')).toEqual(['예약 목록']);
  expect((await names(page, '함께 필요함')).sort()).toEqual(['검색 바', '데이터 표', '빈 결과 안내'].sort());
  await bag(page).getByRole('button', { name: '예약 목록 후보에서 빼기' }).click();
  await expect(bag(page).getByRole('heading', { name: '선택함', level: 2 })).toBeFocused();
  await expect(bag(page)).toContainText('아직 담은 후보가 없어요');
  await expect(chip(page)).toHaveAccessibleName('선택함 0개');

  // 브라우저 뒤로: 선택함 → 목록(체크 상태 유지)
  await page.goBack();
  await expect(page.getByRole('list', { name: '템플릿 목록' })).toBeVisible();
  await page.goForward();
  await expect(bag(page)).toBeVisible();
});

test('TPL V2 선택함의 후보 이름으로 상세를 열면 이전이 선택함으로 돌아오고, 경로의 분류는 목록을 새로 쌓는다', async ({ page }) => {
  await open(page);
  await check(page, '서비스 소개').click();
  await chip(page).click();
  await bag(page).getByRole('button', { name: '서비스 소개', exact: true }).click();
  await expect(page.locator('.tpl-detail h2')).toHaveText('서비스 소개');
  await back(page).click();
  await expect(bag(page)).toBeVisible();
  await bag(page).getByRole('button', { name: '서비스 소개', exact: true }).click();
  await page.getByRole('navigation', { name: '템플릿 경로' }).getByRole('button', { name: '랜딩' }).click();
  await expect(page.getByRole('list', { name: '템플릿 목록' })).toBeVisible();
  await expect(bag(page)).toHaveCount(0);
  await expect(check(page, '서비스 소개')).toHaveAttribute('aria-checked', 'true');
});

test('TPL 테마: 처음 담는 화면의 기본 테마가 채워지고, 하나만 고르며, 바꿔도 후보는 그대로다', async ({ page }) => {
  await open(page);
  await check(page, '서비스 소개').click();
  await chip(page).click();
  const theme = bag(page).getByRole('group', { name: '테마' });
  await expect(theme.getByRole('radio')).toHaveCount(4);
  await expect(theme.getByRole('radio', { name: /Warm Editorial/ })).toBeChecked();
  await expect(theme.getByRole('radio', { checked: true })).toHaveCount(1);
  await theme.getByRole('radio', { name: /Vibrant Bento/ }).check();
  await expect(theme.getByRole('radio', { name: /Warm Editorial/ })).not.toBeChecked();
  await expect(live(page)).toHaveText('테마를 Vibrant Bento(으)로 골랐어요');
  expect(await names(page, '담은 후보')).toEqual(['서비스 소개']);
  await expect(bag(page).locator('.tpl-bag-warn')).toHaveCount(0);
  // 카드 목록으로 돌아가 다른 화면을 담아도 고른 테마는 바뀌지 않는다
  await bag(page).getByRole('heading', { name: '선택함' }).focus();
  await page.getByRole('navigation', { name: '템플릿 경로' }).getByRole('button', { name: '전체' }).click();
  await check(page, '주문 목록').click();
  await chip(page).click();
  await expect(bag(page).getByRole('radio', { name: /Vibrant Bento/ })).toBeChecked();
});

test('TPL 테마: 지원하지 않는 후보는 자동으로 빠지지 않고 경고에만 나온다', async ({ page }) => {
  const theme = (id, rank, title) => ({
    ...item(id, { kind: 'preset', title, category: '테마', rank }),
    thumbnailKey: undefined, sourceKey: undefined, widths: undefined, states: undefined, format: undefined, slots: undefined, presetRefs: undefined, defaultPreset: undefined,
    light: { bg1: '#ffffff', bg2: '#f0f0f0', bg3: '#e0e0e0', text1: '#111111', text2: '#444444', text3: '#666666', line1: '#dddddd', line2: '#cccccc', accent: '#2563eb', success: '#15803d', warning: '#b45309', error: '#b91c1c' },
    dark: { bg1: '#000000', bg2: '#101010', bg3: '#202020', text1: '#ffffff', text2: '#cccccc', text3: '#aaaaaa', line1: '#222222', line2: '#333333', accent: '#60a5fa', success: '#4ade80', warning: '#fbbf24', error: '#f87171' },
    typeScale: { headingFont: 'sans', bodyFont: 'sans', monoFont: 'mono', minSize: 12, lineHeight: 1.5, letterSpacing: 0 },
    spacing: { unit: 4, scale: [4, 8] }, radius: { sm: 2, md: 4, lg: 6, pill: 9999 }, elevation: 'none', border: { thin: 1, thick: 2 },
  });
  await catalogWith(page, [
    theme('theme-a', 1, '테마 가'), theme('theme-b', 2, '테마 나'),
    item('only-a', { title: '가 전용 화면', presetRefs: [{ id: 'theme-a', version: 1 }], defaultPreset: { id: 'theme-a', version: 1 } }),
    item('both', { title: '둘 다 화면', rank: 1, presetRefs: [{ id: 'theme-a', version: 1 }, { id: 'theme-b', version: 1 }], defaultPreset: { id: 'theme-b', version: 1 } }),
  ]);
  await open(page);
  await check(page, '가 전용 화면').click();
  await check(page, '둘 다 화면').click();
  await chip(page).click();
  const group = bag(page).getByRole('group', { name: '테마' });
  await expect(group.getByRole('radio', { name: /테마 가/ })).toBeChecked(); // 처음 담은 화면의 기본 테마
  await expect(bag(page).locator('.tpl-bag-warn')).toHaveCount(0);
  await group.getByRole('radio', { name: /테마 나/ }).check();
  await expect(live(page)).toContainText('지원하지 않는 항목 1개: 가 전용 화면');
  await expect(bag(page).locator('.tpl-bag-warn')).toHaveText('이 테마를 지원하지 않는 후보: 가 전용 화면');
  expect(await names(page, '담은 후보')).toEqual(['가 전용 화면', '둘 다 화면']); // 자동으로 빠지거나 바뀌지 않는다
});

test('TPL 선택함은 버전을 고정한다: 목록에서 사라진 버전은 열 수 없다고 알리고 직접 뺄 수 있다', async ({ page }) => {
  // 손상 항목이 하나 있어 목록을 메모리에 남기지 않는다 → 홈을 다녀오면 새로 읽는다
  await catalogWith(page, [item('keep', { title: '유지 화면' }), item('moving', { title: '옮긴 화면' }), { id: 'broken' }]);
  await open(page);
  await check(page, '옮긴 화면').click();
  await check(page, '유지 화면').click();
  await page.unroute('**/templates/catalog.json');
  await catalogWith(page, [item('keep', { title: '유지 화면' }), item('moving', { title: '옮긴 화면 2판', version: 2 }), { id: 'broken' }]);
  await nav(page).getByRole('button', { name: '최근 항목' }).click();
  await nav(page).getByRole('button', { name: '템플릿', exact: true }).click();
  await expect(page.getByText(/열 수 없는 템플릿 1개/)).toBeVisible();
  await expect(check(page, '유지 화면')).toHaveAttribute('aria-checked', 'true');
  await expect(check(page, '옮긴 화면 2판')).toHaveAttribute('aria-checked', 'false'); // 버전이 달라 같은 후보가 아니다
  await expect(chip(page)).toHaveAccessibleName('선택함 2개');
  await chip(page).click();
  await expect(bag(page).getByText('v1 · 지금 목록에 없어서 열 수 없어요')).toBeVisible();
  expect(await names(page, '담은 후보')).toContain('유지 화면');
  await bag(page).getByRole('button', { name: 'moving 후보에서 빼기' }).click();
  await expect(chip(page)).toHaveAccessibleName('선택함 1개');
  await expect(bag(page).getByText('지금 목록에 없어서 열 수 없어요')).toHaveCount(0);
});

test('TPL V7 계정이 바뀌면 이전 계정의 선택함·테마는 폐기된다', async ({ page }) => {
  const cloud = await installFakeCloud(page);
  await page.goto('/?deviceFiles=1');
  await page.waitForFunction(() => window.__DYH_TEST__);
  await page.evaluate((id) => {
    localStorage.setItem('dyh-fake-user', 'u1');
    localStorage.setItem('dyh:uploadAsked:' + id, '1');
  }, cloud.users.u1.id);
  await page.goto('/?code=fake-google');
  await expect(page.getByRole('button', { name: /^계정: / })).toBeVisible();
  await hook(page, 'projectsIdle');
  await nav(page).getByRole('button', { name: '템플릿', exact: true }).click();
  await check(page, '서비스 소개').click();
  await check(page, '예약 목록').click();
  await chip(page).click();
  await bag(page).getByRole('radio', { name: /Cool Mineral/ }).check();
  await expect(chip(page)).toHaveAccessibleName('선택함 2개');
  // 같은 페이지에서 로그아웃하면 계정이 바뀐다 → 선택함·테마·본문이 처음으로 돌아간다
  await page.getByRole('button', { name: /^계정: / }).click();
  await page.getByRole('menuitem', { name: '로그아웃' }).click();
  const confirm = page.getByRole('dialog', { name: '로그아웃할까요?' });
  if (await confirm.count()) await confirm.getByRole('button', { name: '로그아웃' }).click();
  await expect(page.getByRole('button', { name: /^계정: / })).toHaveCount(0);
  await expect(chip(page)).toHaveAccessibleName('선택함 0개');
  await expect(bag(page)).toHaveCount(0);
  await expect(page.getByRole('list', { name: '템플릿 목록' })).toBeVisible();
  await expect(page.locator('.tpl-card [role=checkbox][aria-checked=true]')).toHaveCount(0);
  await chip(page).click();
  await expect(bag(page)).toContainText('아직 담은 후보가 없어요');
  await expect(bag(page).getByRole('radio')).toHaveCount(0);
});
