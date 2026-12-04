// Pure-ish game engine. Functions mutate a plain game-state object and return
// either a result or throw an Error with a user-facing message. No IO here —
// persistence and broadcasting live in index.js / store.js.

import { nanoid } from 'nanoid';
import { SIZE, RACK_SIZE, VALUES, CENTER, newBag, fisherYates } from './board.js';
import { scoreMove } from './scoring.js';
import { checkWords, isWord } from './dictionary.js';
import { bestMove, hintFor, LEVEL_KEYS } from './ai.js';

const key = (r, c) => `${r},${c}`;

// How much the dictionary interferes, decided per room. Defaults match the way
// this house actually plays: nothing is blocked, the dictionary only speaks up
// when somebody challenges a word.
export const DEFAULT_SETTINGS = {
  validate: 'challenge',   // off | challenge | warn | strict
  coach: false,            // reveal the best move you missed, after your turn
  hints: false,            // let a player ask for a word they could play
  defs: true,              // show definitions of words as they are played
  challengePenalty: false, // official rule: a failed challenge costs your turn
};

const VALIDATE_MODES = ['off', 'challenge', 'warn', 'strict'];

// Apply only the recognised fields of `input` on top of `base`. Anything
// unrecognised leaves the current value alone — a typo in one field must never
// quietly reset the others.
export function normaliseSettings(input = {}, base = DEFAULT_SETTINGS) {
  const s = { ...DEFAULT_SETTINGS, ...base };
  if (VALIDATE_MODES.includes(input.validate)) s.validate = input.validate;
  for (const k of ['coach', 'hints', 'defs', 'challengePenalty']) {
    if (typeof input[k] === 'boolean') s[k] = input[k];
  }
  return s;
}

const BOT_NAMES = ['Alfil', 'Bartleby', 'Cortina', 'Domino', 'Escarabajo', 'Fermín'];

export function createGame(code) {
  return {
    code,
    status: 'lobby', // lobby | playing | ended
    createdAt: Date.now(),
    settings: { ...DEFAULT_SETTINGS },
    players: [],          // { id, name, score, connected, bot?, level? }
    turnOrder: [],
    turnIndex: 0,
    bag: newBag(),
    racks: {},            // playerId -> [tile]
    board: {},            // "r,c" -> tile
    pending: {},          // playerId -> { "r,c": tile }
    history: [],          // { playerId, name, words, points, bingo, ts }
    lastMove: null,
    firstDraw: null,      // { draws:[{playerId,name,letter,points,blank}], winnerId, winnerName }
    consecutivePasses: 0, // resets on any scoring play; a full round ends the game
    endReason: null,      // 'played_out' | 'all_passed' | 'manual'
  };
}

function makeTile(letter) {
  const blank = letter === ' ';
  return { id: nanoid(8), letter, points: blank ? 0 : VALUES[letter], blank };
}

function drawTiles(state, n) {
  const out = [];
  for (let i = 0; i < n && state.bag.length; i++) out.push(makeTile(state.bag.pop()));
  return out;
}

function refill(state, playerId) {
  const rack = state.racks[playerId] || (state.racks[playerId] = []);
  const need = RACK_SIZE - rack.length;
  const drawn = need > 0 ? drawTiles(state, need) : [];
  rack.push(...drawn);
  return drawn; // returned so a move can be reversed (tiles back to the bag)
}

export function currentPlayerId(state) {
  return state.turnOrder[state.turnIndex] || null;
}

function assertTurn(state, playerId) {
  if (state.status !== 'playing') throw new Error('Game has not started.');
  if (currentPlayerId(state) !== playerId) throw new Error('It is not your turn.');
}

export function addPlayer(state, name) {
  if (state.status !== 'lobby') throw new Error('Game already started.');
  if (state.players.length >= 4) throw new Error('This game is full (4 players).');
  const id = nanoid(10);
  state.players.push({ id, name: name.trim().slice(0, 20) || 'Player', score: 0, connected: true });
  state.racks[id] = [];
  state.pending[id] = {};
  return id;
}

