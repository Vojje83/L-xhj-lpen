/* =========================================================
   Plattformslager: samma API i appen (Android/iOS via Capacitor)
   och i en vanlig webbläsare (för utveckling med `npm run dev`).

   Kontrakt för recognizer (båda varianterna):
     onText(text)   – hela sessionens text hittills (kumulativ)
     onError(kod)   – 'not-allowed' | 'audio-capture' | 'network' |
                      'language-not-supported' | 'unavailable' | 'busy' | 'other'
     onEnd(ms)      – anropas exakt EN gång när sessionen är slut
   ========================================================= */
import { Capacitor, registerPlugin, SystemBars, SystemBarsStyle, SystemBarType } from '@capacitor/core';
import { SpeechRecognition as NativeSR } from '@capacitor-community/speech-recognition';
import { TextToSpeech } from '@capacitor-community/text-to-speech';
import { Camera, MediaTypeSelection } from '@capacitor/camera';
import { KeepAwake } from '@capacitor-community/keep-awake';

export const isNative = Capacitor.isNativePlatform();
export const platformName = Capacitor.getPlatform();   // 'android' | 'ios' | 'web'

// Egen Android-plugin (finns bara i det nativa Android-projektet)
const LongSpeech = registerPlugin('LongSpeech');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const withTimeout = (p, ms) => Promise.race([p, sleep(ms)]);
const WebSR = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;
const synth = typeof window !== 'undefined' ? (window.speechSynthesis || null) : null;

export const recognitionSupported = isNative ? true : !!WebSR;
export const speechOutputSupported = isNative ? true : !!synth;

/* =========================================================
   Behörigheter
   ========================================================= */
export class PermissionError extends Error {
  constructor(what){ super('permission:' + what); this.name = 'PermissionError'; this.what = what; }
}

/* Mikrofon (+ taligenkänning på iOS). Visar systemets vanliga behörighetsfråga.
   Returnerar {ok:true} eller {ok:false, reason:'denied'|'unavailable'|'nomic'|'error'} */
export async function requestMic(){
  if (isNative){
    try{
      const {available} = await NativeSR.available();
      if (!available) return {ok:false, reason:'unavailable'};
      let st = await NativeSR.checkPermissions();
      if (st.speechRecognition !== 'granted') st = await NativeSR.requestPermissions();
      return st.speechRecognition === 'granted' ? {ok:true} : {ok:false, reason:'denied'};
    }catch(e){
      console.warn('requestMic', e);
      return {ok:false, reason:'error', error:e};
    }
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return {ok:true};
  try{
    const stream = await navigator.mediaDevices.getUserMedia({audio:true});
    stream.getTracks().forEach(t => t.stop());
    return {ok:true};
  }catch(e){
    if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) return {ok:false, reason:'denied'};
    if (e && e.name === 'NotFoundError') return {ok:false, reason:'nomic'};
    return {ok:false, reason:'error', error:e};
  }
}

/* Kamera. På Android/iOS visas systemets behörighetsfråga. */
export async function requestCamera(){
  if (!isNative) return true;
  let st = await Camera.checkPermissions();
  if (st.camera === 'granted') return true;
  st = await Camera.requestPermissions({permissions:['camera']});
  return st.camera === 'granted';
}

/* =========================================================
   Bilder: kamera och galleri
   ========================================================= */
async function webPathToFile(webPath, name){
  const res = await fetch(webPath);
  const blob = await res.blob();
  return new File([blob], name, {type: blob.type || 'image/jpeg'});
}
function pickFilesWeb({multiple, capture}){
  return new Promise(res => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = 'image/*';
    if (multiple) i.multiple = true;
    if (capture) i.setAttribute('capture', 'environment');
    i.onchange = () => res([...i.files]);
    i.oncancel = () => res([]);
    i.click();
  });
}
const isCancel = e => /cancel/i.test((e && (e.message || e.code)) || '');

