// End-to-end engine test for the dictionary + computer-player features.
// Drives game.js directly — no sockets, no browser.
//
//   node scripts/test-game.js

import fs from 'node:fs';
import { loadLexicon, addHouseWord, isWord } from '../src/dictionary.js';
import * as engine from '../src/game.js';
import { chooseMove } from '../src/ai.js';
import { VALUES } from '../src/board.js';

loadLexicon();

let failures = 0;
const check = (cond, msg) => { if (!cond) { console.error('  FAIL:', msg); failures++; } };
const throws = (fn, match, msg) => {
  try { fn(); check(false, `${msg} (expected a refusal, got none)`); } catch (err) {
    check(String(err.message).includes(match), `${msg} (got "${err.message}", wanted "${match}")`);
  }
};

let tileSeq = 0;
const mkTile = (letter) => ({
  id: `x${tileSeq++}`, letter, points: letter === ' ' ? 0 : VALUES[letter], blank: letter === ' ',
});

// A started game with fixed racks, so tests are deterministic.
function setup({ settings = {}, racks = {} } = {}) {
  const state = engine.createGame('9999');
  const a = engine.addPlayer(state, 'Sergio');
  const b = engine.addPlayer(state, 'Laura');
  engine.updateSettings(state, settings);
  engine.startGame(state);
  state.turnOrder = [a, b];
  state.turnIndex = 0;
  for (const [who, letters] of Object.entries({ a: racks.a, b: racks.b })) {
    if (!letters) continue;
    state.racks[who === 'a' ? a : b] = [...letters].map(mkTile);
  }
  return { state, a, b };
}

// Place a word for the player whose turn it is and commit it.
function play(state, pid, word, r, c, dir = 'H', opts = {}) {
  const rack = state.racks[pid];
  [...word].forEach((L, i) => {
    const tile = rack.find((t) => !t.blank && t.letter === L) || rack.find((t) => t.blank);
    if (!tile) throw new Error(`no tile for ${L}`);
    engine.placeTile(state, pid, tile.id, dir === 'H' ? r : r + i, dir === 'H' ? c + i : c,
      tile.blank ? L : undefined);
  });
  return engine.commitTurn(state, pid, opts);
}

// ------------------------------------------------------------- defaults ---

console.log('room settings:');
{
  const state = engine.createGame('1111');
  check(state.settings.validate === 'challenge', 'default should be challenge-only');
  check(state.settings.coach === false && state.settings.hints === false, 'coach and hints default off');
  engine.updateSettings(state, { validate: 'strict', coach: true });
  check(state.settings.validate === 'strict' && state.settings.coach === true, 'settings update');
  engine.updateSettings(state, { validate: 'nonsense' });
  check(state.settings.validate === 'strict', 'a bogus value is ignored');
  console.log('  defaults and updates behave');
}

// ---------------------------------------------------------- placement ---

console.log('\nplacement rules:');
{
  const { state, a } = setup({ racks: { a: 'CATSDOG' } });
  throws(() => play(state, a, 'CAT', 0, 0), 'centre star', 'opening word away from the centre');
  engine.recallAll(state, a);

  // A gap in the word.
  const rack = state.racks[a];
  engine.placeTile(state, a, rack.find((t) => t.letter === 'C').id, 7, 7);
  engine.placeTile(state, a, rack.find((t) => t.letter === 'T').id, 7, 9);
  throws(() => engine.commitTurn(state, a), 'gap', 'word with a hole in it');
  engine.recallAll(state, a);

  play(state, a, 'CAT', 7, 7);
  check(state.board['7,7'] && state.board['7,9'], 'CAT landed on the board');
  console.log('  centre star, gaps and connection enforced');

  const { state: s2, a: a2 } = setup({ racks: { a: 'DOGXYZQ' } });
  play(s2, a2, 'DOG', 7, 7);
  s2.turnIndex = 0; // hand the turn back for the next check
  throws(() => play(s2, a2, 'XY', 0, 0), 'connect', 'disconnected second word');
}

