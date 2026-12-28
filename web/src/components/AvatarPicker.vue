<script setup lang="ts">
import { AVATARS } from '../../../shared/constants';

defineProps<{ modelValue: string }>();
const emit = defineEmits<{ (e: 'update:modelValue', v: string): void }>();
</script>

<template>
  <div class="avatar-picker" role="radiogroup" aria-label="选个头像">
    <button
      v-for="a in AVATARS"
      :key="a"
      type="button"
      class="av-btn"
      :class="{ active: a === modelValue }"
      role="radio"
      :aria-checked="a === modelValue"
      :aria-label="`头像 ${a}`"
      @click="emit('update:modelValue', a)"
    >
      {{ a }}
    </button>
  </div>
</template>

<style scoped>
.avatar-picker {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(38px, 1fr));
  gap: 6px;
  width: 100%;
}
.av-btn {
  height: 40px;
  display: grid;
  place-items: center;
  font-size: 22px;
  line-height: 1;
  border: 2px solid transparent;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.55);
  transition: transform 0.1s ease, background 0.1s ease, border-color 0.1s ease, box-shadow 0.1s ease;
}
.av-btn:hover {
  background: #fff;
  transform: translateY(-2px);
}
.av-btn.active {
  background: var(--yellow);
  border-color: var(--ink);
  box-shadow: 2px 2px 0 var(--ink);
  transform: translateY(-2px) scale(1.06);
}
</style>
