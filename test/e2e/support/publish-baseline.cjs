// Runs only in the disposable Linux comparison image, with the same Chromium and fonts as the renderer.
const {chromium} = require('playwright-core');
const fs = require('node:fs');
const path = require('node:path');
async function main() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const {html} = JSON.parse(Buffer.concat(chunks));
  const browser = await chromium.launch({chromiumSandbox:true});
  try {
    const page = await browser.newPage();
    let external = 0;
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      const file = path.resolve('/opt/check/site','.' + (url.pathname === '/' ? '/index.html' : url.pathname));
      if (url.origin !== 'https://app.invalid') { external++; return route.abort(); }
      if (!file.startsWith('/opt/check/site/') || !fs.existsSync(file)) return route.fulfill({status:404});
      await route.fulfill({path:file});
    });
    await page.goto('https://app.invalid/?deviceFiles=1');
    await page.waitForFunction(() => window.__DYH_TEST__);
    await page.evaluate(() => window.__DYH_TEST__.projectsIdle());
    await page.locator('input[type=file]').setInputFiles({name:'design.html',mimeType:'text/html',buffer:Buffer.from(html)});
    await page.waitForFunction(() => window.__DYH_TEST__.getScene()?.source.fileName === 'design.html');
    await page.evaluate(() => window.__DYH_TEST__.projectsIdle());
    await page.addScriptTag({path:'/opt/check/oracle.js'});
    const result = await page.evaluate(async () => {
      const db = await new Promise(resolve => {const r = indexedDB.open('drawyourhtml_v1'); r.onsuccess = () => resolve(r.result);});
      const records = await new Promise(resolve => {const r = db.transaction('frames').objectStore('frames').getAll(); r.onsuccess = () => resolve(r.result);});
      const id = window.__DYH_TEST__.frameState().documentId;
      return Promise.all(records.filter(f => f.documentId === id).map(f => ORACLE.frame(f)));
    });
    if (!result.length || external || await page.title() === 'changed') throw Error('Unexpected import or isolation result');
    process.stdout.write(JSON.stringify(result));
  } finally { await browser.close(); }
}
main().catch(err => {console.error(err.message); process.exitCode=1;});
