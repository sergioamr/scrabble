// Move generation: the engine behind computer players, the "best move you
// missed" coach, and rack hints. Entirely local — no network, no third party.
//
// This is the classic Appel & Jacobson anchor algorithm: find the empty squares
// touching existing tiles, work out which letters can legally sit on each one
// (cross-checks), then grow words left and right through those anchors.
//
// Instead of a trie we walk a RANGE of the sorted word list. Because
// data/words.txt is sorted, every prefix owns one contiguous slice of it, and
// adding a letter is a pair of binary searches to narrow that slice. Prefix
// tests are then O(log n) with no extra memory — no 100MB trie in RSS for a
// family game that may never even switch a bot on.

import { SIZE, VALUES, RACK_SIZE } from './board.js';
import { scoreMove } from './scoring.js';
import { sortedWords, isWord } from './dictionary.js';

const A = 'A'.charCodeAt(0);
const ALPHABET = Array.from({ length: 26 }, (_, i) => String.fromCharCode(A + i));

// ------------------------------------------------------- sorted-list walking ---

// First index in [lo,hi) whose word has char >= `code` at `depth`.
// Words shorter than depth+1 sort before every letter (they're the prefix itself).
function boundAt(words, depth, code, lo, hi) {
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const w = words[mid];
    const c = w.length > depth ? w.charCodeAt(depth) : -1;
    if (c < code) lo = mid + 1; else hi = mid;
  }
  return lo;
}

// Narrow the slice for `prefix` (length `depth`) down to `prefix + letter`.
// Returns null when no word in the lexicon starts that way.
function narrow(words, range, depth, letter) {
  const code = letter.charCodeAt(0);
  const lo = boundAt(words, depth, code, range[0], range[1]);
  if (lo >= range[1]) return null;
  const hi = boundAt(words, depth, code + 1, lo, range[1]);
  return hi > lo ? [lo, hi] : null;
}

// Is the prefix itself a word? Within a slice all words share the prefix, and a
// word of exactly that length sorts first.
const isTerminal = (words, range, depth) => words[range[0]].length === depth;

// ------------------------------------------------------------------ board ---

function buildGrid(board) {
  const g = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
  for (const [k, tile] of Object.entries(board || {})) {
    const [r, c] = k.split(',').map(Number);
    const L = String(tile.letter || '').toUpperCase();
    if (/^[A-Z]$/.test(L)) g[r][c] = L;
  }
  return g;
}

const transpose = (g) => g[0].map((_, c) => g.map((row) => row[c]));
const isEmptyGrid = (g) => g.every((row) => row.every((cell) => cell === null));

// Cross-checks: for each empty square, which letters form a legal word in the
// PERPENDICULAR direction. null means "no perpendicular neighbours, anything
// goes". A Set means only those letters fit; an empty Set means nothing fits.
function crossChecks(grid) {
  const checks = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      if (grid[r][c] !== null) continue;
      let above = '';
      for (let k = r - 1; k >= 0 && grid[k][c] !== null; k--) above = grid[k][c] + above;
      let below = '';
      for (let k = r + 1; k < SIZE && grid[k][c] !== null; k++) below += grid[k][c];
      if (!above && !below) continue; // stays null — unconstrained
      const allowed = new Set();
      for (const L of ALPHABET) if (isWord(above + L + below)) allowed.add(L);
      checks[r][c] = allowed;
    }
  }
  return checks;
}

function anchorGrid(grid) {
  const anchors = Array.from({ length: SIZE }, () => Array(SIZE).fill(false));
  if (isEmptyGrid(grid)) {
    anchors[7][7] = true; // opening move must cross the centre star
    return anchors;
  }
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      if (grid[r][c] !== null) continue;
      const touches = (grid[r - 1]?.[c] ?? null) !== null || (grid[r + 1]?.[c] ?? null) !== null
        || (grid[r][c - 1] ?? null) !== null || (grid[r][c + 1] ?? null) !== null;
      if (touches) anchors[r][c] = true;
    }
  }
  return anchors;
}

// ------------------------------------------------------------------- rack ---

// Letter counts plus a blank count, so generation can work on letters and only
// map back to real tile ids once a move is accepted.
function rackCounts(rack) {
  const counts = new Map();
  let blanks = 0;
  for (const t of rack) {
    if (t.blank) blanks++;
    else counts.set(t.letter, (counts.get(t.letter) || 0) + 1);
  }
  return { counts, blanks };
}

