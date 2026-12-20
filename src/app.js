import './styles.css';
import {
  norm, tokenize, makeChunks, syllables, align, profileFor,
  computeStats, buildReport, reportToText
} from './logic.js';
import * as P from './platform.js';
import { ocrFiles } from './ocr.js';

/* =========================================================
   Hjälpfunktioner
   ========================================================= */
const $ = s => document.querySelector(s);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
const scrollTo_ = (el, block) => el.scrollIntoView({behavior: reduceMotion ? 'auto' : 'smooth', block: block || 'start'});

/* =========================================================
   Tillstånd
   ========================================================= */
const state = {
  name:'', age:null, profile:null,
  text:'', tokens:[], chunks:[], range:[0,0],
  status:[], ptr:0, tail:0,
  reading:false, helping:false,
  t0:0, p0:0, tLast:0, pLast:0, helpMs:0
};
let helpCount = {};          // ordindex -> antal gånger hjälp
let stuckSet = new Set();    // ordindex där barnet fastnat
const settings = {help:true, syl:true, fs:1.5};
let images = [];
let rec = null, sessBase = {ptr:0, status:[]};
let lastProgressT = 0, lastResultT = 0, tickTimer = null, restartTimer = null, fastEnds = 0;
let wordEls = [];
let micGrantedWeb = false;

/* =========================================================
   Spara / ladda lokalt
   ========================================================= */
const LS_KEY = 'laxlararen.v1';
function saveLocal(){
  try{
    localStorage.setItem(LS_KEY, JSON.stringify({
      name:state.name, age:state.age, text:$('#text').value,
      help:settings.help, syl:settings.syl, fs:settings.fs
    }));
  }catch(e){}
}
function loadLocal(){
  try{
    const d = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
    if (!d) return;
    $('#name').value = d.name || ''; state.name = d.name || '';
    if (d.age){ $('#age').value = d.age; state.age = d.age; }
    $('#text').value = d.text || '';
    settings.help = d.help !== false; settings.syl = d.syl !== false;
    if (d.fs) settings.fs = d.fs;
    $('#optHelp').checked = settings.help; $('#optSyl').checked = settings.syl;
  }catch(e){}
}

/* =========================================================
   Notiser & toast
   ========================================================= */
function notice(id, html, kind){
  let el = document.getElementById('n-' + id);
  if (!el){ el = document.createElement('div'); el.id = 'n-' + id; $('#notices').appendChild(el); }
  el.className = 'notice ' + (kind || '');
  el.innerHTML = '<div>' + html + '</div><button type="button" aria-label="Stäng">×</button>';
  el.querySelector(':scope > button').onclick = () => el.remove();
}
function clearNotice(id){ const el = document.getElementById('n-' + id); if (el) el.remove(); }
let toastTimer;
function toast(msg){
  const t = $('#toast'); t.textContent = msg; t.style.display = 'block';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.style.display = 'none', 2600);
}

/* =========================================================
   Steg 1 – barnets ålder och profil
   ========================================================= */
function renderProfile(){
  const p = state.profile, box = $('#profile');
  if (!p){
    box.className = 'empty';
    box.textContent = 'Fyll i ålder så anpassar jag förväntad läsnivå, textmängd och hur snabbt jag hjälper till.';
    return;
  }
  const avg = (p.lo + p.hi) / 2;
  const mins = Math.max(1, Math.round(p.pass / avg * 2) / 2);
  box.className = '';
  box.innerHTML =
    '<h3>' + esc(p.grade) + ' · ' + esc(p.level) + '</h3>' +
    '<div class="kv">' +
      '<div><b>Rimlig läshastighet</b>' + p.lo + '–' + p.hi + ' ord/min</div>' +
      '<div><b>Lagom mängd per pass</b>ca ' + p.pass + ' ord (≈ ' + String(mins).replace('.', ',') + ' min)</div>' +
      '<div><b>Lagom svårt när</b>minst 90 % av orden blir rätt</div>' +
      '<div><b>Hjälp efter</b>' + p.stuck + ' sek tystnad</div>' +
    '</div>' +
    '<p class="tip"><b>Tips:</b> ' + esc(p.tip) + '</p>';
}
let ageTimer;
function setAge(v, fromInput){
  let n = parseInt(v, 10);
  if (isNaN(n)){ state.age = null; }
  else { n = Math.max(4, Math.min(18, n)); state.age = n; if (!fromInput) $('#age').value = n; }
  state.profile = profileFor(state.age);
  renderProfile(); saveLocal();
  clearTimeout(ageTimer); ageTimer = setTimeout(() => rebuildText(true), 350);
}