// Seat a computer player. Bots are ordinary players to the rest of the engine —
// they hold a rack, take turns and can be taken back like anyone else; only the
// driver in index.js treats them differently.
export function addBot(state, { name, level } = {}) {
  if (state.status !== 'lobby') throw new Error('You can only add a computer player before the game starts.');
  if (state.players.length >= 4) throw new Error('This game is full (4 players).');
  const lvl = LEVEL_KEYS.includes(level) ? level : 'medium';
  const taken = new Set(state.players.map((p) => p.name));
  const auto = BOT_NAMES.find((n) => !taken.has(n)) || `Computer ${state.players.length + 1}`;
  const id = nanoid(10);
  state.players.push({
    id,
    name: (String(name || '').trim().slice(0, 20)) || auto,
    score: 0,
    connected: true,
    bot: true,
    level: lvl,
  });
  state.racks[id] = [];
  state.pending[id] = {};
  return id;
}

// Remove a seat from the lobby (used for bots; also lets a host clear a seat
// somebody took by mistake).
export function removePlayer(state, playerId) {
  if (state.status !== 'lobby') throw new Error('You can only remove a player before the game starts.');
  const i = state.players.findIndex((p) => p.id === playerId);
  if (i === -1) throw new Error('No such player.');
  const [gone] = state.players.splice(i, 1);
  delete state.racks[playerId];
  delete state.pending[playerId];
  return { removed: gone.name };
}

export function updateSettings(state, patch) {
  // Mid-game changes are allowed: a family argument about a word is exactly when
  // you want to switch the dictionary on.
  state.settings = normaliseSettings(patch, state.settings);
  return { settings: state.settings };
}

export function startGame(state) {
  if (state.status !== 'lobby') throw new Error('Game already started.');
  if (state.players.length < 2) throw new Error('You need at least two players to start.');

  // Draw for the first turn (official rule): every player pulls one tile and
  // the tile CLOSEST TO "A" leads — a blank beats any letter. The drawn tiles
  // go back into the bag, which is then reshuffled before racks are dealt.
  const draws = state.players.map((p) => {
    const t = drawTiles(state, 1)[0];
    return { playerId: p.id, name: p.name, letter: t.blank ? ' ' : t.letter, points: t.points, blank: t.blank };
  });
  for (const d of draws) state.bag.push(d.blank ? ' ' : d.letter);
  state.bag = fisherYates(state.bag);

  // Rank: blank first, then A, B, C…  Lowest rank wins; ties → coin-flip.
  const rank = (d) => (d.blank ? -1 : d.letter.charCodeAt(0));
  const best = Math.min(...draws.map(rank));
  const tied = draws.filter((d) => rank(d) === best);
  const winner = tied[Math.floor(Math.random() * tied.length)];
  const startIdx = state.players.findIndex((p) => p.id === winner.playerId);

  state.status = 'playing';
  const order = state.players.map((p) => p.id);
  // Rotate so the draw winner leads, keeping seating order behind them.
  state.turnOrder = [...order.slice(startIdx), ...order.slice(0, startIdx)];
  state.turnIndex = 0;
  state.firstDraw = { draws, winnerId: winner.playerId, winnerName: winner.name };
  for (const p of state.players) refill(state, p.id);
}

function occupied(state, playerId, r, c) {
  return Boolean(state.board[key(r, c)]) || Boolean(state.pending[playerId]?.[key(r, c)]);
}

// Move a tile from the player's rack onto an empty board cell (as pending).
// blankLetter: when the tile is a blank, the letter the player assigns it.
function assertAligned(state, playerId, r, c) {
  // All tiles placed this turn must share a single row or single column.
  const cells = Object.keys(state.pending[playerId] || {}).map((key) => key.split(',').map(Number));
  cells.push([r, c]);
  const sameRow = cells.every(([rr]) => rr === cells[0][0]);
  const sameCol = cells.every(([, cc]) => cc === cells[0][1]);
  if (!sameRow && !sameCol) throw new Error('Your tiles must line up in one row or column.');
}

