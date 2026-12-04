<script setup>
import { computed, reactive, ref, watch } from 'vue';
import { store, actions, leave } from '../store.js';
import { previewScore } from '../score-preview.js';
import Board from './Board.vue';
import Tile from './Tile.vue';
import DrawReveal from './DrawReveal.vue';
import GameOver from './GameOver.vue';
import LobbyWait from './LobbyWait.vue';
import WordCard from './WordCard.vue';

const view = computed(() => store.view);
const you = computed(() => view.value?.you || { rack: [], pending: {} });
const rack = computed(() => you.value.rack);
const ownPending = computed(() => you.value.pending);
const isMyTurn = computed(() => view.value?.currentPlayerId === store.playerId);
const myScore = computed(() => view.value?.players.find((p) => p.id === store.playerId)?.score ?? 0);
const currentPlayer = computed(() => view.value?.players.find((p) => p.id === view.value.currentPlayerId));
const currentName = computed(() => currentPlayer.value?.name);
const pendingCount = computed(() => Object.keys(ownPending.value).length);
const preview = computed(() => previewScore(view.value?.board || {}, ownPending.value));
const winner = computed(() => [...(view.value?.players || [])].sort((a, b) => b.score - a.score)[0]);
const lastWords = computed(() => view.value?.lastMove?.words?.map((w) => w.text).join(', ') || '');

const drawSeen = ref(localStorage.getItem('scrabble.drawSeen'));
// Only at the very start — once any move is on the board (e.g. a phone joins a
// game already in progress) the first-turn reveal must not pop up.
const showDraw = computed(() => view.value?.firstDraw && view.value.status === 'playing'
  && !view.value.history.length && drawSeen.value !== view.value.code);
function closeDraw() { drawSeen.value = view.value.code; localStorage.setItem('scrabble.drawSeen', view.value.code); }

const endClosed = ref(false);
const showEnd = computed(() => view.value?.status === 'ended' && !endClosed.value);

function confirmEnd() {
  if (window.confirm('Finish the game now? Each player’s leftover tiles are subtracted from their score.')) {
    actions.end();
  }
}

// ---- the dictionary ------------------------------------------------------

const settings = computed(() => view.value?.settings || {});
const lastWordList = computed(() => view.value?.lastMove?.words?.map((w) => w.text) || []);

const card = reactive({ show: false, words: [], title: '', note: '', tone: 'neutral', allowHouse: false, confirmLabel: '', onConfirm: null });
function openCard(opts) {
  Object.assign(card, {
    show: true, words: [], title: '', note: '', tone: 'neutral',
    allowHouse: false, confirmLabel: '', onConfirm: null,
  }, opts);
}
function closeCard() { card.show = false; }
function cardConfirm() { const fn = card.onConfirm; closeCard(); if (fn) fn(); }

// Tap any word to look it up — never changes the game.
function lookup(word) {
  openCard({ words: [word], title: 'THE DICTIONARY', allowHouse: true });
}

// Play the word, handling the room's dictionary setting.
async function playWord() {
  const res = await actions.commit();
  if (res?.ok !== false || res.code !== 'INVALID_WORDS') return;
  const list = res.invalid.join(', ');
  const many = res.invalid.length > 1;
  if (res.mode === 'strict' || settings.value.validate === 'strict') {
    openCard({
      words: res.invalid, tone: 'bad', title: 'NOT IN THE DICTIONARY', allowHouse: true,
      note: `${list} ${many ? 'are' : 'is'} not a word. This game is set to strict, so pick something else — or add it to your house words.`,
    });
  } else {
    openCard({
      words: res.invalid, tone: 'bad', title: 'ARE YOU SURE?', allowHouse: true,
      note: `${list} ${many ? 'are' : 'is'} not in the dictionary. You can play it anyway — everyone will see it was flagged.`,
      confirmLabel: 'Play it anyway',
      onConfirm: () => actions.commit(true),
    });
  }
}