// ------------------------------------------------------------- generation ---

// Every legal move available to `rack` on `board`, scored. Deduped by the exact
// set of squares+letters used, since a one-tile play is reachable from both the
// horizontal and the vertical pass.
export function generateMoves(board, rack, { limit = Infinity } = {}) {
  const words = sortedWords();
  if (!words.length) return [];

  const baseGrid = buildGrid(board);
  const { counts, blanks } = rackCounts(rack);
  const rackSize = rack.length;
  const found = new Map();

  for (const dir of ['H', 'V']) {
    const grid = dir === 'H' ? baseGrid : transpose(baseGrid);
    const checks = crossChecks(grid);
    const anchors = anchorGrid(grid);
    // Map generation coordinates back to real board coordinates.
    const toBoard = dir === 'H' ? (r, c) => [r, c] : (r, c) => [c, r];

    const placed = []; // { r, c, letter, blank }
    const avail = new Map(counts);
    let blanksLeft = blanks;

    const record = (partial, startCol, row) => {
      if (!placed.length) return;
      const newTiles = placed.map((p) => {
        const [br, bc] = toBoard(p.r, p.c);
        return {
          r: br,
          c: bc,
          tile: { letter: p.letter, points: p.blank ? 0 : VALUES[p.letter], blank: p.blank },
        };
      });
      // Key on BOARD coordinates — the vertical pass works on a transposed grid,
      // so keying on generation coordinates would collide a vertical move with
      // the mirrored horizontal one and silently drop it.
      const key = newTiles
        .map((nt) => `${nt.r},${nt.c},${nt.tile.letter},${nt.tile.blank ? 1 : 0}`)
        .sort().join('|');
      if (found.has(key)) return;
      const scored = scoreMove(board, newTiles);
      const [sr, sc] = toBoard(row, startCol);
      found.set(key, {
        word: partial,
        placements: newTiles.map((nt) => ({
          r: nt.r, c: nt.c, letter: nt.tile.letter, blank: nt.tile.blank,
        })),
        words: scored.words,
        score: scored.total,
        bingo: scored.bingo,
        tilesUsed: placed.length,
        at: { r: sr, c: sc },
        dir,
      });
    };

    // Try each letter that can legally sit on an empty square, from the rack or
    // from a blank. A real tile is preferred — a blank there would only score less.
    const tryLetters = (row, col, fn) => {
      const allowed = checks[row][col];
      for (const L of ALPHABET) {
        if (allowed && !allowed.has(L)) continue;
        const have = avail.get(L) || 0;
        if (have > 0) {
          avail.set(L, have - 1);
          placed.push({ r: row, c: col, letter: L, blank: false });
          fn(L);
          placed.pop();
          avail.set(L, have);
        } else if (blanksLeft > 0) {
          blanksLeft--;
          placed.push({ r: row, c: col, letter: L, blank: true });
          fn(L);
          placed.pop();
          blanksLeft++;
        }
      }
    };

    // `anchorCol` is the square that guarantees this move connects to the rest of
    // the board (or, on the opening move, the centre star). A word is only legal
    // if it actually covers that square, so we refuse to record until we have
    // walked past it.
    const extendRight = (partial, range, row, col, startCol, anchorCol) => {
      const onBoard = col < SIZE;
      const square = onBoard ? grid[row][col] : null;
      // A word may only end where the next square is empty or off the board.
      if ((!onBoard || square === null) && col > anchorCol && partial.length >= 2
        && placed.length && isTerminal(words, range, partial.length)) {
        record(partial, startCol, row);
      }
      if (!onBoard) return;

      if (square === null) {
        if (placed.length >= rackSize) return; // out of tiles
        tryLetters(row, col, (L) => {
          const nr = narrow(words, range, partial.length, L);
          if (nr) extendRight(partial + L, nr, row, col + 1, startCol, anchorCol);
        });
      } else {
        const nr = narrow(words, range, partial.length, square);
        if (nr) extendRight(partial + square, nr, row, col + 1, startCol, anchorCol);
      }
    };

    // Build the part of the word left of the anchor, one rack tile at a time.
    const leftPart = (partial, range, limitLeft, row, anchorCol) => {
      extendRight(partial, range, row, anchorCol, anchorCol - partial.length, anchorCol);
      if (limitLeft <= 0 || placed.length >= rackSize) return;
      const col = anchorCol - partial.length - 1;
      if (col < 0) return;
      tryLetters(row, col, (L) => {
        // Note the left part is built right-to-left on the board but the word
        // reads left-to-right, so the new letter goes in front.
        const nr = narrow(words, [0, words.length], 0, L);
        if (!nr) return;
        let r2 = nr;
        for (let i = 0; i < partial.length; i++) {
          r2 = narrow(words, r2, i + 1, partial[i]);
          if (!r2) return;
        }
        leftPart(L + partial, r2, limitLeft - 1, row, anchorCol);
      });
    };

    for (let row = 0; row < SIZE; row++) {
      for (let col = 0; col < SIZE; col++) {
        if (!anchors[row][col]) continue;
        if (col > 0 && grid[row][col - 1] !== null) {
          // The left part is already on the board — walk back and use it as the prefix.
          let s = col - 1;
          while (s > 0 && grid[row][s - 1] !== null) s--;
          let prefix = '';
          for (let k = s; k < col; k++) prefix += grid[row][k];
          let range = [0, words.length];
          let ok = true;
          for (let i = 0; i < prefix.length && ok; i++) {
            range = narrow(words, range, i, prefix[i]);
            if (!range) ok = false;
          }
          if (ok) extendRight(prefix, range, row, col, s, col);
        } else {
          // Count how many empty non-anchor squares we may fill to the left.
          let free = 0;
          for (let k = col - 1; k >= 0 && grid[row][k] === null && !anchors[row][k]; k--) free++;
          leftPart('', [0, words.length], Math.min(free, rackSize - 1), row, col);
        }
      }
    }
  }

  const moves = [...found.values()].sort((a, b) => b.score - a.score || b.tilesUsed - a.tilesUsed);
  return Number.isFinite(limit) ? moves.slice(0, limit) : moves;
}

