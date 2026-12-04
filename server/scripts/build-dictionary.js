// One-off build step: turn the raw ENABLE word list + Princeton WordNet files
// into the two assets the game loads at runtime.
//
//   data/words.txt          uppercase, one word per line, sorted  (validity)
//   data/definitions.ndjson {"w":WORD,"d":[{p,g}],"b":BASE,"f":FORM}  (lookups)
//
// Run once (needs the raw sources); the game itself never touches the network.
//
//   node scripts/build-dictionary.js --enable <enable1.txt> --wordnet <dict/>
//
// ENABLE is public domain; WordNet 3.1 is Princeton's permissive licence.

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../data');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const ENABLE = arg('enable');
const WORDNET = arg('wordnet');
if (!ENABLE || !WORDNET) {
  console.error('usage: build-dictionary.js --enable <enable1.txt> --wordnet <wordnet dict dir>');
  process.exit(1);
}

const POS_NAME = { n: 'noun', v: 'verb', a: 'adj', r: 'adv' };
const POS_ORDER = ['n', 'v', 'a', 'r'];
const MAX_SENSES_PER_POS = 2;
const MAX_SENSES = 4;

// ---------------------------------------------------------------- WordNet ---

// data.<pos> line:  offset lex_filenum ss_type w_cnt (word lex_id)* ... | gloss
// We only need offset -> gloss, keyed per file since offsets repeat across pos.
function readGlosses(file) {
  const glosses = new Map();
  const text = fs.readFileSync(file, 'utf8');
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('  ')) continue; // licence header
    const bar = line.indexOf(' | ');
    if (bar === -1) continue;
    const offset = line.slice(0, line.indexOf(' '));
    glosses.set(offset, line.slice(bar + 3).trim());
  }
  return glosses;
}

// index.<pos> line: lemma pos synset_cnt p_cnt [ptr]* sense_cnt tagsense_cnt offset+
// Offsets come ordered by estimated frequency, so the first is the common sense.
function readIndex(file) {
  const out = [];
  const text = fs.readFileSync(file, 'utf8');
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('  ')) continue;
    const f = line.split(/\s+/);
    const lemma = f[0];
    if (lemma.includes('_') || lemma.includes('-') || lemma.includes('.')) continue; // phrases aren't playable
    const pos = f[1];
    const ptrCnt = Number(f[3]);
    const offsets = f.slice(4 + ptrCnt + 2).filter((x) => /^\d{8}$/.test(x));
    out.push({ lemma: lemma.toUpperCase(), pos, offsets });
  }
  return out;
}

