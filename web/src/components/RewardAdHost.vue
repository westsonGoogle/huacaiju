<script setup lang="ts">
import { computed } from 'vue';
import { mockAdState, skipRewardedAd } from '../lib/ads';

const progress = computed(() => {
  if (!mockAdState.totalSeconds) return 0;
  return Math.min(100, Math.max(0, ((mockAdState.totalSeconds - mockAdState.secondsLeft) / mockAdState.totalSeconds) * 100));
});
</script>

<template>
  <Teleport to="body">
    <div v-if="mockAdState.open" class="ad-overlay" role="dialog" aria-modal="true" aria-label="模拟激励视频广告">
      <div class="ad-card">
        <div class="ad-top">
          <span class="ad-badge">模拟广告 · 测试</span>
          <span class="ad-count display">{{ mockAdState.secondsLeft }}s</span>
        </div>
        <div class="ad-stage">
          <div class="ad-emoji" aria-hidden="true">🎬</div>
          <h3 class="display">广告播放中…</h3>
          <p>这里将来会播放真实的激励视频广告。<br />{{ mockAdState.totalSeconds }} 秒倒计时结束后，自动解锁本回合提示。</p>
          <div class="ad-bar" aria-hidden="true"><i :style="{ width: `${progress}%` }"></i></div>
        </div>
        <p class="ad-note">💡 提示只给拼音首字母，不会直接显示答案</p>
        <button type="button" class="btn ad-skip" @click="skipRewardedAd">跳过广告（不领取提示）</button>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.ad-overlay {
  position: fixed;
  inset: 0;
  z-index: 4000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(33, 28, 23, 0.72);
}
.ad-card {
  width: min(92vw, 360px);
  padding: 18px;
  background: var(--paper-2);
  border: 3px solid var(--ink);
  border-radius: 22px;
  box-shadow: 6px 6px 0 var(--ink);
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.ad-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.ad-badge {
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.04em;
  padding: 4px 9px;
  border: 2px solid var(--ink);
  border-radius: 999px;
  background: var(--yellow);
}
.ad-count {
  font-size: 24px;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
.ad-stage {
  padding: 20px 14px 16px;
  border: 2.5px solid var(--ink);
  border-radius: 16px;
  background: #2b241d;
  color: #fff7de;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}
.ad-emoji { font-size: 46px; line-height: 1; }
.ad-stage h3 { font-size: 24px; font-weight: 400; color: #fff; }
.ad-stage p {
  margin: 0;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.6;
  color: rgba(255, 247, 222, 0.85);
}
.ad-bar {
  width: 100%;
  height: 8px;
  margin-top: 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.16);
  overflow: hidden;
}
.ad-bar i {
  display: block;
  height: 100%;
  background: var(--yellow);
  border-radius: inherit;
  transition: width 0.9s linear;
}
.ad-note {
  margin: 0;
  text-align: center;
  font-size: 11px;
  font-weight: 700;
  color: var(--ink-soft);
  line-height: 1.5;
}
.ad-skip {
  width: 100%;
  justify-content: center;
  background: #fff;
  box-shadow: none;
  font-size: 13px;
  min-height: 40px;
}
</style>
