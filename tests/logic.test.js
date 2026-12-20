import test from 'node:test';
import assert from 'node:assert/strict';
import {
  norm, wordMatch, tokenize, makeChunks, syllables, align,
  profileFor, computeStats, buildReport
} from '../src/logic.js';

const TEXT = 'Kalle har en röd boll. Han kastar bollen till Maja.\n\nMaja fångar den och springer hem. På kvällen äter de pannkakor med sylt och grädde.';
const spoken = s => s.split(' ').map(norm).filter(Boolean);

function setup(text = TEXT){
  const tokens = tokenize(text);
  return {tokens, end: tokens.length, base: new Array(tokens.length).fill(0)};
}

test('norm tar bort skiljetecken och gemenar', () => {
  assert.equal(norm('Hej,'), 'hej');
  assert.equal(norm('“Åsa!”'), 'åsa');
});

test('wordMatch: korta ord kräver exakt träff, längre tillåter litet fel', () => {
  assert.equal(wordMatch('och', 'ock'), 0);
  assert.equal(wordMatch('boll', 'boll'), 1);
  assert.ok(wordMatch('pannkakor', 'pannkaker') > 0.7);
  assert.equal(wordMatch('hund', 'katt'), 0);
});

test('tokenize hittar stycken och tappar inte ord', () => {
  const t = tokenize(TEXT);
  assert.equal(t.length, 25);
  assert.equal(t.filter(x => x.para).length, 1);
  assert.equal(t[0].norm, 'kalle');
});

test('tokenize fäster fristående skiljetecken vid föregående ord', () => {
  const t = tokenize('Hej – du glada');
  assert.equal(t.length, 3);
  assert.match(t[0].raw, /–/);
});

test('makeChunks delar vid meningsslut och lämnar ingen pytteliten svans', () => {
  const t = tokenize(TEXT);
  const c = makeChunks(t, 12);
  assert.ok(c.length >= 2);
  assert.equal(c[0][0], 0);
  assert.equal(c[c.length - 1][1], t.length);
  c.forEach(([s, e]) => assert.ok(/[.!?]/.test(t[e - 1].raw) || e === t.length));
});

test('syllables delar svenska ord rimligt', () => {
  assert.deepEqual(syllables('bananer'), ['ba', 'na', 'ner']);
  assert.deepEqual(syllables('solsken'), ['sol', 'sken']);
  assert.deepEqual(syllables('hund'), ['hund']);
  assert.deepEqual(syllables('mamma'), ['mam', 'ma']);
});

test('align: perfekt läsning ger rätt på alla ord', () => {
  const {tokens, end, base} = setup();
  const r = align(tokens, end, 0, spoken('kalle har en röd boll han kastar bollen till maja'), base);
  assert.equal(r.ptr, 10);
  assert.deepEqual(r.status.slice(0, 10), new Array(10).fill(1));
});

test('align: överhoppat ord markeras som missat och nästan rätt som nära', () => {
  const {tokens, end, base} = setup();
  const r = align(tokens, end, 0, spoken('kalle har röd bol han'), base);
  assert.equal(r.status[2], 3);   // "en" hoppades över
  assert.equal(r.status[4], 2);   // "bol" ≈ "boll"
  assert.equal(r.ptr, 6);
});

test('align: prat som inte finns i texten ignoreras och påverkar inte "öh kalle"', () => {
  const {tokens, end, base} = setup();
  const r = align(tokens, end, 0, spoken('öh kalle hej har en röd boll'), base);
  assert.equal(r.ptr, 5);
  assert.equal(r.status[0], 1);   // exakt träff, inte "nästan" via ihopslagning
});

test('align: sammansatta ord sagda i två delar godkänns', () => {
  const {tokens, end, base} = setup('Vi ser solsken idag.');
  const r = align(tokens, end, 0, spoken('vi ser sol sken idag'), base);
  assert.equal(r.ptr, 4);
  assert.equal(r.status[2], 1);
});

test('align: stakning ger "tail" tills rätt ord kommer', () => {
  const {tokens, end, base} = setup();
  let r = align(tokens, end, 0, spoken('kalle har en r r'), base);
  assert.equal(r.ptr, 3);
  assert.equal(r.tail, 2);
  r = align(tokens, end, 0, spoken('kalle har en r r röd'), base);
  assert.equal(r.ptr, 4);
  assert.equal(r.tail, 0);
});

test('align: fortsätter från sessionsbasen utan att räkna om gamla ord', () => {
  const {tokens, end, base} = setup();
  const a = align(tokens, end, 0, spoken('kalle har en'), base);
  const b = align(tokens, end, a.ptr, spoken('röd boll'), a.status);
  assert.equal(b.ptr, 5);
  assert.deepEqual(b.status.slice(0, 5), [1, 1, 1, 1, 1]);
});

test('profileFor ger rimliga värden och klamrar åldrar', () => {
  assert.equal(profileFor(8).grade, 'Årskurs 2');
  assert.equal(profileFor(4).lo, 5);
  assert.equal(profileFor(18).hi, 200);
  assert.equal(profileFor(null), null);
});

test('computeStats + buildReport ger en sammanhängande bedömning', () => {
  const {tokens, end, base} = setup();
  const r = align(tokens, end, 0, spoken('kalle har en röd boll han kastar bollen till maja maja fångar den och springer hem på kvällen äter de pannkakor med sylt och grädde'), base);
  const stats = computeStats({
    tokens, range: [0, end], status: r.status, ptr: r.ptr,
    helpCount: {9: 1}, stuckSet: new Set([9]),
    t0: 1000, p0: 3, tLast: 61000, pLast: r.ptr, helpMs: 0
  });
  assert.equal(stats.processed, 25);
  assert.equal(stats.total, 25);
  assert.equal(stats.stuck, 1);
  assert.ok(stats.wpm > 0);
  const rep = buildReport(stats, profileFor(8), 'Maja', true);
  assert.match(rep.sentences.join(' '), /Maja läste 25 av 25 ord/);
  assert.ok(rep.tips.length >= 2);
});
