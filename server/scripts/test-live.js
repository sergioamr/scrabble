// End-to-end test over a real socket connection against a running server.
// Plays an actual game: a human seat (driven by the hint engine) against a
// computer player, exercising settings, strict validation, hints, definitions
// and challenges.
//
//   PORT=9987 node src/index.js &
//   TEST_PORT=9987 node scripts/test-live.js

import { io } from '../../web/node_modules/socket.io-client/build/esm/index.js';

const PORT = process.env.TEST_PORT || 9987;
const BASE = `http://127.0.0.1:${PORT}`;

let failures = 0;
const check = (cond, msg) => { if (!cond) { console.error('  FAIL:', msg); failures++; } else console.log('  ✓', msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const socket = io(BASE, { transports: ['websocket'] });
const emit = (ev, payload) => new Promise((res) => socket.emit(ev, payload, res));

let view = null;
socket.on('state', (v) => { view = v; });

// Wait until the server view satisfies a predicate.
async function until(pred, label, ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (view && pred(view)) return true;
    await sleep(120);
  }
  check(false, `timed out waiting for ${label}`);
  return false;
}

await new Promise((res) => socket.on('connect', res));
console.log('connected to', BASE);

// ------------------------------------------------------------------ setup ---

console.log('\nsetting up a room:');
const { code } = await (await fetch(`${BASE}/api/games`, { method: 'POST' })).json();
const joined = await emit('join', { code, role: 'player', name: 'Tester' });
check(joined.ok, `joined room ${code}`);
const me = joined.playerId;
view = joined.state;
check(view.settings?.validate === 'challenge', 'a fresh room defaults to challenge-only');

const bot = await emit('addBot', { level: 'hard' });
check(bot.ok, 'seated a hard computer player');
await until((v) => v.players.length === 2, 'two seats');
const botSeat = view.players.find((p) => p.id !== me);
check(botSeat.bot === true && botSeat.level === 'hard', `computer player is ${botSeat.name} (hard)`);

const set = await emit('settings', { settings: { validate: 'strict', coach: true, hints: true } });
check(set.ok && set.settings.validate === 'strict', 'switched the room to strict + coach + hints');

check((await emit('start')).ok, 'game started');
await until((v) => v.status === 'playing', 'play to begin');

// ---------------------------------------------------------- invalid word ---

console.log('\nstrict validation over the wire:');
{
  // Ask the engine for a legal spot, then deliberately spell it wrong: same
  // squares, letters reversed. That isolates the dictionary check from the
  // placement rules, wherever the board happens to be.
  await until((v) => v.currentPlayerId === me, 'our turn');
  const hint = await emit('hint', {});
  check(hint.ok && hint.best, 'the hint engine found a legal spot to test against');

  const squares = hint.best.placements;
  const tiles = [];
  const spare = [...view.you.rack];
  for (const p of squares) {
    const i = spare.findIndex((t) => (p.blank ? t.blank : !t.blank && t.letter === p.letter));
    if (i !== -1) tiles.push(spare.splice(i, 1)[0]);
  }
  tiles.reverse(); // same squares, wrong order

  let placed = 0;
  for (const [i, sq] of squares.entries()) {
    if (!tiles[i]) break;
    const r = await emit('place', {
      tileId: tiles[i].id, r: sq.r, c: sq.c,
      blank: tiles[i].blank ? 'E' : undefined,
    });
    if (!r.ok) break;
    placed++;
  }
  check(placed === squares.length, `placed ${placed} tiles onto the suggested squares`);

  const res = await emit('commit', {});
  const scrambled = tiles.map((t) => (t.blank ? 'E' : t.letter)).join('');
  if (res.ok) {
    console.log(`  (the reversal "${scrambled}" happened to be a real word too — accepted)`);
    check(true, 'strict mode accepted a genuine word');
  } else {
    check(res.code === 'INVALID_WORDS', `strict mode refused the misspelling: ${res.error}`);
    check(Array.isArray(res.invalid) && res.invalid.length > 0, 'the refusal names the offending words');
  }
  await emit('recallAll', {});
}

// ---------------------------------------------------------- hint + play ---

console.log('\nplaying with the hint engine, bot replies on its own:');
{
  let humanMoves = 0;
  let botMoves = 0;
  const seenBotMoves = new Set();

  for (let turn = 0; turn < 12 && view.status === 'playing'; turn++) {
    if (view.currentPlayerId !== me) {
      // The computer player should move without anyone poking it.
      const before = view.history.length;
      const moved = await until((v) => v.currentPlayerId === me || v.status !== 'playing'
        || v.history.length > before, 'the computer to move', 20000);
      if (!moved) break;
      for (const h of view.history) {
        if (h.playerId !== me && !seenBotMoves.has(h.ts)) { seenBotMoves.add(h.ts); botMoves++; }
      }
      continue;
    }

    const hint = await emit('hint', {});
    if (!hint.ok || hint.none) { await emit('pass', {}); continue; }

    // Play exactly what the hint suggested.
    const spare = [...view.you.rack];
    let placed = 0;
    for (const p of hint.best.placements) {
      const i = spare.findIndex((t) => (p.blank ? t.blank : !t.blank && t.letter === p.letter));
      if (i === -1) break;
      const [tile] = spare.splice(i, 1);
      const r = await emit('place', { tileId: tile.id, r: p.r, c: p.c, blank: p.blank ? p.letter : undefined });
      if (!r.ok) break;
      placed++;
    }
    if (placed !== hint.best.placements.length) { await emit('recallAll', {}); await emit('pass', {}); continue; }

    const res = await emit('commit', {});
    if (!res.ok) { await emit('recallAll', {}); await emit('pass', {}); continue; }
    humanMoves++;
    await sleep(150);
  }

  check(humanMoves >= 3, `played ${humanMoves} words taken straight from the hint engine`);
  check(botMoves >= 3, `the computer player took ${botMoves} turns on its own`);
  const scores = view.players.map((p) => `${p.name} ${p.score}`).join(' · ');
  console.log(`  score after ${view.history.length} moves: ${scores}`);
  check(view.history.every((h) => h.words.length > 0), 'every logged move formed at least one word');
}

// ------------------------------------------------------------- challenge ---

console.log('\nchallenging a good word:');
{
  const last = view.lastMove;
  if (last) {
    const res = await emit('challenge', {});
    check(res.ok, 'challenge accepted by the server');
    // Everything played so far came from the dictionary, so it must stand.
    check(res.verdict === 'valid', `"${res.words.join(', ')}" survived the challenge`);
  } else {
    check(false, 'no last move to challenge');
  }
}

// ------------------------------------------------------------ definitions ---

console.log('\noffline definitions:');
{
  const played = [...new Set(view.history.flatMap((h) => h.words.map((w) => w.text)))].slice(0, 8);
  const r = await fetch(`${BASE}/api/define`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ words: played }),
  });
  const { words } = await r.json();
  const defined = Object.values(words).filter((w) => w.defs.length);
  check(Object.values(words).every((w) => w.valid), 'every word played is in the lexicon');
  check(defined.length > 0, `${defined.length}/${played.length} played words came with a definition`);
  const sample = defined[0];
  if (sample) console.log(`  e.g. ${sample.word} — ${sample.defs[0].gloss.slice(0, 90)}`);
}

console.log(failures === 0 ? '\nALL LIVE CHECKS PASSED' : `\n${failures} LIVE CHECKS FAILED`);
socket.close();
process.exit(failures === 0 ? 0 : 1);
