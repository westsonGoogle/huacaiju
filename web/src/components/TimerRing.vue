<script setup lang="ts">
import { computed } from 'vue';

const props = withDefaults(
  defineProps<{
    remainingMs: number;
    totalMs: number;
    size?: number;
    tone?: 'normal' | 'light';
  }>(),
  { size: 64, tone: 'normal' },
);

const R = 25;
const C = 2 * Math.PI * R;
const fraction = computed(() => {
  if (!props.totalMs || props.totalMs <= 0) return 0;
  return Math.max(0, Math.min(1, props.remainingMs / props.totalMs));
});
const dash = computed(() => C * fraction.value);
const secs = computed(() => Math.max(0, Math.ceil(props.remainingMs / 1000)));
const urgent = computed(() => props.remainingMs <= 10_000 && props.remainingMs > 0);
const ringColor = computed(() => {
  if (props.tone === 'light') return urgent.value ? '#FF5A3C' : '#FFD23F';
  return urgent.value ? 'var(--coral)' : 'var(--ink)';
});
</script>

<template>
  <div
    class="timer-ring"
    :class="{ urgent, light: tone === 'light' }"
    :style="{ width: `${size}px`, height: `${size}px` }"
    role="timer"
    :aria-label="`剩余 ${secs} 秒`"
  >
    <svg viewBox="0 0 64 64">
      <circle cx="32" cy="32" :r="R" class="track" />
      <circle
        cx="32"
        cy="32"
        :r="R"
        class="bar"
        :style="{ stroke: ringColor, strokeDasharray: `${dash} ${C}` }"
        transform="rotate(-90 32 32)"
      />
    </svg>
    <span class="num" :style="{ fontSize: `${Math.round(size * 0.36)}px` }">{{ secs }}</span>
  </div>
</template>

<style scoped>
.timer-ring {
  position: relative;
  flex: none;
  display: grid;
  place-items: center;
}
.timer-ring svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.track {
  fill: none;
  stroke: rgba(33, 28, 23, 0.12);
  stroke-width: 5;
}
.bar {
  fill: none;
  stroke-width: 5;
  stroke-linecap: round;
  transition: stroke-dasharray 0.25s linear, stroke 0.2s ease;
}
.num {
  position: relative;
  font-family: var(--font-body);
  font-weight: 900;
  letter-spacing: -0.03em;
  line-height: 1;
  color: var(--ink);
}
.light .track { stroke: rgba(255, 255, 255, 0.18); }
.light .num { color: #fff; }
.urgent .num { color: var(--coral); }
.urgent { animation: pulse-ring 1s ease-in-out infinite; }
@keyframes pulse-ring {
  0%, 100% { transform: scale(1); }
  50% { transform: scale(1.08); }
}
</style>
