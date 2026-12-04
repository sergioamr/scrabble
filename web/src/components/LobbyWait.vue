<script setup>
import { ref, computed, onMounted } from 'vue';
import { actions, shareRoom, fetchConfig } from '../store.js';
import RoomSettings from './RoomSettings.vue';

const props = defineProps({ view: Object });

const players = computed(() => props.view?.players || []);
const canStart = computed(() => players.value.length >= 2);
const full = computed(() => players.value.length >= 4);

// Bot levels come from the server so there is one source of truth.
const levels = ref([]);
const level = ref('medium');
const picking = ref(false);
onMounted(async () => { levels.value = (await fetchConfig()).levels || []; });

function addBot(key) {
  level.value = key;
  actions.addBot(key);
  picking.value = false;
}
function removeSeat(p) {
  if (p.bot || window.confirm(`Remove ${p.name} from this game?`)) actions.removePlayer(p.id);
}

const msg = ref('');
function flash(m) { msg.value = m; setTimeout(() => (msg.value = ''), 2200); }

async function share() {
  const r = await shareRoom(props.view.code);
  if (r === 'copied') flash('Invite link copied');
  else if (r === 'shared') flash('Shared — waiting for them to join');
}
async function copyLink() {
  const url = `${location.origin}/?room=${encodeURIComponent(props.view.code)}`;
  try { await navigator.clipboard.writeText(url); flash('Link copied to clipboard'); }
  catch { flash('Could not copy — long-press the code'); }
}

function confirmStart() {
  const ps = props.view.players;
  if (ps.length < 2) return;
  if (window.confirm(`Start with ${ps.length} players (${ps.map((p) => p.name).join(', ')})? Each draws a tile to decide who goes first.`)) {
    actions.start();
  }
}
</script>

<template>
  <div class="lw-backdrop">
    <div class="lw-card">
      <div class="lw-kicker pill">THE LOBBY</div>

      <div class="lw-wait">
        <span>Waiting for players</span>
        <span class="dots"><i /><i /><i /></span>
      </div>

      <div class="lw-room">
        <div class="lw-rlabel">ROOM CODE</div>
        <div class="lw-rcode">{{ view.code }}</div>
      </div>

      <div class="lw-share">
        <button class="lw-btn" @click="copyLink">⧉ Copy link</button>
        <button class="lw-btn" @click="share">⤴ Share</button>
      </div>
      <div class="lw-msg" :class="{ show: msg }">{{ msg || 'Send the link so players can hop in' }}</div>

      <div class="lw-seated">
        <div class="lw-slabel">SEATED · {{ players.length }}/4</div>
        <div v-if="!players.length" class="lw-empty">Nobody yet — share the room, or add a computer player.</div>
        <ul v-else class="lw-list">
          <li v-for="p in players" :key="p.id">
            <span class="lw-dot" :class="{ on: p.connected, bot: p.bot }" />
            <span class="lw-name">{{ p.name }}</span>
            <span v-if="p.bot" class="lw-tag">computer · {{ p.level }}</span>
            <button class="lw-kick" title="Remove" @click="removeSeat(p)">✕</button>
          </li>
        </ul>

        <div v-if="!full" class="lw-addbot">
          <button v-if="!picking" class="lw-botbtn" @click="picking = true">＋ Add a computer player</button>
          <div v-else class="lw-levels">
            <button
              v-for="l in levels" :key="l.key"
              class="lw-level" :title="l.blurb" @click="addBot(l.key)"
            ><b>{{ l.label }}</b><span>{{ l.blurb }}</span></button>
            <button class="lw-cancel" @click="picking = false">Cancel</button>
          </div>
        </div>
      </div>

      <RoomSettings :view="view" />

      <button class="lw-start" :disabled="!canStart" @click="confirmStart">
        {{ canStart ? 'Start the game' : `Waiting for players (${players.length}/2)…` }}
      </button>
      <p class="lw-hint">Need 2+ players. Each draws a tile — closest to “A” goes first.</p>
    </div>
  </div>
</template>

<style scoped>
.lw-backdrop {
  position: fixed; inset: 0; z-index: 70;
  display: grid; place-items: center; padding: 1.2rem;
  background: rgba(12, 8, 4, .72); backdrop-filter: blur(3px);
  animation: fade-up .25s ease both;
}
.lw-card {
  width: min(420px, 100%); display: grid; gap: .9rem; text-align: center;
  padding: 1.6rem 1.4rem calc(1.4rem + env(safe-area-inset-bottom));
  border-radius: 18px;
  background: linear-gradient(180deg, rgba(255,240,210,.08), rgba(0,0,0,.35));
  border: 1px solid rgba(201,162,75,.35);
  box-shadow: 0 20px 60px rgba(0,0,0,.6);
}
.lw-kicker { justify-self: center; }

