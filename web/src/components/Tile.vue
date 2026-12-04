<script setup>
const props = defineProps({
  letter: { type: String, default: ' ' },
  points: { type: Number, default: 0 },
  blank: { type: Boolean, default: false },
  dropIn: { type: Boolean, default: false },
});
</script>

<template>
  <div class="tile" :class="{ blank, animate: dropIn }">
    <span class="ch">{{ (letter || ' ').toUpperCase().trim() }}</span>
    <span v-if="!blank && points > 0" class="pt">{{ points }}</span>
  </div>
</template>

<style scoped>
.tile { width: 100%; height: 100%; font-size: 62%; }
.ch { transform: translateY(-3%); }
.animate { animation: drop-in .32s cubic-bezier(.2, 1.3, .5, 1) both; }
</style>