export function placeTile(state, playerId, tileId, r, c, blankLetter) {
  assertTurn(state, playerId);
  if (r < 0 || r >= SIZE || c < 0 || c >= SIZE) throw new Error('Off the board.');
  if (occupied(state, playerId, r, c)) throw new Error('That square is taken.');
  assertAligned(state, playerId, r, c);
  const rack = state.racks[playerId] || [];
  const idx = rack.findIndex((t) => t.id === tileId);
  if (idx === -1) throw new Error('Tile not in your rack.');
  const tile = rack.splice(idx, 1)[0];
  if (tile.blank) {
    const L = String(blankLetter || '').toUpperCase();
    tile.letter = /^[A-Z]$/.test(L) ? L : ' ';
  }
  state.pending[playerId][key(r, c)] = tile;
}

// Pull a pending tile back to the rack.
export function recallTile(state, playerId, r, c) {
  const pend = state.pending[playerId] || {};
  const tile = pend[key(r, c)];
  if (!tile) throw new Error('No pending tile there.');
  if (tile.blank) tile.letter = ' ';
  delete pend[key(r, c)];
  state.racks[playerId].push(tile);
}

export function recallAll(state, playerId) {
  const pend = state.pending[playerId] || {};
  for (const k of Object.keys(pend)) {
    const [r, c] = k.split(',').map(Number);
    recallTile(state, playerId, r, c);
  }
}

// Reorder the rack to match an array of tile ids (drag-to-rearrange).
export function reorderRack(state, playerId, orderIds) {
  const rack = state.racks[playerId] || [];
  const byId = new Map(rack.map((t) => [t.id, t]));
  const next = [];
  for (const id of orderIds) if (byId.has(id)) { next.push(byId.get(id)); byId.delete(id); }
  for (const t of byId.values()) next.push(t); // keep any not mentioned
  state.racks[playerId] = next;
}

export function shuffleRack(state, playerId) {
  const rack = state.racks[playerId] || [];
  for (let i = rack.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rack[i], rack[j]] = [rack[j], rack[i]];
  }
}

function advanceTurn(state) {
  if (!state.turnOrder.length) return;
  state.turnIndex = (state.turnIndex + 1) % state.turnOrder.length;
  // A player who lost a challenge sits the next turn out (official rule, only
  // active when the room turns challengePenalty on).
  const skip = state.skip || {};
  let guard = state.turnOrder.length;
  while (guard-- > 0 && skip[currentPlayerId(state)] > 0) {
    skip[currentPlayerId(state)] -= 1;
    if (skip[currentPlayerId(state)] <= 0) delete skip[currentPlayerId(state)];
    state.turnIndex = (state.turnIndex + 1) % state.turnOrder.length;
  }
}

// Structural legality of a placement — one line, no gaps, connected to what is
// already on the board (or crossing the centre star on the opening move). This
// is not a dictionary rule, it is what makes the scoring meaningful, so it
// applies whatever the room's validate setting is.
function assertPlacement(state, newTiles) {
  const rows = new Set(newTiles.map((t) => t.r));
  const cols = new Set(newTiles.map((t) => t.c));
  if (rows.size > 1 && cols.size > 1) throw new Error('Your tiles must line up in one row or column.');

  const horizontal = rows.size === 1;
  const line = horizontal ? [...rows][0] : [...cols][0];
  const idx = newTiles.map((t) => (horizontal ? t.c : t.r)).sort((a, b) => a - b);
  const placedAt = new Set(idx);
  const occupied = (i) => placedAt.has(i)
    || Boolean(state.board[horizontal ? key(line, i) : key(i, line)]);
  for (let i = idx[0]; i <= idx[idx.length - 1]; i++) {
    if (!occupied(i)) throw new Error('Your word has a gap in it.');
  }

  const boardEmpty = Object.keys(state.board).length === 0;
  if (boardEmpty) {
    const centre = newTiles.some((t) => key(t.r, t.c) === CENTER);
    if (!centre) throw new Error('The first word must cover the centre star.');
    if (newTiles.length < 2) throw new Error('The first word needs at least two tiles.');
    return;
  }
  const touches = newTiles.some((t) => state.board[key(t.r - 1, t.c)] || state.board[key(t.r + 1, t.c)]
    || state.board[key(t.r, t.c - 1)] || state.board[key(t.r, t.c + 1)]);
  if (!touches) throw new Error('Your word must connect to a word already on the board.');
}

