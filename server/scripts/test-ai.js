// Correctness + speed harness for the move generator. Plays a whole game
// bot-vs-bot and checks every generated move against the rules independently.
//
//   node scripts/test-ai.js

import { loadLexicon, isWord } from '../src/dictionary.js';
import { generateMoves, chooseMove, bestMove } from '../src/ai.js';
import { SIZE, VALUES, newBag } from '../src/board.js';
import { scoreMove } from '../src/scoring.js';

const size = loadLexicon();
console.log(`lexicon: ${size} words\n`);

let failures = 0;
const check = (cond, msg) => {
  if (!cond) { console.error('  FAIL:', msg); failures++; }
};

const key = (r, c) => `${r},${c}`;
const mkTile = (letter, i) => ({
  id: `t${i}`, letter, points: letter === ' ' ? 0 : VALUES[letter], blank: letter === ' ',
});

// Independently verify a move: right shape, connected, all words real, score matches.
function verify(board, move, isOpening) {
  const cells = move.placements.map((p) => [p.r, p.c]);
  check(cells.length > 0, 'move places no tiles');
  const sameRow = cells.every(([r]) => r === cells[0][0]);
  const sameCol = cells.every(([, c]) => c === cells[0][1]);
  check(sameRow || sameCol, `${move.word}: tiles not in one line`);
  for (const [r, c] of cells) {
    check(r >= 0 && r < SIZE && c >= 0 && c < SIZE, `${move.word}: off board`);
    check(!board[key(r, c)], `${move.word}: square ${r},${c} already occupied`);
  }
  // Connectivity: opening move covers the centre, later moves touch a tile.
  if (isOpening) {
    check(cells.some(([r, c]) => r === 7 && c === 7), `${move.word}: opening move misses the centre star`);
  } else {
    const touches = cells.some(([r, c]) =>
      board[key(r - 1, c)] || board[key(r + 1, c)] || board[key(r, c - 1)] || board[key(r, c + 1)]);
    check(touches, `${move.word}: disconnected from the board`);
  }
  // No gaps along the line.
  if (sameRow) {
    const r = cells[0][0];
    const cs = cells.map(([, c]) => c).sort((a, b) => a - b);
    for (let c = cs[0]; c <= cs[cs.length - 1]; c++) {
      check(board[key(r, c)] || cs.includes(c), `${move.word}: gap at ${r},${c}`);
    }
  } else {
    const c = cells[0][1];
    const rs = cells.map(([r]) => r).sort((a, b) => a - b);
    for (let r = rs[0]; r <= rs[rs.length - 1]; r++) {
      check(board[key(r, c)] || rs.includes(r), `${move.word}: gap at ${r},${c}`);
    }
  }
  // Every word formed must be a real word, and the score must match the engine.
  const newTiles = move.placements.map((p) => ({
    r: p.r, c: p.c, tile: { letter: p.letter, points: p.blank ? 0 : VALUES[p.letter], blank: p.blank },
  }));
  const scored = scoreMove(board, newTiles);
  check(scored.total === move.score, `${move.word}: score ${move.score} != engine ${scored.total}`);
  for (const w of scored.words) check(isWord(w.text), `${move.word}: formed non-word ${w.text}`);
}

// ---------------------------------------------------------------- opening ---

console.log('opening move from a known rack:');
{
  const rack = 'RETINAS'.split('').map(mkTile);
  const t0 = Date.now();
  const moves = generateMoves({}, rack);
  console.log(`  ${moves.length} legal moves in ${Date.now() - t0}ms`);
  console.log(`  best: ${moves[0].word} for ${moves[0].score}${moves[0].bingo ? ' (BINGO)' : ''}`);
  check(moves.length > 0, 'no opening moves found');
  check(moves.some((m) => m.bingo), 'RETINAS should have a 7-tile bingo available');
  for (const m of moves.slice(0, 200)) verify({}, m, true);
}

// ------------------------------------------------------------ blank tiles ---

console.log('\nblank handling:');
{
  const rack = [...'QI'].map(mkTile).concat([mkTile(' ', 9)]);
  const moves = generateMoves({}, rack);
  const withBlank = moves.filter((m) => m.placements.some((p) => p.blank));
  console.log(`  ${moves.length} moves, ${withBlank.length} using the blank`);
  check(withBlank.length > 0, 'blank never used');
  for (const m of withBlank.slice(0, 100)) {
    for (const p of m.placements) if (p.blank) check(VALUES[p.letter] !== undefined, 'blank has no letter');
    verify({}, m, true);
  }
  const blankScored = withBlank.find((m) => m.placements.some((p) => p.blank));
  check(blankScored.score >= 0, 'blank move scores');
}

// ---------------------------------------------------------- full bot game ---