// ------------------------------------------------------------ difficulty ---

// Levels shape WHICH move gets picked, not how well the engine searches — the
// same generator backs all three, so a beginner bot still plays legal Scrabble,
// just modestly.
export const LEVELS = {
  easy: {
    label: 'Easy',
    blurb: 'Plays short, simple words. Good for kids.',
    pick(moves) {
      // Prefer genuinely modest plays: short words, low scores.
      const modest = moves.filter((m) => m.score <= 14 && m.word.length <= 5);
      const pool = modest.length ? modest : moves.slice(-Math.max(1, Math.ceil(moves.length * 0.25)));
      return pool[Math.floor(Math.random() * pool.length)];
    },
  },
  medium: {
    label: 'Medium',
    blurb: 'Plays a solid, human-ish move. A fair match.',
    pick(moves) {
      // A band below the very best, so it is beatable but never silly.
      const lo = Math.floor(moves.length * 0.10);
      const hi = Math.max(lo + 1, Math.floor(moves.length * 0.35));
      const pool = moves.slice(lo, hi);
      return pool[Math.floor(Math.random() * pool.length)] || moves[0];
    },
  },
  hard: {
    label: 'Hard',
    blurb: 'Plays the highest-scoring move it can find.',
    pick(moves) {
      // Top move, with a nod to the runner-up so it isn't perfectly predictable.
      const pool = moves.slice(0, Math.min(2, moves.length));
      return Math.random() < 0.8 ? moves[0] : pool[pool.length - 1];
    },
  },
};

export const LEVEL_KEYS = Object.keys(LEVELS);

// Choose a move for a bot. Returns null when it has nothing legal to play.
export function chooseMove(board, rack, level = 'medium') {
  const moves = generateMoves(board, rack);
  if (!moves.length) return null;
  const lvl = LEVELS[level] || LEVELS.medium;
  return lvl.pick(moves) || moves[0];
}

// The single best move available — used by the coach and by hints.
export function bestMove(board, rack) {
  const moves = generateMoves(board, rack, { limit: 1 });
  return moves[0] || null;
}

// A hint for a human: the best play, but we also hand back a couple of
// alternatives so the UI can offer a gentler nudge than "here is the answer".
export function hintFor(board, rack) {
  const moves = generateMoves(board, rack, { limit: 5 });
  if (!moves.length) return null;
  return {
    best: moves[0],
    alternatives: moves.slice(1, 4).map((m) => ({ word: m.word, score: m.score })),
    total: moves.length,
  };
}
