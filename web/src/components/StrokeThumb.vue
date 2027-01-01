<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import type { Stroke } from '../../../shared/types';
import { renderStrokes } from '../lib/render';

const props = withDefaults(defineProps<{ strokes: Stroke[]; res?: number; mirrored?: boolean }>(), {
  res: 480,
  mirrored: false,
});
const canvasRef = ref<HTMLCanvasElement | null>(null);

function draw(): void {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  renderStrokes(ctx, props.strokes, canvas.width, canvas.height, props.mirrored);
}

onMounted(draw);
watch(() => [props.strokes, props.mirrored] as const, draw);
</script>

<template>
  <canvas
    ref="canvasRef"
    class="stroke-thumb"
    :width="res"
    :height="Math.round((res * 3) / 4)"
    :aria-label="`画作回放（${strokes.length} 笔）`"
  />
</template>

<style scoped>
.stroke-thumb {
  display: block;
  width: 100%;
  height: 100%;
  background: #fffdf5;
}
</style>
