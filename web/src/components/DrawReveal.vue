<script setup>
import Tile from './Tile.vue';

// Shows the first-turn tile draw: every player's pulled tile, winner highlighted.
const props = defineProps({ draw: { type: Object, required: true } });
const emit = defineEmits(['close']);

// Official order: a blank leads, then closest to "A" (A, B, C…).
const rank = (d) => (d.blank ? -1 : d.letter.charCodeAt(0));
const sorted = [...(props.draw.draws || [])].sort((a, b) => rank(a) - rank(b));
</script>

<template>
  <div class="overlay" @click.self="emit('close')">
    <div class="card">
      <div class="kicker">TILE DRAW</div>
      <h2>Who goes first?</h2>
      <p class="muted sub">Closest to “A” leads · a blank beats any letter</p>

      <div class="rows">
        <div
          v-for="d in sorted" :key="d.playerId"
          class="row" :class="{ win: d.playerId === draw.winnerId }"
        >
          <span class="nm">{{ d.name }}</span>
          <span class="tw"><Tile :letter="d.blank ? ' ' : d.letter" :points="d.points" :blank="d.blank" dropIn /></span>
          <span class="badge" v-if="d.playerId === draw.winnerId">FIRST</span>
        </div>
      </div>

      <div class="verdict"><b>{{ draw.winnerName }}</b> goes first 🎲</div>
      <button class="btn block" @click="emit('close')">Let’s play</button>
    </div>
  </div>
</template>

<style scoped>
.overlay { position: fixed; inset: 0; z-index: 80; display: grid; place-items: center;
  background: rgba(10,6,2,.72); backdrop-filter: blur(3px); padding: 1.2rem; animation: fade-up .2s ease both; }
.card { width: min(420px, 100%); text-align: center; padding: 1.5rem 1.3rem;
  border-radius: 18px; background: linear-gradient(180deg, var(--walnut-lite), var(--walnut));
  border: 1px solid rgba(201,162,75,.35); box-shadow: 0 20px 50px rgba(0,0,0,.6); }
.kicker { font-family: var(--display); font-size: .68rem; letter-spacing: 3px; color: #e7c46e; opacity: .85; }
.card h2 { font-family: var(--display); color: var(--paper); font-size: 1.6rem; margin: .2rem 0 0; }
.sub { font-size: .8rem; font-style: italic; margin: 0 0 1rem; }
.rows { display: grid; gap: .5rem; margin-bottom: 1rem; }
.row { display: grid; grid-template-columns: 1fr auto auto; align-items: center; gap: .7rem;
  padding: .45rem .7rem; border-radius: 12px; background: rgba(0,0,0,.22); border: 1px solid transparent; }
.row.win { border-color: var(--brass); background: rgba(201,162,75,.16); }
.nm { text-align: left; font-weight: 600; color: var(--paper); }
.tw { width: clamp(34px, 11vw, 46px); height: clamp(34px, 11vw, 46px); font-size: clamp(34px, 11vw, 46px); }
.badge { font-family: var(--display); font-size: .62rem; letter-spacing: 1px; color: #241405;
  background: var(--brass); padding: .15rem .4rem; border-radius: 6px; }
.verdict { font-size: 1.05rem; color: var(--paper); margin-bottom: 1rem; }
.verdict b { color: var(--brass); }
.block { width: 100%; }
</style>
