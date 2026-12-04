// Auto-scoring for a committed move. No dictionary check — we trust the players
// to form real words (classic "house rules" board). We only compute points.
//
// A tile placed on the board looks like:
//   { id, letter, points, blank }
// where `letter` is the effective letter (a blank carries its chosen letter but
// points === 0). `committed` is a map "r,c" -> tile of already-locked tiles.
// `newTiles` is [{ r, c, tile }] for tiles placed this turn.

import { SIZE, RACK_SIZE, BINGO_BONUS, premiumAt } from './board.js';

const inBounds = (r, c) => r >= 0 && r < SIZE && c >= 0 && c < SIZE;
const key = (r, c) => `${r},${c}`;

function extendWord(map, r, c, dr, dc) {
  // Walk back to the first tile of the contiguous run, then forward collecting it.
  let sr = r, sc = c;
  while (inBounds(sr - dr, sc - dc) && map[key(sr - dr, sc - dc)]) { sr -= dr; sc -= dc; }
  const cells = [];
  let cr = sr, cc = sc;
  while (inBounds(cr, cc) && map[key(cr, cc)]) {
    cells.push({ r: cr, c: cc, tile: map[key(cr, cc)] });
    cr += dr; cc += dc;
  }
  return cells;
}

function scoreWord(cells, newSet) {
  let multiplier = 1;
  let sum = 0;
  for (const cell of cells) {
    let pts = cell.tile.points || 0;
    if (newSet.has(key(cell.r, cell.c))) {
      const prem = premiumAt(cell.r, cell.c);
      if (prem === 'DL') pts *= 2;
      else if (prem === 'TL') pts *= 3;
      else if (prem === 'DW') multiplier *= 2;
      else if (prem === 'TW') multiplier *= 3;
    }
    sum += pts;
  }
  return sum * multiplier;
}

const wordText = (cells) => cells.map((c) => (c.tile.letter || '?').toUpperCase()).join('');

// Returns { total, words: [{ text, points }], bingo }.
export function scoreMove(committed, newTiles) {
  const map = { ...committed };
  const newSet = new Set();
  for (const nt of newTiles) {
    map[key(nt.r, nt.c)] = nt.tile;
    newSet.add(key(nt.r, nt.c));
  }

  const found = new Map(); // dedupe identical cell-runs
  const consider = (cells) => {
    if (cells.length < 2) return;
    // A scored word must contain at least one newly placed tile.
    if (!cells.some((c) => newSet.has(key(c.r, c.c)))) return;
    const id = cells.map((c) => key(c.r, c.c)).join('|');
    if (!found.has(id)) found.set(id, cells);
  };

  for (const nt of newTiles) {
    consider(extendWord(map, nt.r, nt.c, 0, 1)); // horizontal through this tile
    consider(extendWord(map, nt.r, nt.c, 1, 0)); // vertical through this tile
  }

  const words = [];
  let total = 0;
  for (const cells of found.values()) {
    const points = scoreWord(cells, newSet);
    total += points;
    words.push({ text: wordText(cells), points });
  }

  const bingo = newTiles.length === RACK_SIZE;
  if (bingo) total += BINGO_BONUS;

  return { total, words, bingo };
}
