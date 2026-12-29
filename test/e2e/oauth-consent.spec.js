const { test, expect } = require('@playwright/test');
const { setup, press, id, path, details, success, callback } = require('./support/oauth-consent');
const cleared = async (page) =>
  expect(await page.evaluate(() => sessionStorage.getItem('dyh-consent'))).toBeNull();
const returned = (page) => page.evaluate(() => window.__fakeReturn);
for (const [action, label] of [
  ['approve', '허용'],
  ['deny', '취소'],
]) {
  test('T4 첫 동의 ' + label, async ({ page }) => {
    const calls = await setup(page, null, action === 'deny');
    await page.goto(path);
    await expect(page.getByText('kim@example.com')).toBeVisible();
    expect(await page.evaluate(() => window.__DYH_TEST__)).toBeUndefined();
    await expect(page.locator('.editor-area, canvas, .mobile')).toHaveCount(0);
    expect(new URL(page.url()).search).toBe('');
    expect(calls).toEqual([]);
    await press(page, '계속하기');
    await expect(page.getByText('로그인에 사용할 이메일 주소를 libproject에 전달합니다.')).toBeVisible();
    expect(calls).toEqual(['GET']);
    await press(page, label);
    await expect
      .poll(() => returned(page))
      .toBe(action === 'approve' ? success.redirect_url : callback + '?error=access_denied&state=xyz');
    expect(calls).toEqual(['GET', action]);
    await cleared(page);
    await page.goto('/');
    await expect(page.locator('.account-avatar')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('dyh-auth'))).toContain('fake:u1:1');
  });
}
test('T4 기동의도 계속하기 전 조회 금지, 연타 차단', async ({ page }) => {
  const calls = await setup(page, (r) => r.fulfill({ json: success }));
  await page.goto(path);
  await expect(page.getByText('kim@example.com')).toBeVisible();
  expect(calls).toEqual([]);
  await page.getByRole('button', { name: '계속하기' }).evaluate((b) => {
    b.click();
    b.click();
  });
  await expect.poll(() => returned(page)).toBe(success.redirect_url);
  expect(calls).toEqual(['GET']);
  await cleared(page);
});
test('T4 계정 교체 시 기존 세션 로그아웃 후 재확인', async ({ page }) => {
  const calls = await setup(page);
  await page.goto(path);
  await expect(page.getByText('kim@example.com')).toBeVisible();
  await page.evaluate(() => {
    localStorage['dyh-fake-user'] = 'u2';
    localStorage['dyh-fake-login'] = 'fail';
  });
  await press(page, '다른 계정 사용');
  await expect(page.getByText('로그인을 취소했어요')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('dyh-auth'))).toBeNull();
  await page.evaluate(() => localStorage.removeItem('dyh-fake-login'));
  await press(page, 'Google로 계속');
  await expect(page.getByText('lee@example.com')).toBeVisible();
  expect(calls).toEqual([]);
});
test('T4 잘못된 ID와 빈 요청은 로그인·조회 없음', async ({ page }) => {
  const calls = await setup(page, null, false);
  for (const url of [
    '/oauth/consent',
    '/oauth/consent?authorization_id=bad',
    path + '&authorization_id=' + id,
  ]) {
    await page.goto(url);
    await expect(page.getByText('올바른 요청이 아니에요')).toBeVisible();
    await cleared(page);
    expect(new URL(page.url()).search).toBe('');
    expect(await page.evaluate(() => localStorage.getItem('dyh-auth'))).toBeNull();
  }
  expect(calls).toEqual([]);
});
for (const [name, status, json, message] of [
  ['만료', 404, {}, '요청이 만료됐어요'],
  ['연결 실패', 503, {}, '연결할 수 없어요'],
  ['잘못된 요청', 400, {}, '올바른 요청이 아니에요'],
  ['미등록 웹', 200, { redirect_url: 'https://example.org/?code=private-result' }, '이동을 중단했어요'],
  ['다른 호스트', 200, { redirect_url: callback + '.invalid?code=private-result' }, '이동을 중단했어요'],
  ['경로', 200, { ...details, redirect_uri: callback + '/other' }, '이동을 중단했어요'],
  ['범위', 200, { ...details, scope: 'email profile' }, '올바른 요청이 아니에요'],
  ['계정 불일치', 200, { ...details, user: { id: 'u2' } }, '올바른 요청이 아니에요'],
]) {
  test('T4 ' + name, async ({ page }) => {
    const logs = [];
    page.on('console', (m) => logs.push(m.text()));
    page.on('pageerror', (e) => logs.push(e.message));
    await setup(page, (r) => r.fulfill({ status, json: { ...json, msg: id + ' fake:u1:1 private-result' } }));
    await page.goto(path);
    await press(page, '계속하기');
    await expect(page.getByText(message, { exact: true })).toBeVisible();
    expect(await returned(page)).toBeUndefined();
    for (const value of [id, 'fake:u1:1', 'private-result'])
      expect(logs.join('') + (await page.locator('body').innerText())).not.toContain(value);
    if (status === 503) {
      await press(page, '다시 시도');
      await expect(page.getByText('kim@example.com')).toBeVisible();
    } else await cleared(page);
  });
}