/* =========================================================
   Steg 2 – text, bilder (OCR) och avsnitt
   ========================================================= */
function rebuildText(keepSelection){
  const text = $('#text').value;
  state.text = text;
  state.tokens = tokenize(text);
  const n = state.tokens.length;
  const target = state.profile ? state.profile.pass : 150;
  state.chunks = makeChunks(state.tokens, target);

  const sel = $('#chunk');
  const prev = keepSelection ? sel.value : null;
  sel.innerHTML = '';
  if (!n){
    sel.innerHTML = '<option value="-1">–</option>';
  } else {
    if (state.chunks.length > 1) sel.add(new Option('Hela texten (' + n + ' ord)', '-1'));
    state.chunks.forEach((c, i) => sel.add(new Option(
      (state.chunks.length === 1 ? 'Hela texten' : 'Del ' + (i+1) + ' av ' + state.chunks.length) + ' (' + (c[1]-c[0]) + ' ord)', String(i))));
    if (prev !== null && [...sel.options].some(o => o.value === prev)) sel.value = prev;
    else sel.value = '0';
  }
  const longTxt = state.profile && n > state.profile.pass * 1.3;
  $('#chunkNote').textContent = !n ? '' :
    'Texten har ' + n + ' ord. ' +
    (state.profile ? (longTxt ? 'Det är mer än ett lagom pass för ' + state.profile.age + ' år, så den är delad i ' + state.chunks.length + ' delar.' : 'Det är lagom för ett pass.')
                   : 'Fyll i ålder för att få en lagom delning.');
  applyRange(!keepSelection);
  saveLocal();
}
function applyRange(force){
  const v = parseInt($('#chunk').value, 10);
  const n = state.tokens.length;
  const old = state.range.join();
  if (!n) state.range = [0, 0];
  else if (v === -1) state.range = [0, n];
  else state.range = state.chunks[v] ? state.chunks[v].slice() : [0, n];
  // Rör inte pågående läsning om avsnittet inte ändrats (t.ex. vid ålderändring)
  if (force || old !== state.range.join() || state.status.length !== n) resetProgress();
}
function resetProgress(){
  stopReading(true);
  state.status = new Array(state.tokens.length).fill(0);
  state.ptr = state.range[0]; state.tail = 0;
  state.t0 = state.p0 = state.tLast = state.pLast = state.helpMs = 0;
  helpCount = {}; stuckSet = new Set();
  hideBubble(); $('#assess').classList.remove('show');
  $('#live').textContent = '';
  setStatus('Redo. Tryck på <b>Starta läsning</b> längst ner.', 'idle');
  buildReader(); updateButtons();
}