// Challenge the last word: ask the dictionary, and live with the answer.
async function challenge() {
  const m = view.value?.lastMove;
  if (!m) return;
  const words = lastWords.value || 'that word';
  const risk = settings.value.challengePenalty ? '\n\nIf the word is good, you lose your next turn.' : '';
  if (!window.confirm(`Challenge ${m.name}'s “${words}”?${risk}`)) return;
  const res = await actions.challenge();
  if (!res?.ok) return;
  if (res.verdict === 'invalid') {
    openCard({
      words: res.words, tone: 'bad', title: 'CHALLENGE UPHELD', allowHouse: true,
      note: `${res.invalid.join(', ')} is not in the dictionary. ${res.by}’s tiles go back and they forfeit the turn.`,
    });
  } else {
    openCard({
      words: res.words, tone: 'good', title: 'THE WORD STANDS',
      note: res.penalised ? `Good word — and ${res.penalised} loses a turn for the bad challenge.`
        : 'Good word. It stays on the board.',
      confirmLabel: 'Take it back anyway',
      onConfirm: () => actions.undo(),
    });
  }
}

// The manual override, for rooms playing with no dictionary at all.
function takeBack() {
  const m = view.value?.lastMove;
  if (!m) return;
  if (window.confirm(`Reject ${m.name}'s "${lastWords.value || 'word'}" (−${m.points})? Tiles return to their rack and they forfeit the turn.`)) {
    actions.undo();
  }
}

// ---- hints and coaching --------------------------------------------------

const hint = ref(null);
const hintWhere = ref(false);
async function askHint() {
  hint.value = null; hintWhere.value = false;
  const res = await actions.hint();
  if (!res?.ok) return;
  if (res.none) { flash('No word to be found — try swapping tiles'); return; }
  hint.value = res;
}
const hintSpot = computed(() => {
  const b = hint.value?.best;
  if (!b) return '';
  // Board coordinates the way players read them: row 1-15, column A-O.
  return `row ${b.at.r + 1}, column ${'ABCDEFGHIJKLMNO'[b.at.c]}, going ${b.dir === 'H' ? 'across' : 'down'}`;
});

const coachSeen = ref(0);
const coach = computed(() => {
  const m = view.value?.lastMove;
  if (!m?.coach || m.playerId !== store.playerId) return null;
  return coachSeen.value === m.ts ? null : m.coach;
});
function dismissCoach() { coachSeen.value = view.value?.lastMove?.ts || 0; }

// A hint belongs to one rack at one moment — drop it as soon as the game moves on.
watch(() => `${view.value?.currentPlayerId}:${view.value?.lastMove?.ts}`, () => {
  hint.value = null; hintWhere.value = false;
});

const zoom = ref(false);
const selected = ref(null);                 // tile id selected via tap
const swapMode = ref(false);                // choosing tiles to trade for new ones
const swapSel = ref([]);                    // tile ids marked for the swap

function startSwap() {
  if (!isMyTurn.value) return;
  if (view.value.bagCount < 7) { flash('Swap needs 7+ tiles in the bag'); return; }
  if (pendingCount.value) actions.recallAll();
  selected.value = null;
  swapSel.value = [];
  swapMode.value = true;
}
function cancelSwap() { swapMode.value = false; swapSel.value = []; }
function toggleSwap(id) {
  const i = swapSel.value.indexOf(id);
  if (i === -1) swapSel.value.push(id); else swapSel.value.splice(i, 1);
}
function doSwap() {
  if (!swapSel.value.length) return;
  actions.exchange([...swapSel.value]);
  cancelSwap();
}
const ghost = reactive({ show: false, x: 0, y: 0, letter: '', points: 0, blank: false });

let drag = null; // { tileId, src, sx, sy, moved, tile }

function tileById(id) { return rack.value.find((t) => t.id === id); }
function pendingByCell(key) { return ownPending.value[key]; }
function askBlank() {
  const L = String(window.prompt('Blank tile — assign a letter (A–Z):') || '').toUpperCase().trim();
  return /^[A-Z]$/.test(L) ? L : null;
}

function endDrag() {
  if (drag?.captureEl) { try { drag.captureEl.releasePointerCapture(drag.pointerId); } catch { /* gone */ } }
  window.removeEventListener('pointermove', onMove);
  window.removeEventListener('pointerup', onUp);
  window.removeEventListener('pointercancel', onCancel);
  ghost.show = false;
  drag = null;
}

function onDown(e) {
  if (drag) return;                       // ignore a second finger mid-drag
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  const tileEl = e.target.closest('[data-drag]');
  if (swapMode.value) {                    // tap rack tiles to mark them for swapping
    if (tileEl && tileEl.dataset.src === 'rack') toggleSwap(tileEl.dataset.tileId);
    return;
  }
  if (tileEl) {
    // Out of turn you may still pick up your RACK tiles (to reorder/think),
    // but not board tiles. Dropping onto the board is rejected in dropOnCell.
    if (!isMyTurn.value && tileEl.dataset.src !== 'rack') return;
    startDrag(e, tileEl);
    return;
  }
  if (!isMyTurn.value) return;
  // tap-to-place a previously selected rack tile
  const cellEl = e.target.closest('[data-cell]');
  if (cellEl && selected.value) placeOnCell(cellEl.dataset.cell);
}

