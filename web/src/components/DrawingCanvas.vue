<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { PAPER } from '../../../shared/constants';
import type { DrawOp, Pt, Stroke, Tool } from '../../../shared/types';
import { LOGICAL_W, renderStrokes } from '../lib/render';

const props = defineProps<{
  editable: boolean;
  /** 来自房间状态的快照（新回合 / 重连时用） */
  strokes: Stroke[];
  /** 变化时从快照重新加载（parent 用 回合+重连次数 组成） */
  reloadKey: string | number;
  tool: Tool;
  color: string;
  size: number;
  /** 镜像画：画布视觉左右翻转（画手反着画） */
  mirrored?: boolean;
  /** 本回合最多几笔；0 = 不限制 */
  maxStrokes?: number;
}>();

const emit = defineEmits<{ (e: 'op', op: DrawOp): void; (e: 'count', count: number): void }>();

const wrapRef = ref<HTMLDivElement | null>(null);
const canvasRef = ref<HTMLCanvasElement | null>(null);

let ctx: CanvasRenderingContext2D | null = null;
let cssW = 0;
let cssH = 0;
let dpr = 1;
let strokes: Stroke[] = [];
let resizeObs: ResizeObserver | null = null;

let activePointer: number | null = null;
let activeStroke: Stroke | null = null;
let pending: Pt[] = [];
let flushTimer: number | null = null;
let lastFlush = 0;
let seq = 0;

function clampPt(x: number, y: number): Pt {
  const cx = Math.min(1, Math.max(0, x));
  const cy = Math.min(1, Math.max(0, y));
  return [Math.round(cx * 10000) / 10000, Math.round(cy * 10000) / 10000];
}

function styleOf(s: Stroke): string {
  return s.tool === 'eraser' ? PAPER : s.color;
}

function redraw(): void {
  if (!ctx || cssW < 1 || cssH < 1) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  renderStrokes(ctx, strokes, cssW, cssH);
}

function drawDot(s: Stroke, p: Pt): void {
  if (!ctx) return;
  const scale = cssW / LOGICAL_W;
  ctx.fillStyle = styleOf(s);
  ctx.beginPath();
  ctx.arc(p[0] * cssW, p[1] * cssH, Math.max(0.4, (s.size * scale) / 2), 0, Math.PI * 2);
  ctx.fill();
}

function drawSegment(s: Stroke, a: Pt, b: Pt): void {
  if (!ctx) return;
  const scale = cssW / LOGICAL_W;
  ctx.strokeStyle = styleOf(s);
  ctx.lineWidth = Math.max(0.6, s.size * scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(a[0] * cssW, a[1] * cssH);
  ctx.lineTo(b[0] * cssW, b[1] * cssH);
  ctx.stroke();
}

function resize(): void {
  const wrap = wrapRef.value;
  const canvas = canvasRef.value;
  if (!wrap || !canvas) return;
  const rect = wrap.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return;
  cssW = rect.width;
  cssH = rect.height;
  dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  canvas.width = Math.max(1, Math.round(cssW * dpr));
  canvas.height = Math.max(1, Math.round(cssH * dpr));
  ctx = canvas.getContext('2d');
  redraw();
}

function cancelLocal(): void {
  if (flushTimer !== null) {
    window.clearTimeout(flushTimer);
    flushTimer = null;
  }
  activePointer = null;
  activeStroke = null;
  pending = [];
}

function emitCount(): void {
  emit('count', strokes.length);
}

function reloadFromProps(): void {
  cancelLocal();
  strokes = props.strokes.map((s) => ({
    ...s,
    pts: s.pts.map((p) => [p[0], p[1]] as Pt),
  }));
  redraw();
  emitCount();
}

// ───────────── 远端操作（其他玩家 / 回放） ─────────────

function applyOp(op: DrawOp): void {
  if (op.op === 'start') {
    const s: Stroke = { id: op.id, color: op.color, size: op.size, tool: op.tool, pts: [op.pt] };
    strokes.push(s);
    drawDot(s, op.pt);
    return;
  }
  if (op.op === 'points') {
    const s = strokes[strokes.length - 1];
    if (!s || s.id !== op.id) return;
    const start = s.pts.length;
    for (const p of op.pts) s.pts.push(p);
    if (start === 0) {
      drawDot(s, s.pts[0]);
      return;
    }
    for (let i = Math.max(1, start); i < s.pts.length; i++) drawSegment(s, s.pts[i - 1], s.pts[i]);
    return;
  }
  if (op.op === 'undo') {
    strokes.pop();
    redraw();
    emitCount();
    return;
  }
  if (op.op === 'clear') {
    strokes = [];
    redraw();
    emitCount();
  }
}

// ───────────── 本地作画 ─────────────

function posFromEvent(e: PointerEvent | MouseEvent): Pt {
  const canvas = canvasRef.value;
  if (!canvas) return [0, 0];
  const rect = canvas.getBoundingClientRect();
  return clampPt((e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height);
}

function flushPending(): void {
  flushTimer = null;
  if (!activeStroke || !pending.length) return;
  const pts = pending;
  pending = [];
  emit('op', { op: 'points', id: activeStroke.id, pts });
  lastFlush = performance.now();
}

function scheduleFlush(): void {
  if (flushTimer !== null) return;
  const wait = Math.max(0, 45 - (performance.now() - lastFlush));
  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    flushPending();
  }, wait);
}