/* ---------- bilder ---------- */
function addFiles(files){
  files = (files || []).filter(Boolean);
  if (!files.length) return;
  files.forEach(f => images.push({id: Math.random().toString(36).slice(2), file:f, url:URL.createObjectURL(f), done:false}));
  renderThumbs();
  toast(files.length + (files.length === 1 ? ' bild tillagd' : ' bilder tillagda'));
}
function renderThumbs(){
  const box = $('#thumbs');
  box.innerHTML = '';
  box.hidden = !images.length;
  images.forEach((im, i) => {
    const d = document.createElement('div');
    d.className = 'thumb' + (im.done ? ' done' : '');
    d.innerHTML = '<img alt="Bild ' + (i+1) + '"><button type="button" class="rm" aria-label="Ta bort bild">×</button><div class="st">' + (im.done ? 'Avläst ✓' : 'Sida ' + (i+1)) + '</div>';
    d.querySelector('img').src = im.url;
    d.querySelector('.rm').onclick = () => { URL.revokeObjectURL(im.url); images = images.filter(x => x.id !== im.id); renderThumbs(); };
    box.appendChild(d);
  });
  const todo = images.filter(i => !i.done).length;
  $('#btnOcr').hidden = !todo;
  $('#btnOcr').textContent = todo === 1 ? 'Läs av text från bilden' : 'Läs av text från ' + todo + ' bilder';
}
function ocrProgress(frac, msg){
  $('#ocrBox').style.display = 'block';
  if (frac !== null && frac !== undefined) $('#ocrBar').style.width = Math.round(frac * 100) + '%';
  if (msg) $('#ocrMsg').textContent = msg;
}
function cameraDeniedHelp(what){
  const photos = what === 'photos';
  const where = P.platformName === 'ios'
    ? '<b>iPhone/iPad:</b> öppna Inställningar → Läxläraren och slå på <b>' + (photos ? 'Bilder' : 'Kamera') + '</b>.'
    : '<b>Android:</b> Inställningar → Appar → Läxläraren → Behörigheter → ' + (photos ? 'Foton och video' : 'Kamera') + ' → Tillåt.';
  notice('cam', '<b>' + (photos ? 'Bilderna' : 'Kameran') + ' är blockerad.</b> Tillåt det så här:<br>' + where, 'err');
  if (!photos) setChip('#chipCam', 'Kamera: nekad', 'bad');
}
async function addFromCamera(){
  clearNotice('cam');
  try{
    const files = await P.takePhotos();
    if (files.length && P.isNative) setChip('#chipCam', 'Kamera: tillåten', 'good');
    addFiles(files);
  }catch(e){
    if (e && e.name === 'PermissionError') cameraDeniedHelp(e.what);
    else { console.warn(e); notice('cam', '<b>Kunde inte öppna kameran.</b> Försök igen eller välj en bild från galleriet.', 'err'); }
  }
}
async function addFromGallery(){
  clearNotice('cam');
  try{ addFiles(await P.pickPhotos()); }
  catch(e){
    if (e && e.name === 'PermissionError') cameraDeniedHelp('photos');
    else { console.warn(e); notice('cam', '<b>Kunde inte öppna bildväljaren.</b>', 'err'); }
  }
}
let ocrBusy = false;
async function runOcr(){
  if (ocrBusy) return;
  const todo = images.filter(i => !i.done);
  if (!todo.length) return;
  ocrBusy = true; $('#btnOcr').disabled = true;
  clearNotice('ocr');
  try{
    await ocrFiles(todo.map(i => i.file), {
      onProgress: ocrProgress,
      onEach: (idx, txt) => {
        todo[idx].done = true;
        if (txt){
          const ta = $('#text');
          ta.value = (ta.value.trim() ? ta.value.trim() + '\n\n' : '') + txt;
        }
        renderThumbs();
      }
    });
    ocrProgress(1, 'Klart! Kontrollera texten nedan och rätta eventuella fel.');
    rebuildText(false);
    scrollTo_($('#text'), 'center');
  }catch(err){
    console.error(err);
    notice('ocr', '<b>Kunde inte läsa av bilderna.</b> Prova en skarpare bild i bra ljus, eller skriv/klistra in texten manuellt.', 'err');
    $('#ocrBox').style.display = 'none';
  }finally{
    ocrBusy = false; $('#btnOcr').disabled = false;
  }
}

/* =========================================================
   Läsvyn
   ========================================================= */
function buildReader(){
  const box = $('#reader');
  box.innerHTML = '';
  wordEls = [];
  const [s, e] = state.range;
  if (e <= s){
    box.innerHTML = '<div class="empty">Ingen text ännu. Lägg in en text under steg 2.</div>';
    paint(); return;
  }
  const frag = document.createDocumentFragment();
  for (let i = s; i < e; i++){
    const t = state.tokens[i];
    if (t.para && i > s){ const pb = document.createElement('span'); pb.className = 'pb'; frag.appendChild(pb); }
    const sp = document.createElement('span');
    sp.className = 'w'; sp.dataset.i = i; sp.textContent = t.raw;
    wordEls[i] = sp;
    frag.appendChild(sp);
    frag.appendChild(document.createTextNode(' '));
  }
  box.appendChild(frag);
  paint();
}
function paint(){
  const [s, e] = state.range;
  for (let i = s; i < e; i++){
    const el = wordEls[i]; if (!el) continue;
    const st = state.status[i];
    let c = 'w';
    if (i < state.ptr){
      const helped = (helpCount[i] || 0) > 0 || st === 4;
      if (st === 3) c += ' skip'; else if (helped) c += ' helped'; else if (st === 2) c += ' near'; else c += ' ok';
    }
    if (i === state.ptr && (state.reading || state.ptr > s)) c += ' cur';
    if (stuckSet.has(i)) c += ' stuck';
    if (el.className !== c) el.className = c;
  }
  const total = Math.max(1, e - s);
  $('#readBar').style.width = Math.round(Math.max(0, Math.min(1, (state.ptr - s) / total)) * 100) + '%';
  if (state.reading){
    const cur = wordEls[state.ptr];
    if (cur){
      const r = cur.getBoundingClientRect();
      if (r.top < 110 || r.bottom > innerHeight - 190) cur.scrollIntoView({block:'center', behavior: reduceMotion ? 'auto' : 'smooth'});
    }
  }
}
function setStatus(html, mode){
  $('#statusText').innerHTML = html;
  $('#dot').className = 'dot' + (mode === 'listen' ? ' on' : mode === 'help' ? ' help' : '');
}
function updateButtons(){
  const b = $('#btnStart');
  b.classList.toggle('live', state.reading);
  $('#btnStartTxt').textContent = state.reading ? 'Pausa' : (state.ptr > state.range[0] && state.ptr < state.range[1] ? 'Fortsätt läsa' : 'Starta läsning');
  b.querySelector('use').setAttribute('href', state.reading ? '#i-pause' : '#i-mic');
}

