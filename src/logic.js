/* =========================================================
   Läxläraren – ren logik (inga DOM- eller plattformsberoenden)
   Går att testa med: npm test
   ========================================================= */

export function norm(w){
  return String(w).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

export function lev(a, b){
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({length: b.length + 1}, (_, i) => i);
  for (let i = 1; i <= a.length; i++){
    const cur = [i];
    for (let j = 1; j <= b.length; j++){
      cur[j] = Math.min(prev[j] + 1, cur[j-1] + 1, prev[j-1] + (a[i-1] === b[j-1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/* Likhet 0..1 om orden räknas som "samma ord", annars 0 */
export function wordMatch(spoken, target){
  if (!spoken || !target) return 0;
  if (spoken === target) return 1;
  const L = Math.max(spoken.length, target.length);
  if (L <= 3) return 0;
  const sim = 1 - lev(spoken, target) / L;
  const th = L <= 5 ? 0.74 : 0.7;
  return sim >= th ? sim : 0;
}

/* ---------- åldersprofiler ----------
   lo/hi = ord per minut, pass = lagom ord per läspass,
   stuck = sekunder tystnad innan hjälp erbjuds */
export const PROFILE_TABLE = {
  5: {lo:5,   hi:20,  pass:20,  stuck:8, level:'Första bokstäverna och ljuden', tip:'Läs 1–2 korta meningar åt gången och fira varje ord. Läs gärna tillsammans.'},
  6: {lo:10,  hi:30,  pass:35,  stuck:8, level:'Nybörjarläsare', tip:'Korta texter med enkla ord. Växelläs – barnet läser en mening, du nästa.'},
  7: {lo:20,  hi:50,  pass:60,  stuck:7, level:'Tidig läsare', tip:'Korta stycken. Det är normalt att ljuda ord ett i taget – ge tid och beröm ansträngningen.'},
  8: {lo:40,  hi:75,  pass:90,  stuck:6, level:'Läsare under utveckling', tip:'Läs några meningar i taget. Fokusera på att ord blir säkra, inte på tempo.'},
  9: {lo:60,  hi:100, pass:130, stuck:6, level:'Växande läsare', tip:'Dela kapitlet i små delar. Börja arbeta med flyt och att förstå innehållet.'},
  10:{lo:80,  hi:120, pass:170, stuck:5, level:'Allt mer flytande läsare', tip:'Fråga efter varje stycke vad det handlade om för att träna förståelsen.'},
  11:{lo:100, hi:140, pass:220, stuck:5, level:'Flytande läsare', tip:'Texten kan vara längre. Träna ämnesord och längre sammansatta ord.'},
  12:{lo:115, hi:155, pass:260, stuck:5, level:'Flytande läsare', tip:'Fokus på förståelse, ämnesord och att läsa med inlevelse.'},
  13:{lo:125, hi:165, pass:300, stuck:5, level:'Etablerad läsare', tip:'Träna svåra ämnesord och att sammanfatta det man läst med egna ord.'},
  14:{lo:135, hi:175, pass:340, stuck:5, level:'Etablerad läsare', tip:'Läs högt för att träna uttal av facktermer; sammanfatta efter varje avsnitt.'},
  15:{lo:145, hi:185, pass:380, stuck:4, level:'Vuxen läsnivå närmar sig', tip:'Fokusera på facktermer, främmande ord och förståelse.'},
  16:{lo:150, hi:200, pass:420, stuck:4, level:'Vuxen läsnivå', tip:'Fokusera på facktermer och förståelse snarare än uttal av vardagsord.'}
};

export function gradeFor(age){
  if (age <= 5) return 'Förskola';
  if (age === 6) return 'Förskoleklass';
  if (age <= 15) return 'Årskurs ' + (age - 6);
  return 'Gymnasiet';
}

export function profileFor(age){
  if (!age) return null;
  const a = Math.round(age);
  const key = Math.max(5, Math.min(16, a));
  return Object.assign({age: a, grade: gradeFor(a)}, PROFILE_TABLE[key]);
}

/* ---------- text -> ord ---------- */
export function tokenize(text){
  const tokens = [];
  text.replace(/\r/g, '').split(/\n\s*\n/).forEach(p => {
    let first = true;
    p.split(/\s+/).filter(Boolean).forEach(raw => {
      const n = norm(raw);
      if (!n){ if (tokens.length) tokens[tokens.length-1].raw += ' ' + raw; return; }
      tokens.push({raw, norm:n, para: first && tokens.length > 0, hasDigit: /\d/.test(n)});
      first = false;
    });
  });
  return tokens;
}

/* Delar upp texten i läspass som slutar vid meningsslut */
export function makeChunks(tokens, target){
  const chunks = []; let s = 0; const n = tokens.length;
  const isEnd = j => /[.!?]["”’')»]*$/.test(tokens[j].raw);
  while (s < n){
    let e = Math.min(n, s + target);
    if (e < n){
      let best = -1;
      const maxE = Math.min(n, Math.round(s + target * 1.3));
      for (let j = e - 1; j < maxE; j++){ if (isEnd(j)){ best = j + 1; break; } }
      if (best < 0){ for (let j = e - 1; j > s + target * 0.6; j--){ if (isEnd(j)){ best = j + 1; break; } } }
      if (best > 0) e = best;
    }
    if (n - e < target * 0.3) e = n;
    chunks.push([s, e]); s = e;
  }
  return chunks;
}

/* ---------- stavelsedelning (ungefärlig, för svenska) ---------- */
const VOWELS = 'aeiouyåäöé';
const ONSET_CLUSTERS = ['sj','tj','kj','sch','skj','stj'];
export function syllables(word){
  const w = word.toLowerCase().replace(/[^a-zåäöéü]/g, '');
  const isV = ch => VOWELS.includes(ch);
  const nuclei = [];
  for (let i = 0; i < w.length; i++){
    if (isV(w[i])){ let j = i; while (j + 1 < w.length && isV(w[j+1])) j++; nuclei.push([i, j]); i = j; }
  }
  if (nuclei.length < 2) return [w];
  const cuts = [];
  for (let k = 0; k < nuclei.length - 1; k++){
    const from = nuclei[k][1] + 1, to = nuclei[k+1][0];
    const n = to - from;
    if (n <= 0) continue;
    const cluster = w.slice(from, to);
    if (n === 1) cuts.push(from);
    else if (ONSET_CLUSTERS.includes(cluster)) cuts.push(from);
    else cuts.push(from + 1);
  }
  const out = []; let prev = 0;
  cuts.forEach(c => { out.push(w.slice(prev, c)); prev = c; });
  out.push(w.slice(prev));
  return out.filter(Boolean);
}

/* ---------- matchning av tal mot text ----------
   tokens: ord i hela texten, end: första index efter avsnittet,
   startPtr: var sessionen började, spoken: normaliserade talade ord,
   baseStatus: status vid sessionens början.
   Status: 0 ej läst, 1 rätt, 2 nästan rätt, 3 hoppat över/missat, 4 passerat med hjälp */
export function align(tokens, end, startPtr, spoken, baseStatus){
  const status = baseStatus.slice();
  let i = startPtr, tail = 0;
  for (let k = 0; k < spoken.length && i < end; k++){
    const s = spoken[k];
    const win = s.length <= 3 ? 2 : 7;
    let found = -1, sim = 0, used = 1;
    for (let j = i; j < Math.min(end, i + win + 1); j++){
      const m = wordMatch(s, tokens[j].norm);
      if (m){ found = j; sim = m; break; }
    }
    // Sammansatt ord sagt i två delar ("sol sken") – kräv nästan exakt träff
    if (found < 0 && k + 1 < spoken.length){
      const comb = s + spoken[k+1];
      if (comb.length >= 4){
        for (let j = i; j < Math.min(end, i + win + 1); j++){
          const m = wordMatch(comb, tokens[j].norm);
          if (m >= 0.85){ found = j; sim = m; used = 2; break; }
        }
      }
    }
    if (found >= 0){
      for (let q = i; q < found; q++) status[q] = tokens[q].hasDigit ? 1 : 3;
      status[found] = sim >= 0.85 ? 1 : 2;
      i = found + 1; k += used - 1; tail = 0;
    } else tail++;
  }
  return {status, ptr:i, tail};
}

/* ---------- bedömning ---------- */
/* s = {tokens, range:[s,e], status, ptr, helpCount, stuckSet, t0, p0, tLast, pLast, helpMs} */
export function computeStats(s){
  const [from, to] = s.range, st = s.status;
  const reached = Math.min(s.ptr, to);
  const processed = Math.max(0, reached - from);
  let ok = 0, near = 0, skipped = 0, helped = 0;
  const diff = new Map();
  const add = (i, score, kind) => {
    const t = s.tokens[i];
    if (!t || t.hasDigit) return;
    const cur = diff.get(t.norm);
    if (!cur || cur.score < score) diff.set(t.norm, {score, kind});
  };
  for (let i = from; i < reached; i++){
    const h = (s.helpCount[i] || 0) > 0 || st[i] === 4;
    if (st[i] === 3){ skipped++; add(i, 1, 'skip'); }
    else if (h){ helped++; add(i, 3, 'help'); }
    else if (st[i] === 2){ near++; add(i, 2, 'near'); }
    else ok++;
  }
  s.stuckSet.forEach(i => { if (i >= from && i < to) add(i, 3, 'help'); });
  let wpm = null;
  if (s.t0 && s.pLast - s.p0 >= 5){
    const ms = (s.tLast - s.t0) - s.helpMs;
    if (ms > 6000){
      const v = Math.round((s.pLast - s.p0) / (ms / 60000));
      if (v > 0 && v < 400) wpm = v;
    }
  }
  const words = [...diff.entries()]
    .sort((a, b) => b[1].score - a[1].score)
    .map(([w, d]) => ({w, kind:d.kind, score:d.score}));
  return {processed, total: to - from, ok, near, skipped, helped, stuck: s.stuckSet.size, wpm, words};
}

export const PATTERNS = [
  {re:/sj|stj|skj|tj|kj|sch|ch|sk[eiyäö]/, tip:'sje- och tje-ljud (t.ex. sj, tj, ch och sk före e/i/y/ä/ö) – öva några ord med samma ljud i rad.'},
  {re:/[bcdfghjklmnpqrstvwxz]{3,}/, tip:'ord med många konsonanter i rad – läs långsamt och ljuda en bit i taget.'},
  {re:/([bcdfghjklmnprstvwxz])\1/, tip:'ord med dubbla konsonanter (t.ex. tappa, bukett) – dubbelteckning ger kort vokal före.'}
];

export function buildReport(st, profile, name, helpEnabled){
  const p = profile, who = (name || '').trim() || 'Barnet';
  const pct = Math.round(st.ok / st.processed * 100);
  const sent = [];
  sent.push(who + ' läste ' + st.processed + ' av ' + st.total + ' ord' + (st.processed >= st.total ? ' – hela avsnittet är klart!' : '.'));
  let band;
  if (pct >= 92){ band = 'high'; sent.push('Läsningen var tydlig och säker: ungefär ' + pct + ' % av orden blev rätt utan hjälp.'); }
  else if (pct >= 80){ band = 'good'; sent.push('Läsningen gick bra: ungefär ' + pct + ' % av orden blev rätt utan hjälp, och några ord behöver mer träning.'); }
  else if (pct >= 60){ band = 'mid'; sent.push('Texten verkar ha varit lite utmanande: ungefär ' + pct + ' % av orden blev rätt utan hjälp.'); }
  else { band = 'low'; sent.push('Det här stycket var svårt just nu – ungefär ' + pct + ' % av orden blev rätt utan hjälp. Ord som mikrofonen inte uppfattade räknas som missade, så kontrollera också att ljudet är bra.'); }
  if (st.wpm && p){
    let tempo;
    if (st.wpm < p.lo) tempo = 'lugnare än vanligt för åldern. Det är helt okej – i den här fasen är noggrannhet viktigare än fart';
    else if (st.wpm <= p.hi) tempo = 'helt i linje med vad som är vanligt för åldern';
    else tempo = 'snabbt för åldern. Bra flyt, men påminn om att läsa noggrant och stanna vid punkt';
    sent.push('Tempot var ungefär ' + st.wpm + ' ord per minut (vanligt för ' + p.age + ' år: ' + p.lo + '–' + p.hi + '), alltså ' + tempo + '.');
  }
  if (st.stuck === 0) sent.push(who + ' fastnade inte på något ord.');
  else sent.push(who + ' fastnade på ' + st.stuck + ' ord' + (helpEnabled ? ' och fick hjälp med uttalet.' : '.'));
  sent.push({high:'Mycket bra jobbat!', good:'Bra jobbat – fortsätt så!', mid:'Bra kämpat – träning ger färdighet!', low:'Bra att ' + (who === 'Barnet' ? 'barnet' : who) + ' försökte – små steg räknas!'}[band]);

  const tips = [];
  const strong = st.words.filter(w => w.score >= 2).map(w => w.w);
  const sample = strong.length ? strong : st.words.map(w => w.w);
  const list = sample.slice(0, 8);
  if (list.length) tips.push((list.length === 1 ? 'Ordet ' : 'Orden ') + list.map(w => '”' + w + '”').join(', ') + ': läs varje ord högt tre gånger, dela upp det i stavelser och läs sedan hela meningen.');
  if (sample.filter(w => w.length >= 9).length) tips.push('Långa ord (ofta sammansatta): dela i delar, t.ex. ”solsken” = ”sol” + ”sken”, och sätt ihop dem sedan.');
  PATTERNS.forEach(pt => { if (sample.filter(w => pt.re.test(w)).length >= 2 && tips.length < 4) tips.push('Träna på ' + pt.tip); });
  if (st.skipped >= 2 && st.skipped / st.processed > 0.1) tips.push('Flera ord hoppades över eller uppfattades inte. Be barnet läsa ord för ord, hålla enheten nära och gärna peka med fingret under raden.');
  if (pct < 85 || (st.wpm && p && st.wpm < p.lo)) tips.push('Läs samma avsnitt igen i morgon. Upprepad läsning bygger flyt och självförtroende.');
  if (pct < 70) tips.push('Välj en kortare eller enklare text, eller växelläs: barnet läser en mening, du nästa.');
  tips.push(pct >= 92 ? 'Gå vidare till nästa avsnitt, och be barnet berätta med egna ord vad texten handlade om.' : 'Be barnet berätta med egna ord vad texten handlade om – förståelsen är lika viktig som uttalet.');
  return {sentences: sent, tips, pct};
}

export function reportToText(rep){
  return rep.sentences.join(' ') + '\n\nTräna mer på:\n' + rep.tips.map(t => '• ' + t).join('\n') +
    '\n\n(Bedömningen bygger på taligenkänning och är ett stöd – inte en ersättning för lärarens bedömning.)';
}
