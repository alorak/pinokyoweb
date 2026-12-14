import {test} from 'node:test';import assert from 'node:assert/strict';import {wav,splitParts,filename} from '../site/audio.js';import {numberWords,normalize,tagged,sentences} from '../site/normalizer.js';
test('WAV mono PCM 24kHz',async()=>{const b=await wav(new Float32Array([0,1,-1])).arrayBuffer();const d=new DataView(b);assert.equal(new TextDecoder().decode(b.slice(0,4)),'RIFF');assert.equal(d.getUint32(24,true),24000);assert.equal(d.getUint16(22,true),1);assert.equal(d.getInt16(46,true),32767);assert.equal(d.getInt16(48,true),-32768)});
test('separator',()=>{assert.deepEqual(splitParts('a\n---\n\nb\n===\nc','==='),['a','b','c']);assert.equal(filename('../test',0),'___test_001.wav')});
test('Turkish numbers and style',()=>{assert.equal(numberWords(36000),'otuz altı bin');assert.equal(normalize('405 nm ve %95'),'dört yüz beş nanometre ve yüzde doksan beş');assert.equal(tagged('İstanbul güzel.'),'[sakin] istanbul güzel.');assert.equal(sentences('Merhaba! Nasılsın?').length,2)});

import {audioTime,waveformPath} from '../site/player.js';
test('elapsed and audio time formatting',()=>{assert.equal(audioTime(0),'0:00');assert.equal(audioTime(64.9),'1:04');assert.equal(audioTime(NaN),'0:00')});
test('waveform normalizes quiet clips and handles silence',()=>{assert.equal(waveformPath(new Float32Array([.01,.02]),2),'M1 13v22M3 3v42');assert.equal(waveformPath(new Float32Array(2),2),'M1 23v2M3 23v2')});
