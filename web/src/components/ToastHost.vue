<script setup lang="ts">
import { toasts } from '../lib/toast';
</script>

<template>
  <Teleport to="body">
    <div class="toast-host" aria-live="polite">
      <TransitionGroup name="toast">
        <div v-for="t in toasts" :key="t.id" class="toast" :class="`toast-${t.tone}`">
          {{ t.text }}
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<style scoped>
.toast-host {
  position: fixed;
  top: max(14px, env(safe-area-inset-top));
  left: 0;
  right: 0;
  z-index: 3000;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  pointer-events: none;
  padding: 0 16px;
}
.toast {
  max-width: min(92vw, 420px);
  padding: 10px 18px;
  border: 2.5px solid var(--ink);
  border-radius: 999px;
  background: var(--yellow);
  color: var(--ink);
  font-weight: 800;
  font-size: 14px;
  box-shadow: 3px 3px 0 var(--ink);
  text-align: center;
  line-height: 1.35;
}
.toast-ok { background: #C9F5D3; }
.toast-error { background: #FFD9D1; }
.toast-enter-active, .toast-leave-active { transition: all 0.2s ease; }
.toast-enter-from { opacity: 0; transform: translateY(-10px) scale(0.96); }
.toast-leave-to { opacity: 0; transform: translateY(-6px) scale(0.96); }
</style>