/* =========================================================
   Ljud: mikrofon- och högtalartest
   ========================================================= */
function setChip(id, txt, cls){ const c = $(id); c.textContent = txt; c.className = 'chip' + (cls ? ' ' + cls : ''); }
function micChip(s){
  if (s === 'granted') setChip('#chipMic', 'Mikrofon: tillåten', 'good');
  else if (s === 'denied') setChip('#chipMic', 'Mikrofon: nekad', 'bad');
  else setChip('#chipMic', 'Mikrofon: ej testad', '');
}
function micDeniedHelp(){
  let where;
  if (P.platformName === 'ios') where = '<b>iPhone/iPad:</b> öppna Inställningar → Läxläraren och slå på <b>Mikrofon</b> och <b>Taligenkänning</b>.';
  else if (P.platformName === 'android') where = '<b>Android:</b> öppna Inställningar → Appar → Läxläraren → Behörigheter → Mikrofon → Tillåt.';
  else where = '<b>Webbläsare:</b> klicka på låsikonen vid adressfältet → Webbplatsinställningar → Mikrofon → Tillåt, och ladda om sidan.';
  notice('mic', '<b>Mikrofonen är blockerad.</b> Tillåt den så här:<br>' + where, 'err');
}
async function ensureMic(){
  if (!P.isNative && micGrantedWeb) return true;
  const r = await P.requestMic();
  if (r.ok){
    micGrantedWeb = true;
    micChip('granted'); clearNotice('mic');
    return true;
  }
  if (r.reason === 'denied'){ micChip('denied'); micDeniedHelp(); }
  else if (r.reason === 'unavailable'){
    notice('mic', '<b>Taligenkänning är inte tillgänglig på den här enheten.</b> Android: kontrollera att appen Google (röstigenkänning) finns och är uppdaterad. iPhone/iPad: slå på Siri &amp; Diktering i Inställningar.', 'err');
  }
  else if (r.reason === 'nomic') notice('mic', '<b>Ingen mikrofon hittades</b> på den här enheten.', 'err');
  else notice('mic', '<b>Kunde inte starta mikrofonen.</b> Stäng andra appar som använder mikrofonen och försök igen.', 'err');
  return false;
}
/* Saknad svensk röst. Rösten installeras på telefonen (systemets talsyntes), inte i appen. */
function voiceNotice(){
  let how;
  if (P.platformName === 'ios') how = '<b>iPhone/iPad:</b> Inställningar → Hjälpmedel → Talat innehåll → Röster → Svenska → välj och ladda ner en röst.';
  else if (P.platformName === 'android') how = '<b>Android:</b> tryck på knappen nedan, eller sök efter <i>Text till tal</i> i telefonens inställningar (Samsung: Allmän hantering → Språk → Text till tal). Välj <i>Speech Services by Google</i> som motor → kugghjulet → <i>Installera röstdata</i> → Svenska.';
  else how = 'Lägg till en svensk röst i operativsystemets inställningar för talsyntes.';
  notice('voice', 'Jag hittade ingen <b>svensk röst</b> på enheten, så ord kan uttalas konstigt. Rösten installeras i telefonens inställningar, inte i appen.<br>' + how +
    (P.canOpenVoiceInstall ? '<br><button type="button" class="primary" id="btnVoiceInstall" style="margin-top:8px">Installera svensk röst</button>' : ''), '');
  const b = document.getElementById('btnVoiceInstall');
  if (b) b.onclick = async () => {
    if (!(await P.openVoiceInstall())) toast('Kunde inte öppna – sök efter “Text till tal” i inställningarna.');
  };
}
async function testAudio(){
  P.unlockSpeech();
  const ok = await ensureMic();
  if (!P.speechOutputSupported) setChip('#chipSpk', 'Högtalare: stöds ej', 'bad');
  else {
    await P.stopSpeaking();
    await P.speak('Hej! Jag är Läxläraren. Nu kan jag både höra och prata.', 0.9);
    setChip('#chipSpk', 'Högtalare: testad – hörde du mig?', 'good');
    if ((await P.hasSwedishVoice()) === false){
      voiceNotice();
    }
  }
  if (ok && !P.recognitionSupported) notice('sr', 'Den här webbläsaren stöder inte taligenkänning.', 'err');
}

