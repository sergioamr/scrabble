<script setup>
import { computed, onMounted } from 'vue';
import { store, restore } from './store.js';
import Landing from './components/Landing.vue';
import BoardView from './components/BoardView.vue';
import PlayerView from './components/PlayerView.vue';

onMounted(restore);

const screen = computed(() => {
  if (!store.code || !store.view) return 'landing';
  return store.role === 'board' ? 'board' : 'player';
});
</script>

<template>
  <Landing v-if="screen === 'landing'" />
  <BoardView v-else-if="screen === 'board'" />
  <PlayerView v-else />

  <transition name="toast">
    <div v-if="store.error" class="toast">{{ store.error }}</div>
  </transition>
  <div v-if="!store.connected" class="conn">reconnecting…</div>
</template>

<style scoped>
.toast {
  position: fixed; left: 50%; bottom: 26px; transform: translateX(-50%);
  background: linear-gradient(180deg, #d98b78, var(--tw));
  color: #fff; padding: .7rem 1.2rem; border-radius: 10px; z-index: 50;
  box-shadow: 0 8px 24px rgba(0,0,0,.5); font-weight: 600; max-width: 90vw;
}
.toast-enter-active, .toast-leave-active { transition: all .25s ease; }
.toast-enter-from, .toast-leave-to { opacity: 0; transform: translate(-50%, 12px); }
.conn {
  position: fixed; top: 10px; right: 12px; z-index: 50;
  font-size: .72rem; letter-spacing: .5px; color: #e7c46e;
  background: rgba(0,0,0,.45); padding: .25rem .6rem; border-radius: 999px;
}
</style>
