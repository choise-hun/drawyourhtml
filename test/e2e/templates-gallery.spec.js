// TPL-1b 템플릿 탐색(명세 §2.2·§3, V2, 계약 화면계약_TPL_템플릿_탐색.md): 검색·분류·필터·정렬, 상세와 복원,
// 템플릿 안 뒤로/앞으로, 손상 카탈로그·손상 항목·그림 실패.
const { test, expect } = require('@playwright/test');
const { catalogWith, item } = require('./support/catalog');

const nav = (p) => p.getByRole('navigation', { name: '작업 공간' });
const cards = (p) => p.getByRole('list', { name: '템플릿 목록' }).getByRole('button');
const titles = (p) => p.locator('.tpl-card .tpl-name').allTextContents();
const card = (p, name) => p.locator('.tpl-card', { hasText: name }).getByRole('button');
const back = (p) => p.getByRole('button', { name: '이전', exact: true });
const forward = (p) => p.getByRole('button', { name: '다음', exact: true });
const search = (p) => p.getByRole('searchbox', { name: '템플릿 검색' });
const chip = (p, name) => p.getByRole('group', { name: '분류' }).getByRole('button', { name, exact: true });
const filterButton = (p) => p.getByRole('button', { name: /^필터/ });
const sortBox = (p) => p.getByRole('combobox', { name: '템플릿 정렬' });
const scrollTop = (p) => p.locator('.templates').evaluate((el) => el.scrollTop);

async function open(page) {
  await page.goto('/?deviceFiles=1');
  await page.waitForFunction(() => window.__DYH_TEST__);
  await page.evaluate(() => window.__DYH_TEST__.projectsIdle());
  await nav(page).getByRole('button', { name: '템플릿', exact: true }).click();
}

test('TPL V2 배포 카탈로그는 손상 없이 열리고 그림이 모두 보인다', async ({ page }) => {
  await open(page);
  await expect(cards(page)).not.toHaveCount(0);
  await expect(page.getByText(/열 수 없는 템플릿/)).toHaveCount(0);
  const images = page.locator('.tpl-card img');
  await expect.poll(() => images.evaluateAll((list) => list.length > 0 && list.every((i) => i.complete && i.naturalWidth > 0))).toBe(true);
});

test('TPL V2 검색·분류·필터·정렬은 함께 좁히고, 0건에서 조건을 초기화한다', async ({ page }) => {
  await catalogWith(page, [
    item('alpha', { title: '주문 목록', rank: 2, updatedAt: '2026-12-01T00:00:00Z', category: '대시보드', tags: ['표'], widths: [1280] }),
    item('beta', { title: '예약 목록', rank: 1, updatedAt: '2026-12-03T00:00:00Z', category: '대시보드', tags: ['달력'], widths: [390] }),
    item('gamma', { title: '가격 안내', rank: 3, updatedAt: '2026-12-02T00:00:00Z', category: '랜딩', widths: [1280, 390] }),
  ]);
  await open(page);
  await expect.poll(() => titles(page)).toEqual(['예약 목록', '주문 목록', '가격 안내']);
  await sortBox(page).selectOption('updated');
  await expect.poll(() => titles(page)).toEqual(['예약 목록', '가격 안내', '주문 목록']);
  await sortBox(page).selectOption('name');
  await expect.poll(() => titles(page)).toEqual(['가격 안내', '예약 목록', '주문 목록']);

  // 검색: 앞뒤 공백·NFD·대소문자를 정규화하고, 단어마다 제목·제작자·태그 중 하나에 있어야 한다
  await search(page).fill('  ' + '목록'.normalize('NFD') + '  표 ');
  await expect.poll(() => titles(page)).toEqual(['주문 목록']);
  await search(page).fill('DRAWYOURHTML 달력');
  await expect.poll(() => titles(page)).toEqual(['예약 목록']);
  await search(page).fill('');

  await filterButton(page).click();
  const panel = page.getByRole('group', { name: '필터 조건' });
  await panel.getByRole('checkbox', { name: '1280px' }).check();
  await expect.poll(() => titles(page)).toEqual(['가격 안내', '주문 목록']);
  await panel.getByRole('checkbox', { name: '390px' }).check(); // 같은 그룹은 OR
  await expect.poll(() => titles(page)).toHaveLength(3);
  await expect(filterButton(page)).toHaveAccessibleName('필터 2');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(filterButton(page)).toBeFocused();

  await chip(page, '랜딩').click();
  await expect.poll(() => titles(page)).toEqual(['가격 안내']);
  await search(page).fill('없는 말');
  await expect(page.getByText('조건에 맞는 템플릿이 없어요')).toBeVisible();
  await page.getByRole('button', { name: '조건 초기화' }).click();
  await expect(search(page)).toHaveValue('');
  await expect(chip(page, '전체')).toHaveAttribute('aria-pressed', 'true');
  await expect(filterButton(page)).toHaveAccessibleName('필터');
  await expect.poll(() => titles(page)).toHaveLength(3);
});

