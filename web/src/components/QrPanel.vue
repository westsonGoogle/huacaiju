<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import QRCode from 'qrcode';
import { copyText } from '../lib/format';
import { toast } from '../lib/toast';

const props = withDefaults(defineProps<{ url: string; code: string; compact?: boolean; xl?: boolean }>(), {
  compact: false,
  xl: false,
});
const dataUrl = ref('');
let qrSeq = 0;

async function makeQr(): Promise<void> {
  const seq = ++qrSeq;
  if (!props.url) {
    dataUrl.value = '';
    return;
  }
  try {
    const next = await QRCode.toDataURL(props.url, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 420,
      color: { dark: '#211C17', light: '#FFFDF6' },
    });
    // 只接受最后一次请求的结果，避免切房间时旧二维码后返回把新二维码覆盖
    if (seq === qrSeq) dataUrl.value = next;
  } catch {
    if (seq === qrSeq) dataUrl.value = '';
  }
}

onMounted(makeQr);
watch(() => props.url, makeQr);

async function copyLink(): Promise<void> {
  const ok = await copyText(props.url);
  toast(ok ? '邀请链接已复制，发群里吧' : '复制失败，手动复制一下链接', ok ? 'ok' : 'error');
}
</script>

<template>
  <div class="qr-panel" :class="{ compact, xl }">
    <div class="qr-box">
      <img v-if="dataUrl" :src="dataUrl" alt="扫码进房二维码" draggable="false" />
      <div v-else class="qr-loading">二维码生成中…</div>
    </div>
    <div class="qr-info">
      <div class="qr-label">房间号</div>
      <div class="qr-code display">{{ code }}</div>
      <button type="button" class="btn btn-sm btn-primary" @click="copyLink">复制邀请链接</button>
    </div>
  </div>
</template>

<style scoped>
.qr-panel {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}
.qr-box {
  width: 124px;
  height: 124px;
  flex: none;
  padding: 7px;
  border: 2.5px solid var(--ink);
  border-radius: 16px;
  background: var(--paper-2);
  box-shadow: 3px 3px 0 var(--ink);
}
.qr-box img {
  display: block;
  width: 100%;
  height: 100%;
  image-rendering: pixelated;
}
.qr-loading {
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;
  font-size: 11px;
  color: var(--muted);
  text-align: center;
}
.qr-info {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  min-width: 0;
}
.qr-label {
  font-size: 12px;
  font-weight: 800;
  color: var(--ink-soft);
  letter-spacing: 0.08em;
}
.qr-code {
  font-size: 42px;
  letter-spacing: 0.1em;
  line-height: 1;
  color: var(--ink);
}
.compact .qr-box {
  width: 94px;
  height: 94px;
  padding: 5px;
}
.compact .qr-code {
  font-size: 34px;
}
.xl {
  gap: 30px;
}
.xl .qr-box {
  width: 280px;
  height: 280px;
  padding: 14px;
  border-width: 4px;
  border-radius: 28px;
  box-shadow: 8px 8px 0 var(--ink);
}
.xl .qr-info {
  gap: 12px;
}
.xl .qr-label {
  font-size: 22px;
  letter-spacing: 0.12em;
}
.xl .qr-code {
  font-size: 96px;
  letter-spacing: 0.08em;
}
.xl .btn {
  min-height: 48px;
  padding: 10px 20px;
  font-size: 18px;
  border-width: 2.5px;
  border-radius: 14px;
}
</style>
