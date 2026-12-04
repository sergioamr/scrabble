<script setup>
import { computed, reactive, ref } from 'vue';
import { store, actions, leave, shareRoom } from '../store.js';
import Board from './Board.vue';
import Scoreboard from './Scoreboard.vue';
import DrawReveal from './DrawReveal.vue';
import GameOver from './GameOver.vue';
import LobbyWait from './LobbyWait.vue';
import WordCard from './WordCard.vue';
import RoomSettings from './RoomSettings.vue';

const view = computed(() => store.view);
const status = computed(() => view.value?.status);
const current = computed(() => view.value?.players.find((p) => p.id === view.value.currentPlayerId));
const winner = computed(() => [...(view.value?.players || [])].sort((a, b) => b.score - a.score)[0]);
const endReasonText = computed(() => ({
  all_passed: 'Everyone passed — no moves left',
  played_out: 'Tiles ran out and a rack was emptied',
  manual: 'Ended by the table',
}[view.value?.endReason] || ''));

function confirmEnd() {
  if (window.confirm('Finish the game now? Each player’s leftover tiles are subtracted from their score.')) {
    actions.end();
  }
}

const drawSeen = ref(localStorage.getItem('scrabble.drawSeen'));
// Only at the very start — never when a device opens a game already in progress.
const showDraw = computed(() => view.value?.firstDraw && status.value === 'playing'
  && !view.value.history.length && drawSeen.value !== view.value.code);
function closeDraw() { drawSeen.value = view.value.code; localStorage.setItem('scrabble.drawSeen', view.value.code); }

const endClosed = ref(false);
const showEnd = computed(() => status.value === 'ended' && !endClosed.value);

const shareMsg = ref('');
async function share() {
  const r = await shareRoom(view.value.code);
  if (r === 'copied') { shareMsg.value = 'Invite link copied'; setTimeout(() => (shareMsg.value = ''), 2200); }
}

function takeBack() {
  const m = view.value?.lastMove;
  if (!m) return;
  const w = m.words?.map((x) => x.text).join(', ') || 'that word';
  if (window.confirm(`Reject ${m.name}'s "${w}" (−${m.points})? Tiles return to their rack and they forfeit the turn.`)) {
    actions.undo();
  }
}

// ---- the dictionary, on the shared screen --------------------------------

const settings = computed(() => view.value?.settings || {});
const showSettings = ref(false);

const card = reactive({ show: false, words: [], title: '', note: '', tone: 'neutral', allowHouse: false, confirmLabel: '', onConfirm: null });
function openCard(opts) {
  Object.assign(card, {
    show: true, words: [], title: '', note: '', tone: 'neutral',
    allowHouse: false, confirmLabel: '', onConfirm: null,
  }, opts);
}
function closeCard() { card.show = false; }
function cardConfirm() { const fn = card.onConfirm; closeCard(); if (fn) fn(); }
function lookup(word) { openCard({ words: [word], title: 'THE DICTIONARY', allowHouse: true }); }