console.log('\nfull bot-vs-bot game:');
{
  const bag = newBag();
  const board = {};
  const racks = [[], []];
  let tileId = 0;
  const draw = (rack) => { while (rack.length < 7 && bag.length) rack.push(mkTile(bag.pop(), tileId++)); };
  racks.forEach(draw);

  const scores = [0, 0];
  let turn = 0, moves = 0, passes = 0, opening = true;
  const times = [];
  const t0 = Date.now();

  while (moves < 60 && passes < 4) {
    const rack = racks[turn];
    const t = Date.now();
    const move = chooseMove(board, rack, ['easy', 'medium', 'hard'][moves % 3]);
    times.push(Date.now() - t);
    if (!move) { passes++; turn = 1 - turn; continue; }
    passes = 0;
    verify(board, move, opening);
    opening = false;
    // Apply it: consume rack tiles, lock tiles onto the board.
    for (const p of move.placements) {
      const i = rack.findIndex((x) => (p.blank ? x.blank : !x.blank && x.letter === p.letter));
      check(i !== -1, `${move.word}: uses a tile not in the rack (${p.letter}${p.blank ? ' blank' : ''})`);
      if (i !== -1) rack.splice(i, 1);
      board[key(p.r, p.c)] = { letter: p.letter, points: p.blank ? 0 : VALUES[p.letter], blank: p.blank };
    }
    scores[turn] += move.score;
    draw(rack);
    moves++;
    turn = 1 - turn;
  }

  const tiles = Object.keys(board).length;
  times.sort((a, b) => a - b);
  console.log(`  ${moves} moves, ${tiles} tiles on the board, scores ${scores[0]}-${scores[1]}`);
  console.log(`  generation: median ${times[times.length >> 1]}ms, worst ${times[times.length - 1]}ms, total ${Date.now() - t0}ms`);
  check(moves > 15, `game stalled after only ${moves} moves`);
  check(times[times.length - 1] < 3000, `slowest move took ${times[times.length - 1]}ms`);
}

// ------------------------------------------------------------ completeness ---

// Independently enumerate every legal placement by brute force and compare.
// This is what catches an under-generating engine — a bot that quietly never
// sees vertical plays still looks fine in a game, it just plays badly.
function bruteForce(board, letters) {
  const out = new Set();
  const perms = (arr) => (arr.length ? arr.flatMap((x, i) =>
    perms([...arr.slice(0, i), ...arr.slice(i + 1)]).map((p) => [x, ...p])) : [[]]);
  const subsets = [];
  for (let m = 1; m < (1 << letters.length); m++) subsets.push(letters.filter((_, i) => m & (1 << i)));
  const opening = Object.keys(board).length === 0;

  for (const sub of subsets) {
    for (const p of perms(sub)) {
      for (const dir of ['H', 'V']) {
        for (let r = 0; r < SIZE; r++) {
          for (let c = 0; c < SIZE; c++) {
            // Lay the rack letters down from (r,c), skipping over occupied squares.
            const cells = [];
            let rr = r, cc = c, used = 0, ok = true;
            while (used < p.length) {
              if (rr >= SIZE || cc >= SIZE) { ok = false; break; }
              if (board[key(rr, cc)]) { // an existing tile the word runs through
                if (cells.length === 0) { ok = false; break; } // must start on an empty square
              } else {
                cells.push({ r: rr, c: cc, letter: p[used] });
                used++;
              }
              if (dir === 'H') cc++; else rr++;
            }
            if (!ok || cells.length !== p.length) continue;
            // Note: a placement may sit directly after an existing tile — the
            // tile simply becomes part of the word (S + CAT = SCAT), so there is
            // no "must not touch the square before the start" rule here.
            if (opening && !cells.some((x) => x.r === 7 && x.c === 7)) continue;
            if (!opening) {
              const touches = cells.some((x) => board[key(x.r - 1, x.c)] || board[key(x.r + 1, x.c)]
                || board[key(x.r, x.c - 1)] || board[key(x.r, x.c + 1)]);
              if (!touches) continue;
            }
            // Legal only if every word it forms is real.
            const newTiles = cells.map((x) => ({
              r: x.r, c: x.c, tile: { letter: x.letter, points: VALUES[x.letter], blank: false },
            }));
            const scored = scoreMove(board, newTiles);
            if (!scored.words.length) continue;
            if (!scored.words.every((w) => isWord(w.text))) continue;
            out.add(cells.map((x) => `${x.r},${x.c},${x.letter},0`).sort().join('|'));
          }
        }
      }
    }
  }
  return out;
}

function completeness(label, board, letters) {
  const rack = letters.map(mkTile);
  const gen = new Set(generateMoves(board, rack)
    .map((m) => m.placements.map((p) => `${p.r},${p.c},${p.letter},${p.blank ? 1 : 0}`).sort().join('|')));
  const brute = bruteForce(board, letters);
  const missing = [...brute].filter((k) => !gen.has(k));
  const extra = [...gen].filter((k) => !brute.has(k));
  console.log(`  ${label}: generator ${gen.size}, brute force ${brute.size}, missing ${missing.length}, bogus ${extra.length}`);
  check(missing.length === 0, `${label}: generator missed ${missing.length} legal moves, e.g. ${missing[0]}`);
  check(extra.length === 0, `${label}: generator produced ${extra.length} illegal moves, e.g. ${extra[0]}`);
}

console.log('\ncompleteness vs brute force:');
{
  completeness('empty board, CAT', {}, [...'CAT']);
  const board = {};
  for (const [i, L] of [...'HOUSE'].entries()) {
    board[key(7, 5 + i)] = { letter: L, points: VALUES[L], blank: false };
  }
  completeness('after HOUSE, rack CAT', board, [...'CAT']);
  completeness('after HOUSE, rack SIR', board, [...'SIR']);
}

// --------------------------------------------------------------- coaching ---

console.log('\ncoach / hint:');
{
  const board = {};
  for (const [i, L] of [...'HOUSE'].entries()) {
    board[key(7, 5 + i)] = { letter: L, points: VALUES[L], blank: false };
  }
  const rack = [...'CATSXYZ'].map(mkTile);
  const best = bestMove(board, rack);
  console.log(`  best reply to HOUSE with CATSXYZ: ${best.word} for ${best.score} at ${best.at.r},${best.at.c} (${best.dir})`);
  check(best, 'no best move found');
  verify(board, best, false);
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECKS FAILED`);
process.exit(failures === 0 ? 0 : 1);
