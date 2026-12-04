<script setup>
import { SIZE, premiumAt, LABELS } from '../board-meta.js';
import Tile from './Tile.vue';

const props = defineProps({
  board: { type: Object, default: () => ({}) },      // committed: cell -> {letter,points,blank}
  pending: { type: Object, default: () => ({}) },     // all pending: cell -> {letter,points,blank,by}
  ownPending: { type: Object, default: () => ({}) },  // cell -> tile{id,...} (draggable)
  interactive: { type: Boolean, default: false },
});

const rows = Array.from({ length: SIZE }, (_, r) => r);
const cols = Array.from({ length: SIZE }, (_, c) => c);
const k = (r, c) => `${r},${c}`;
const prem = (r, c) => premiumAt(r, c);
const label = (r, c) => LABELS[prem(r, c)] || '';
</script>

<template>
  <div class="board-frame">
    <div class="board-grid" :class="{ interactive }">
      <template v-for="r in rows" :key="r">
        <div
          v-for="c in cols"
          :key="k(r, c)"
          class="cell"
          :class="['p-' + (prem(r, c) || 'none').toLowerCase()]"
          :data-cell="k(r, c)"
        >
          <!-- premium label, shown only on empty squares -->
          <span v-if="!board[k(r,c)] && !pending[k(r,c)] && label(r,c)" class="plabel">{{ label(r, c) }}</span>

          <!-- committed tile -->
          <Tile v-if="board[k(r,c)]"
            :letter="board[k(r,c)].letter" :points="board[k(r,c)].points" :blank="board[k(r,c)].blank" />

          <!-- pending tile -->
          <div v-else-if="pending[k(r,c)]" class="pend"
            :class="{ mine: ownPending[k(r,c)] }"
            :data-drag="ownPending[k(r,c)] ? '1' : null"
            :data-tile-id="ownPending[k(r,c)]?.id"
            :data-src="ownPending[k(r,c)] ? 'cell:' + k(r,c) : null">
            <Tile :letter="pending[k(r,c)].letter" :points="pending[k(r,c)].points" :blank="pending[k(r,c)].blank" dropIn />
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.board-frame {
  padding: clamp(8px, 2.2cqw, 18px);
  background:
    linear-gradient(135deg, #5a3a22, var(--board-frame) 60%);
  border-radius: 12px;
  box-shadow:
    inset 0 0 0 2px rgba(0,0,0,.35),
    inset 0 2px 6px rgba(255,220,170,.18),
    0 18px 40px rgba(0,0,0,.55);
  width: 100%;
}
.board-grid {
  container-type: inline-size;
  display: grid;
  grid-template-columns: repeat(15, 1fr);
  gap: 2px;
  background: var(--board-line);
  border: 2px solid var(--board-line);
  border-radius: 4px;
  aspect-ratio: 1;
  width: 100%;
}
.cell {
  position: relative;
  aspect-ratio: 1;
  font-size: 6.4cqw;             /* drives tile + label sizing */
  display: grid; place-items: center;
  background: var(--board-base);
  overflow: hidden;
}
.p-tw { background: var(--tw); }
.p-dw { background: var(--dw); }
.p-tl { background: var(--tl); }
.p-dl { background: var(--dl); }
.p-star { background: var(--dw); }

.plabel {
  font-family: var(--serif);
  font-size: 1.12cqw;            /* scales with the board; sized so 6-char words fit */
  font-weight: 700;
  line-height: 1.04;
  text-align: center;
  white-space: pre-line;
  letter-spacing: 0;
  padding: 0 4%;                 /* keep words off the cell edges */
  max-width: 100%;
  color: rgba(30, 18, 8, .72);
}
.p-tw .plabel, .p-tl .plabel { color: rgba(255, 245, 230, .92); }
.p-star .plabel { font-size: 4.6cqw; color: #6e2114; }

.cell :deep(.tile) { width: 92%; height: 92%; }

.pend { width: 92%; height: 92%; }
.pend :deep(.tile) {
  width: 100%; height: 100%;
  outline: 2px solid rgba(201,162,75,.9);
  box-shadow: 0 0 0 2px rgba(201,162,75,.35), 0 10px 16px rgba(0,0,0,.45);
}
.pend.mine :deep(.tile) { cursor: grab; outline-color: #ffd873; }
.interactive .cell { cursor: pointer; }
</style>