function startDrag(e, el) {
  const tileId = el.dataset.tileId;
  const src = el.dataset.src;
  const tile = src === 'rack' ? tileById(tileId) : pendingByCell(src.slice(5));
  if (!tile) return;
  e.preventDefault();
  // Capture the pointer on the stable root so the browser stops scrolling the
  // page/board and keeps delivering events even as inner tiles re-render.
  const captureEl = e.currentTarget;
  try { captureEl.setPointerCapture(e.pointerId); } catch { /* unsupported */ }
  drag = { pointerId: e.pointerId, tileId, src, sx: e.clientX, sy: e.clientY, moved: false, tile, captureEl };
  Object.assign(ghost, { show: true, x: e.clientX, y: e.clientY, letter: tile.letter, points: tile.points, blank: tile.blank });
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
}

function onMove(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  ghost.x = e.clientX; ghost.y = e.clientY;
  if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 7) drag.moved = true;
}

// Touch reclaimed by the OS/browser — abort cleanly; the tile stays put (recoverable).
function onCancel(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  endDrag();
}

function onUp(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  const d = drag;
  // Resolve the drop target BEFORE releasing capture / hiding the ghost.
  const tgt = document.elementFromPoint(e.clientX, e.clientY);
  const cellEl = tgt?.closest('[data-cell]');
  const rackEl = tgt?.closest('[data-rack]');
  endDrag();

  if (!d.moved) {                                   // a tap, not a drag
    if (d.src === 'rack') selected.value = selected.value === d.tileId ? null : d.tileId;
    else recallCell(d.src.slice(5));                // tap a pending tile -> recall it
    return;
  }
  if (cellEl) dropOnCell(d, cellEl.dataset.cell);
  else if (rackEl) dropOnRack(d, e.clientX);
  else if (d.src.startsWith('cell:')) recallCell(d.src.slice(5)); // dropped off-board -> recover to rack
}

// Your tiles this turn must form one straight line. excludeKey lets a tile
// being *moved* ignore its own current square in the check.
function isAligned(r, c, excludeKey = null) {
  const cells = Object.keys(ownPending.value)
    .filter((k) => k !== excludeKey)
    .map((k) => k.split(',').map(Number));
  cells.push([r, c]);
  const sameRow = cells.every(([rr]) => rr === cells[0][0]);
  const sameCol = cells.every(([, cc]) => cc === cells[0][1]);
  return sameRow || sameCol;
}

function flash(msg) { store.error = msg; setTimeout(() => (store.error = ''), 1800); }

function dropOnCell(d, cellKey) {
  if (!isMyTurn.value) { flash('Wait for your turn to play'); return; } // tile stays on your rack
  if (view.value.board[cellKey] || view.value.pending[cellKey]) {
    if (d.src.startsWith('cell:') && d.src.slice(5) === cellKey) return; // dropped back on itself
    return; // square taken — tile recovers to where it came from
  }
  const [r, c] = cellKey.split(',').map(Number);
  const excludeKey = d.src.startsWith('cell:') ? d.src.slice(5) : null;
  if (!isAligned(r, c, excludeKey)) { flash('Tiles must line up in one row or column'); return; }
  if (d.src === 'rack') {
    let blank = '';
    if (d.tile.blank) { blank = askBlank(); if (!blank) return; }
    actions.place(d.tileId, r, c, blank);
    selected.value = null;
  } else {
    const [or, oc] = d.src.slice(5).split(',').map(Number);
    const blank = d.tile.blank ? (d.tile.letter || ' ') : '';
    actions.recall(or, oc).then(() => actions.place(d.tileId, r, c, blank));
  }
}

