<script setup>
// The dictionary page. Shows one or more words with their definitions, looked
// up from our own server — nothing leaves the house.
import { ref, watch } from 'vue';
import { defineWords, acceptHouseWord } from '../store.js';

const props = defineProps({
  words: { type: Array, default: () => [] },
  title: { type: String, default: '' },
  note: { type: String, default: '' },
  tone: { type: String, default: 'neutral' }, // neutral | good | bad
  // Offer "we'll allow it" for words the lexicon rejects.
  allowHouse: { type: Boolean, default: false },
  // An optional action on the card: "play it anyway", "take it back anyway".
  confirmLabel: { type: String, default: '' },
});
const emit = defineEmits(['close', 'housed', 'confirm']);

const entries = ref([]);
const loading = ref(true);
const housed = ref([]);

watch(() => props.words, async (words) => {
  loading.value = true;
  entries.value = await defineWords(words || []);
  loading.value = false;
}, { immediate: true });

async function allow(word) {
  const res = await acceptHouseWord(word);
  if (res.added || res.word) {
    housed.value.push(word);
    emit('housed', word);
  }
}
</script>

<template>
  <div class="wc-backdrop" @click.self="emit('close')">
    <div class="wc-card" :class="tone">
      <button class="wc-x" @click="emit('close')">✕</button>
      <div class="wc-kicker pill">{{ title || 'THE DICTIONARY' }}</div>
      <p v-if="note" class="wc-note">{{ note }}</p>

      <div v-if="loading" class="wc-loading">Looking it up…</div>

      <div v-else class="wc-entries">
        <article v-for="e in entries" :key="e.word" class="wc-entry">
          <header class="wc-head">
            <h3 class="wc-word">{{ e.word }}</h3>
            <span class="wc-badge" :class="e.valid ? 'ok' : 'no'">
              {{ e.valid ? (e.house ? 'house word' : 'in the dictionary') : 'not a word' }}
            </span>
          </header>

          <p v-if="e.form && e.base" class="wc-form">{{ e.form }} <b>{{ e.base }}</b></p>

          <ol v-if="e.defs.length" class="wc-defs">
            <li v-for="(d, i) in e.defs" :key="i">
              <span v-if="d.pos" class="wc-pos">{{ d.pos }}</span>
              <span class="wc-gloss">{{ d.gloss }}</span>
              <span v-if="d.example" class="wc-ex">“{{ d.example }}”</span>
            </li>
          </ol>

          <p v-else-if="e.valid" class="wc-nodef">
            A legal word, but our dictionary has no definition for it — one of Scrabble’s
            wonderful obscurities.
          </p>
          <p v-else class="wc-nodef">Not in the lexicon.</p>

          <button
            v-if="allowHouse && !e.valid && !housed.includes(e.word)"
            class="wc-allow" @click="allow(e.word)"
          >＋ We allow it — add {{ e.word }} to our house words</button>
          <p v-else-if="housed.includes(e.word)" class="wc-housed">✓ Added to your house words</p>
        </article>
      </div>

      <button v-if="confirmLabel" class="wc-confirm" @click="emit('confirm')">{{ confirmLabel }}</button>
      <button class="wc-done" :class="{ secondary: confirmLabel }" @click="emit('close')">
        {{ confirmLabel ? 'Never mind' : 'Close' }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.wc-backdrop {
  position: fixed; inset: 0; z-index: 90;
  display: grid; place-items: center; padding: 1.1rem;
  background: rgba(12, 8, 4, .74); backdrop-filter: blur(3px);
  animation: fade-up .2s ease both;
}
.wc-card {
  position: relative; width: min(460px, 100%); max-height: 86dvh; overflow: auto;
  display: grid; gap: .75rem;
  padding: 1.3rem 1.2rem calc(1.1rem + env(safe-area-inset-bottom));
  border-radius: 18px;
  background: linear-gradient(180deg, rgba(255,240,210,.09), rgba(0,0,0,.4));
  border: 1px solid rgba(201,162,75,.35);
  box-shadow: 0 20px 60px rgba(0,0,0,.6);
}
.wc-card.good { border-color: rgba(110,139,110,.6); }
.wc-card.bad { border-color: rgba(214,138,120,.6); }
.wc-x { position: absolute; top: .6rem; right: .6rem; width: 30px; height: 30px; border-radius: 8px;
  background: rgba(0,0,0,.3); color: var(--paper); }
.wc-kicker { justify-self: center; }
.wc-note { text-align: center; font-size: .88rem; opacity: .85; margin: 0; }
.wc-loading { text-align: center; opacity: .6; padding: 1rem; }

.wc-entries { display: grid; gap: .7rem; }
.wc-entry { background: rgba(0,0,0,.24); border-radius: 12px; padding: .8rem .85rem; }
.wc-head { display: flex; align-items: baseline; justify-content: space-between; gap: .6rem; flex-wrap: wrap; }
.wc-word { font-family: var(--display); font-size: 1.6rem; letter-spacing: 2px; color: var(--brass); }
.wc-badge { font-size: .66rem; letter-spacing: 1px; text-transform: uppercase;
  padding: .15rem .5rem; border-radius: 999px; border: 1px solid; }
.wc-badge.ok { color: #a8c8a0; border-color: rgba(110,139,110,.6); background: rgba(110,139,110,.15); }
.wc-badge.no { color: #f0c9bf; border-color: rgba(214,138,120,.6); background: rgba(156,51,36,.2); }
.wc-form { font-size: .78rem; opacity: .7; margin: .3rem 0 0; font-style: italic; }
.wc-form b { color: var(--brass); font-style: normal; }

.wc-defs { margin: .5rem 0 0; padding-left: 1.1rem; display: grid; gap: .5rem; }
.wc-defs li { font-size: .88rem; line-height: 1.45; }
.wc-pos { display: inline-block; margin-right: .35rem; font-style: italic; opacity: .6; font-size: .8rem; }
.wc-gloss { opacity: .95; }
.wc-ex { display: block; margin-top: .2rem; font-size: .8rem; opacity: .6; font-style: italic; }
.wc-nodef { margin: .5rem 0 0; font-size: .82rem; opacity: .6; }

.wc-allow { margin-top: .7rem; width: 100%; padding: .5rem; border-radius: 9px; font-size: .8rem;
  background: rgba(201,162,75,.14); border: 1px solid rgba(201,162,75,.45); color: var(--brass); }
.wc-allow:active { background: rgba(201,162,75,.26); }
.wc-housed { margin: .6rem 0 0; font-size: .8rem; color: #a8c8a0; }

.wc-done {
  width: 100%; font-family: var(--display); font-size: 1rem; border-radius: 11px; padding: .65rem;
  color: #241405; background: linear-gradient(180deg, #e7c46e, var(--brass) 55%, var(--brass-dim));
  box-shadow: 0 3px 0 #6e5320;
}
.wc-done.secondary {
  background: transparent; color: var(--brass); border: 1.5px solid var(--brass-dim); box-shadow: none;
  font-size: .9rem; padding: .5rem;
}
.wc-confirm {
  width: 100%; font-family: var(--display); font-size: 1rem; border-radius: 11px; padding: .65rem;
  color: #f6efdc; background: linear-gradient(180deg, #d98b78, var(--tw));
  box-shadow: 0 3px 0 #5e1c14;
}
</style>