/* =========================================================
   Hjälp med uttal
   ========================================================= */
function showBubble(idx){
  const tok = state.tokens[idx]; if (!tok) return;
  const syl = syllables(tok.norm);
  $('#bubbleWord').innerHTML = (settings.syl && syl.length > 1) ? syl.map(esc).join('<i>·</i>') : esc(tok.norm);
  $('#bubble').classList.add('show');
  $('#bubble').dataset.i = idx;
}
function hideBubble(){ $('#bubble').classList.remove('show'); }

async function helpWord(idx){
  if (state.helping) return;
  const tok = state.tokens[idx]; if (!tok) return;
  state.helping = true;
  const wasReading = state.reading;
  if (wasReading){
    await stopRecNow();                 // mikrofonen får inte höra uppläsningen
    helpCount[idx] = (helpCount[idx] || 0) + 1;
    stuckSet.add(idx);
  }
  showBubble(idx); paint();
  setStatus('Jag hjälper till med ordet… lyssna!', 'help');
  const t0 = Date.now();
  await P.stopSpeaking();
  const syl = syllables(tok.norm);
  await P.speak(tok.norm, 0.7);
  if (settings.syl && syl.length > 1 && state.helping){
    await sleep(250);
    await P.speak(syl.join(', '), 0.55);
    await sleep(200);
    await P.speak(tok.norm, 0.8);
  }
  if (wasReading && state.t0) state.helpMs += Date.now() - t0;
  state.helping = false;
  if (state.reading){
    lastProgressT = Date.now() + 2500;
    setStatus('Lyssnar – läs ordet själv!', 'listen');
    scheduleStart(400);
  } else if (!wasReading){
    setStatus('Redo. Tryck på <b>Starta läsning</b> längst ner.', 'idle');
  }
}
function handleStuck(){
  const idx = state.ptr;
  if (idx >= state.range[1]) return;
  stuckSet.add(idx);
  if (!settings.help){            // bara notera – ingen uppläsning
    lastProgressT = Date.now();
    paint(); return;
  }
  if ((helpCount[idx] || 0) >= 2){   // redan fått hjälp två gånger – gå vidare
    state.status[idx] = 4; state.ptr = idx + 1; state.tail = 0;
    toast('Vi tar nästa ord!');
    paint();
    restartRec();
    lastProgressT = Date.now() + 2500;
    if (state.ptr >= state.range[1]) finishReading();
    return;
  }
  helpWord(idx);
}
function tick(){
  if (!state.reading || state.helping) return;
  if (state.ptr >= state.range[1]) return;
  const now = Date.now();
  const quiet = now - lastProgressT;
  const limit = (state.profile ? state.profile.stuck : 6) * 1000;
  if (quiet > limit || (state.tail >= 2 && now - lastResultT > 1500 && quiet > 2500)) handleStuck();
}

/* =========================================================
   Taligenkänning – sessioner
   Varje session räknas om från sessionens start (sessBase),
   så att reviderade/dubblerade resultat inte ställer till det.
   ========================================================= */
function scheduleStart(ms){ clearTimeout(restartTimer); restartTimer = setTimeout(startRec, ms); }

