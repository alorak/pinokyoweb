import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';

const root = resolve('dist');
const types = { '.html':'text/html', '.js':'text/javascript', '.mjs':'text/javascript', '.css':'text/css', '.wasm':'application/wasm', '.json':'application/json' };
const server = createServer((req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const subpath = '/pinokyoweb/';
    if (!url.pathname.startsWith(subpath)) throw Error('Wrong Pages subpath');
    let path = resolve(root, url.pathname.slice(subpath.length));
    if (!path.startsWith(root + sep) && path !== root) throw Error('Invalid path');
    if (statSync(path).isDirectory()) path = resolve(path, 'index.html');
    res.writeHead(200, { 'Content-Type':types[extname(path)] || 'application/octet-stream', 'Content-Length':statSync(path).size });
    createReadStream(path).pipe(res);
  } catch { res.writeHead(404); res.end(); }
});

await new Promise(r => server.listen(0, '127.0.0.1', r));
let browser, page;
try {
  browser = await chromium.launch({ headless:true });
  // Keep the production CSP enabled. No bypassCSP or unsafe-eval.
  page = await browser.newPage({ acceptDownloads:true });
  page.on('pageerror', e => console.error('Page error:', e));
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.error(m.text()); });
  page.on('requestfailed', r => console.error('Request failed:', r.url(), r.failure()));
  page.on('response', r => { if (r.status() >= 400) console.error('HTTP',r.status(),r.url()); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  await page.route('**/*', r => r.request().url().startsWith(origin+'/') || r.request().url().startsWith('blob:') ? r.continue() : r.abort());
  await page.goto(origin + '/pinokyoweb/');
  await page.locator('#text').fill('Merhaba, nasılsınız?');
  await page.locator('#generate').click();

  // CSS locator polling avoids waitForFunction's eval in the page's CSP world.
  await page.locator('#queue .success, #queue .error').first().waitFor({ state:'visible', timeout:600000 });
  assert.equal(await page.locator('#queue .error').count(), 0, await page.locator('#detail').textContent());
  assert.equal(await page.locator('#queue .success').count(), 1);
  assert.equal(await page.locator('#queue audio').count(), 1);

  // Exercise the real download button and parse the actual file in Node.
  // Do not fetch blob: URLs in page.evaluate (also subject to CSP).
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout:30000 }),
    page.locator('#queue button').filter({ hasText:'WAV ↓' }).click()
  ]);
  assert.equal(await download.failure(), null);
  const b = await readFile(await download.path());
  assert.ok(b.length > 44 && (b.length - 44) % 2 === 0);
  assert.equal(b.toString('ascii',0,4), 'RIFF');
  assert.equal(b.toString('ascii',8,12), 'WAVE');
  assert.equal(b.toString('ascii',36,40), 'data');
  assert.equal(b.readUInt32LE(4), b.length - 8);
  assert.equal(b.readUInt16LE(20), 1);
  assert.equal(b.readUInt16LE(22), 1);
  assert.equal(b.readUInt16LE(34), 16);
  assert.equal(b.readUInt32LE(40), b.length - 44);
  let sum = 0;
  for (let i=44; i<b.length; i+=2) sum += (b.readInt16LE(i)/32768)**2;
  const data = { rate:b.readUInt32LE(24), duration:(b.length-44)/48000, rms:Math.sqrt(sum/((b.length-44)/2)) };
  assert.equal(data.rate, 24000);
  assert.ok(data.duration > .3 && data.duration < 30, JSON.stringify(data));
  assert.ok(data.rms > .003, 'Speech should not be silent');
  console.log('Real browser ONNX WAV smoke:', data);
} catch (e) {
  if (page && !page.isClosed()) {
    for (const id of ['status','detail','queueStatus','queue']) {
      console.error(id + ':', await page.locator('#'+id).textContent({timeout:2000}).catch(()=>'unavailable'));
    }
  }
  throw e;
} finally {
  await browser?.close();
  server.close();
}