export async function takePhotos(){
  if (!isNative) return pickFilesWeb({multiple:false, capture:true});
  if (!(await requestCamera())) throw new PermissionError('camera');
  try{
    const r = await Camera.takePhoto({quality:90, correctOrientation:true, editable:'no'});
    const path = r.webPath || r.uri;
    return path ? [await webPathToFile(path, 'foto-' + Date.now() + '.jpg')] : [];
  }catch(e){
    if (isCancel(e)) return [];
    if (/permission|denied/i.test((e && e.message) || '')) throw new PermissionError('camera');
    throw e;
  }
}
export async function pickPhotos(){
  if (!isNative) return pickFilesWeb({multiple:true, capture:false});
  try{
    const {results} = await Camera.chooseFromGallery({
      mediaType: MediaTypeSelection.Photo, allowMultipleSelection:true, limit:0
    });
    const files = [];
    let n = 0;
    for (const it of results || []){
      const path = it.webPath || it.uri;
      if (path) files.push(await webPathToFile(path, 'bild-' + Date.now() + '-' + (n++) + '.jpg'));
    }
    return files;
  }catch(e){
    if (isCancel(e)) return [];
    if (/permission|denied/i.test((e && e.message) || '')) throw new PermissionError('photos');
    throw e;
  }
}

/* =========================================================
   Taligenkänning
   ========================================================= */
function mapNativeError(e){
  const msg = (e && (e.message || e.errorMessage)) || String(e || '');
  if (/missing permission|denied|permission/i.test(msg)) return 'not-allowed';
  if (/unavailable|not available/i.test(msg) || (e && e.code === 'UNAVAILABLE')) return 'unavailable';
  if (/network/i.test(msg)) return 'network';
  if (/ongoing|busy/i.test(msg)) return 'busy';
  if (/audio|already in use|microphone/i.test(msg)) return 'audio-capture';
  return 'other';
}

/* Android: SpeechRecognizer avslutar efter en paus och rapporterar inte alltid att den är klar,
   så vi kombinerar 'stopped'-händelsen med en vakt som frågar isListening().
   Pluginet kan ge slutresultatet strax efter 'stopped' – därför en kort väntan innan vi avslutar. */
class NativeRecognizer {
  constructor(o){
    this.o = o; this.dead = false; this.handles = []; this.endTimer = null; this.watch = null;
    this.idle = 0; this.polling = false; this.stoppedSeen = false; this.startedAt = Date.now();
  }
  async start(){
    try{
      const h1 = await NativeSR.addListener('partialResults', d => this._onPartial(d));
      const h2 = await NativeSR.addListener('listeningState', d => this._onState(d));
      this.handles.push(h1, h2);
      if (this.dead){ this._cleanup(); return; }
      await NativeSR.start({language:this.o.lang, maxResults:1, partialResults:true, popup:false});
      this.startedAt = Date.now();
      if (this.dead){ NativeSR.stop().catch(() => {}); return; }
      this.watch = setInterval(() => this._poll(), 600);
    }catch(e){
      if (this.dead) return;
      console.warn('SpeechRecognition.start', e);
      this.o.onError(mapNativeError(e));
      this._finish();
    }
  }
  _onPartial(d){
    if (this.dead) return;
    const t = d && d.matches && d.matches[0];
    if (!t) return;
    this.o.onText(t);
    if (this.stoppedSeen) this._scheduleEnd(200);
  }
  _onState(d){
    if (this.dead || !d) return;
    if (d.status === 'stopped'){ this.stoppedSeen = true; this._scheduleEnd(500); }
  }
  _scheduleEnd(ms){ clearTimeout(this.endTimer); this.endTimer = setTimeout(() => this._finish(), ms); }
  async _poll(){
    if (this.dead || this.polling) return;
    this.polling = true;
    try{
      const {listening} = await NativeSR.isListening();
      if (listening) this.idle = 0; else if (++this.idle >= 2) this._finish();
    }catch(e){ /* ignorera */ }
    finally{ this.polling = false; }
  }
  _cleanup(){
    clearTimeout(this.endTimer); clearInterval(this.watch);
    this.handles.forEach(h => { try{ h.remove(); }catch(e){} });
    this.handles = [];
  }
  _finish(){
    if (this.dead) return;
    this.dead = true; this._cleanup();
    NativeSR.stop().catch(() => {});   // obs: på Android besvaras stop() aldrig – invänta inte
    this.o.onEnd(Date.now() - this.startedAt);
  }
  async abort(){
    if (this.dead) return;
    this.dead = true; this._cleanup();
    await withTimeout(NativeSR.stop().catch(() => {}), 300);
  }
}