function startRec(){
  if (!state.reading || state.helping || rec) return;
  sessBase = {ptr: state.ptr, status: state.status.slice()};
  let r;
  r = P.createRecognizer({
    lang: 'sv-SE',
    onText: t => { if (r === rec) handleText(t); },
    onError: code => { if (r === rec) handleRecError(code); },
    onEnd: dur => { if (r === rec){ rec = null; afterSessionEnd(dur); } }
  });
  rec = r;
  r.start();
}
function afterSessionEnd(dur){
  if (!state.reading || state.helping) return;
  fastEnds = dur < 1200 ? fastEnds + 1 : 0;
  if (fastEnds >= 6){
    stopReading();
    notice('rec', '<b>Taligenkänningen avbröts hela tiden.</b> Kontrollera att mikrofonen är tillåten och att du har internet, och försök igen.', 'err');
    return;
  }
  scheduleStart(dur < 1200 ? 700 : 120);
}
async function stopRecNow(){
  clearTimeout(restartTimer);
  const r = rec; rec = null;
  if (r) await r.abort();
}
function restartRec(){
  stopRecNow().then(() => { if (state.reading && !state.helping) scheduleStart(250); });
}
function handleRecError(code){
  if (code === 'not-allowed'){ stopReading(); micChip('denied'); micDeniedHelp(); }
  else if (code === 'audio-capture'){ stopReading(); notice('mic', '<b>Ingen mikrofon hittades</b> eller så används den av en annan app.', 'err'); }
  else if (code === 'unavailable'){ stopReading(); notice('mic', '<b>Taligenkänning är inte tillgänglig på den här enheten.</b>', 'err'); }
  else if (code === 'language-not-supported'){ stopReading(); notice('rec', 'Svenska stöds inte för taligenkänning på den här enheten.', 'err'); }
  else if (code === 'network'){ notice('rec', 'Taligenkänningen behöver internetanslutning. Kontrollera uppkopplingen.', 'err'); }
  // övriga fel: sessionen avslutas och startas om av onEnd
}
function handleText(text){
  $('#live').textContent = text ? 'Jag hör: …' + text.slice(-90) : '';
  applySpeech(text.split(/\s+/).map(norm).filter(Boolean));
}
function applySpeech(words){
  const now = Date.now();
  lastResultT = now;
  const r = align(state.tokens, state.range[1], sessBase.ptr, words, sessBase.status);
  state.tail = r.tail;
  if (r.ptr > state.ptr){
    if (!state.t0){ state.t0 = now; state.p0 = r.ptr; }
    state.tLast = now; state.pLast = r.ptr;
    lastProgressT = now;
    state.status = r.status; state.ptr = r.ptr;
    clearNotice('rec');
    hideBubble();
    paint();
    if (state.ptr >= state.range[1]) finishReading();
  }
}

/* =========================================================
   Starta / stoppa läsning
   ========================================================= */
async function startReading(){
  if (!P.recognitionSupported){
    notice('sr', '<b>Taligenkänning stöds inte här.</b> Använd Chrome på Android, eller Safari på iPhone/iPad. Firefox saknar stöd.', 'err');
    return;
  }
  if (!state.age){
    toast('Fyll i barnets ålder först');
    scrollTo_($('#cardChild'), 'center');
    $('#ageBox').classList.remove('flash'); void $('#ageBox').offsetWidth; $('#ageBox').classList.add('flash');
    $('#age').focus();
    return;
  }
  if (state.range[1] <= state.range[0]){
    toast('Lägg in en text först');
    scrollTo_($('#cardText'), 'start');
    return;
  }
  P.unlockSpeech();
  if (!(await ensureMic())) return;
  if (state.ptr >= state.range[1]) resetProgress();
  state.reading = true; fastEnds = 0;
  lastProgressT = Date.now() + 4000; lastResultT = Date.now();
  clearNotice('rec');
  setStatus('Lyssnar – läs högt!', 'listen');
  startRec();
  clearInterval(tickTimer); tickTimer = setInterval(tick, 400);
  P.keepAwake(true); updateButtons(); paint();
  scrollTo_($('#cardRead'), 'start');
}
function stopReading(silent){
  const was = state.reading;
  state.reading = false;
  clearInterval(tickTimer); tickTimer = null;
  stopRecNow();
  if (state.helping) P.stopSpeaking();
  P.keepAwake(false);
  if (was && !silent) setStatus('Pausad. Tryck <b>Fortsätt läsa</b> när du är redo.', 'idle');
  updateButtons(); paint();
}
async function finishReading(){
  stopReading(true);
  setStatus('Klart! Bra jobbat! 🎉 Tryck på <b>Bedömning</b>.', 'idle');
  $('#btnAssess').classList.remove('pulse'); void $('#btnAssess').offsetWidth; $('#btnAssess').classList.add('pulse');
  updateButtons();
  await P.stopSpeaking();
  await P.speak('Bra jobbat!', 0.95);
}
function toggleReading(){ state.reading ? stopReading() : startReading(); }

