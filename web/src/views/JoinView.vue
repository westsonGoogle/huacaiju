<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { NAME_MAX } from '../../../shared/constants';
import type { JoinAck, OkAck } from '../../../shared/types';
import { clearCred, getCred, loadProfile, saveProfile, setCred } from '../lib/profile';
import { socket } from '../lib/socket';
import { toast } from '../lib/toast';
import { loadConfig } from '../lib/publicOrigin';
import BrandLogo from '../components/BrandLogo.vue';
import AvatarPicker from '../components/AvatarPicker.vue';

const route = useRoute();
const router = useRouter();
const code = computed(() => String(route.params.code || ''));

const saved = loadProfile();
const name = ref(saved.name);
const avatar = ref(saved.avatar);
const joining = ref(false);
const errorMsg = ref('');
const connected = ref(socket.connected);
const rejoinTrying = ref(false);
let rejoinTried = false;

/** 已有本房间凭证时尝试自动回到房间；等 Socket 连上再发，避免还没连上就超时 */
function tryRejoin(): void {
  if (rejoinTried) return;
  const cred = getCred(code.value);
  if (!cred) {
    rejoinTrying.value = false;
    return;
  }
  rejoinTried = true;
  rejoinTrying.value = true;
  socket.timeout(8000).emit(
    'room:rejoin',
    { code: code.value, playerId: cred.playerId, token: cred.token },
    (err: Error | null, ack?: OkAck) => {
      rejoinTrying.value = false;
      if (!err && ack?.ok) {
        router.replace(`/room/${code.value}`);
        return;
      }
      clearCred(code.value);
      if (err) {
        // 服务端可能已经处理了 rejoin 只是回包丢了：先离房清理，避免重新进局时昵称被自己占用
        socket.emit('room:leave');
        toast('重连超时，请重新进局', 'error');
      }
    },
  );
}

function onConnect(): void {
  connected.value = true;
  if (getCred(code.value)) tryRejoin();
  else rejoinTrying.value = false;
}
function onDisconnect(): void {
  connected.value = false;
}

function submit(): void {
  if (joining.value) return;
  errorMsg.value = '';
  const n = name.value.trim();
  if (!n) {
    errorMsg.value = '先起个昵称吧';
    return;
  }
  if (!socket.connected) {
    errorMsg.value = '还没连上服务器，等一秒再试';
    return;
  }
  joining.value = true;
  saveProfile({ name: n, avatar: avatar.value });
  socket.timeout(8000).emit(
    'room:join',
    { code: code.value, name: n, avatar: avatar.value },
    (err: Error | null, ack?: JoinAck) => {
      joining.value = false;
      if (err) {
        // 极端情况下服务端已进房成功但回包丢失：清理掉半成品身份，保证可以重试
        socket.emit('room:leave');
        errorMsg.value = '服务器没响应，请检查网络后重试';
        toast(errorMsg.value, 'error');
        return;
      }
      if (ack?.ok && ack.playerId && ack.token) {
        setCred(code.value, { playerId: ack.playerId, token: ack.token });
        if (ack.spectator) toast('游戏进行中，先进旁观席，下一局一起玩', 'ok', 2200);
        router.replace(`/room/${code.value}`);
      } else {
        errorMsg.value = ack?.error || '进房失败，检查一下房间号';
        toast(errorMsg.value, 'error');
      }
    },
  );
}

onMounted(() => {
  void loadConfig();
  socket.on('connect', onConnect);
  socket.on('disconnect', onDisconnect);
  if (getCred(code.value)) {
    if (socket.connected) tryRejoin();
    else rejoinTrying.value = true; // 等 connect 事件触发后再 rejoin
  }
});

onBeforeUnmount(() => {
  socket.off('connect', onConnect);
  socket.off('disconnect', onDisconnect);
});
</script>