function dropOnRack(d, clientX) {
  if (d.src.startsWith('cell:')) {                  // bring a pending tile home
    const [or, oc] = d.src.slice(5).split(',').map(Number);
    actions.recall(or, oc);
    return;
  }
  // reorder within the rack by horizontal position
  const els = [...document.querySelectorAll('[data-rack] [data-tile-id]')];
  const order = els.map((x) => x.dataset.tileId).filter((id) => id !== d.tileId);
  let idx = 0;
  for (const x of els) {
    if (x.dataset.tileId === d.tileId) continue;
    const r = x.getBoundingClientRect();
    if (clientX > r.left + r.width / 2) idx++;
  }
  order.splice(idx, 0, d.tileId);
  actions.reorder(order);
}

function placeOnCell(cellKey) {
  if (view.value.board[cellKey] || view.value.pending[cellKey]) return;
  const tile = tileById(selected.value);
  if (!tile) { selected.value = null; return; }
  const [r, c] = cellKey.split(',').map(Number);
  if (!isAligned(r, c)) { flash('Tiles must line up in one row or column'); return; }
  let blank = '';
  if (tile.blank) { blank = askBlank(); if (!blank) return; }
  actions.place(tile.id, r, c, blank);
  selected.value = null;
}

function recallCell(cellKey) {
  const [r, c] = cellKey.split(',').map(Number);
  actions.recall(r, c);
}
</script>