// ------------------------------------------------------- validate modes ---

console.log('\ndictionary modes:');
{
  // strict: refused outright
  const { state, a } = setup({ settings: { validate: 'strict' }, racks: { a: 'ZXQJKVW' } });
  throws(() => play(state, a, 'ZXQ', 7, 7), 'not in the dictionary', 'strict mode rejects a non-word');
  engine.recallAll(state, a);

  // warn: refused once, allowed when confirmed
  const { state: s2, a: a2 } = setup({ settings: { validate: 'warn' }, racks: { a: 'ZXQJKVW' } });
  throws(() => play(s2, a2, 'ZXQ', 7, 7), 'not in the dictionary', 'warn mode asks first');
  engine.recallAll(s2, a2);
  const entry = play(s2, a2, 'ZXQ', 7, 7, 'H', { confirm: true });
  check(entry.flagged?.includes('ZXQ'), 'a confirmed bogus word is flagged for everyone');

  // challenge (the house default): played silently, nothing recorded
  const { state: s3, a: a3 } = setup({ settings: { validate: 'challenge' }, racks: { a: 'ZXQJKVW' } });
  const e3 = play(s3, a3, 'ZXQ', 7, 7);
  check(e3.flagged === null, 'challenge mode records no verdict until asked');
  check(s3.board['7,7'], 'challenge mode lets the word stand');
  console.log('  strict / warn / challenge all behave');
}

// ------------------------------------------------------------ challenge ---

console.log('\nchallenging:');
{
  const { state, a, b } = setup({ settings: { validate: 'challenge' }, racks: { a: 'ZXQJKVW', b: 'AEIOULN' } });
  play(state, a, 'ZXQ', 7, 7);
  const before = state.players.find((p) => p.id === a).score;
  const verdict = engine.challengeLastMove(state, b);
  check(verdict.verdict === 'invalid', 'ZXQ should fail a challenge');
  check(!state.board['7,7'], 'the tiles come back off the board');
  check(state.players.find((p) => p.id === a).score === before - verdict.undone.points, 'points refunded');
  check(engine.currentPlayerId(state) === b, 'the challenged player forfeits the turn');
  console.log(`  bogus word: ${verdict.invalid.join(', ')} rejected, tiles lifted, turn forfeited`);

  // A good word survives, and with the official penalty the challenger sits out.
  const { state: s2, a: a2, b: b2 } = setup({
    settings: { validate: 'challenge', challengePenalty: true }, racks: { a: 'CATSDOG', b: 'AEIOULN' },
  });
  play(s2, a2, 'CATS', 7, 7);
  const good = engine.challengeLastMove(s2, b2);
  check(good.verdict === 'valid', 'CATS should survive a challenge');
  check(s2.board['7,7'], 'the word stays on the board');
  check(good.penalised === 'Laura', 'a failed challenge is penalised when the room asked for it');
  check(engine.currentPlayerId(s2) === b2, 'it is still the challenger to move');
  engine.passTurn(s2, b2);
  check(engine.currentPlayerId(s2) === a2, 'the penalty skips the challenger next time round');
  console.log('  good word: stands, challenger loses a turn under official rules');
}

// ---------------------------------------------------------------- coach ---

console.log('\ncoach and hints:');
{
  const { state, a } = setup({ settings: { coach: true }, racks: { a: 'QUARTZY' } });
  const entry = play(state, a, 'AT', 7, 7);
  check(entry.coach, 'coach should spot a better move than AT');
  check(entry.coach.score > entry.points, 'the suggestion outscores what was played');
  console.log(`  played AT for ${entry.points}; coach suggests ${entry.coach.word} for ${entry.coach.score}`);

  const { state: s2, a: a2 } = setup({ settings: { hints: false }, racks: { a: 'QUARTZY' } });
  throws(() => engine.getHint(s2, a2), 'switched off', 'hints refused when disabled');
  engine.updateSettings(s2, { hints: true });
  const hint = engine.getHint(s2, a2);
  check(hint.best?.word, 'a hint offers a word');
  console.log(`  hint: ${hint.best.word} for ${hint.best.score} (${hint.total} moves available)`);
}