function onDown(e: PointerEvent): void {
  if (!props.editable || activePointer !== null) return;
  if (props.maxStrokes && props.maxStrokes > 0 && strokes.length >= props.maxStrokes) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  const canvas = canvasRef.value;
  if (!canvas) return;
  e.preventDefault();
  try {
    canvas.setPointerCapture(e.pointerId);
  } catch {
    /* ignore */
  }
  activePointer = e.pointerId;
  const pt = posFromEvent(e);
  const id = `${Date.now().toString(36)}-${++seq}`;
  activeStroke = { id, color: props.color, size: props.size, tool: props.tool, pts: [pt] };
  strokes.push(activeStroke);
  emitCount();
  drawDot(activeStroke, pt);
  pending = [];
  lastFlush = performance.now();
  emit('op', { op: 'start', id, color: activeStroke.color, size: activeStroke.size, tool: activeStroke.tool, pt });
}

function onMove(e: PointerEvent): void {
  if (activePointer !== e.pointerId || !activeStroke) return;
  e.preventDefault();
  const list =
    typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : ([e] as PointerEvent[]);
  const events = list.length ? list : [e];
  for (const ev of events) {
    const pt = posFromEvent(ev);
    const pts = activeStroke.pts;
    const last = pts[pts.length - 1];
    const dx = pt[0] - last[0];
    const dy = pt[1] - last[1];
    if (dx * dx + dy * dy < 0.000003) continue;
    pts.push(pt);
    pending.push(pt);
    drawSegment(activeStroke, last, pt);
  }
  if (pending.length >= 12) {
    if (flushTimer !== null) {
      window.clearTimeout(flushTimer);
      flushTimer = null;
    }
    flushPending();
  } else if (pending.length) {
    scheduleFlush();
  }
}

function onUp(e: PointerEvent): void {
  if (activePointer !== e.pointerId) return;
  const stroke = activeStroke;
  if (flushTimer !== null) {
    window.clearTimeout(flushTimer);
    flushTimer = null;
  }
  flushPending();
  activePointer = null;
  activeStroke = null;
  pending = [];
  try {
    canvasRef.value?.releasePointerCapture(e.pointerId);
  } catch {
    /* ignore */
  }
  if (stroke) emit('op', { op: 'end', id: stroke.id });
}

// ───────────── 工具栏动作 ─────────────

function undo(): void {
  if (!props.editable || !strokes.length) return;
  strokes.pop();
  redraw();
  emitCount();
  emit('op', { op: 'undo' });
}

function clear(): void {
  if (!props.editable || !strokes.length) return;
  cancelLocal();
  strokes = [];
  redraw();
  emitCount();
  emit('op', { op: 'clear' });
}

watch(
  () => props.reloadKey,
  () => reloadFromProps(),
);

watch(
  () => props.editable,
  (v) => {
    if (!v) cancelLocal();
  },
);

onMounted(() => {
  reloadFromProps();
  resize();
  if (typeof ResizeObserver !== 'undefined' && wrapRef.value) {
    resizeObs = new ResizeObserver(() => resize());
    resizeObs.observe(wrapRef.value);
  } else {
    window.addEventListener('resize', resize);
  }
});

onBeforeUnmount(() => {
  cancelLocal();
  resizeObs?.disconnect();
  window.removeEventListener('resize', resize);
});

defineExpose({ applyOp, undo, clear });
</script>

<template>
  <div ref="wrapRef" class="drawing-canvas" :class="{ editable, mirrored: !!mirrored }">
    <canvas
      ref="canvasRef"
      draggable="false"
      aria-label="画板"
      @pointerdown="onDown"
      @pointermove="onMove"
      @pointerup="onUp"
      @pointercancel="onUp"
      @lostpointercapture="onUp"
      @contextmenu.prevent
    />
  </div>
</template>

<style scoped>
.drawing-canvas {
  position: relative;
  width: 100%;
  aspect-ratio: 4 / 3;
  background: #fffdf5;
  border: 2.5px solid var(--ink);
  border-radius: 18px;
  box-shadow: 5px 5px 0 var(--ink);
  overflow: hidden;
  user-select: none;
  touch-action: none;
}
.drawing-canvas canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}
.drawing-canvas.editable canvas {
  cursor: crosshair;
}
/* 镜像画：只翻转视觉显示，画手指针坐标不翻转，所以呈现出「反着画」的效果 */
.drawing-canvas.mirrored canvas {
  transform: scaleX(-1);
}
</style>