// A gloss is "definition; \"an example\"; \"another\"" — keep the definition and
// the first example separately so the UI can show them differently.
function splitGloss(raw) {
  const parts = raw.split(/;\s*(?=")/);
  const def = parts[0].trim().replace(/^\(.*?\)\s*/, '');
  const ex = parts.slice(1).map((s) => s.trim().replace(/^"|"$/g, '')).filter(Boolean);
  return { def, ex };
}

console.log('[dict] reading wordnet…');
const defs = new Map(); // WORD -> [{ p, g, x }]
for (const pos of POS_ORDER) {
  const dataFile = path.join(WORDNET, `data.${pos === 'a' ? 'adj' : pos === 'r' ? 'adv' : POS_NAME[pos]}`);
  const idxFile = path.join(WORDNET, `index.${pos === 'a' ? 'adj' : pos === 'r' ? 'adv' : POS_NAME[pos]}`);
  const glosses = readGlosses(dataFile);
  for (const { lemma, offsets } of readIndex(idxFile)) {
    const list = defs.get(lemma) || [];
    for (const off of offsets.slice(0, MAX_SENSES_PER_POS)) {
      const raw = glosses.get(off);
      if (!raw) continue;
      const { def, ex } = splitGloss(raw);
      if (!def) continue;
      list.push({ p: POS_NAME[pos], g: def, x: ex[0] || undefined });
    }
    if (list.length) defs.set(lemma, list);
  }
}
console.log(`[dict] wordnet lemmas with definitions: ${defs.size}`);

// Irregular inflections shipped with WordNet: "aardwolves aardwolf".
const exceptions = new Map(); // FORM -> BASE
for (const f of ['noun.exc', 'verb.exc', 'adj.exc', 'adv.exc']) {
  const p = path.join(WORDNET, f);
  if (!fs.existsSync(p)) continue;
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    const [form, base] = line.trim().split(/\s+/);
    if (form && base && !exceptions.has(form.toUpperCase())) {
      exceptions.set(form.toUpperCase(), base.toUpperCase());
    }
  }
}
console.log(`[dict] irregular forms: ${exceptions.size}`);

// ----------------------------------------------------------------- Webster ---

// Webster's 1913 (public domain) fills the gap for the archaic and obscure
// entries that make up so much of a Scrabble lexicon. Format: WORD -> one long
// string, often "(n.) First sense. (v. t.) Second sense."
const WEBSTER = arg('webster');
const webster = new Map(); // WORD -> [{ p, g }]
if (WEBSTER && fs.existsSync(WEBSTER)) {
  console.log('[dict] reading webster…');
  const POS_MAP = {
    n: 'noun', v: 'verb', a: 'adj', adv: 'adv', p: 'verb',
  };
  const raw = JSON.parse(fs.readFileSync(WEBSTER, 'utf8'));
  for (const [word, text] of Object.entries(raw)) {
    const W = word.toUpperCase();
    if (!/^[A-Z]{2,15}$/.test(W) || !text) continue;
    // Split into senses on the leading part-of-speech markers.
    const senses = [];
    const re = /\(([^)]{1,12}?)\.\)\s*/g;
    let m, last = null, lastIdx = 0;
    while ((m = re.exec(text))) {
      if (last !== null) senses.push({ tag: last, body: text.slice(lastIdx, m.index) });
      last = m[1]; lastIdx = re.lastIndex;
    }
    if (last !== null) senses.push({ tag: last, body: text.slice(lastIdx) });
    if (!senses.length) senses.push({ tag: null, body: text });

    const defs = [];
    for (const s of senses.slice(0, MAX_SENSES)) {
      // Keep the first sentence or numbered sense; Webster runs very long.
      let g = s.body.trim().replace(/^\d+\.\s*/, '').split(/(?<=[.;])\s+(?=[A-Z0-9])/)[0].trim();
      if (g.length > 300) g = g.slice(0, 297).trimEnd() + '…';
      if (g.length < 3) continue;
      const key = (s.tag || '').toLowerCase().replace(/[^a-z]/g, '');
      defs.push({ p: POS_MAP[key] || POS_MAP[key[0]] || undefined, g });
    }
    if (defs.length) webster.set(W, defs);
  }
  console.log(`[dict] webster entries: ${webster.size}`);
}

// A word's own definition, preferring WordNet's modern phrasing.
function ownDefs(word) {
  const wn = defs.get(word);
  if (wn) return { d: wn.slice(0, MAX_SENSES), s: 'wordnet' };
  const wb = webster.get(word);
  if (wb) return { d: wb.slice(0, MAX_SENSES), s: 'webster' };
  return null;
}

// -------------------------------------------------------------- morphology ---

// Regular English inflections, so ZYZZYVAS can borrow ZYZZYVA's definition.
// Rules are uppercase because the lexicon is. Each yields candidate bases plus
// the label we show the player ("plural of ZYZZYVA").
const RULES = [
  [/IES$/, ['Y', 'IE'], 'plural of'],
  [/([SXZ]|CH|SH)ES$/, ['$1'], 'plural of'],
  [/VES$/, ['F', 'FE'], 'plural of'],
  [/S$/, [''], 'plural of'],
  [/IED$/, ['Y'], 'past tense of'],
  [/ED$/, ['', 'E'], 'past tense of'],
  [/ING$/, ['', 'E'], 'present participle of'],
  [/IER$/, ['Y'], 'comparative of'],
  [/ER$/, ['', 'E'], 'comparative of'],
  [/IEST$/, ['Y'], 'superlative of'],
  [/EST$/, ['', 'E'], 'superlative of'],
  [/ILY$/, ['Y'], 'adverb from'],
  [/LY$/, [''], 'adverb from'],
  [/INESS$/, ['Y'], 'noun from'],
  [/NESS$/, [''], 'noun from'],
];