// Raise a structured error the client can turn into a "play it anyway?" prompt.
function invalidWordsError(invalid, mode) {
  const list = invalid.join(', ');
  const err = new Error(invalid.length === 1
    ? `${list} is not in the dictionary.`
    : `These are not in the dictionary: ${list}.`);
  err.code = 'INVALID_WORDS';
  err.invalid = invalid;
  err.mode = mode;
  return err;
}

// Official end-of-game scoring: every player loses the value of the tiles still
// on their rack; if someone went out (empty rack) they also GAIN the sum of all
// opponents' leftover tiles. Recorded in finalAdjust so undo can reverse it.
function finalizeScores(state) {
  const rows = state.players.map((p) => {
    const rack = state.racks[p.id] || [];
    const val = rack.reduce((s, t) => s + (t.blank ? 0 : t.points), 0);
    return { p, val, out: rack.length === 0 };
  });
  const leftoverSum = rows.reduce((s, r) => s + r.val, 0);
  const out = rows.find((r) => r.out);
  state.finalAdjust = {};
  for (const r of rows) {
    const delta = out && r.p.id === out.p.id ? leftoverSum - r.val : -r.val;
    r.p.score += delta;
    state.finalAdjust[r.p.id] = delta;
  }
}

// End the game once, applying the leftover-tile scoring a single time.
function concludeGame(state, reason) {
  if (!state._finalized) {
    finalizeScores(state);
    state._finalized = true;
    state.endReason = reason || 'manual';
  }
  state.status = 'ended';
}

export function commitTurn(state, playerId, opts = {}) {
  assertTurn(state, playerId);
  const pend = state.pending[playerId] || {};
  const placedKeys = Object.keys(pend);
  if (placedKeys.length === 0) throw new Error('Place at least one tile first.');

  const newTiles = placedKeys.map((k) => {
    const [r, c] = k.split(',').map(Number);
    return { r, c, tile: pend[k] };
  });

  assertPlacement(state, newTiles);

  const result = scoreMove(state.board, newTiles);

  // Dictionary check, as strict as the room asked for. Nothing has been mutated
  // yet, so throwing here just leaves the tiles sitting on the board for the
  // player to rearrange.
  const settings = state.settings || DEFAULT_SETTINGS;
  const { invalid } = checkWords(result.words.map((w) => w.text));
  if (invalid.length) {
    if (settings.validate === 'strict') throw invalidWordsError(invalid, 'strict');
    if (settings.validate === 'warn' && !opts.confirm) throw invalidWordsError(invalid, 'warn');
  }

  // The best move they could have played, worked out from the board and rack as
  // they were BEFORE this move. Only for the player themselves, and only when
  // the room asked to be coached.
  let coach = null;
  if (settings.coach) {
    const boardBefore = { ...state.board };
    const rackBefore = [...(state.racks[playerId] || []), ...newTiles.map((nt) => nt.tile)];
    const best = bestMove(boardBefore, rackBefore);
    if (best && best.score > result.total) {
      coach = { word: best.word, score: best.score, at: best.at, dir: best.dir, yours: result.total };
    }
  }

  // Lock pending tiles onto the board.
  for (const k of placedKeys) state.board[k] = pend[k];
  state.pending[playerId] = {};

  const player = state.players.find((p) => p.id === playerId);
  player.score += result.total;

  // Snapshot what was placed + drawn so this move can be taken back later.
  const placed = newTiles.map((nt) => ({ r: nt.r, c: nt.c, tile: { ...nt.tile } }));
  const drawn = refill(state, playerId);

  const entry = {
    playerId, name: player.name, words: result.words,
    points: result.total, bingo: result.bingo, ts: Date.now(),
    placed, drawn, // server-only; stripped from client views
    coach,         // shown only to the player who made the move
    // In warn mode the player was told and chose to play on — that is public.
    // In challenge mode we deliberately record nothing: not knowing is the game.
    flagged: settings.validate === 'warn' && invalid.length ? invalid : null,
  };
  state.history.unshift(entry);
  state.lastMove = entry;
  state.consecutivePasses = 0; // a scoring play breaks any run of passes

  // End condition: bag empty and this player cleared their rack.
  if (state.bag.length === 0 && state.racks[playerId].length === 0) {
    concludeGame(state, 'played_out');
  } else {
    advanceTurn(state);
  }
  return entry;
}