<template>
  <div class="player-view" v-if="view" @pointerdown="onDown">
    <header class="topbar">
      <button class="leave" @click="leave">✕</button>
      <div class="who">
        <span class="pname">{{ store.name }}</span>
        <span class="room">room {{ view.code }}</span>
      </div>
      <div class="score">{{ myScore }}</div>
    </header>

    <div class="turnbar" :class="{ mine: isMyTurn }">
      <span class="tb-msg">
        <template v-if="view.status === 'lobby'">Waiting in the lobby…</template>
        <template v-else-if="view.status === 'ended'">Game over · {{ winner?.name }} wins</template>
        <template v-else-if="isMyTurn">● Your turn — make a word</template>
        <template v-else-if="currentPlayer?.bot"><b>{{ currentName }}</b> is thinking…</template>
        <template v-else>Waiting for <b>{{ currentName }}</b>…</template>
      </span>
      <div v-if="view.status !== 'lobby'" class="tb-tools">
        <button v-if="view.status === 'ended'" class="tb-zoom" @click="endClosed = false">🏆 Results</button>
        <button class="tb-zoom" @click="zoom = !zoom">⤢ {{ zoom ? 'Fit' : 'Zoom' }}</button>
        <span v-if="view.status !== 'ended'" class="tb-bag" :class="{ low: view.bagCount <= 7 }" title="tiles left in the bag">🎒 {{ view.bagCount }} left</span>
      </div>
    </div>

    <div class="scores" v-if="view.players.length">
      <div
        v-for="p in view.players" :key="p.id"
        class="scorechip"
        :class="{ on: p.id === view.currentPlayerId && view.status === 'playing', me: p.id === store.playerId, off: !p.connected }"
      >
        <span class="sc-name">
          <span v-if="p.bot" class="sc-bot" :title="`computer · ${p.level}`">⌬</span>{{ p.name }}<template v-if="p.id === store.playerId"> (you)</template>
        </span>
        <span class="sc-val">{{ p.score }}</span>
      </div>
    </div>

    <!-- What was just played. Tap a word to look it up; challenge it if you doubt it. -->
    <div v-if="view.lastMove && view.status === 'playing'" class="lastbar">
      <div class="lb-words">
        <span class="lb-by">{{ view.lastMove.name }}</span>
        <button
          v-for="w in lastWordList" :key="w"
          class="lb-word" :class="{ flagged: view.lastMove.flagged?.includes(w) }"
          @click="lookup(w)"
        >{{ w }}</button>
        <span class="lb-pts">+{{ view.lastMove.points }}</span>
      </div>
      <button v-if="settings.validate !== 'off'" class="lb-act" @click="challenge">⚖ Challenge</button>
      <button v-else class="lb-act" @click="takeBack">↺ Reject</button>
    </div>

    <!-- The best move you had, once your turn is over. -->
    <div v-if="coach" class="coachbar">
      <span class="cb-text">
        You scored <b>{{ coach.yours }}</b> —
        <button class="cb-word" @click="lookup(coach.word)">{{ coach.word }}</button>
        was there for <b>{{ coach.score }}</b>.
      </span>
      <button class="cb-x" @click="dismissCoach">✕</button>
    </div>

    <!-- A word you could play right now. -->
    <div v-if="hint" class="hintbar">
      <span class="hb-text">
        Try <button class="hb-word" @click="lookup(hint.best.word)">{{ hint.best.word }}</button>
        for <b>{{ hint.best.score }}</b><template v-if="hintWhere"> — {{ hintSpot }}</template>
      </span>
      <button v-if="!hintWhere" class="hb-more" @click="hintWhere = true">where?</button>
      <button class="hb-x" @click="hint = null">✕</button>
    </div>

    <button v-if="view.status === 'playing' && !view.bagCount" class="finish-bar" @click="confirmEnd">
      🏁 Bag’s empty — finish the game &amp; tally leftover tiles
    </button>

    <div class="board-scroll" :class="{ zoom }">
      <Board :board="view.board" :pending="view.pending" :ownPending="ownPending" interactive />
    </div>

    <footer class="tray" v-if="view.status !== 'lobby'">
      <div class="rack" data-rack :class="{ dim: !isMyTurn && !swapMode, swapping: swapMode }">
          <div
            v-for="t in rack" :key="t.id"
            class="rack-tile" :class="{ sel: selected === t.id, swapsel: swapMode && swapSel.includes(t.id) }"
            data-drag="1" :data-tile-id="t.id" data-src="rack"
          >
            <Tile :letter="t.letter" :points="t.points" :blank="t.blank" />
          </div>
          <div v-for="n in Math.max(0, 7 - rack.length)" :key="'e'+n" class="rack-slot" />
        </div>

        <div class="controls" v-if="!swapMode">
          <button class="ctl" :disabled="!isMyTurn || !pendingCount" @click="actions.recallAll">↩ Recall</button>
          <button class="ctl" @click="actions.shuffle">⤮ Shuffle</button>
          <button class="ctl" :disabled="!isMyTurn || view.bagCount < 7" @click="startSwap">⇄ Swap</button>
          <button v-if="settings.hints" class="ctl" :disabled="!isMyTurn" @click="askHint">💡 Hint</button>
          <button class="ctl" :disabled="!isMyTurn" @click="actions.pass">Pass</button>
          <button class="play" :disabled="!isMyTurn || !pendingCount" @click="playWord">
            Play <span v-if="pendingCount" class="pv">+{{ preview }}</span>
          </button>
        </div>

        <div class="controls swaprow" v-else>
          <button class="ctl" @click="cancelSwap">Cancel</button>
          <span class="swaphint">Tap tiles to trade · {{ view.bagCount }} in bag</span>
          <button class="play" :disabled="!swapSel.length" @click="doSwap">
            Swap<span v-if="swapSel.length" class="pv"> {{ swapSel.length }}</span>
          </button>
        </div>
    </footer>

    <!-- floating drag ghost -->
    <div v-if="ghost.show" class="ghost" :style="{ left: ghost.x + 'px', top: ghost.y + 'px' }">
      <Tile :letter="ghost.letter" :points="ghost.points" :blank="ghost.blank" />
    </div>

    <LobbyWait v-if="view.status === 'lobby'" :view="view" />
    <DrawReveal v-if="showDraw" :draw="view.firstDraw" @close="closeDraw" />
    <GameOver v-if="showEnd" :view="view" @close="endClosed = true" />
    <WordCard
      v-if="card.show"
      :words="card.words" :title="card.title" :note="card.note" :tone="card.tone"
      :allow-house="card.allowHouse" :confirm-label="card.confirmLabel"
      @close="closeCard" @confirm="cardConfirm"
    />
  </div>
</template>

<style scoped>
.player-view { min-height: 100dvh; display: flex; flex-direction: column; padding: env(safe-area-inset-top) 0 0; }