test('TPL V2 상세에서 돌아오면 검색·정렬·스크롤·카드 초점이 그대로이고 브라우저 뒤로는 한 번만 쓴다', async ({ page }) => {
  await page.setViewportSize({ width: 1150, height: 600 });
  await catalogWith(page, Array.from({ length: 12 }, (_, i) =>
    item('item-' + i, { title: '화면 ' + String(i).padStart(2, '0'), rank: i })));
  await open(page);
  await expect(back(page)).toBeDisabled();
  await search(page).fill('화면');
  await sortBox(page).selectOption('name');
  await page.locator('.templates').evaluate((el) => (el.scrollTop = 400));
  await expect.poll(() => scrollTop(page)).toBe(400);
  const target = card(page, '화면 07');
  await target.evaluate((el) => el.click()); // 스크롤을 움직이지 않고 연다
  const heading = page.getByRole('heading', { name: '화면 07' });
  await expect(heading).toBeFocused();
  expect(await scrollTop(page)).toBe(0);
  expect(page.url()).not.toContain('item-7');
  expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain('화면');

  await back(page).click();
  await expect(target).toBeFocused();
  expect(await scrollTop(page)).toBe(400);
  await expect(search(page)).toHaveValue('화면');
  await expect(sortBox(page)).toHaveValue('name');
  await expect(back(page)).toBeDisabled();

  await forward(page).click();
  await expect(heading).toBeVisible();
  await page.goBack();
  await expect(target).toBeFocused();
  await page.goForward();
  await expect(heading).toBeVisible();
  // 경로의 분류를 누르면 보던 목록으로 돌아간다
  await page.getByRole('navigation', { name: '템플릿 경로' }).getByRole('button', { name: '전체' }).click();
  await expect(target).toBeFocused();
  expect(await scrollTop(page)).toBe(400);
});

test('TPL V2 분류 이동은 기록이 되고, 최근 항목에 다녀와도 보던 상세가 남고, 새로고침은 처음 화면이다', async ({ page }) => {
  await open(page);
  await chip(page, '랜딩').click();
  await expect(back(page)).toBeEnabled();
  await back(page).click();
  await expect(chip(page, '전체')).toHaveAttribute('aria-pressed', 'true');
  await forward(page).click();
  await expect(chip(page, '랜딩')).toHaveAttribute('aria-pressed', 'true');
  await cards(page).first().click();
  const name = await page.locator('.tpl-detail h2').textContent();
  await nav(page).getByRole('button', { name: '최근 항목' }).click();
  await nav(page).getByRole('button', { name: '템플릿', exact: true }).click();
  await expect(page.getByRole('heading', { name: '템플릿', exact: true })).toBeFocused();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await back(page).click();
  await expect(chip(page, '랜딩')).toHaveAttribute('aria-pressed', 'true');

  await page.reload();
  await page.waitForFunction(() => window.__DYH_TEST__);
  await page.evaluate(() => window.__DYH_TEST__.projectsIdle());
  if (!(await page.getByRole('heading', { name: '템플릿', exact: true }).isVisible()))
    await nav(page).getByRole('button', { name: '템플릿', exact: true }).click();
  await expect(chip(page, '전체')).toHaveAttribute('aria-pressed', 'true');
});

test('TPL V2 읽기 실패는 다시 읽고, 손상 항목만 빼며, 그림 실패는 제목을 남긴다', async ({ page }) => {
  let calls = 0;
  await page.route('**/templates/catalog.json', (route) => {
    calls++;
    if (calls === 1) return route.fulfill({ status: 500, body: 'no' });
    return route.fulfill({
      json: {
        schema: 'dyh.catalog/v1',
        version: 1,
        items: [
          item('good', { title: '정상 화면' }),
          item('good', { title: '중복 화면' }),
          item('bad-key', { title: '바깥 주소', thumbnailKey: 'https://example.com/x' }),
          item('missing', { title: '없는 참조', requires: [{ id: 'nope', version: 1 }] }),
          item('loop-a', { title: '순환 A', requires: [{ id: 'loop-b', version: 1 }] }),
          item('loop-b', { title: '순환 B', requires: [{ id: 'loop-a', version: 1 }] }),
          item('no-image', { title: '그림 없는 화면', thumbnailKey: 'not-there' }),
        ],
      },
    });
  });
  await page.route('**/templates/thumbs/not-there.svg', (route) => route.fulfill({ status: 404, body: '' }));
  await open(page);
  await expect(page.getByRole('alert')).toContainText('템플릿을 열 수 없어요');
  await page.getByRole('button', { name: '다시 읽기' }).click();
  await expect.poll(() => titles(page)).toEqual(['정상 화면', '그림 없는 화면']);
  await expect(page.getByText('열 수 없는 템플릿 5개를 뺐어요')).toBeVisible();
  await expect(card(page, '그림 없는 화면')).toContainText('미리보기 없음');
});

