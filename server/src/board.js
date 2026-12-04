// Classic English Scrabble board geometry, tile values and bag distribution.
// The 1950s/standard set: 15x15 grid, 100 tiles (incl. 2 blanks).

export const SIZE = 15;

// Letter point values. Blank is represented by ' ' and is worth 0.
export const VALUES = {
  A: 1, B: 3, C: 3, D: 2, E: 1, F: 4, G: 2, H: 4, I: 1, J: 8, K: 5, L: 1,
  M: 3, N: 1, O: 1, P: 3, Q: 10, R: 1, S: 1, T: 1, U: 1, V: 4, W: 4, X: 8,
  Y: 4, Z: 10, ' ': 0,
};

// How many of each tile are in the bag (sums to 100).
export const DISTRIBUTION = {
  A: 9, B: 2, C: 2, D: 4, E: 12, F: 2, G: 3, H: 2, I: 9, J: 1, K: 1, L: 4,
  M: 2, N: 6, O: 8, P: 2, Q: 1, R: 6, S: 4, T: 6, U: 4, V: 2, W: 2, X: 1,
  Y: 2, Z: 1, ' ': 2,
};

export const RACK_SIZE = 7;
export const BINGO_BONUS = 50; // using all 7 tiles in one turn

// Premium squares. Keyed "row,col" (0-indexed). Center (7,7) is a double word.
const TW = [[0,0],[0,7],[0,14],[7,0],[7,14],[14,0],[14,7],[14,14]];
const DW = [[1,1],[2,2],[3,3],[4,4],[7,7],[10,10],[11,11],[12,12],[13,13],
            [1,13],[2,12],[3,11],[4,10],[10,4],[11,3],[12,2],[13,1]];
const TL = [[1,5],[1,9],[5,1],[5,5],[5,9],[5,13],[9,1],[9,5],[9,9],[9,13],
            [13,5],[13,9]];
const DL = [[0,3],[0,11],[2,6],[2,8],[3,0],[3,7],[3,14],[6,2],[6,6],[6,8],
            [6,12],[7,3],[7,11],[8,2],[8,6],[8,8],[8,12],[11,0],[11,7],[11,14],
            [12,6],[12,8],[14,3],[14,11]];

function buildPremiums() {
  const map = {};
  const set = (cells, type) => cells.forEach(([r, c]) => { map[`${r},${c}`] = type; });
  set(TW, 'TW');
  set(DW, 'DW');
  set(TL, 'TL');
  set(DL, 'DL');
  return map;
}

// "r,c" -> 'TW' | 'DW' | 'TL' | 'DL'
export const PREMIUMS = buildPremiums();

export const CENTER = '7,7';

export function premiumAt(r, c) {
  return PREMIUMS[`${r},${c}`] || null;
}

// Build a fresh, shuffled bag of tile letters. Pass a seeded shuffler for tests.
export function newBag(shuffle) {
  const bag = [];
  for (const [letter, count] of Object.entries(DISTRIBUTION)) {
    for (let i = 0; i < count; i++) bag.push(letter);
  }
  return shuffle ? shuffle(bag) : fisherYates(bag);
}

export function fisherYates(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
