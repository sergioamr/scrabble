<script setup>
import { ref, watch } from 'vue';
import Tile from './Tile.vue';
import { createAndJoin, join, fetchSeats } from '../store.js';

const VALUES = { A:1,B:3,C:3,D:2,E:1,F:4,G:2,H:4,I:1,J:8,K:5,L:1,M:3,N:1,O:1,P:3,Q:10,R:1,S:1,T:1,U:1,V:4,W:4,X:8,Y:4,Z:10 };
const hero = 'PARLOUR'.split('').map((L) => ({ L, p: VALUES[L] }));

const mode = ref(null);       // null | 'create' | 'join'
const joinRole = ref(null);   // (join only) null | 'player' | 'observer'
const name = ref(localStorage.getItem('scrabble.name') || '');
const code = ref('');
const busy = ref(false);
const seats = ref([]);        // existing seats in the room (for resume-on-another-phone)

// Shared invite link (?room=NNNN) drops you straight into the join flow.
const invited = new URLSearchParams(location.search).get('room');
if (invited && /^\d{3,6}$/.test(invited)) { mode.value = 'join'; code.value = invited; }

// While joining, surface the seats already in the room (to resume a seat).
watch([code, mode], async () => {
  seats.value = [];
  if (mode.value !== 'join') return;
  const c = code.value.trim();
  if (c.length < 3) return;
  const r = await fetchSeats(c);
  if (code.value.trim() === c) seats.value = r.seats || [];
});

function back() { mode.value = null; joinRole.value = null; }
function backToRole() { joinRole.value = null; }

// Create a game — you're the host, seated as a player. A board can join later
// as an Observer using the room code.
async function createGame() {
  if (!name.value.trim()) return;
  localStorage.setItem('scrabble.name', name.value.trim());
  busy.value = true;
  await createAndJoin({ role: 'player', name: name.value.trim() });
  busy.value = false;
}

async function resumeSeat(p) {
  busy.value = true;
  localStorage.setItem('scrabble.name', p.name);
  await join({ code: code.value.trim(), role: 'player', name: p.name, playerId: p.id });
  busy.value = false;
}
async function joinAsPlayer() {
  if (!name.value.trim() || code.value.length < 3) return;
  localStorage.setItem('scrabble.name', name.value.trim());
  busy.value = true;
  await join({ code: code.value.trim(), role: 'player', name: name.value.trim() });
  busy.value = false;
}
// Observer = the board / TV view for this room.
async function joinAsObserver() {
  if (code.value.length < 3) return;
  busy.value = true;
  await join({ code: code.value.trim(), role: 'board' });
  busy.value = false;
}
</script>

<template>
  <div class="landing">
    <header class="hero">
      <div class="kicker pill">EST. 1953 · HOUSE RULES</div>
      <div class="tiles">
        <div v-for="(t, i) in hero" :key="i" class="ht" :style="{ animationDelay: i * 70 + 'ms' }">
          <Tile :letter="t.L" :points="t.p" dropIn />
        </div>
      </div>
      <h1 class="wordmark sub">SCRABBLE</h1>
      <p class="tag muted">Start a game, share the room, and gather round.</p>
    </header>

    <main class="panel">
      <transition name="swap" mode="out-in">
        <!-- 1. create or join -->
        <div v-if="!mode" key="choose" class="choose">
          <button class="choice" @click="mode = 'create'">
            <span class="big">🎲</span>
            <span class="ctitle">Create a game</span>
            <span class="cdesc">Start a new room — you’ll get a code to share</span>
          </button>
          <button class="choice" @click="mode = 'join'">
            <span class="big">🔗</span>
            <span class="ctitle">Join a game</span>
            <span class="cdesc">Have a room code? Join as a player or the board</span>
          </button>
        </div>

        <!-- 2a. create -> host as a player -->
        <div v-else-if="mode === 'create'" key="create" class="form">
          <h2>Create a game</h2>
          <input v-model="name" maxlength="20" placeholder="your name" class="field" @keyup.enter="createGame" />
          <button class="btn block" :disabled="busy || !name.trim()" @click="createGame">Create &amp; take a seat</button>
          <p class="hint muted">You’ll get a room code to share. A tablet can join as the board.</p>
          <button class="link" @click="back">← back</button>
        </div>

        <!-- 2b. join -> enter a code, then pick a role -->
        <div v-else key="join" class="form">
          <h2>Join a game</h2>
          <input v-model="code" inputmode="numeric" maxlength="6" placeholder="room code" class="field" />

          <template v-if="code.trim().length >= 3">
            <!-- pick player vs observer -->
            <div v-if="!joinRole" class="roles">
              <div class="roles-label muted">How are you joining?</div>
              <button class="role" @click="joinRole = 'player'">
                <span class="rbig">🁢</span>
                <span class="rtitle">As a Player</span>
                <span class="rdesc">Hold letters on this phone &amp; take turns</span>
              </button>
              <button class="role" @click="joinRole = 'observer'">
                <span class="rbig">📺</span>
                <span class="rtitle">As an Observer</span>
                <span class="rdesc">This device becomes the shared board</span>
              </button>
            </div>

            <!-- player: resume a seat or take a new one -->
            <div v-else-if="joinRole === 'player'" class="subform">
              <div v-if="seats.length" class="seats">
                <div class="seats-label muted">Tap your seat to rejoin</div>
                <button
                  v-for="p in seats" :key="p.id"
                  class="seat" :class="{ off: !p.connected }"
                  :disabled="busy" @click="resumeSeat(p)"
                >
                  <span class="seat-dot" :class="{ on: p.connected }" />
                  <span class="seat-name">{{ p.name }}</span>
                  <span class="seat-score">{{ p.score }}</span>
                </button>
                <div class="or"><span>or join as someone new</span></div>
              </div>
              <input v-model="name" maxlength="20" placeholder="your name" class="field" @keyup.enter="joinAsPlayer" />
              <button class="btn block" :disabled="busy || !name.trim()" @click="joinAsPlayer">Sit down</button>
              <button class="link" @click="backToRole">← player or observer</button>
            </div>

            <!-- observer: become the board -->
            <div v-else class="subform">
              <p class="obs muted">This device shows the board for everyone at the table.</p>
              <button class="btn block" :disabled="busy" @click="joinAsObserver">Become the board</button>
              <button class="link" @click="backToRole">← player or observer</button>
            </div>
          </template>

          <button v-if="code.trim().length < 3" class="link" @click="back">← back</button>
        </div>
      </transition>
    </main>
    <footer class="foot muted">engineer.blue · a rainy-day build</footer>
  </div>
