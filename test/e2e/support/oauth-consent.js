const { expect } = require('@playwright/test');
const { installFakeCloud } = require('./fake-cloud');
const id = 'Ab12'.repeat(8);
const path = '/oauth/consent?authorization_id=' + id;
const callback = 'localone://auth-callback';
const details = {
  authorization_id: id,
  redirect_uri: callback,
  scope: 'email',
  user: { id: 'u1', email: 'kim@example.com' },
  client: { name: 'libproject' },
};
const success = { redirect_url: callback + '?code=private-result&state=xyz' };
async function setup(page, reply, signed = true) {
  await installFakeCloud(page);
  if (signed)
    await page.addInitScript(() => {
      if (!sessionStorage.seeded) {
        localStorage.setItem(
          'dyh-auth',
          JSON.stringify({ user: { id: 'u1' }, access_token: 'fake:u1:1', n: 1 }),
        );
        sessionStorage.seeded = '1';
      }
    });
  const calls = [];
  await page.route('http://auth.test/**', async (route) => {
    const req = route.request();
    const post = req.method() === 'POST';
    calls.push(post ? req.postDataJSON().action : req.method());
    expect(req.url()).toBe('http://auth.test/auth/v1/oauth/authorizations/' + id + (post ? '/consent' : ''));
    expect(req.headers().authorization).toBe('Bearer fake:u1:1');
    if (reply) return reply(route, calls);
    await route.fulfill({
      json: !post
        ? details
        : calls.at(-1) === 'approve'
          ? success
          : { redirect_url: callback + '?error=access_denied&state=xyz' },
    });
  });
  return calls;
}
const press = (page, name) => page.getByRole('button', { name, exact: true }).click();
module.exports = { setup, press, path, id, details, success, callback };