class WebRecognizer {
  constructor(o){ this.o = o; this.r = null; this.dead = false; this.startedAt = Date.now(); }
  start(){
    const o = this.o, r = new WebSR();
    this.r = r;
    r.lang = o.lang; r.continuous = true; r.interimResults = true; r.maxAlternatives = 1;
    r.onresult = e => {
      if (this.dead) return;
      const parts = [];
      for (let i = 0; i < e.results.length; i++){
        const t = (e.results[i][0].transcript || '').trim();
        if (!t) continue;
        const prev = parts[parts.length - 1];
        // Vissa Android-Chrome-versioner skickar kumulativa resultat – ersätt i så fall
        if (prev && t.toLowerCase().startsWith(prev.toLowerCase())) parts[parts.length - 1] = t; else parts.push(t);
      }
      o.onText(parts.join(' '));
    };
    r.onerror = e => {
      if (this.dead) return;
      const err = e.error;
      if (err === 'no-speech' || err === 'aborted') return;
      if (err === 'not-allowed' || err === 'service-not-allowed') o.onError('not-allowed');
      else if (err === 'audio-capture') o.onError('audio-capture');
      else if (err === 'network') o.onError('network');
      else if (err === 'language-not-supported') o.onError('language-not-supported');
      else o.onError('other');
    };
    r.onend = () => { if (this.dead) return; this.dead = true; o.onEnd(Date.now() - this.startedAt); };
    try{ r.start(); }catch(e){ if (!this.dead){ o.onError('other'); this.dead = true; o.onEnd(0); } }
  }
  async abort(){
    if (this.dead) return;
    this.dead = true;
    try{ this.r.abort(); }catch(e){}
  }
}

/* Android: egen plugin (android/.../LongSpeechPlugin.java) med längre tystnadstid,
   exakt en "ended"-händelse per session och möjlighet att tysta start-pipet vid omstart.
   Om pluginen saknas (t.ex. nativt projekt återskapat) används community-pluginen som reserv. */
let lastAndroidEnd = 0;
class AndroidRecognizer {
  constructor(o){
    this.o = o; this.dead = false; this.handles = []; this.fallback = null; this.startedAt = Date.now();
  }
  async start(){
    try{
      const h1 = await LongSpeech.addListener('result', d => {
        if (!this.dead && d && d.text) this.o.onText(d.text);
      });
      const h2 = await LongSpeech.addListener('ended', d => {
        if (this.dead) return;
        const err = d && d.error;
        if (err) this.o.onError(err);
        this._finish();
      });
      this.handles.push(h1, h2);
      if (this.dead){ this._cleanup(); return; }
      // Tysta pipet när vi startar om direkt efter en tidigare session
      const muteBeep = Date.now() - lastAndroidEnd < 20000;
      await LongSpeech.start({language:this.o.lang, muteBeep, preferOffline:false, silenceMs:6000});
      this.startedAt = Date.now();
      if (this.dead) LongSpeech.stop().catch(() => {});
    }catch(e){
      if (this.dead) return;
      this._cleanup();
      if (e && (e.code === 'UNIMPLEMENTED' || /not implemented|not available on/i.test(e.message || ''))){
        console.warn('LongSpeech saknas – använder reservplugin');
        this.fallback = new NativeRecognizer(this.o);
        return this.fallback.start();
      }
      console.warn('LongSpeech.start', e);
      this.o.onError(mapNativeError(e));
      this._finish();
    }
  }
  _cleanup(){
    this.handles.forEach(h => { try{ h.remove(); }catch(e){} });
    this.handles = [];
  }
  _finish(){
    if (this.dead) return;
    this.dead = true; this._cleanup();
    lastAndroidEnd = Date.now();
    this.o.onEnd(Date.now() - this.startedAt);
  }
  async abort(){
    if (this.fallback) return this.fallback.abort();
    if (this.dead) return;
    this.dead = true; this._cleanup();
    lastAndroidEnd = Date.now();
    await withTimeout(LongSpeech.stop().catch(() => {}), 500);
  }
}