</template>

<style scoped>
.landing { min-height: 100dvh; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 2rem 1.2rem; gap: 1.6rem; }
.hero { text-align: center; }
.kicker { display: inline-block; margin-bottom: 1.1rem; }
.tiles { display: flex; gap: .4rem; justify-content: center; flex-wrap: wrap; }
.ht { width: clamp(38px, 9vw, 66px); height: clamp(38px, 9vw, 66px); font-size: clamp(28px, 7vw, 52px); animation: drop-in .5s cubic-bezier(.2,1.3,.5,1) both; }
.sub { font-size: clamp(1.6rem, 6vw, 3rem); margin-top: 1rem; letter-spacing: 3px; }
.tag { margin: .6rem 0 0; font-size: clamp(.85rem, 2.4vw, 1.05rem); font-style: italic; }

.panel { width: min(440px, 100%); }
.choose { display: grid; gap: 1rem; }
.choice {
  display: grid; gap: .25rem; text-align: left;
  padding: 1.2rem 1.3rem; border-radius: 14px;
  background: linear-gradient(180deg, rgba(255,240,210,.08), rgba(0,0,0,.22));
  border: 1px solid rgba(201,162,75,.25);
  color: var(--paper);
  transition: transform .12s ease, border-color .2s ease, background .2s ease;
}
.choice:active { transform: scale(.98); }
.choice:hover { border-color: var(--brass); background: linear-gradient(180deg, rgba(201,162,75,.16), rgba(0,0,0,.2)); }
.big { font-size: 1.8rem; }
.ctitle { font-family: var(--display); font-size: 1.15rem; color: var(--brass); }
.cdesc { font-size: .85rem; opacity: .7; }

.form { display: grid; gap: .9rem; padding: 1.4rem; border-radius: 16px;
  background: linear-gradient(180deg, rgba(255,240,210,.06), rgba(0,0,0,.25));
  border: 1px solid rgba(201,162,75,.22); animation: fade-up .3s ease both; }
.form h2 { font-family: var(--display); color: var(--brass); font-size: 1.3rem; text-align: center; }
.field {
  font-family: var(--serif); font-size: 1.1rem; text-align: center;
  padding: .8rem 1rem; border-radius: 10px;
  background: var(--paper); color: var(--ink); border: 2px solid transparent; outline: none;
}
.field:focus { border-color: var(--brass); }
.block { width: 100%; }
.hint, .obs { font-size: .76rem; text-align: center; }
.obs { margin: 0; }

.roles { display: grid; gap: .7rem; animation: fade-up .25s ease both; }
.roles-label { text-align: center; font-size: .82rem; }
.role {
  display: grid; grid-template-columns: auto 1fr; grid-template-rows: auto auto;
  column-gap: .8rem; align-items: center; text-align: left;
  padding: .9rem 1rem; border-radius: 12px;
  background: linear-gradient(180deg, rgba(255,240,210,.08), rgba(0,0,0,.2));
  border: 1px solid rgba(201,162,75,.28); color: var(--paper);
  transition: transform .12s ease, border-color .2s ease, background .2s ease;
}
.role:active { transform: scale(.98); }
.role:hover { border-color: var(--brass); }
.rbig { grid-row: 1 / 3; font-size: 1.7rem; }
.rtitle { font-family: var(--display); color: var(--brass); font-size: 1.05rem; }
.rdesc { font-size: .78rem; opacity: .7; }

.subform { display: grid; gap: .9rem; animation: fade-up .25s ease both; }
.or { display: flex; align-items: center; gap: .6rem; opacity: .6; font-size: .85rem; }
.or::before, .or::after { content: ''; flex: 1; height: 1px; background: rgba(201,162,75,.3); }
.seats { display: grid; gap: .5rem; }
.seats-label { font-size: .78rem; text-align: center; letter-spacing: .3px; }
.seat {
  display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: .6rem;
  padding: .7rem .9rem; border-radius: 10px; text-align: left;
  background: linear-gradient(180deg, rgba(255,240,210,.09), rgba(0,0,0,.2));
  border: 1px solid rgba(201,162,75,.3); color: var(--paper);
}
.seat:active { transform: scale(.99); }
.seat.off { opacity: .65; }
.seat-dot { width: 9px; height: 9px; border-radius: 50%; background: #7a4a3a; }
.seat-dot.on { background: #6e8b6e; box-shadow: 0 0 6px #6e8b6e; }
.seat-name { font-weight: 600; }
.seat-score { font-family: var(--display); color: var(--brass); font-size: 1.2rem; }
.link { background: none; color: var(--brass); opacity: .8; font-size: .9rem; padding: .3rem; }
.foot { font-size: .75rem; letter-spacing: .5px; }

.swap-enter-active, .swap-leave-active { transition: all .2s ease; }
.swap-enter-from { opacity: 0; transform: translateY(10px); }
.swap-leave-to { opacity: 0; transform: translateY(-10px); }
</style>
