import { reactive } from 'vue';
import { io } from 'socket.io-client';

// Reactive singleton holding connection + the latest server game view.
export const store = reactive({
  connected: false,
  role: null,        // 'board' (tablet) | 'player' (phone)
  code: null,
  playerId: null,
  name: '',
  view: null,        // server's viewFor() payload
  error: '',
});

const socket = io({ autoConnect: true, transports: ['websocket', 'polling'] });

socket.on('connect', () => { store.connected = true; if (store.code && store.role) rejoin(); });
socket.on('disconnect', () => { store.connected = false; });
socket.on('state', (view) => { store.view = view; });

function rejoin() {
  socket.emit('join', { code: store.code, role: store.role, name: store.name, playerId: store.playerId },
    (res) => { if (res?.ok) { store.playerId = res.playerId; store.view = res.state; } });
}

function emit(event, payload) {
  return new Promise((resolve) => {
    socket.emit(event, payload, (res) => {
      // Structured refusals (an invalid word the player may still choose to
      // play) are handled by the caller with a proper dialog — no toast.
      if (res && res.ok === false && !res.code) {
        store.error = res.error; setTimeout(() => (store.error = ''), 2600);
      }
      resolve(res);
    });
  });
}

// REST: create a brand-new room.
export async function createGame() {
  const r = await fetch('/api/games', { method: 'POST' });
  const { code } = await r.json();
  return code;
}

// Make a fresh room and immediately take a seat in it (a phone can host —
// no tablet/board required).
export async function createAndJoin({ role, name }) {
  const code = await createGame();
  await join({ code, role, name });
  return code;
}

// Share the room so others can hop in. Uses the native share sheet on phones,
// falls back to copying an invite link. Returns 'shared' | 'copied' | 'cancelled'.
export async function shareRoom(code) {
  const url = `${location.origin}/?room=${encodeURIComponent(code)}`;
  const text = `Join my Scrabble game — room ${code}`;
  try {
    if (navigator.share) { await navigator.share({ title: 'Scrabble', text, url }); return 'shared'; }
    await navigator.clipboard.writeText(`${text}\n${url}`);
    return 'copied';
  } catch { return 'cancelled'; }
}

export async function roomExists(code) {
  const r = await fetch('/api/games/' + encodeURIComponent(code));
  return (await r.json()).exists;
}

// List the seats in a room so a returning player can resume on another device.
export async function fetchSeats(code) {
  try {
    const r = await fetch('/api/games/' + encodeURIComponent(code) + '/seats');
    return await r.json();
  } catch { return { exists: false, seats: [] }; }
}

// playerId: pass a seat id to RESUME it; omit to let the server seat you fresh
// (falls back to this device's stored id for same-device reconnects).
export async function join({ code, role, name, playerId }) {
  const pid = playerId ?? store.playerId;
  return new Promise((resolve) => {
    socket.emit('join', { code, role, name, playerId: pid }, (res) => {
      if (res?.ok) {
        store.code = code; store.role = role; store.name = name || '';
        store.playerId = res.playerId; store.view = res.state;
        persist();
      } else if (res) {
        store.error = res.error; setTimeout(() => (store.error = ''), 2600);
      }
      resolve(res);
    });
  });
}

export function leave() {
  store.code = store.view = store.playerId = null; store.role = null;
  localStorage.removeItem('scrabble.session');
}

function persist() {
  localStorage.setItem('scrabble.session', JSON.stringify({
    code: store.code, role: store.role, name: store.name, playerId: store.playerId,
  }));
}

export function restore() {
  try {
    const s = JSON.parse(localStorage.getItem('scrabble.session') || 'null');
    if (s?.code) { Object.assign(store, s); if (store.connected) rejoin(); }
  } catch { /* ignore */ }
}

// ---- dictionary (served by our own box; no third party is ever called) ----

let configCache = null;
export async function fetchConfig() {
  if (configCache) return configCache;
  try {
    const r = await fetch('/api/config');
    configCache = await r.json();
  } catch { configCache = { levels: [], defaults: {}, lexicon: 0 }; }
  return configCache;
}

const defCache = new Map(); // WORD -> lookup result, so re-opening a card is instant

export async function defineWord(word) {
  const w = String(word || '').toUpperCase();
  if (defCache.has(w)) return defCache.get(w);
  try {
    const r = await fetch('/api/define/' + encodeURIComponent(w));
    const rec = await r.json();
    defCache.set(w, rec);
    return rec;
  } catch { return { word: w, valid: false, defs: [] }; }
}

export async function defineWords(words) {
  const want = [...new Set(words.map((w) => String(w).toUpperCase()))];
  const missing = want.filter((w) => !defCache.has(w));
  if (missing.length) {
    try {
      const r = await fetch('/api/define', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ words: missing }),
      });
      const { words: got } = await r.json();
      for (const [w, rec] of Object.entries(got || {})) defCache.set(w, rec);
    } catch { /* offline-ish; cards just show nothing */ }
  }
  return want.map((w) => defCache.get(w) || { word: w, valid: false, defs: [] });
}

// Teach the house dictionary a word the family has agreed to accept.
export async function acceptHouseWord(word) {
  try {
    const r = await fetch('/api/house-words', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ word }),
    });
    const out = await r.json();
    defCache.delete(String(word).toUpperCase());
    return out;
  } catch { return { added: false }; }
}

// Game actions
export const actions = {
  start: () => emit('start'),
  place: (tileId, r, c, blank) => emit('place', { tileId, r, c, blank }),
  recall: (r, c) => emit('recall', { r, c }),
  recallAll: () => emit('recallAll'),
  reorder: (orderIds) => emit('reorder', { orderIds }),
  shuffle: () => emit('shuffle'),
  // `confirm` plays a word the dictionary flagged, in warn mode.
  commit: (confirm = false) => emit('commit', { confirm }),
  pass: () => emit('pass'),
  exchange: (tileIds) => emit('exchange', { tileIds }),
  end: () => emit('end'),
  undo: () => emit('undo'),
  addBot: (level, name) => emit('addBot', { level, name }),
  removePlayer: (playerId) => emit('removePlayer', { playerId }),
  settings: (settings) => emit('settings', { settings }),
  challenge: () => emit('challenge'),
  hint: () => emit('hint'),
};