export function passTurn(state, playerId) {
  assertTurn(state, playerId);
  recallAll(state, playerId);
  state.consecutivePasses = (state.consecutivePasses || 0) + 1;
  // If everyone passes in a row (a full round) nobody can move — end the game.
  if (state.consecutivePasses >= state.turnOrder.length) {
    concludeGame(state, 'all_passed');
    return;
  }
  advanceTurn(state);
}

// Official tile exchange: trade some rack tiles for new ones from the bag. Only
// allowed while the bag still holds a full rack (7+). Uses the turn but scores
// nothing. Doesn't touch the consecutive-pass counter — an exchange needs a
// near-full bag, so it can't be part of a depleted-bag stalemate.
export function exchangeTiles(state, playerId, tileIds) {
  assertTurn(state, playerId);
  if (state.bag.length < RACK_SIZE) throw new Error('You can only swap while 7+ tiles remain in the bag.');
  const ids = Array.isArray(tileIds) ? tileIds : [];
  if (!ids.length) throw new Error('Pick at least one tile to swap.');

  recallAll(state, playerId); // any uncommitted placement comes back first
  const rack = state.racks[playerId] || [];
  const taken = [];
  for (const id of ids) {
    const i = rack.findIndex((t) => t.id === id);
    if (i === -1) throw new Error('Tile not in your rack.');
    taken.push(rack.splice(i, 1)[0]);
  }

  // Draw the replacements from the current bag FIRST, then drop the old tiles
  // back in and reshuffle — so you can't redraw the very tiles you returned.
  const drawn = drawTiles(state, taken.length);
  rack.push(...drawn);
  for (const t of taken) state.bag.push(t.blank ? ' ' : t.letter);
  state.bag = fisherYates(state.bag);

  advanceTurn(state);
  return { swapped: taken.length };
}

export function endGame(state) {
  concludeGame(state, 'manual');
}

// Take back the most recent committed move (e.g. an illegal word): lift the
// tiles off the board, return them to that player's rack, refund the points,
// put the refill tiles back in the bag, and hand the turn back to them.
export function undoLastMove(state) {
  const entry = state.history[0];
  if (!entry) throw new Error('There is no move to take back.');
  if (!entry.placed) throw new Error('That move was played before take-back existed and cannot be auto-reversed.');

  // If the game had been finalised (end-of-game leftover scoring applied), peel
  // that adjustment back first so the move reversal works on raw scores.
  if (state._finalized) {
    for (const [pid, delta] of Object.entries(state.finalAdjust || {})) {
      const pp = state.players.find((p) => p.id === pid);
      if (pp) pp.score -= delta;
    }
    state._finalized = false;
    state.finalAdjust = null;
    state.endReason = null;
  }

  // Clear everyone's uncommitted pending back to their racks for a clean reset.
  for (const p of state.players) recallAll(state, p.id);

  const rack = state.racks[entry.playerId] || (state.racks[entry.playerId] = []);

  // Pull the refill tiles back out of the rack and return them to the bag.
  for (const t of entry.drawn || []) {
    const i = rack.findIndex((x) => x.id === t.id);
    if (i !== -1) rack.splice(i, 1);
    state.bag.push(t.blank ? ' ' : t.letter);
  }

  // Lift placed tiles off the board, back onto the player's rack.
  for (const pl of entry.placed) {
    delete state.board[`${pl.r},${pl.c}`];
    const tile = { ...pl.tile };
    if (tile.blank) tile.letter = ' ';
    rack.push(tile);
  }

  const player = state.players.find((p) => p.id === entry.playerId);
  if (player) player.score -= entry.points;

  state.history.shift();
  state.lastMove = state.history[0] || null;
  if (state.status === 'ended') { state.status = 'playing'; state._saved = false; }
  // Official rule: the challenged player FORFEITS the turn — play moves on to
  // the next player (not back to the offender).
  const idx = state.turnOrder.indexOf(entry.playerId);
  if (idx >= 0 && state.turnOrder.length) state.turnIndex = (idx + 1) % state.turnOrder.length;
  return { undone: { name: entry.name, words: entry.words, points: entry.points } };
}

