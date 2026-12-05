const { chromium } = require('playwright-core');
const {join} = require('node:path');

async function render() {
  const input = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 8 * 1024 * 1024) throw Error();
    input.push(chunk);
  }
  const {html, viewportWidth = 1440} = JSON.parse(Buffer.concat(input).toString('utf8'));
  if (typeof html !== 'string' || Buffer.byteLength(html) > 5 * 1024 * 1024 ||
      !Number.isInteger(viewportWidth) || viewportWidth < 320 || viewportWidth > 1920) throw Error();
  const browser = await chromium.launch({chromiumSandbox: true});
  try {
    const context = await browser.newContext({serviceWorkers: 'block'});
    const page = await context.newPage();
    const origin = 'https://render.invalid/';
    let initialized = false;
    await context.route('**/*', route => {
      if (!initialized && route.request().isNavigationRequest() && route.request().url() === origin) {
        initialized = true;
        return route.fulfill({contentType: 'text/html', body: '<!doctype html><title>render</title><body></body>'});
      }
      return route.abort();
    });
    await page.goto(origin);
    await page.addScriptTag({path: join(__dirname, 'dist/convert.js')});
    const result = await page.evaluate(async input => {
      try { return await DYH.convert(input); }
      catch { return null; }
    }, {html, viewportWidth});
    if (!result) { process.exitCode = 2; return; }
    if (await page.title() !== 'render' || page.url() !== origin || context.pages().length !== 1) throw Error();
    const output = JSON.stringify(result);
    if (Buffer.byteLength(output) > 64 * 1024 * 1024) throw Error();
    process.stdout.write(output);
  } finally {
    await browser.close();
  }
}
// A killed processor cannot signal its child. The container still terminates within one lease.
setTimeout(() => process.exit(1), 60_000).unref();
render().catch(() => {process.stderr.write('RENDER_UNAVAILABLE\n'); process.exitCode = 1;});