<template>
  <div class="join-page">
    <header class="join-nav">
      <RouterLink to="/" class="brand-link" aria-label="回到首页">
        <BrandLogo size="sm" />
      </RouterLink>
      <span class="chip chip-plain">受邀进局</span>
    </header>

    <main class="join-main">
      <div class="join-card panel">
        <div class="tape" style="top: -13px; left: 50%; margin-left: -46px"></div>

        <div v-if="rejoinTrying" class="rejoining">
          <div class="spinner" aria-hidden="true"></div>
          <p>正在回到房间 {{ code }}…</p>
        </div>

        <template v-else>
          <p class="kicker">🎉 有人喊你来一局</p>
          <h1 class="display join-title">加入「画猜局」</h1>
          <div class="code-banner">
            <span>房间号</span>
            <b class="display">{{ code }}</b>
          </div>

          <div class="form-block">
            <label class="field-label" for="join-name">你的昵称</label>
            <input
              id="join-name"
              v-model="name"
              class="field"
              :maxlength="NAME_MAX"
              placeholder="比如：灵魂画手小周"
              autocomplete="off"
              @keyup.enter="submit"
            />
          </div>

          <div class="form-block">
            <span class="field-label">选个头像</span>
            <AvatarPicker v-model="avatar" />
          </div>

          <p v-if="errorMsg" class="form-error">⚠️ {{ errorMsg }}</p>

          <button type="button" class="btn btn-primary btn-lg btn-block" :disabled="joining" @click="submit">
            {{ joining ? '正在进局…' : '进局' }} <span v-if="!joining" class="arrow">→</span>
          </button>
          <p class="join-foot">不用下载、不用注册 · 同一 Wi-Fi 或公网都能玩</p>
          <p v-if="!connected" class="join-offline">连接服务器中…</p>
        </template>
      </div>
      <p class="join-tip">房主正在里面等你 👀</p>
    </main>
  </div>
</template>

<style scoped>
.join-page {
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  padding: max(10px, var(--safe-top)) 16px calc(24px + var(--safe-bottom));
  position: relative;
  overflow: hidden;
}
.join-page::before,
.join-page::after {
  content: '';
  position: absolute;
  border: 2.5px solid var(--ink);
  border-radius: 50%;
  pointer-events: none;
  z-index: 0;
}
.join-page::before {
  width: 180px;
  height: 180px;
  background: var(--yellow);
  right: -70px;
  top: 70px;
  opacity: 0.85;
}
.join-page::after {
  width: 120px;
  height: 120px;
  background: #ffe1db;
  left: -50px;
  bottom: 40px;
  opacity: 0.9;
}
.join-nav {
  position: relative;
  z-index: 2;
  max-width: 980px;
  width: 100%;
  margin: 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.brand-link { text-decoration: none; }
.join-main {
  position: relative;
  z-index: 2;
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 22px 0 10px;
}
.join-card {
  position: relative;
  width: min(100%, 430px);
  padding: 24px 20px 20px;
}
.rejoining {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  padding: 40px 0;
  font-weight: 700;
  color: var(--ink-soft);
}
.spinner {
  width: 30px;
  height: 30px;
  border: 4px solid rgba(33, 28, 23, 0.15);
  border-top-color: var(--ink);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}
.kicker {
  text-align: center;
  font-size: 13px;
  font-weight: 800;
  color: var(--ink-soft);
}
.join-title {
  text-align: center;
  font-size: clamp(32px, 8vw, 42px);
  margin: 6px 0 14px;
}
.code-banner {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 9px 14px;
  margin-bottom: 16px;
  background: var(--yellow);
  border: 2.5px solid var(--ink);
  border-radius: 16px;
  box-shadow: 3px 3px 0 var(--ink);
}
.code-banner span {
  font-size: 12px;
  font-weight: 800;
  color: var(--ink);
  letter-spacing: 0.06em;
}
.code-banner b {
  font-size: 38px;
  font-weight: 400;
  letter-spacing: 0.14em;
  line-height: 1;
}
.form-block { margin-bottom: 13px; }
.field-label {
  display: block;
  font-size: 12px;
  font-weight: 800;
  color: var(--ink-soft);
  margin-bottom: 6px;
  letter-spacing: 0.03em;
}
.form-error {
  margin: 2px 0 10px;
  padding: 8px 10px;
  border-radius: 12px;
  background: #ffe1db;
  border: 2px solid var(--ink);
  font-size: 13px;
  font-weight: 800;
}
.join-foot {
  margin-top: 12px;
  text-align: center;
  font-size: 11px;
  font-weight: 700;
  color: var(--ink-soft);
}
.join-offline {
  margin-top: 6px;
  text-align: center;
  font-size: 12px;
  font-weight: 800;
  color: var(--coral);
}
.join-tip {
  margin-top: 18px;
  font-size: 13px;
  font-weight: 800;
  color: var(--ink-soft);
}
</style>