// Challenge the last word played: ask the dictionary, and act on the answer.
// This is the one place the dictionary speaks up in a house-rules game — you
// look a word up because somebody doubted it, exactly like reaching for the
// dictionary on the shelf.
export function challengeLastMove(state, challengerId) {
  const entry = state.history[0];
  if (!entry) throw new Error('There is no move to challenge.');
  const words = (entry.words || []).map((w) => String(w.text).toUpperCase());
  const { valid, invalid } = checkWords(words);

  if (invalid.length) {
    // Challenge upheld: the move comes off the board and the player forfeits
    // the turn, which is what undoLastMove already does.
    const { undone } = undoLastMove(state);
    return {
      verdict: 'invalid', words, valid, invalid, undone,
      by: entry.name, playerId: entry.playerId,
    };
  }

  // Challenge failed — the word stands.
  let penalised = null;
  if (state.settings?.challengePenalty && challengerId && challengerId !== entry.playerId
    && state.turnOrder.includes(challengerId)) {
    state.skip = state.skip || {};
    state.skip[challengerId] = (state.skip[challengerId] || 0) + 1;
    penalised = state.players.find((p) => p.id === challengerId)?.name || null;
  }
  return { verdict: 'valid', words, valid, invalid: [], by: entry.name, playerId: entry.playerId, penalised };
}

// A word the player could actually play right now, from their rack. Tiles they
// have already placed but not committed count as part of the rack.
export function getHint(state, playerId) {
  if (!state.settings?.hints) throw new Error('Hints are switched off for this game.');
  assertTurn(state, playerId);
  const rack = [
    ...(state.racks[playerId] || []),
    ...Object.values(state.pending[playerId] || {}),
  ];
  const hint = hintFor(state.board, rack);
  if (!hint) return { none: true };
  return hint;
}

// Games stored before a feature existed come back from Redis without its
// fields; fill them in on load rather than guarding at every use.
export function migrate(state) {
  state.settings = normaliseSettings(state.settings || {}, state.settings || {});
  return state;
}

// Look a word up without touching the game — for the "is that even a word?"
// moment mid-play. Definitions come from index.js; this is just validity.
export function checkWord(word) {
  const w = String(word || '').trim().toUpperCase();
  if (!/^[A-Z]{2,15}$/.test(w)) throw new Error('Enter a word of 2 to 15 letters.');
  return { word: w, valid: isWord(w) };
}

// Strip server-only fields (placed/drawn reveal a player's tiles) from a move.
// `forPlayerId` gets their own coaching note back; nobody else sees it.
function publicMove(m, forPlayerId) {
  if (!m) return null;
  return {
    playerId: m.playerId, name: m.name, words: m.words, points: m.points,
    bingo: m.bingo, ts: m.ts, flagged: m.flagged || null,
    coach: forPlayerId && m.playerId === forPlayerId ? (m.coach || null) : null,
  };
}

// A trimmed, per-recipient view. The tablet ("board" role, no playerId) and
// other players never receive someone else's rack letters.
export function viewFor(state, playerId) {
  const players = state.players.map((p) => ({
    id: p.id, name: p.name, score: p.score, connected: p.connected,
    tiles: (state.racks[p.id] || []).length,
    bot: Boolean(p.bot), level: p.level || null,
  }));
  const pendingByCell = {};
  for (const [pid, cells] of Object.entries(state.pending)) {
    for (const [cell, tile] of Object.entries(cells)) {
      pendingByCell[cell] = { letter: tile.letter, points: tile.points, blank: tile.blank, by: pid };
    }
  }
  return {
    code: state.code,
    status: state.status,
    settings: state.settings || DEFAULT_SETTINGS,
    players,
    currentPlayerId: currentPlayerId(state),
    board: state.board,
    pending: pendingByCell,
    bagCount: state.bag.length,
    firstDraw: state.firstDraw || null,
    endReason: state.endReason || null,
    history: state.history.slice(0, 12).map((m) => publicMove(m, playerId)),
    lastMove: publicMove(state.lastMove, playerId),
    you: playerId
      ? { id: playerId, rack: state.racks[playerId] || [], pending: state.pending[playerId] || {} }
      : null,
  };
}