.lw-wait { display: flex; align-items: center; justify-content: center; gap: .5rem;
  font-family: var(--display); font-size: 1.35rem; color: var(--brass); }
.dots { display: inline-flex; gap: .28rem; }
.dots i { width: 7px; height: 7px; border-radius: 50%; background: var(--brass); opacity: .3;
  animation: lw-pulse 1.2s ease-in-out infinite; }
.dots i:nth-child(2) { animation-delay: .2s; }
.dots i:nth-child(3) { animation-delay: .4s; }
@keyframes lw-pulse { 0%, 100% { opacity: .25; transform: translateY(0); } 50% { opacity: 1; transform: translateY(-3px); } }

.lw-room {
  padding: .7rem; border-radius: 14px;
  background: linear-gradient(180deg, var(--walnut-lite), var(--walnut));
  box-shadow: inset 0 1px 0 rgba(255,220,170,.3), 0 6px 16px rgba(0,0,0,.4);
}
.lw-rlabel { font-family: var(--display); font-size: .68rem; letter-spacing: 3px; color: #e7c46e; opacity: .85; }
.lw-rcode { font-family: var(--display); font-size: 3rem; line-height: 1.05; color: var(--paper); letter-spacing: 6px; text-shadow: 0 3px 0 rgba(0,0,0,.4); }

.lw-share { display: flex; gap: .6rem; }
.lw-btn { flex: 1; background: rgba(0,0,0,.28); color: var(--paper);
  border: 1px solid rgba(201,162,75,.4); border-radius: 10px; padding: .6rem; font-size: .9rem; }
.lw-btn:active { background: rgba(0,0,0,.42); }
.lw-msg { font-size: .76rem; opacity: .55; min-height: 1em; transition: opacity .2s ease; }
.lw-msg.show { opacity: .9; color: var(--brass); }

.lw-seated { background: rgba(0,0,0,.22); border-radius: 12px; padding: .7rem .8rem; text-align: left; }
.lw-slabel { font-family: var(--display); font-size: .64rem; letter-spacing: 2px; color: var(--brass); margin-bottom: .5rem; }
.lw-empty { font-size: .8rem; opacity: .6; }
.lw-list { list-style: none; display: grid; gap: .35rem; padding: 0; margin: 0; }
.lw-list li { display: flex; align-items: center; gap: .5rem; color: var(--paper); }
.lw-dot { width: 9px; height: 9px; border-radius: 50%; background: #7a4a3a; flex: 0 0 auto; }
.lw-dot.on { background: #6e8b6e; box-shadow: 0 0 6px #6e8b6e; }
.lw-dot.bot { background: var(--brass); box-shadow: 0 0 6px rgba(201,162,75,.7); }
.lw-name { flex: 1 1 auto; }
.lw-tag { font-size: .66rem; letter-spacing: .5px; opacity: .6; text-transform: uppercase; }
.lw-kick { background: transparent; color: var(--paper); opacity: .35; font-size: .8rem; padding: .1rem .3rem; }
.lw-kick:active { opacity: .9; }

.lw-addbot { margin-top: .6rem; }
.lw-botbtn { width: 100%; padding: .45rem; border-radius: 9px; font-size: .8rem;
  background: rgba(201,162,75,.12); border: 1px dashed rgba(201,162,75,.45); color: var(--brass); }
.lw-botbtn:active { background: rgba(201,162,75,.24); }
.lw-levels { display: grid; gap: .3rem; }
.lw-level { display: grid; gap: .1rem; text-align: left; padding: .45rem .55rem; border-radius: 9px;
  background: rgba(255,240,210,.06); border: 1px solid rgba(201,162,75,.3); color: var(--paper); }
.lw-level b { font-size: .84rem; color: var(--brass); }
.lw-level span { font-size: .7rem; opacity: .6; }
.lw-cancel { padding: .35rem; border-radius: 9px; font-size: .76rem;
  background: rgba(0,0,0,.3); border: 1px solid rgba(201,162,75,.2); color: var(--paper); opacity: .8; }

.lw-start {
  width: 100%; font-family: var(--display); font-size: 1.1rem; letter-spacing: .5px; border-radius: 12px;
  padding: .8rem; color: #241405;
  background: linear-gradient(180deg, #e7c46e, var(--brass) 55%, var(--brass-dim));
  box-shadow: 0 3px 0 #6e5320, 0 6px 14px rgba(0,0,0,.4);
}
.lw-start:disabled { filter: grayscale(.55) brightness(.85); box-shadow: none; }
.lw-hint { font-size: .74rem; opacity: .55; }
</style>