test('TPL V2 pattern의 잘못된 선택 필드는 해당 항목만 빼고, 전량 손상에도 경고와 다시 읽기를 남긴다', async ({ page }) => {
  let calls = 0;
  await page.route('**/templates/catalog.json', (route) => {
    calls++;
    if (calls === 1) {
      return route.fulfill({
        json: {
          schema: 'dyh.catalog/v1',
          version: 1,
          items: [
            item('bad-pat-1', {
              kind: 'pattern', title: '잘못된 참조 필드', thumbnailKey: undefined, sourceKey: undefined,
              widths: undefined, states: undefined, presetRefs: {}, appliesTo: ['list'],
              trigger: 't', behavior: 'b', stateRules: 's', accessibility: 'a',
            }),
            item('bad-pat-2', {
              kind: 'pattern', title: '잘못된 폭 필드', thumbnailKey: undefined, sourceKey: undefined,
              widths: 1280, states: undefined, presetRefs: undefined, appliesTo: ['list'],
              trigger: 't', behavior: 'b', stateRules: 's', accessibility: 'a',
            }),
          ],
        },
      });
    }
    return route.fulfill({
      json: { schema: 'dyh.catalog/v1', version: 1, items: [item('good', { title: '정상 화면' })] },
    });
  });
  await open(page);
  await expect(page.getByText('열 수 없는 템플릿 2개를 뺐어요')).toBeVisible();
  await expect(page.getByText('아직 고를 수 있는 템플릿이 없어요')).toBeVisible();
  await page.getByRole('button', { name: '다시 읽기' }).click();
  await expect.poll(() => titles(page)).toEqual(['정상 화면']);
});

test('TPL V2 스크롤 복원 시 제목 포커스가 스크롤을 덮지 않고, 덮어쓴 다음 기록은 비활성화된다', async ({ page }) => {
  await page.setViewportSize({ width: 1150, height: 600 });
  await catalogWith(page, Array.from({ length: 12 }, (_, i) =>
    item('item-' + i, { title: '화면 ' + String(i).padStart(2, '0'), rank: i })));
  await open(page);
  await expect(cards(page)).toHaveCount(12);
  await page.locator('.templates').evaluate((el) => (el.scrollTop = 400));
  await expect.poll(() => scrollTop(page)).toBe(400);
  await nav(page).getByRole('button', { name: '최근 항목' }).click();
  await nav(page).getByRole('button', { name: '템플릿', exact: true }).click();
  await expect(page.getByRole('heading', { name: '템플릿', exact: true })).toBeFocused();
  expect(await scrollTop(page)).toBe(400);

  await card(page, '화면 00').evaluate((el) => el.click());
  await expect(page.getByRole('heading', { name: '화면 00' })).toBeVisible();
  await nav(page).getByRole('button', { name: '최근 항목' }).click();
  await page.goBack();
  await expect(page.getByRole('heading', { name: '템플릿', exact: true })).toBeVisible();
  await expect(forward(page)).toBeDisabled();
});

test('TPL V2 모순된 의존성·중복 참조와 그 의존 항목을 제외한다', async ({ page }) => {
  const good = { id: 'good', version: 1 };
  await catalogWith(page, [
    item('good', { title: '정상 화면', version: 1 }),
    item('bad', { requires: [good], excludes: [good], version: 1 }),
    item('child', { requires: [{ id: 'bad', version: 1 }] }),
    item('duplicate', { requires: [good, good] }),
    item('self', { version: 1, excludes: [{ id: 'self', version: 1 }] }),
  ]);
  await open(page);
  await expect.poll(() => titles(page)).toEqual(['정상 화면']);
});

test('TPL V2 형식이 다른 카탈로그는 열지 않고, 읽는 동안에는 골격을 보인다', async ({ page }) => {
  let release;
  const gate = new Promise((r) => (release = r));
  await page.route('**/templates/catalog.json', async (route) => {
    await gate;
    await route.fulfill({ json: { schema: 'dyh.catalog/v9', version: 1, items: [] } });
  });
  await open(page);
  await expect(page.getByRole('status').filter({ hasText: '불러오는 중' })).toBeVisible();
  await expect(page.locator('.tpl-skeleton').first()).toBeVisible();
  release();
  await expect(page.getByRole('alert')).toContainText('템플릿을 열 수 없어요');
  await expect(cards(page)).toHaveCount(0);
});