async function challenge() {
  const m = view.value?.lastMove;
  if (!m) return;
  const words = m.words?.map((x) => x.text).join(', ') || 'that word';
  if (!window.confirm(`Challenge ${m.name}'s “${words}”?`)) return;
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
</script>

<template>
  <div class="board-view" v-if="view">
    <section class="stage">
      <Board :board="view.board" :pending="view.pending" />
    </section>

    <aside class="rail">
      <header class="rail-head">
        <div class="wordmark brand">SCRABBLE</div>
        <button class="leave" @click="leave">✕</button>
      </header>

      <div class="roombox">
        <div class="rlabel">ROOM CODE</div>
        <div class="rcode">{{ view.code }}</div>
        <button class="sharebtn" @click="share">⤴ Invite players</button>
        <div class="rhint muted">{{ shareMsg || 'phones join with this number' }}</div>
      </div>

      <div class="bag pill">{{ view.bagCount }} tiles in the bag</div>

      <Scoreboard :view="view" />

      <div v-if="status === 'playing'" class="now-playing">
        <span class="np-label">NOW PLAYING</span>
        <span class="np-name">{{ current?.name || '—' }}</span>
      </div>

      <div v-else-if="status === 'ended'" class="ended">
        <div class="trophy">🏆</div>
        <div class="win-name">{{ winner?.name }} wins!</div>
        <div class="win-score">{{ winner?.score }} points</div>
        <div class="end-reason" v-if="endReasonText">{{ endReasonText }} · leftover tiles tallied</div>
        <button class="btn ghost block results-btn" @click="endClosed = false">🏆 Show final standings</button>
      </div>

      <div class="log" v-if="view.history.length">
        <div class="log-title">MOVE LOG · tap a word to look it up</div>
        <div v-for="(h, i) in view.history" :key="i" class="log-row" :style="{ animationDelay: i*30+'ms' }">
          <span class="lg-name">{{ h.name }}</span>
          <span class="lg-words">
            <template v-if="h.words.length">
              <button
                v-for="w in h.words" :key="w.text"
                class="lg-word" :class="{ flagged: h.flagged?.includes(w.text) }"
                @click="lookup(w.text)"
              >{{ w.text }}</button>
            </template>
            <template v-else>—</template>
            <span v-if="h.bingo" class="bingo"> BINGO!</span>
          </span>
          <span class="lg-pts">+{{ h.points }}</span>
        </div>
      </div>

      <button v-if="view.lastMove && status === 'playing' && settings.validate !== 'off'"
        class="btn ghost block reject" @click="challenge">
        ⚖ Challenge “{{ view.lastMove.words.map(w => w.text).join(', ') }}”
      </button>
      <button v-else-if="view.lastMove && status === 'playing'" class="btn ghost block reject" @click="takeBack">
        ↺ Reject last word ({{ view.lastMove.name }} −{{ view.lastMove.points }})
      </button>

      <button class="btn ghost block" @click="showSettings = !showSettings">
        ⚙ How we play · {{ settings.validate === 'off' ? 'no dictionary'
          : settings.validate === 'strict' ? 'strict'
          : settings.validate === 'warn' ? 'warn' : 'on challenge' }}
      </button>
      <RoomSettings v-if="showSettings" :view="view" />

      <button v-if="status === 'playing'" class="btn ghost block end" @click="confirmEnd">End game</button>
    </aside>

    <LobbyWait v-if="status === 'lobby'" :view="view" />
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
.board-view { display: grid; grid-template-columns: 1fr minmax(300px, 380px); gap: 1.4rem; padding: 1.4rem; min-height: 100dvh; align-items: start; }
.stage { display: grid; place-items: center; position: sticky; top: 1.4rem; }
.stage > * { width: min(78vh, 100%); }

.rail { display: flex; flex-direction: column; gap: 1rem; }
.rail-head { display: flex; align-items: center; justify-content: space-between; }
.brand { font-size: 1.5rem; letter-spacing: 2px; }
.leave { background: rgba(0,0,0,.3); color: var(--paper); width: 32px; height: 32px; border-radius: 8px; }

.roombox {
  text-align: center; padding: 1rem; border-radius: 14px;
  background: linear-gradient(180deg, var(--walnut-lite), var(--walnut));
  box-shadow: inset 0 1px 0 rgba(255,220,170,.3), 0 8px 20px rgba(0,0,0,.45);
}
.rlabel { font-family: var(--display); font-size: .7rem; letter-spacing: 3px; color: #e7c46e; opacity: .85; }
.rcode { font-family: var(--display); font-size: 3.2rem; line-height: 1; color: var(--paper); letter-spacing: 6px; text-shadow: 0 3px 0 rgba(0,0,0,.4); }
.rhint { font-size: .75rem; margin-top: .3rem; }
.sharebtn { margin-top: .5rem; background: rgba(0,0,0,.28); color: var(--paper);
  border: 1px solid rgba(201,162,75,.4); border-radius: 999px; padding: .35rem .9rem; font-size: .82rem; }
.sharebtn:active { background: rgba(0,0,0,.4); }
.bag { align-self: center; }

.block { width: 100%; }
.now-playing { display: grid; gap: .15rem; text-align: center; padding: .8rem; border-radius: 12px; background: rgba(201,162,75,.12); border: 1px solid rgba(201,162,75,.35); }
.np-label { font-family: var(--display); font-size: .65rem; letter-spacing: 2px; color: var(--brass); }
.np-name { font-size: 1.5rem; color: var(--paper); }

.ended { text-align: center; padding: 1rem; }
.trophy { font-size: 2.6rem; }
.win-name { font-family: var(--display); font-size: 1.6rem; color: var(--brass); }
.win-score { opacity: .8; }
.end-reason { margin-top: .4rem; font-size: .78rem; opacity: .6; }
.results-btn { margin-top: .8rem; }

.log { background: rgba(0,0,0,.22); border-radius: 12px; padding: .8rem; max-height: 34vh; overflow: auto; }
.log-title { font-family: var(--display); font-size: .65rem; letter-spacing: 2px; color: var(--brass); margin-bottom: .5rem; }
.log-row { display: grid; grid-template-columns: 1fr auto; gap: .1rem .6rem; padding: .35rem 0; border-bottom: 1px dashed rgba(201,162,75,.18); animation: fade-up .3s ease both; }
.lg-name { font-size: .75rem; opacity: .6; grid-column: 1 / -1; }
.lg-words { font-weight: 600; letter-spacing: .5px; display: flex; flex-wrap: wrap; gap: .25rem; align-items: center; }
.lg-word {
  padding: .05rem .4rem; border-radius: 999px; font-size: .82rem; font-weight: 600; letter-spacing: .5px;
  color: var(--paper); background: rgba(255,240,210,.07); border: 1px solid rgba(201,162,75,.25);
  font-family: var(--serif);
}
.lg-word:hover { background: rgba(201,162,75,.22); border-color: var(--brass); }
.lg-word.flagged { color: #f0c9bf; border-color: rgba(214,138,120,.6); background: rgba(156,51,36,.22); }
.bingo { color: var(--brass); font-family: var(--display); font-size: .7rem; }
.lg-pts { font-family: var(--display); color: var(--brass); }
.end { margin-top: auto; }

@media (max-width: 880px) {
  .board-view { grid-template-columns: 1fr; }
  .stage { position: static; }
  .stage > * { width: min(96vw, 70vh); }
}
</style>