.topbar { display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: .6rem; padding: .45rem 1rem; }
.leave { background: rgba(0,0,0,.3); color: var(--paper); width: 30px; height: 30px; border-radius: 8px; }
.who { display: flex; flex-direction: column; line-height: 1.1; }
.pname { font-weight: 700; font-size: 1.05rem; }
.room { font-size: .72rem; opacity: .6; letter-spacing: .5px; }
.topbar .score { font-family: var(--display); font-size: 1.9rem; color: var(--brass); text-shadow: 0 2px 0 #2c1c0f; }

.turnbar { display: flex; align-items: center; gap: .5rem; padding: .35rem .6rem; font-size: .9rem; background: rgba(0,0,0,.25); color: var(--paper); opacity: .8; }
.turnbar.mine { background: linear-gradient(90deg, transparent, rgba(201,162,75,.3), transparent); color: var(--brass); opacity: 1; font-weight: 600; }
.tb-msg { flex: 1 1 auto; text-align: center; padding-left: 2.5rem; }  /* offset keeps text visually centered against the right tools */
.tb-tools { flex: 0 0 auto; display: flex; align-items: center; gap: .4rem; }
.tb-zoom, .tb-bag { font-size: .76rem; border-radius: 999px; padding: .12rem .55rem; border: 1px solid rgba(201,162,75,.3); background: rgba(0,0,0,.3); }
.tb-zoom { color: var(--paper); }
.tb-zoom:active { background: rgba(0,0,0,.45); }
.tb-bag { font-family: var(--display); color: var(--brass); }
.tb-bag.low { color: #f0c9bf; border-color: rgba(214,138,120,.6); background: rgba(156,51,36,.25); }

.scores { display: flex; gap: .4rem; overflow-x: auto; justify-content: center; padding: .35rem .5rem; -webkit-overflow-scrolling: touch; }
.scores::-webkit-scrollbar { display: none; }
.scorechip {
  display: flex; align-items: center; gap: .4rem; flex: 0 0 auto;
  padding: .18rem .55rem; border-radius: 999px; white-space: nowrap;
  background: rgba(0,0,0,.28); border: 1px solid rgba(201,162,75,.22);
  font-size: .8rem;
}
.scorechip.on { border-color: var(--brass); background: rgba(201,162,75,.2); box-shadow: 0 0 0 1px rgba(201,162,75,.35); }
.scorechip.me .sc-name { color: var(--brass); }
.scorechip.off { opacity: .5; }
.sc-name { opacity: .9; }
.sc-bot { color: var(--brass); margin-right: .25rem; font-size: .9em; }
.sc-val { font-family: var(--display); color: var(--brass); font-size: .95rem; line-height: 1; }

/* last move: the words themselves are buttons into the dictionary */
.lastbar {
  display: flex; align-items: center; gap: .5rem;
  margin: 0 .6rem .15rem; padding: .35rem .5rem; border-radius: 8px;
  background: rgba(0,0,0,.25); border: 1px solid rgba(201,162,75,.22);
}
.lb-words { flex: 1 1 auto; display: flex; align-items: center; flex-wrap: wrap; gap: .3rem; min-width: 0; }
.lb-by { font-size: .72rem; opacity: .55; }
.lb-word {
  padding: .1rem .45rem; border-radius: 999px; font-size: .78rem; letter-spacing: .5px;
  font-weight: 600; color: var(--paper);
  background: rgba(255,240,210,.08); border: 1px solid rgba(201,162,75,.3);
}
.lb-word:active { background: rgba(201,162,75,.25); }
.lb-word.flagged { color: #f0c9bf; border-color: rgba(214,138,120,.6); background: rgba(156,51,36,.22); }
.lb-pts { font-family: var(--display); color: var(--brass); font-size: .85rem; }
.lb-act {
  flex: 0 0 auto; padding: .28rem .55rem; border-radius: 8px; font-size: .74rem;
  background: rgba(156,51,36,.18); border: 1px solid rgba(214,138,120,.45); color: #f0c9bf;
}
.lb-act:active { background: rgba(156,51,36,.32); }

.coachbar, .hintbar {
  display: flex; align-items: center; gap: .5rem;
  margin: 0 .6rem .15rem; padding: .4rem .55rem; border-radius: 8px;
  font-size: .78rem; animation: fade-up .25s ease both;
}
.coachbar { background: rgba(47,99,119,.2); border: 1px solid rgba(141,184,196,.4); color: #d7e8ee; }
.hintbar { background: rgba(201,162,75,.14); border: 1px solid rgba(201,162,75,.45); color: var(--paper); }
.cb-text, .hb-text { flex: 1 1 auto; line-height: 1.4; }
.cb-text b, .hb-text b { font-family: var(--display); color: var(--brass); font-weight: 400; }
.cb-word, .hb-word {
  padding: .05rem .35rem; border-radius: 5px; font-size: .82rem; font-weight: 700; letter-spacing: .5px;
  background: rgba(255,240,210,.12); color: var(--paper); border: 1px solid rgba(201,162,75,.35);
}
.cb-x, .hb-x { flex: 0 0 auto; background: transparent; color: inherit; opacity: .5; padding: .1rem .25rem; }
.hb-more { flex: 0 0 auto; background: transparent; color: var(--brass); font-size: .74rem;
  text-decoration: underline; padding: .1rem .2rem; }

.finish-bar {
  margin: 0 .6rem .1rem; padding: .4rem .6rem; border-radius: 8px;
  background: rgba(201,162,75,.16); border: 1px solid rgba(201,162,75,.5);
  color: var(--brass); font-size: .8rem; font-family: var(--serif);
}
.finish-bar:active { background: rgba(201,162,75,.28); }

.board-scroll { flex: 1 1 auto; overflow: auto; padding: .5rem; display: grid; place-items: center; }
.board-scroll > * { width: min(97vw, 74vh); transition: width .2s ease; }
.board-scroll.zoom { justify-content: start; }
.board-scroll.zoom > * { width: min(180vw, 150vh); }

.tray {
  margin-top: auto;
  padding: .5rem .6rem calc(.5rem + env(safe-area-inset-bottom));
  background: linear-gradient(180deg, rgba(0,0,0,.15), rgba(0,0,0,.4));
  border-top: 1px solid rgba(201,162,75,.2);
}

/* the walnut rack — compact, centered, height-capped to free up board space */
.rack {
  display: flex; justify-content: center; align-items: center; gap: .3rem;
  padding: .3rem .4rem; border-radius: 11px;
  background: linear-gradient(180deg, var(--walnut-lite), var(--walnut) 70%, #2f1d10);
  box-shadow: inset 0 2px 4px rgba(255,220,170,.25), inset 0 -5px 9px rgba(0,0,0,.5), 0 6px 14px rgba(0,0,0,.5);
}
.rack.dim { filter: brightness(.94); }   /* still fully usable for reordering while you wait */
.rack-tile {
  flex: 0 0 auto;
  width: clamp(30px, 11vw, 46px); height: clamp(30px, 11vw, 46px);
  font-size: clamp(30px, 11vw, 46px);
  touch-action: none; transition: transform .12s ease;
}
.rack-tile.sel { transform: translateY(-8px); }
.rack-tile.sel :deep(.tile) { outline: 3px solid var(--brass); box-shadow: 0 12px 18px rgba(0,0,0,.55); }
.rack-tile.swapsel { transform: translateY(-8px); }
.rack-tile.swapsel :deep(.tile) { outline: 3px solid #d68a78; box-shadow: 0 12px 18px rgba(0,0,0,.55); }
.rack.swapping { box-shadow: inset 0 0 0 2px rgba(214,138,120,.55), inset 0 2px 4px rgba(255,220,170,.25), inset 0 -5px 9px rgba(0,0,0,.5), 0 6px 14px rgba(0,0,0,.5); }
.rack-slot {
  flex: 0 0 auto;
  width: clamp(30px, 11vw, 46px); height: clamp(30px, 11vw, 46px);
  border-radius: 12%; background: rgba(0,0,0,.28); box-shadow: inset 0 2px 5px rgba(0,0,0,.5);
}

.controls { display: flex; flex-wrap: wrap; align-items: center; gap: .45rem; margin-top: .5rem; }
.ctl { flex: 1 1 auto; background: rgba(255,240,210,.08); color: var(--paper); border: 1px solid rgba(201,162,75,.3); border-radius: 10px; padding: .55rem .5rem; font-size: .8rem; }
.ctl:disabled { opacity: .4; }
.swaprow .ctl { flex: 0 0 auto; }
.swaphint { flex: 1 1 auto; text-align: center; font-size: .76rem; opacity: .75; color: var(--paper); }
.play {
  flex: 2 1 28%;
  font-family: var(--display); font-size: 1.05rem; letter-spacing: .5px; border-radius: 10px;
  color: #241405; background: linear-gradient(180deg, #e7c46e, var(--brass) 55%, var(--brass-dim));
  box-shadow: 0 3px 0 #6e5320, 0 6px 14px rgba(0,0,0,.4);
}
.play:disabled { filter: grayscale(.6) brightness(.85); }
.play .pv { font-size: .85rem; }

.pend.mine :deep(.tile) { touch-action: none; }

.ghost { position: fixed; z-index: 60; width: 13vw; max-width: 64px; height: 13vw; max-height: 64px; font-size: min(11vw, 3rem); transform: translate(-50%, -75%) scale(1.1); pointer-events: none; filter: drop-shadow(0 12px 16px rgba(0,0,0,.6)); }
</style>
