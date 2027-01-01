<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { PAPER } from '../../../shared/constants';
import type { Stroke } from '../../../shared/types';
import { renderStrokeSmooth } from '../lib/render';

const props = withDefaults(
  defineProps<{
    strokes: Stroke[];
    res?: number;
    mirrored?: boolean;
  }>(),
  { res: 720, mirrored: false },
);

const canvasRef = ref<HTMLCanvasElement | null>(null);
const playing = ref(false);
const progress = ref(100);
let raf: number | null = null;

const totalPoints = computed(() => props.strokes.reduce((sum, s) => sum + s.pts.length, 0));
const strokeCount = computed(() => props.strokes.length);

function cancel(): void {
  if (raf !== null) {
    cancelAnimationFrame(raf);
    raf = null;
  }
  playing.value = false;
}

/** 画出前 limit 个点（用于逐笔重放）；limit >= totalPoints 时就是完整画作 */
function drawUpTo(limit: number): void {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, w, h);
  if (props.mirrored) {
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
  }
  let left = limit;
  for (const s of props.strokes) {
    if (left <= 0) break;
    if (s.pts.length <= left) {
      renderStrokeSmooth(ctx, s, w, h);
      left -= s.pts.length;
    } else {
      renderStrokeSmooth(ctx, { ...s, pts: s.pts.slice(0, left) }, w, h);
      left = 0;
    }
  }
  ctx.restore();
}

function drawFull(): void {
  cancel();
  progress.value = 100;
  drawUpTo(totalPoints.value);
}

function replay(): void {
  const total = totalPoints.value;
  if (!total) return;
  cancel();
  playing.value = true;
  const duration = Math.min(4200, Math.max(1600, total * 9));
  const start = performance.now();
  const tick = (now: number): void => {
    const ratio = Math.min(1, (now - start) / duration);
    // 缓动，让笔迹一开始快、结尾稍慢
    const eased = 1 - Math.pow(1 - ratio, 2.2);
    const limit = Math.max(1, Math.floor(eased * total));
    progress.value = Math.round(ratio * 100);
    drawUpTo(ratio >= 1 ? total : limit);
    if (ratio < 1) {
      raf = requestAnimationFrame(tick);
    } else {
      raf = null;
      playing.value = false;
      progress.value = 100;
      drawUpTo(total);
    }
  };
  drawUpTo(0);
  raf = requestAnimationFrame(tick);
}

onMounted(drawFull);
onBeforeUnmount(cancel);
watch(
  () => [props.strokes, props.mirrored, props.res],
  drawFull,
);
</script>

<template>
  <div class="replay">
    <canvas
      ref="canvasRef"
      class="replay-canvas"
      :width="res"
      :height="Math.round((res * 3) / 4)"
      :aria-label="`画作回放（${strokeCount} 笔），可重放笔迹`"
    />
    <div class="replay-bar">
      <button
        type="button"
        class="replay-btn"
        :disabled="!totalPoints || playing"
        @click="replay"
      >
        {{ playing ? `重放中 ${progress}%` : totalPoints ? '▶ 重放笔迹' : '没有笔迹' }}
      </button>
      <span v-if="totalPoints" class="replay-hint">看这一笔是怎么画出来的</span>
    </div>
  </div>
</template>

<style scoped>
.replay {
  position: relative;
  width: 100%;
  border-radius: 14px;
  overflow: hidden;
  background: var(--paper);
}
.replay-canvas {
  display: block;
  width: 100%;
  height: auto;
  aspect-ratio: 4 / 3;
}
.replay-bar {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 10px 10px;
  background: var(--paper-2);
  border-top: 2px dashed rgba(33, 28, 23, 0.16);
}
.replay-btn {
  padding: 6px 14px;
  border: 2px solid var(--ink);
  border-radius: 999px;
  background: var(--yellow);
  font-size: 13px;
  font-weight: 900;
  box-shadow: 2px 2px 0 var(--ink);
}
.replay-btn:active:not(:disabled) {
  transform: translate(2px, 2px);
  box-shadow: none;
}
.replay-btn:disabled {
  opacity: 0.6;
  box-shadow: none;
}
.replay-hint {
  font-size: 11px;
  font-weight: 700;
  color: var(--ink-soft);
}
</style>