// ----------------------------------------------------------------- bots ---

console.log('\ncomputer players:');
{
  const state = engine.createGame('2222');
  const human = engine.addPlayer(state, 'Sergio');
  const bot = engine.addBot(state, { level: 'hard' });
  check(state.players.find((p) => p.id === bot).bot === true, 'bot is flagged');
  check(state.players.find((p) => p.id === bot).name, 'bot got a name');
  throws(() => engine.addBot(state, { level: 'medium' }) && engine.addBot(state, {})
    && engine.addBot(state, {}) && engine.addBot(state, {}), 'full', 'no more than four seats');

  const state2 = engine.createGame('3333');
  engine.addPlayer(state2, 'Sergio');
  const b2 = engine.addBot(state2, { level: 'easy' });
  engine.removePlayer(state2, b2);
  check(state2.players.length === 1, 'bot removed from the lobby');
  engine.addBot(state2, { level: 'easy' });
  engine.startGame(state2);
  throws(() => engine.removePlayer(state2, state2.players[1].id), 'before the game starts',
    'cannot remove a seat mid-game');
  console.log('  seating, naming and removal behave');
}

// A whole game played by two bots through the real engine.
console.log('\nfull game, two bots, via the engine:');
{
  const state = engine.createGame('4444');
  const p1 = engine.addBot(state, { level: 'medium', name: 'Uno' });
  const p2 = engine.addBot(state, { level: 'hard', name: 'Dos' });
  engine.updateSettings(state, { validate: 'strict' }); // every bot word must be real
  engine.startGame(state);

  let turns = 0;
  while (state.status === 'playing' && turns < 120) {
    const pid = engine.currentPlayerId(state);
    const player = state.players.find((p) => p.id === pid);
    const rack = [...state.racks[pid]];
    const move = chooseMove(state.board, rack, player.level);
    if (move) {
      const spare = [...rack];
      for (const p of move.placements) {
        const i = spare.findIndex((t) => (p.blank ? t.blank : !t.blank && t.letter === p.letter));
        const [tile] = spare.splice(i, 1);
        engine.placeTile(state, pid, tile.id, p.r, p.c, p.blank ? p.letter : undefined);
      }
      engine.commitTurn(state, pid, { confirm: false }); // strict mode must accept every bot word
    } else if (state.bag.length >= 7) {
      engine.exchangeTiles(state, pid, state.racks[pid].map((t) => t.id));
    } else {
      engine.passTurn(state, pid);
    }
    turns++;
  }

  const [x, y] = state.players;
  console.log(`  ${turns} turns, ${Object.keys(state.board).length} tiles down, ` +
    `${x.name} ${x.score} - ${y.name} ${y.score}, ended: ${state.endReason}`);
  check(state.status === 'ended', `game should finish (status ${state.status} after ${turns} turns)`);
  check(state.history.length > 10, 'a real game of moves happened');
  // Every word on the record must be a real word — strict mode was on.
  for (const m of state.history) {
    for (const w of m.words) check(isWord(w.text), `bot played a non-word: ${w.text}`);
  }
}

// ---------------------------------------------------------- house words ---

console.log('\nhouse words:');
{
  const made = `ZZXQ${Math.floor(Math.random() * 900 + 100)}`.replace(/\d/g, (d) => 'ABCDEFGHIJ'[Number(d)]);
  check(!isWord(made), `${made} should start out invalid`);
  addHouseWord(made);
  check(isWord(made), `${made} is accepted once added to the house list`);
  console.log(`  ${made} added to the house list and now plays`);

  // Don't leave test words in the household's real list.
  const file = new URL('../data/house-words.txt', import.meta.url);
  const kept = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() !== made);
  fs.writeFileSync(file, kept.join('\n'));
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECKS FAILED`);
process.exit(failures === 0 ? 0 : 1);