function skipWord(){
  const idx = state.ptr;
  if (idx >= state.range[1]) return;
  state.status[idx] = 4; state.ptr = idx + 1; state.tail = 0;
  stuckSet.add(idx);
  lastProgressT = Date.now() + 1500;
  hideBubble(); paint(); updateButtons();
  if (state.reading) restartRec();
  if (state.ptr >= state.range[1]) finishReading();
}

/* =========================================================
   Bedömning
   ========================================================= */
function showAssessment(){
  if (state.reading) stopReading(true);
  updateButtons();
  const box = $('#assess'), body = $('#assessBody');
  box.classList.add('show');
  const st = computeStats({
    tokens: state.tokens, range: state.range, status: state.status, ptr: state.ptr,
    helpCount, stuckSet, t0: state.t0, p0: state.p0, tLast: state.tLast, pLast: state.pLast, helpMs: state.helpMs
  });
  if (!state.profile || st.processed < 3){
    body.innerHTML = '<p>' + (!state.profile ? 'Fyll i barnets ålder och låt barnet läsa en stund, så kan jag göra en bedömning.' : 'Det finns inte tillräckligt med läsning ännu. Låt barnet läsa några meningar först och tryck sedan på <b>Bedömning</b> igen.') + '</p>';
    scrollTo_(box, 'start');
    return;
  }
  const rep = buildReport(st, state.profile, state.name, settings.help);
  const chips = st.words.slice(0, 14).map(w => '<span class="' + (w.kind === 'help' ? 'h' : w.kind === 'near' ? 'n' : '') + '">' + esc(w.w) + '</span>').join('');
  body.innerHTML =
    '<div class="tiles">' +
      '<div class="tile"><b>' + st.processed + '/' + st.total + '</b><span>ord lästa</span></div>' +
      '<div class="tile"><b>' + rep.pct + ' %</b><span>rätt utan hjälp</span></div>' +
      '<div class="tile"><b>' + (st.wpm ? st.wpm : '–') + '</b><span>ord per minut' + (st.wpm ? '' : ' (för lite data)') + '</span></div>' +
      '<div class="tile"><b>' + st.stuck + '</b><span>ord där barnet fastnade</span></div>' +
    '</div>' +
    '<p>' + rep.sentences.map(esc).join(' ') + '</p>' +
    (chips ? '<h3>Ord att öva på</h3><div class="wordchips">' + chips + '</div>' : '') +
    '<h3>Träna mer på</h3><ul>' + rep.tips.map(t => '<li>' + esc(t) + '</li>').join('') + '</ul>' +
    '<div class="tools"><button type="button" class="small" id="btnCopy">Kopiera bedömningen</button><button type="button" class="small ghost" id="btnAgain">Läs om avsnittet</button></div>' +
    '<p class="disclaimer" style="margin-top:12px">Bedömningen bygger på taligenkänning och är ett stöd – den ersätter inte lärarens bedömning. Ord som mikrofonen missar kan se ut som läsfel.</p>';
  $('#btnCopy').onclick = async () => {
    const txt = reportToText(rep);
    try{ await navigator.clipboard.writeText(txt); toast('Kopierat!'); }
    catch(e){
      const ta = document.createElement('textarea'); ta.value = txt; document.body.appendChild(ta); ta.select();
      try{ document.execCommand('copy'); toast('Kopierat!'); }catch(_){ toast('Kunde inte kopiera'); }
      ta.remove();
    }
  };
  $('#btnAgain').onclick = () => { resetProgress(); scrollTo_($('#cardRead'), 'start'); };
  scrollTo_(box, 'start');
}

/* =========================================================
   Händelser
   ========================================================= */
