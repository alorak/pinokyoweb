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

  // Verify the compact controls against the actual generated WAV.
  const player = page.locator('#queue .waveform-player');
  await player.locator('.audio-seek:not([disabled])').waitFor();
  assert.equal(await player.locator('.audio-current').textContent(), '0:00');
  await player.locator('.audio-forward').click();
  assert.notEqual(await player.locator('.audio-seek').inputValue(), '0');
  await player.locator('.audio-restart').click();
  assert.equal(Number(await player.locator('.audio-seek').inputValue()), 0);
  await player.locator('.audio-mute').click();
  assert.equal(await player.locator('.audio-mute').getAttribute('aria-pressed'), 'true');
  await player.locator('.audio-speed').selectOption('1.25');
  // Exercise the real download button and parse the actual file in Node.
  // Do not fetch blob: URLs in page.evaluate (also subject to CSP).
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout:30000 }),
    page.locator('#queue .audio-download').click()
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
  // Deterministic timing regression, separate from real inference above.
  const ui = await browser.newPage({serviceWorkers:'block'});
  await ui.route('**/worker.js', route => route.fulfill({contentType:'text/javascript',body:`
    self.onmessage=({data:m})=>{
      if(m.type==='load')postMessage({type:'ready'});
      if(m.type==='generate')setTimeout(()=>{
        const pcm=new Float32Array(24000).fill(.05);
        postMessage({type:'audio',job:m.job,pcm},[pcm.buffer]);
        postMessage({type:'done',job:m.job});
      },10000);
    };`}));
  await ui.goto(origin+'/pinokyoweb/');
  // Desktop workspace fits the viewport, even with a long editor and queue.
  for (const viewport of [{width:1440,height:800},{width:1024,height:600}]) {
    await ui.setViewportSize(viewport);
    await ui.locator('#text').fill(Array.from({length:180},(_,i)=>'Satır '+i+' — uzun bir seslendirme metni.').join(String.fromCharCode(10)));
    const layout=await ui.evaluate(()=>{
      const editor=document.querySelector('#text'), actions=document.querySelector('.editor .actions'), root=document.scrollingElement;
      editor.scrollTop=editor.scrollHeight;
      return {pageHeight:root.scrollHeight,viewportHeight:window.innerHeight,editorHeight:editor.clientHeight,editorScrollHeight:editor.scrollHeight,editorScrollTop:editor.scrollTop,actionsBottom:actions.getBoundingClientRect().bottom};
    });
    assert.ok(layout.pageHeight<=layout.viewportHeight+1,JSON.stringify(layout));
    assert.ok(layout.editorScrollHeight>layout.editorHeight&&layout.editorScrollTop>0,JSON.stringify(layout));
    assert.ok(layout.actionsBottom<=layout.viewportHeight,JSON.stringify(layout));
  }
  await ui.locator('#text').fill(['Birinci parça.','---','İkinci parça.'].join(String.fromCharCode(10)));
  await ui.locator('#generate').click();
  const running=ui.locator('#queue .queue-state.running');
  await running.waitFor();
  const first=await running.textContent();
  // Node-side wait: no page eval or CSP bypass.
  await new Promise(r=>setTimeout(r,1350));
  assert.notEqual(await running.textContent(),first,'Generation timer should advance');
  await ui.locator('#en').click();
  assert.match(await running.textContent(),/Generating/);
  await ui.locator('#stop').click();
  assert.equal(await running.count(),0);
  assert.equal(await ui.locator('#queue .queue-state').filter({hasText:'Stopped'}).count(),2);
  await ui.locator('#text').fill(Array.from({length:30},(_,i)=>'Parça '+i).join(String.fromCharCode(10)+'---'+String.fromCharCode(10)));
  await ui.locator('#generate').click();
  await ui.locator('#queue .item').last().waitFor({state:'attached'});
  await ui.locator('#stop').click();
  const queueLayout=await ui.evaluate(()=>{
    const queue=document.querySelector('#queue'), root=document.scrollingElement;
    queue.scrollTop=queue.scrollHeight;
    return {height:queue.clientHeight,scrollHeight:queue.scrollHeight,scrollTop:queue.scrollTop,pageHeight:root.scrollHeight,viewportHeight:window.innerHeight};
  });
  assert.ok(queueLayout.scrollHeight>queueLayout.height&&queueLayout.scrollTop>0,JSON.stringify(queueLayout));
  assert.ok(queueLayout.pageHeight<=queueLayout.viewportHeight+1,JSON.stringify(queueLayout));
  await ui.setViewportSize({width:390,height:780});
  const mobile=await ui.evaluate(()=>({height:document.scrollingElement.scrollHeight,viewport:innerHeight,overflow:getComputedStyle(document.body).overflowY}));
  assert.ok(mobile.height>mobile.viewport&&mobile.overflow!=='hidden',JSON.stringify(mobile));
  await ui.close();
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
