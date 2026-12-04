<script setup>
import { computed } from 'vue';
import { store, leave } from '../store.js';

// Final-standings overlay shown when a game ends. "THE END" splash + leaderboard.
const props = defineProps({ view: { type: Object, required: true } });
const emit = defineEmits(['close']);

const ranked = computed(() =>
  [...(props.view.players || [])].sort((a, b) => b.score - a.score));
const medal = (i) => ['🥇', '🥈', '🥉'][i] || `${i + 1}`;
const reason = computed(() => ({
  all_passed: 'Everyone passed — no moves left',
  played_out: 'The tiles ran out',
  manual: 'Called by the table',
}[props.view.endReason] || ''));
</script>

<template>
  <div class="over">
    <div class="end-splash">THE&nbsp;END</div>

    <div class="board-card">
      <div class="lead-title">FINAL STANDINGS</div>
      <div class="rows">
        <div
          v-for="(p, i) in ranked" :key="p.id"
          class="row" :class="{ first: i === 0, me: p.id === store.playerId }"
          :style="{ animationDelay: i * 80 + 'ms' }"
        >
          <span class="rank">{{ medal(i) }}</span>
          <span class="nm">{{ p.name }}<span v-if="p.id === store.playerId" class="you"> (you)</span></span>
          <span class="sc">{{ p.score }}</span>
        </div>
      </div>
      <div class="reason" v-if="reason">{{ reason }} · leftover tiles tallied</div>

      <div class="acts">
        <button class="btn ghost" @click="emit('close')">View board</button>
        <button class="btn" @click="leave">Leave game</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.over {
  position: fixed; inset: 0; z-index: 90; display: flex; flex-direction: column;
  align-items: center; justify-content: center; gap: 1.4rem; padding: 1.4rem;
  background: radial-gradient(120% 90% at 50% 10%, rgba(40,26,10,.92), rgba(8,5,2,.96));
  backdrop-filter: blur(4px); animation: fade-up .25s ease both;
}
.end-splash {
  font-family: var(--display); letter-spacing: 6px; line-height: .9;
  font-size: clamp(3.2rem, 18vw, 8rem); color: var(--brass);
  text-shadow: 0 4px 0 #3a2a10, 0 14px 34px rgba(0,0,0,.6);
  animation: drop-in .55s cubic-bezier(.2,1.3,.5,1) both;
}
.board-card {
  width: min(440px, 100%); padding: 1.3rem; border-radius: 18px;
  background: linear-gradient(180deg, var(--walnut-lite), var(--walnut));
  border: 1px solid rgba(201,162,75,.35); box-shadow: 0 20px 50px rgba(0,0,0,.6);
}
.lead-title { font-family: var(--display); font-size: .7rem; letter-spacing: 3px; color: #e7c46e; text-align: center; opacity: .85; margin-bottom: .8rem; }
.rows { display: grid; gap: .45rem; }
.row {
  display: grid; grid-template-columns: 2rem 1fr auto; align-items: center; gap: .7rem;
  padding: .55rem .8rem; border-radius: 12px; background: rgba(0,0,0,.22);
  border: 1px solid transparent; animation: fade-up .3s ease both;
}
.row.first { border-color: var(--brass); background: rgba(201,162,75,.18); }
.row.me .nm { color: var(--brass); }
.rank { font-size: 1.2rem; text-align: center; }
.row.first .rank { font-size: 1.4rem; }
.nm { font-weight: 600; color: var(--paper); }
.you { opacity: .6; font-weight: 400; font-size: .8rem; }
.sc { font-family: var(--display); color: var(--brass); font-size: 1.4rem; }
.reason { text-align: center; font-size: .76rem; opacity: .6; margin-top: .8rem; }
.acts { display: grid; grid-template-columns: 1fr 1fr; gap: .6rem; margin-top: 1.1rem; }
.acts .btn { width: 100%; }
</style>