const DOUBLED = /([BCDFGKLMNPRSTVZ])\1$/;

function candidates(word) {
  const out = [];
  const seen = new Set([word]);
  const push = (base, form) => {
    if (base.length >= 2 && !seen.has(base)) { seen.add(base); out.push({ base, form }); }
  };
  for (const [re, repls, form] of RULES) {
    const m = word.match(re);
    if (!m) continue;
    for (const r of repls) push(word.replace(re, r.replace('$1', m[1] || '')), form);
    // Doubled final consonant: HOPPED -> HOP, RUNNING -> RUN.
    const stem = word.replace(re, '');
    if (DOUBLED.test(stem)) push(stem.slice(0, -1), form);
  }
  return out;
}

// Walk up to two inflection layers (HOPPERS -> HOPPER -> HOP) and return the
// first base we actually have a definition for.
function derive(word) {
  for (const c of candidates(word)) {
    const d = ownDefs(c.base);
    if (d) return { ...c, ...d };
  }
  for (const c of candidates(word)) {
    for (const c2 of candidates(c.base)) {
      const d = ownDefs(c2.base);
      if (d) return { base: c2.base, form: c.form, ...d };
    }
  }
  return null;
}

// ---------------------------------------------------------------- assemble ---

console.log('[dict] reading enable…');
const readList = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '')
  .split('\n').map((w) => w.trim().toUpperCase())
  .filter((w) => !w.startsWith('#') && /^[A-Z]{2,15}$/.test(w));

// Words longer than 15 letters can never be played on a 15x15 board, and a
// one-letter "word" is never scored, so both are dropped from the lexicon.
const wordSet = new Set(readList(ENABLE));
const enableCount = wordSet.size;
const supplement = readList(path.join(OUT_DIR, 'supplement.txt'));
const added = supplement.filter((w) => !wordSet.has(w));
for (const w of added) wordSet.add(w);
const words = [...wordSet].sort();
console.log(`[dict] playable words: ${words.length} (enable ${enableCount} + supplement ${added.length})`);

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, 'words.txt'), words.join('\n') + '\n');

let direct = 0, irregular = 0, derived = 0, missing = 0;
const out = fs.createWriteStream(path.join(OUT_DIR, 'definitions.ndjson'));

for (const w of words) {
  const own = ownDefs(w);
  if (own) {
    direct++;
    out.write(JSON.stringify({ w, d: own.d, s: own.s }) + '\n');
    continue;
  }
  // Irregular form WordNet hands us the base for (AARDWOLVES -> AARDWOLF).
  const exc = exceptions.get(w);
  const excDefs = exc && ownDefs(exc);
  if (excDefs) {
    irregular++;
    out.write(JSON.stringify({ w, d: excDefs.d, s: excDefs.s, b: exc, f: 'inflected form of' }) + '\n');
    continue;
  }
  // Regular inflection: borrow the base's definition, labelled.
  const hit = derive(w);
  if (hit) {
    derived++;
    out.write(JSON.stringify({ w, d: hit.d, s: hit.s, b: hit.base, f: hit.form }) + '\n');
    continue;
  }
  missing++;
}

out.end();
await new Promise((res) => out.on('close', res));

const covered = direct + irregular + derived;
console.log(`[dict] definitions written: ${covered} (${(covered / words.length * 100).toFixed(1)}% of the lexicon)`);
console.log(`[dict]   direct ${direct} | irregular ${irregular} | derived ${derived} | none ${missing}`);
console.log(`[dict] wrote ${OUT_DIR}/words.txt and ${OUT_DIR}/definitions.ndjson`);
