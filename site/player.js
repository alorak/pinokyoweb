import {RATE} from './audio.js';

const words={
  audioSeek:['Ses konumu','Audio position'],mute:['Sessiz','Mute'],unmute:['Sesi aç','Unmute'],
  playbackSpeed:['Oynatma hızı','Playback speed'],back5:['5 saniye geri','Back 5 seconds'],
  forward5:['5 saniye ileri','Forward 5 seconds'],play:['Oynat','Play'],pause:['Duraklat','Pause'],
  restart:['Başa dön','Restart'],downloadWav:['WAV indir','Download WAV'],
  audioCannotPlay:['Ses oynatılamadı','Audio could not be played']
};
const t=(key,lang)=>words[key][lang==='en'?1:0];
export function audioTime(seconds){
  const total=Math.max(0,Math.floor(Number.isFinite(seconds)?seconds:0));
  return Math.floor(total/60)+':'+String(total%60).padStart(2,'0');
}
export function waveformPath(pcm,barCount=80){
  const peaks=Array.from({length:barCount},(_,i)=>{
    const start=Math.floor(i*pcm.length/barCount),end=Math.floor((i+1)*pcm.length/barCount);
    let peak=0;for(let j=start;j<end;j++)peak=Math.max(peak,Math.abs(pcm[j]));return peak;
  });
  const loudest=Math.max(...peaks)||1;
  return peaks.map((p,i)=>{const height=Math.max(1,Math.round(p/loudest*21));return 'M'+(i*2+1)+' '+(24-height)+'v'+height*2}).join('');
}
export function createPlayer({pcm,url,name,download,getLang}){
  const player=document.getElementById('audioPlayerTemplate').content.firstElementChild.cloneNode(true);
  const q=s=>player.querySelector(s), audio=q('audio'), seek=q('.audio-seek'), current=q('.audio-current'), durationLabel=q('.audio-duration'), play=q('.audio-play'), mute=q('.audio-mute'), speed=q('.audio-speed'), error=q('.audio-error');
  player.setAttribute('role','group');player.setAttribute('aria-label',name);
  const path=waveformPath(pcm);for(const p of player.querySelectorAll('.audio-wave path'))p.setAttribute('d',path);
  const label=(el,key)=>{el.title=t(key,getLang());el.setAttribute('aria-label',el.title)};
  function localize(){
    for(const el of player.querySelectorAll('[data-i18n-aria-label]'))label(el,el.dataset.i18nAriaLabel);
    label(play,audio.paused||audio.ended?'play':'pause');label(mute,audio.muted?'unmute':'mute');
    if(!error.hidden)error.textContent=t('audioCannotPlay',getLang());
  }
  function updateTime(){
    const duration=Number.isFinite(audio.duration)?audio.duration:pcm.length/RATE;
    seek.disabled=!Number.isFinite(audio.duration)||!duration;
    seek.max=duration;seek.value=audio.currentTime;
    current.textContent=audioTime(audio.currentTime);durationLabel.textContent=audioTime(duration);
    seek.setAttribute('aria-valuetext',current.textContent+' / '+durationLabel.textContent);
    player.style.setProperty('--played',(duration?Math.min(100,audio.currentTime/duration*100):0)+'%');
  }
  function seekTo(seconds){if(!Number.isFinite(audio.duration))return;audio.currentTime=Math.max(0,Math.min(seconds,audio.duration));updateTime()}
  let frame=0;
  function animate(){updateTime();if(!audio.paused&&!audio.ended)frame=requestAnimationFrame(animate)}
  function updatePlayback(){
    const playing=!audio.paused&&!audio.ended;play.classList.toggle('is-playing',playing);label(play,playing?'pause':'play');
    cancelAnimationFrame(frame);updateTime();if(playing)frame=requestAnimationFrame(animate);
  }
  function showError(){error.hidden=false;error.textContent=t('audioCannotPlay',getLang())}
  for(const event of ['loadedmetadata','durationchange','timeupdate','seeked'])audio.addEventListener(event,updateTime);
  audio.addEventListener('play',()=>{for(const other of document.querySelectorAll('.waveform-player audio'))if(other!==audio)other.pause();updatePlayback()});
  for(const event of ['pause','ended'])audio.addEventListener(event,updatePlayback);
  audio.addEventListener('error',showError);
  audio.addEventListener('volumechange',()=>{mute.setAttribute('aria-pressed',String(audio.muted));label(mute,audio.muted?'unmute':'mute')});
  play.addEventListener('click',()=>{error.hidden=true;if(audio.paused||audio.ended){audio.play().catch(e=>{if(e.name!=='AbortError')showError()})}else audio.pause()});
  mute.addEventListener('click',()=>{audio.muted=!audio.muted});
  speed.addEventListener('change',()=>{audio.playbackRate=Number(speed.value)});
  seek.addEventListener('input',()=>seekTo(seek.valueAsNumber));
  q('.audio-back').addEventListener('click',()=>seekTo(audio.currentTime-5));
  q('.audio-forward').addEventListener('click',()=>seekTo(audio.currentTime+5));
  q('.audio-restart').addEventListener('click',()=>seekTo(0));
  q('.audio-download').addEventListener('click',download);
  audio.src=url;localize();updateTime();
  return {player,localize,dispose(){cancelAnimationFrame(frame);audio.pause();audio.removeAttribute('src');audio.load()}};
}
