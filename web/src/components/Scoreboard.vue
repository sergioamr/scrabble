<script setup>
const props = defineProps({
  view: { type: Object, required: true },
  youId: { type: String, default: null },
  compact: { type: Boolean, default: false },
});
</script>

<template>
  <div class="scoreboard" :class="{ compact }">
    <div
      v-for="p in view.players"
      :key="p.id"
      class="player"
      :class="{ active: p.id === view.currentPlayerId, you: p.id === youId, off: !p.connected }"
    >
      <div class="dot" />
      <div class="name">{{ p.name }}<span v-if="p.id === youId" class="me"> · you</span></div>
      <div class="meta">{{ p.tiles }} tiles</div>
      <div class="score">{{ p.score }}</div>
      <div v-if="p.id === view.currentPlayerId && view.status === 'playing'" class="turn-flag">TO PLAY</div>
    </div>
    <div v-if="!view.players.length" class="empty muted">waiting for players…</div>
  </div>
</template>

<style scoped>
.scoreboard { display: flex; flex-direction: column; gap: .5rem; }
.player {
  position: relative;
  display: grid;
  grid-template-columns: auto 1fr auto auto;
  align-items: center;
  gap: .6rem;
  padding: .6rem .8rem;
  border-radius: 10px;
  background: linear-gradient(180deg, rgba(255,240,210,.07), rgba(0,0,0,.18));
  border: 1px solid rgba(201,162,75,.18);
  transition: all .2s ease;
}
.player.active {
  border-color: var(--brass);
  background: linear-gradient(180deg, rgba(201,162,75,.22), rgba(0,0,0,.2));
  box-shadow: 0 0 0 1px rgba(201,162,75,.4), 0 6px 18px rgba(0,0,0,.4);
}
.player.off { opacity: .5; }
.dot { width: 9px; height: 9px; border-radius: 50%; background: #6e8b6e; box-shadow: 0 0 6px #6e8b6e; }
.player.off .dot { background: #7a4a3a; box-shadow: none; }
.name { font-weight: 600; font-size: 1rem; }
.me { color: var(--brass); font-size: .8rem; }
.meta { font-size: .72rem; opacity: .6; }
.score {
  font-family: var(--display);
  font-size: 1.5rem;
  color: var(--brass);
  min-width: 2.2ch; text-align: right;
  text-shadow: 0 2px 0 #2c1c0f;
}
.compact .score { font-size: 1.15rem; }
.compact .player { padding: .4rem .6rem; }
.turn-flag {
  position: absolute; top: -8px; right: 10px;
  font-family: var(--display); font-size: .55rem; letter-spacing: 1px;
  background: var(--brass); color: #241405; padding: .12rem .45rem; border-radius: 999px;
}
.empty { padding: .8rem; }
</style>
