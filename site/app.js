import {wav,join,splitParts,filename} from './audio.js';
import {createPlayer,audioTime} from './player.js';
const $=id=>document.getElementById(id);const text=$('text'),separator=$('separator'),prefix=$('prefix');let lang='tr',worker=null,ready=false,busy=false,items=[],current=-1,chunks=[],started=0,timer=null,urls=[],job=0,loading=false;
const tr=(a,b)=>lang==='tr'?a:b;
function store(key,value){try{localStorage.setItem('pinokyoweb.'+key,value)}catch{}}
function recall(key,def=''){try{return localStorage.getItem('pinokyoweb.'+key)??def}catch{return def}}
function status(a,b){$('status').textContent=tr(a,b)}
function count(){$('count').textContent=splitParts(text.value,separator.value).length+tr(' parça',' parts')}
function queueStatus(){const n=items.filter(x=>x.blob).length;$('queueStatus').textContent=n+'/'+items.length+tr(' hazır',' ready');$('queueProgress').max=items.length||1;$('queueProgress').value=n;$('downloadAll').disabled=n===0||busy}
function controls(){$('generate').disabled=busy||loading;$('load').disabled=ready||loading||busy;$('stop').disabled=!busy&&!loading;queueStatus()}
function setLang(next){lang=next;document.documentElement.lang=next;for(const e of document.querySelectorAll('[data-tr]'))e.textContent=e.dataset[next];$('tr').classList.toggle('accent',next==='tr');$('en').classList.toggle('accent',next==='en');store('lang',next);count();queueStatus();for(const item of items){renderItem(item);item.player?.localize()}if(!busy&&!loading)ready?status('Model hazır','Model ready'):status('Model yüklenmedi','Model not loaded')}
function setTheme(v){document.body.classList.toggle('light',v==='light');store('theme',v)}
function download(blob,name){const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),60000)}
function clean(){stopTimer();for(const item of items)item.player?.dispose();for(const u of urls)URL.revokeObjectURL(u);urls=[];$('queue').replaceChildren();items=[]}
function stopTimer(){if(timer!==null){clearInterval(timer);timer=null}}
function renderItem(item){
  item.title.textContent=tr('Parça ','Part ')+(item.index+1);
  const suffix=item.phase==='running'?' · '+audioTime((performance.now()-item.started)/1000):'';
  item.state.textContent=tr(...item.labels)+suffix;
  item.state.className='queue-state '+item.phase;
  if(item.phase==='error')item.state.title=item.state.textContent;else item.state.removeAttribute('title');
}
function mark(item,a,b,cls='muted'){item.labels=[a,b];item.phase=cls;renderItem(item)}
function startTimer(item){stopTimer();item.started=performance.now();started=item.started;mark(item,'Üretiliyor…','Generating…','running');timer=setInterval(()=>{if(busy&&items[current]===item&&item.phase==='running')renderItem(item)},200)}
function makeItem(part,i){
  const el=document.createElement('details');el.open=true;el.className='item';
  const summary=document.createElement('summary');summary.className='queue-item-title';
  const title=document.createElement('span');title.className='queue-part-name';
  const state=document.createElement('span');state.setAttribute('aria-live','off');
  summary.append(title,state);
  const p=document.createElement('p');p.className='preview';p.textContent=part;
  el.append(summary,p);$('queue').append(el);
  const item={el,title,state,part,index:i,name:filename(prefix.value,i)};
  mark(item,'Bekliyor','Queued');return item;
}
function showAudio(item,pcm){
  item.blob=wav(pcm);const url=URL.createObjectURL(item.blob);urls.push(url);
  item.player=createPlayer({pcm,url,name:item.name,download:()=>download(item.blob,item.name),getLang:()=>lang});
  item.el.append(item.player.player);
}
function fail(error){stopTimer();const message=String(error?.message||error);const failedIndex=Math.max(0,current);if(items[failedIndex]&&!items[failedIndex].blob)mark(items[failedIndex],message,message,'error');for(let i=failedIndex+1;i<items.length;i++)if(!items[i].blob)mark(items[i],'Atlandı','Skipped');$('detail').textContent=message;status('Hata','Error');busy=false;loading=false;ready=false;worker?.terminate();worker=null;controls()}
function createWorker(){if(worker)return;worker=new Worker('./worker.js',{type:'module'});worker.onerror=e=>fail(e.message);worker.onmessage=({data:m})=>{if(m.type==='progress'){$('modelProgress').value=m.value;$('detail').textContent=m.message;return}if(m.type==='ready'){ready=true;loading=false;status('Model hazır','Model ready');$('modelProgress').value=1;$('detail').textContent=tr('24 kHz · male_1 · Sakin','24 kHz · male_1 · Calm');if(busy)next();controls();return}if(m.type==='error'){fail(m.message);return}if(m.job!==job||!busy)return;if(m.type==='audio')chunks.push(m.pcm);if(m.type==='done'){stopTimer();try{const pcm=join(chunks);if(!pcm.length)throw Error('No audio generated');showAudio(items[current],pcm);const elapsed=(performance.now()-started)/1000;mark(items[current],'Hazır · '+elapsed.toFixed(1)+' sn','Ready · '+elapsed.toFixed(1)+' s','success');queueStatus();next()}catch(e){fail(e)}}}}
function load(){if(ready||loading)return;try{createWorker();loading=true;status('Model hazırlanıyor','Preparing model');controls();worker.postMessage({type:'load'})}catch(e){fail(e)}}
function next(){stopTimer();current++;if(current>=items.length){busy=false;current=-1;status('Model hazır','Model ready');controls();return}chunks=[];startTimer(items[current]);status('Ses üretiliyor','Generating');worker.postMessage({type:'generate',text:items[current].part,job})}
$('load').onclick=load;$('generate').onclick=()=>{const parts=splitParts(text.value,separator.value);if(!parts.length){text.focus();return}if(parts.length>256){$('detail').textContent=tr('En fazla 256 parça','Maximum 256 parts');return}clean();items=parts.map(makeItem);current=-1;busy=true;job++;controls();if(ready)next();else {mark(items[0],'Model hazırlanıyor…','Preparing model…','preparing');load()}};
$('stop').onclick=()=>{stopTimer();job++;worker?.terminate();worker=null;ready=false;loading=false;busy=false;for(const item of items)if(!item.blob)mark(item,'Durduruldu','Stopped');current=-1;chunks=[];status('Durduruldu','Stopped');$('detail').textContent=tr('Model sonraki üretimde yeniden açılır.','Model reloads on next generation.');controls()};
$('downloadAll').onclick=()=>{const valid=items.filter(i=>i.blob);if(valid.length===1){download(valid[0].blob,valid[0].name);return}for(const i of valid)download(i.blob,i.name)};
$('sample').onclick=()=>{text.value='Merhaba! Günlük hayatın arkasındaki fiziği birlikte keşfedelim.\n---\nBugün elektromanyetik dalgaları konuşuyoruz.';text.dispatchEvent(new Event('input'))};
for(const el of [text,separator,prefix]){el.value=recall(el.id,el.value);el.addEventListener('input',()=>{store(el.id,el.value);count()})} $('tr').onclick=()=>setLang('tr');$('en').onclick=()=>setLang('en');$('theme').onclick=()=>setTheme(document.body.classList.contains('light')?'dark':'light');setTheme(recall('theme','dark'));setLang(recall('lang','tr')==='en'?'en':'tr');controls();
if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{});