export function createRecognizer(opts){
  if (!isNative) return new WebRecognizer(opts);
  return platformName === 'android' ? new AndroidRecognizer(opts) : new NativeRecognizer(opts);
}

/* =========================================================
   Uppläsning (talsyntes)
   ========================================================= */
let svVoice = null;
function pickVoice(){
  if (!synth) return;
  svVoice = synth.getVoices().find(v => /^sv([-_]|$)/i.test(v.lang)) || null;
}
if (synth){ pickVoice(); synth.onvoiceschanged = pickVoice; }

export function unlockSpeech(){
  if (isNative || !synth) return;
  try{ const u = new SpeechSynthesisUtterance(' '); u.volume = 0; synth.speak(u); }catch(e){}
}

export async function speak(text, rate){
  rate = rate || 0.8;
  if (isNative){
    try{
      await withTimeout(TextToSpeech.speak({
        text, lang:'sv-SE', rate, pitch:1.0, volume:1.0, category:'playback', queueStrategy:0
      }), 6000 + text.length * 200);
    }catch(e){ console.warn('TTS', e); }
    return;
  }
  if (!synth) return;
  await new Promise(res => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'sv-SE'; if (svVoice) u.voice = svVoice;
    u.rate = rate; u.pitch = 1.05; u.volume = 1;
    let done = false, to;
    const fin = () => { if (!done){ done = true; clearTimeout(to); res(); } };
    to = setTimeout(fin, 5000 + text.length * 180);
    u.onend = fin; u.onerror = fin;
    synth.speak(u);
  });
}

export async function stopSpeaking(){
  if (isNative){ try{ await withTimeout(TextToSpeech.stop(), 300); }catch(e){} }
  else if (synth) synth.cancel();
}

/* true / false / null (okänt) */
export async function hasSwedishVoice(){
  if (isNative){
    try{ return (await TextToSpeech.isLanguageSupported({lang:'sv-SE'})).supported; }catch(e){ return null; }
  }
  if (!synth) return null;
  pickVoice();
  return synth.getVoices().length ? !!svVoice : null;
}

/* Android: öppnar systemets skärm för att installera röstdata (talsyntesmotorns installationsflöde).
   Returnerar true om skärmen öppnades. På iPhone/webb finns ingen sådan genväg. */
export const canOpenVoiceInstall = isNative && platformName === 'android';
export async function openVoiceInstall(){
  if (!canOpenVoiceInstall) return false;
  try{ await TextToSpeech.openInstall(); return true; }
  catch(e){ console.warn('openInstall', e); return false; }
}

/* =========================================================
   Håll skärmen tänd under läsning
   ========================================================= */
let wakeLock = null;
export async function keepAwake(on){
  try{
    if (isNative){ if (on) await KeepAwake.keepAwake(); else await KeepAwake.allowSleep(); return; }
    if (on && 'wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
    else if (!on && wakeLock){ wakeLock.release(); wakeLock = null; }
  }catch(e){ /* inte kritiskt */ }
}

/* =========================================================
   Systemfält: ljusa ikoner i statusfältet (grönt huvud),
   mörka i navigeringsfältet (ljus knappsats)
   ========================================================= */
export async function setupSystemBars(){
  if (!isNative) return;
  try{
    await SystemBars.setStyle({bar: SystemBarType.StatusBar, style: SystemBarsStyle.Dark});
    await SystemBars.setStyle({bar: SystemBarType.NavigationBar, style: SystemBarsStyle.Light});
  }catch(e){ /* inte kritiskt */ }
}