function bind(){
  $('#name').addEventListener('input', e => { state.name = e.target.value; saveLocal(); });
  $('#age').addEventListener('input', e => setAge(e.target.value, true));
  $('#age').addEventListener('change', e => setAge(e.target.value, false));
  $('#ageMinus').onclick = () => setAge((state.age || 8) - 1, false);
  $('#agePlus').onclick = () => setAge((state.age || 6) + 1, false);

  $('#btnCam').onclick = addFromCamera;
  $('#btnPick').onclick = addFromGallery;
  $('#btnOcr').onclick = runOcr;
  let tt; $('#text').addEventListener('input', () => { clearTimeout(tt); tt = setTimeout(() => rebuildText(false), 500); });
  $('#chunk').addEventListener('change', () => applyRange(true));
  $('#btnClearText').onclick = () => {
    if (!$('#text').value && !images.length) return;
    if (!confirm('Rensa texten och alla bilder?')) return;
    images.forEach(i => URL.revokeObjectURL(i.url)); images = []; renderThumbs();
    $('#text').value = ''; $('#ocrBox').style.display = 'none'; rebuildText(false);
  };

  $('#optHelp').addEventListener('change', e => { settings.help = e.target.checked; saveLocal(); toast(settings.help ? 'Uttalshjälp på' : 'Uttalshjälp av'); });
  $('#optSyl').addEventListener('change', e => { settings.syl = e.target.checked; saveLocal(); });
  $('#btnTest').onclick = testAudio;

  const setFs = v => { settings.fs = Math.max(1.1, Math.min(2.6, v)); document.documentElement.style.setProperty('--fs', settings.fs + 'rem'); saveLocal(); };
  $('#btnFontUp').onclick = () => setFs(settings.fs + 0.15);
  $('#btnFontDown').onclick = () => setFs(settings.fs - 0.15);
  setFs(settings.fs);

  $('#btnHelpNow').onclick = () => { P.unlockSpeech(); if (state.ptr < state.range[1]) helpWord(state.ptr); else toast('Inget ord kvar'); };
  $('#btnSkip').onclick = skipWord;
  $('#btnReset').onclick = () => { if (state.ptr > state.range[0] && !confirm('Börja om från början av avsnittet?')) return; resetProgress(); };

  $('#reader').addEventListener('click', e => {
    const w = e.target.closest('.w'); if (!w) return;
    P.unlockSpeech();
    helpWord(parseInt(w.dataset.i, 10));
  });
  $('#bubbleX').onclick = hideBubble;
  $('#bubbleAgain').onclick = () => { P.unlockSpeech(); helpWord(parseInt($('#bubble').dataset.i, 10)); };

  $('#btnStart').onclick = toggleReading;
  $('#btnAssess').onclick = showAssessment;

  // Pausa när appen hamnar i bakgrunden (mikrofonen ska inte lyssna då)
  document.addEventListener('visibilitychange', () => { if (document.hidden && state.reading) stopReading(); });
}

function init(){
  loadLocal();
  state.profile = profileFor(state.age);
  renderProfile();
  bind();
  rebuildText(false);
  updateButtons();

  P.setupSystemBars();
  if (!P.isNative){
    if (!window.isSecureContext) notice('https', '<b>Mikrofonen kräver en säker adress.</b> Öppna sidan via <b>https://</b> eller localhost.', 'err');
    if (!P.recognitionSupported) notice('sr', '<b>Den här webbläsaren stöder inte taligenkänning.</b> Använd Chrome (Android/dator) eller Safari (iPhone/iPad).', 'err');
    if (!P.speechOutputSupported) notice('synth', 'Uppläsning (högtalare) stöds inte i den här webbläsaren, så uttalshjälpen kan bara visas som text.', '');
    if (navigator.permissions && navigator.permissions.query){
      navigator.permissions.query({name:'microphone'}).then(p => { micChip(p.state); p.onchange = () => micChip(p.state); }).catch(() => {});
    }
  }
}
init();

/* Endast i utvecklingsläge (`npm run dev`): gör det möjligt att simulera tal i webbläsaren.
   Tas bort helt vid `npm run build`. */
if (import.meta.env.DEV){
  window.__ll = {
    state, handleText, showAssessment, helpWord, addFiles, runOcr, voiceNotice,
    fakeStart(){ state.reading = true; sessBase = {ptr: state.ptr, status: state.status.slice()}; lastProgressT = Date.now(); },
    helpCount: () => helpCount, stuck: () => [...stuckSet]
  };
}
