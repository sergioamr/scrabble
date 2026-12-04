// Client-side score preview so the "Play" button can show the provisional
// points before committing. Mirrors server/src/scoring.js. The server remains
// authoritative — this is only a hint.
import { SIZE, premiumAt } from './board-meta.js';

const inB = (r, c) => r >= 0 && r < SIZE && c >= 0 && c < SIZE;
const k = (r, c) => `${r},${c}`;

function extend(map, r, c, dr, dc) {
  let sr = r, sc = c;
  while (inB(sr - dr, sc - dc) && map[k(sr - dr, sc - dc)]) { sr -= dr; sc -= dc; }
  const cells = [];
  let cr = sr, cc = sc;
  while (inB(cr, cc) && map[k(cr, cc)]) { cells.push({ r: cr, c: cc, t: map[k(cr, cc)] }); cr += dr; cc += dc; }
  return cells;
}

function scoreWord(cells, newSet) {
  let mult = 1, sum = 0;
  for (const cell of cells) {
    let pts = cell.t.points || 0;
    if (newSet.has(k(cell.r, cell.c))) {
      const p = premiumAt(cell.r, cell.c);
      if (p === 'DL') pts *= 2; else if (p === 'TL') pts *= 3;
      else if (p === 'DW' || p === 'STAR') mult *= 2; else if (p === 'TW') mult *= 3;
    }
    sum += pts;
  }
  return sum * mult;
}

// committed: cell -> tile, pending: cell -> tile{letter,points,blank}
export function previewScore(committed, pending) {
  const map = { ...committed };
  const newSet = new Set();
  const newTiles = [];
  for (const [cell, t] of Object.entries(pending)) {
    map[cell] = t; newSet.add(cell);
    const [r, c] = cell.split(',').map(Number);
    newTiles.push({ r, c });
  }
  if (!newTiles.length) return 0;
  const seen = new Map();
  const add = (cells) => {
    if (cells.length < 2) return;
    if (!cells.some((c) => newSet.has(k(c.r, c.c)))) return;
    seen.set(cells.map((c) => k(c.r, c.c)).join('|'), cells);
  };
  for (const nt of newTiles) { add(extend(map, nt.r, nt.c, 0, 1)); add(extend(map, nt.r, nt.c, 1, 0)); }
  let total = 0;
  for (const cells of seen.values()) total += scoreWord(cells, newSet);
  if (newTiles.length === 7) total += 50;
  return total;
}
