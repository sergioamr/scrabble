// Offline dictionary. Everything here is served from local files + Mongo — the
// game never calls a third party mid-play.
//
//   validity    data/words.txt loaded into a Set at boot (~168k words, instant)
//   house words data/house-words.txt, re-read on demand so a family can accept
//               their own words without a rebuild or a restart
//   definitions data/definitions.ndjson imported into Mongo once, then queried
//               on demand with a small in-process cache
//
// Built by scripts/build-dictionary.js from ENABLE (public domain) + WordNet
// (Princeton licence) + Webster's 1913 (public domain).

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { definitionsCollection } from './store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(__dirname, '../data');
const WORDS_FILE = path.join(DATA, 'words.txt');
const HOUSE_FILE = path.join(DATA, 'house-words.txt');
const DEFS_FILE = path.join(DATA, 'definitions.ndjson');

let lexicon = new Set();   // the built-in lexicon
let house = new Set();     // words this household has chosen to accept
let sorted = [];           // same strings, sorted — the move generator walks this
let ready = false;
const MAX_HOUSE_WORDS = Number(process.env.MAX_HOUSE_WORDS) || 500;

// The move generator narrows ranges over this array, so it must stay sorted and
// must include any house words. The strings are shared with the Set, not copied.
function rebuildSorted() {
  sorted = house.size ? [...lexicon, ...house].sort() : sorted;
}

export function loadHouseWords() {
  house = new Set();
  try {
    for (const line of fs.readFileSync(HOUSE_FILE, 'utf8').split('\n')) {
      const w = line.trim().toUpperCase();
      if (w && !w.startsWith('#') && /^[A-Z]{2,15}$/.test(w)) house.add(w);
    }
  } catch { /* no house list yet — fine */ }
  rebuildSorted();
  return house.size;
}

// The lexicon as one sorted array (see ai.js for why).
export function sortedWords() {
  return sorted;
}

// Append a word the household has decided to allow. Takes effect immediately.
export function addHouseWord(word) {
  const w = String(word || '').trim().toUpperCase();
  if (!/^[A-Z]{2,15}$/.test(w)) throw new Error('That does not look like a word.');
  if (isWord(w)) return { added: false, word: w };
  // Anyone can reach this: keep the list (and the re-sort below) bounded
  if (house.size >= MAX_HOUSE_WORDS) throw new Error('The house word list is full.');
  if (!fs.existsSync(HOUSE_FILE)) {
    fs.writeFileSync(HOUSE_FILE, '# Words this household accepts, beyond the built-in lexicon.\n# One per line. Added from the game when a challenge is overruled.\n');
  }
  fs.appendFileSync(HOUSE_FILE, w + '\n');
  house.add(w);
  rebuildSorted();
  return { added: true, word: w };
}

export function loadLexicon() {
  if (ready) return lexicon.size;
  // words.txt is written sorted by the build script, so the array needs no
  // re-sorting and the Set reuses the very same string objects.
  sorted = fs.readFileSync(WORDS_FILE, 'utf8').split('\n').filter(Boolean);
  lexicon = new Set(sorted);
  ready = true;
  loadHouseWords();
  return lexicon.size;
}

export const lexiconSize = () => lexicon.size;
export const isReady = () => ready;

export function isWord(word) {
  const w = String(word || '').toUpperCase();
  return lexicon.has(w) || house.has(w);
}

export const isHouseWord = (word) => house.has(String(word || '').toUpperCase());

// Split a move's words into the ones that pass and the ones that don't.
export function checkWords(words) {
  const invalid = [];
  const valid = [];
  for (const w of words) {
    const text = String(w?.text ?? w).toUpperCase();
    (isWord(text) ? valid : invalid).push(text);
  }
  return { valid, invalid, ok: invalid.length === 0 };
}

// --------------------------------------------------------------- lookups ---

const cache = new Map(); // WORD -> record | null   (bounded, see remember())
const CACHE_MAX = 5000;

function remember(word, rec) {
  if (cache.size >= CACHE_MAX) cache.clear();
  cache.set(word, rec);
  return rec;
}

// Returns { word, valid, house, defs:[{pos,gloss,example}], base, form, source }
export async function lookup(word) {
  const w = String(word || '').trim().toUpperCase();
  if (!/^[A-Z]{1,15}$/.test(w)) return { word: w, valid: false, defs: [] };
  const valid = isWord(w);
  const base = { word: w, valid, house: isHouseWord(w), defs: [] };

  if (cache.has(w)) return { ...base, ...cache.get(w) };

  const col = definitionsCollection();
  if (!col) return base;
  let doc = null;
  try {
    doc = await col.findOne({ _id: w });
  } catch { return base; }

  const rec = doc
    ? {
        defs: (doc.d || []).map((d) => ({ pos: d.p || null, gloss: d.g, example: d.x || null })),
        base: doc.b || null,
        form: doc.f || null,
        source: doc.s || null,
      }
    : { defs: [] };
  remember(w, rec);
  return { ...base, ...rec };
}

export async function lookupMany(words) {
  const out = {};
  await Promise.all([...new Set(words.map((w) => String(w).toUpperCase()))]
    .map(async (w) => { out[w] = await lookup(w); }));
  return out;
}

// ------------------------------------------------------- one-off Mongo import ---

// Stream definitions.ndjson into Mongo the first time the server sees an empty
// collection. ~134k documents, a few seconds, then never again.
export async function ensureDefinitionsImported() {
  const col = definitionsCollection();
  if (!col) { console.warn('[dict] no mongo — definitions disabled, validity still works'); return 0; }
  const existing = await col.estimatedDocumentCount();
  if (existing > 1000) return existing;
  if (!fs.existsSync(DEFS_FILE)) {
    console.warn('[dict] definitions.ndjson missing — run scripts/build-dictionary.js');
    return 0;
  }

  console.log('[dict] importing definitions into mongo (first run only)…');
  const rl = readline.createInterface({ input: fs.createReadStream(DEFS_FILE), crlfDelay: Infinity });
  let batch = [];
  let n = 0;
  const flush = async () => {
    if (!batch.length) return;
    await col.bulkWrite(batch, { ordered: false });
    n += batch.length;
    batch = [];
  };
  for await (const line of rl) {
    if (!line) continue;
    let rec;
    try { rec = JSON.parse(line); } catch { continue; }
    batch.push({
      replaceOne: {
        filter: { _id: rec.w },
        replacement: { _id: rec.w, d: rec.d, s: rec.s, ...(rec.b ? { b: rec.b } : {}), ...(rec.f ? { f: rec.f } : {}) },
        upsert: true,
      },
    });
    if (batch.length >= 2000) await flush();
  }
  await flush();
  console.log(`[dict] imported ${n} definitions`);
  return n;
}

export async function initDictionary() {
  const size = loadLexicon();
  console.log(`[dict] lexicon ready: ${size} words + ${house.size} house words`);
  await ensureDefinitionsImported();
  return size;
}
