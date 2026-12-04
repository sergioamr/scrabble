<script setup>
// How much the dictionary joins in, decided by the table. Presets first, because
// most of the time "how do we want to play tonight" is one tap, not four.
import { computed } from 'vue';
import { actions } from '../store.js';

const props = defineProps({ view: Object, compact: { type: Boolean, default: false } });
const s = computed(() => props.view?.settings || {});

const PRESETS = [
  {
    key: 'house',
    name: 'House rules',
    blurb: 'Play freely. The dictionary only speaks when someone challenges.',
    settings: { validate: 'challenge', coach: false, hints: false, defs: true },
  },
  {
    key: 'learning',
    name: 'Learning',
    blurb: 'Bad words are blocked, and you are told the best move you missed.',
    settings: { validate: 'strict', coach: true, hints: true, defs: true },
  },
  {
    key: 'relaxed',
    name: 'Anything goes',
    blurb: 'No checking at all — the board is just a scorekeeper.',
    settings: { validate: 'off', coach: false, hints: false, defs: false },
  },
];

const activePreset = computed(() => PRESETS.find((p) =>
  Object.entries(p.settings).every(([k, v]) => s.value[k] === v))?.key || null);

const MODES = [
  { key: 'challenge', label: 'On challenge', blurb: 'Words are only looked up when somebody doubts one.' },
  { key: 'strict', label: 'Strict', blurb: 'A word that is not in the dictionary cannot be played.' },
  { key: 'warn', label: 'Warn', blurb: 'You are told it is not a word, but may play it anyway.' },
  { key: 'off', label: 'Off', blurb: 'No dictionary at all.' },
];

const TOGGLES = [
  { key: 'defs', label: 'Show definitions', blurb: 'Look up the words as they are played.' },
  { key: 'coach', label: 'Best move you missed', blurb: 'After your turn, reveal the highest-scoring play you had.' },
  { key: 'hints', label: 'Allow hints', blurb: 'A button that finds a word you could play.' },
  { key: 'challengePenalty', label: 'Failed challenge costs a turn', blurb: 'The official rule.' },
];

const apply = (patch) => actions.settings(patch);
</script>

<template>
  <div class="rs" :class="{ compact }">
    <div class="rs-label">HOW WE PLAY</div>

    <div class="rs-presets">
      <button
        v-for="p in PRESETS" :key="p.key"
        class="rs-preset" :class="{ on: activePreset === p.key }"
        @click="apply(p.settings)"
      >
        <b>{{ p.name }}</b>
        <span>{{ p.blurb }}</span>
      </button>
    </div>

    <details class="rs-more">
      <summary>Fine tune</summary>

      <div class="rs-sub">DICTIONARY</div>
      <div class="rs-modes">
        <button
          v-for="m in MODES" :key="m.key"
          class="rs-mode" :class="{ on: s.validate === m.key }"
          :title="m.blurb"
          @click="apply({ validate: m.key })"
        >{{ m.label }}</button>
      </div>
      <p class="rs-blurb">{{ MODES.find(m => m.key === s.validate)?.blurb }}</p>

      <label v-for="t in TOGGLES" :key="t.key" class="rs-toggle">
        <input type="checkbox" :checked="!!s[t.key]" @change="apply({ [t.key]: $event.target.checked })" />
        <span class="rs-tlabel">{{ t.label }}<i>{{ t.blurb }}</i></span>
      </label>
    </details>
  </div>
</template>

<style scoped>
.rs { background: rgba(0,0,0,.22); border-radius: 12px; padding: .7rem .8rem; text-align: left; }
.rs-label { font-family: var(--display); font-size: .64rem; letter-spacing: 2px; color: var(--brass); margin-bottom: .5rem; }

.rs-presets { display: grid; gap: .4rem; }
.rs-preset {
  display: grid; gap: .12rem; text-align: left; padding: .5rem .6rem; border-radius: 10px;
  background: rgba(255,240,210,.05); border: 1px solid rgba(201,162,75,.22); color: var(--paper);
}
.rs-preset b { font-size: .88rem; }
.rs-preset span { font-size: .72rem; opacity: .6; line-height: 1.35; }
.rs-preset.on { border-color: var(--brass); background: rgba(201,162,75,.18); }
.rs-preset.on b { color: var(--brass); }

.rs-more { margin-top: .6rem; }
.rs-more summary { font-size: .76rem; opacity: .65; cursor: pointer; padding: .25rem 0; }
.rs-sub { font-family: var(--display); font-size: .6rem; letter-spacing: 2px; color: var(--brass);
  opacity: .8; margin: .5rem 0 .35rem; }

.rs-modes { display: flex; flex-wrap: wrap; gap: .3rem; }
.rs-mode { flex: 1 1 auto; padding: .35rem .5rem; border-radius: 999px; font-size: .74rem;
  background: rgba(0,0,0,.3); border: 1px solid rgba(201,162,75,.25); color: var(--paper); }
.rs-mode.on { border-color: var(--brass); background: rgba(201,162,75,.22); color: var(--brass); }
.rs-blurb { font-size: .71rem; opacity: .55; margin: .35rem 0 .6rem; line-height: 1.4; }

.rs-toggle { display: flex; align-items: flex-start; gap: .5rem; padding: .3rem 0; cursor: pointer; }
.rs-toggle input { margin-top: .25rem; accent-color: var(--brass); flex: 0 0 auto; }
.rs-tlabel { display: grid; font-size: .8rem; }
.rs-tlabel i { font-size: .7rem; opacity: .55; font-style: normal; }
</style>
