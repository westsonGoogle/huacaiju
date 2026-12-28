<script setup lang="ts">
withDefaults(defineProps<{ size?: 'sm' | 'md' | 'lg' | 'xl'; tagline?: boolean }>(), {
  size: 'md',
  tagline: false,
});
</script>

<template>
  <div class="brand" :class="[`brand-${size}`, { 'brand-tagline': tagline }]">
    <span class="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 48 48" role="img">
        <rect x="4" y="4" width="40" height="40" rx="12" fill="#FFD23F" stroke="#211C17" stroke-width="3.2" transform="rotate(-5 24 24)" />
        <path d="M11 31c3.6-9.5 7.6 5.4 11.6-4.2 3.8-9.4 7.6 4.4 13-4" fill="none" stroke="#211C17" stroke-width="3.6" stroke-linecap="round" />
        <circle cx="34.5" cy="14.5" r="3.6" fill="#FF5A3C" stroke="#211C17" stroke-width="2.2" />
      </svg>
    </span>
    <span class="brand-text">
      <span class="brand-name display">画猜局</span>
      <span v-if="tagline" class="brand-sub">面对面你画我猜</span>
    </span>
  </div>
</template>

<style scoped>
.brand {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  line-height: 1;
  user-select: none;
}
.brand-mark {
  display: block;
  flex: none;
  transform: rotate(-2deg);
}
.brand-mark svg {
  display: block;
  width: 100%;
  height: 100%;
}
.brand-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.brand-name {
  color: var(--ink);
  white-space: nowrap;
}
.brand-sub {
  font-size: 11px;
  font-weight: 800;
  color: var(--ink-soft);
  letter-spacing: 0.06em;
  white-space: nowrap;
}
.brand-sm .brand-mark { width: 26px; height: 26px; }
.brand-sm .brand-name { font-size: 20px; }
.brand-md .brand-mark { width: 36px; height: 36px; }
.brand-md .brand-name { font-size: 28px; }
.brand-md.brand-tagline .brand-sub { font-size: 10px; }
.brand-lg .brand-mark { width: 48px; height: 48px; }
.brand-lg .brand-name { font-size: 38px; }
.brand-lg .brand-sub { font-size: 13px; }
.brand-xl .brand-mark { width: 68px; height: 68px; }
.brand-xl .brand-name { font-size: 56px; }
.brand-xl .brand-sub { font-size: 15px; }
</style>