for (const label of ['취소', '허용']) {
  test('T4 ' + label + ' 응답도 복귀 직전에 재검사', async ({ page }) => {
    await setup(page, (r, calls) =>
      r.fulfill({
        json: calls.length === 1 ? details : { redirect_url: callback + '@other.test?code=private-result' },
      }),
    );
    await page.goto(path);
    await press(page, '계속하기');
    await press(page, label);
    await expect(page.getByText('이동을 중단했어요')).toBeVisible();
    expect(await returned(page)).toBeUndefined();
    await cleared(page);
  });
}
test('T4 다른 탭 계정 교체 후 이전 조회 결과 폐기', async ({ page, context }) => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const calls = await setup(page, async (r) => {
    await gate;
    await r.fulfill({ json: success });
  });
  await page.goto(path);
  await press(page, '계속하기');
  await expect.poll(() => calls.length).toBe(1);
  const tab = await context.newPage();
  await tab.goto('/oauth/consent');
  await tab.evaluate(
    () =>
      (localStorage['dyh-auth'] = JSON.stringify({ user: { id: 'u2' }, access_token: 'fake:u2:1', n: 1 })),
  );
  await expect(page.getByText('계정이 바뀌었어요')).toBeVisible();
  release();
  await press(page, '계정 확인');
  await expect(page.getByText('lee@example.com')).toBeVisible();
  expect(await returned(page)).toBeUndefined();
  expect(calls).toEqual(['GET']);
});

test('T4 Google 콜백이 실패해도 코드와 오류 원문을 남기지 않는다', async ({ page }) => {
  const calls = await setup(page, null, false);
  const logs = [];
  page.on('console', (message) => logs.push(message.text()));
  await page.goto('/oauth/consent');
  for (const param of ['code=private-google', 'error=access_denied&error_description=private-google']) {
    await page.evaluate((pending) => sessionStorage.setItem('dyh-consent', pending), id);
    await page.goto('/oauth/consent?' + param);
    await expect(page.getByText('로그인을 취소했어요')).toBeVisible();
    expect(new URL(page.url()).search).toBe('');
    expect(logs.join('') + (await page.locator('body').innerText())).not.toContain('private-google');
    expect(calls).toEqual([]);
  }
});

const web = 'https://localone.choisehun-service.cloud/login';
for (const [label, action, query] of [
  ['허용', 'approve', 'code=private-result&state=xyz'],
  ['취소', 'deny', 'error=access_denied&state=xyz'],
  ['기존 동의', null, 'code=private-result&state=xyz'],
]) {
  test('AK-8f 웹 복귀 ' + label, async ({ page }) => {
    const target = web + '?' + query;
    const calls = await setup(page, (route, history) =>
      route.fulfill({
        json: action && history.length === 1 ? { ...details, redirect_uri: web } : { redirect_url: target },
      }),
    );
    await page.goto(path);
    await expect(page.getByText('kim@example.com')).toBeVisible();
    expect(calls).toEqual([]);
    await press(page, '계속하기');
    if (action) {
      await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible();
      await press(page, label);
    }
    await expect.poll(() => returned(page)).toBe(target);
    expect(calls).toEqual(action ? ['GET', action] : ['GET']);
    await cleared(page);
  });
}

for (const [label, result] of [
  ['다른 호스트', { redirect_url: web.replace('.cloud', '.cloud.invalid') + '?code=x' }],
  ['경로 추가', { redirect_url: web + '/next?code=x' }],
  ['HTTP', { ...details, redirect_uri: web.replace('https:', 'http:') }],
  ['요청에 쿼리 추가', { ...details, redirect_uri: web + '?next=x' }],
  ['fragment', { redirect_url: web + '?code=x#extra' }],
  ['중복 코드', { redirect_url: web + '?code=x&code=y' }],
]) {
  test('AK-8f 웹 차단 ' + label, async ({ page }) => {
    const calls = await setup(page, (route) => route.fulfill({ json: result }));
    await page.goto(path);
    await press(page, '계속하기');
    await expect(page.getByText('이동을 중단했어요')).toBeVisible();
    expect(await returned(page)).toBeUndefined();
    expect(calls).toEqual(['GET']);
    await cleared(page);
  });
}

for (const [from, to] of [[callback, web], [web, callback]]) {
  test('AK-8f 첫 동의 후 복귀 주소 교체 차단 ' + from, async ({ page }) => {
    const calls = await setup(page, (route, history) =>
      route.fulfill({
        json: history.length === 1 ? { ...details, redirect_uri: from } : { redirect_url: to + '?code=x' },
      }),
    );
    await page.goto(path);
    await press(page, '계속하기');
    await press(page, '허용');
    await expect(page.getByText('이동을 중단했어요')).toBeVisible();
    expect(calls).toEqual(['GET', 'approve']);
    expect(await returned(page)).toBeUndefined();
    await cleared(page);
  });
}
