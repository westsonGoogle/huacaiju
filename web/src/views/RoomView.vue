<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type {
  DrawOp,
  FeedItem,
  GuessAck,
  OkAck,
  ReactionItem,
  RoomConfig,
  StatePayload,
  VoteTag,
  YouState,
} from '../../../shared/types';
import { phaseTotalMs } from '../../../shared/constants';
import { rewardedAd } from '../lib/ads';
import { clearCred, getCred, recordGameResult } from '../lib/profile';
import { socket } from '../lib/socket';
import { toast } from '../lib/toast';
import { loadConfig } from '../lib/publicOrigin';
import BrandLogo from '../components/BrandLogo.vue';
import LobbyPanel from '../components/LobbyPanel.vue';
import PlayPanel from '../components/PlayPanel.vue';
import ResultsPanel from '../components/ResultsPanel.vue';

const route = useRoute();
const router = useRouter();
const code = String(route.params.code || '');
const cred = getCred(code);

const payload = ref<StatePayload | null>(null);
const connected = ref(socket.connected);
const feed = ref<FeedItem[]>([]);
const epoch = ref(0);
const now = ref(Date.now());
const offset = ref(0);
const playRef = ref<InstanceType<typeof PlayPanel> | null>(null);
const adBusy = ref(false);
const reactions = ref<(ReactionItem & { left: number })[]>([]);
const reactionTimers = new Map<string, number>();

let tick: number | null = null;
let leaving = false;
let disposed = false;

const room = computed(() => payload.value?.room ?? null);
const you = computed<YouState | null>(() => payload.value?.you ?? null);
const hostName = computed(() => room.value?.players.find((p) => p.isHost)?.name || '');

const remainingMs = computed(() => {
  const r = room.value;
  if (!r) return 0;
  if (r.paused) return r.paused.remainingMs;
  if (r.deadline == null) return 0;
  return Math.max(0, r.deadline - now.value);
});
const totalMs = computed(() => {
  const r = room.value;
  if (!r) return 0;
  if (r.phase === 'drawing' && r.relay) return r.relay.totalMs;
  return phaseTotalMs(r.phase, r.config.drawTime);
});

function syncClock(serverTime: number): void {
  offset.value = serverTime - Date.now();
  now.value = Date.now() + offset.value;
}

function onState(p: StatePayload): void {
  if (!p?.room || p.room.code !== code) return;
  const prev = payload.value?.room;
  const prevKey = prev ? `${prev.turnIndex}:${prev.phase}` : '';
  const nextKey = `${p.room.turnIndex}:${p.room.phase}`;
  payload.value = p;
  syncClock(p.room.serverTime);
  if (prevKey !== nextKey) feed.value = [...p.room.feed];
  else if (p.room.feed.length >= feed.value.length) feed.value = [...p.room.feed];
  // 结算时把本机玩家成绩记入「我的画猜档案」（内部按 code:finishedAt 去重）
  if (p.room.phase === 'gameEnd' && p.room.result && p.you) {
    recordGameResult(p.room.code, p.room.result, p.you.id);
  }
}

function onFeed(item: FeedItem): void {
  feed.value = [...feed.value.slice(-19), item];
}

function onReactionNew(item: ReactionItem): void {
  if (!item?.id) return;
  const hash = Number.parseInt(item.id.slice(0, 4), 16);
  const left = 8 + ((Number.isFinite(hash) ? hash : Math.floor(Math.random() * 1000)) % 84);
  reactions.value = [...reactions.value.slice(-9), { ...item, left }];
  const timer = window.setTimeout(() => {
    reactions.value = reactions.value.filter((r) => r.id !== item.id);
    reactionTimers.delete(item.id);
  }, 2300);
  reactionTimers.set(item.id, timer);
}
function onDrawOp(op: DrawOp): void {
  playRef.value?.applyOp(op);
}
function onClosed(info?: { message?: string }): void {
  if (leaving) return;
  leaving = true;
  toast(info?.message || '房间已解散', 'error');
  clearCred(code);
  router.replace('/');
}

function doRejoin(): void {
  if (!cred) {
    router.replace(`/r/${code}`);
    return;
  }
  socket.emit('room:rejoin', { code, playerId: cred.playerId, token: cred.token }, (ack: OkAck) => {
    if (leaving) return;
    if (!ack?.ok) {
      clearCred(code);
      toast(ack?.error || '进房失败，请重新加入', 'error');
      router.replace(`/r/${code}`);
      return;
    }
    // 服务端已先推送最新快照，这里让画板从快照重新加载（覆盖重连期间丢掉的笔画）
    epoch.value += 1;
  });
}

function onConnect(): void {
  connected.value = true;
  doRejoin();
}
function onDisconnect(): void {
  connected.value = false;
}

// ───────────── 玩家操作 ─────────────

function onSetConfig(patch: Partial<RoomConfig>): void {
  socket.emit('room:config', { config: patch }, (ack: OkAck) => {
    if (!ack?.ok) toast(ack?.error || '设置失败', 'error');
  });
}
function onStart(): void {
  socket.emit('game:start', {}, (ack: OkAck) => {
    if (!ack?.ok) toast(ack?.error || '开局失败', 'error');
  });
}
function onChoose(index: number): void {
  socket.emit('game:choose', { index }, (ack: OkAck) => {
    if (!ack?.ok) toast(ack?.error || '选词失败', 'error');
  });
}
function onReroll(): void {
  socket.emit('game:reroll', {}, (ack: OkAck) => {
    if (!ack?.ok) toast(ack?.error || '换词失败', 'error');
  });
}
function onOp(op: DrawOp): void {
  socket.emit('draw:op', op);
}
function onVote(tag: VoteTag): void {
  socket.emit('game:vote', { tag }, (ack: OkAck) => {
    if (!ack?.ok && ack?.error) toast(ack.error, 'error', 1400);
  });
}
function onReact(emoji: string): void {
  if (!socket.connected) return;
  socket.emit('reaction:send', { emoji }, (ack: OkAck) => {
    // 冷却时间内的“慢一点～”静默忽略，避免刷屏 toast
    if (!ack?.ok && ack?.error && ack.error !== '慢一点～') toast(ack.error, 'error', 1400);
  });
}
function onCustomAdd(word: string): void {
  socket.emit('room:custom-add', { word }, (ack: OkAck) => {
    if (!ack?.ok) toast(ack?.error || '添加失败', 'error', 1600);
  });
}
function onCustomRemove(word: string): void {
  socket.emit('room:custom-remove', { word }, (ack: OkAck) => {
    if (!ack?.ok) toast(ack?.error || '删除失败', 'error', 1600);
  });
}
function onGuess(text: string): void {
  socket.emit('guess', { text }, (ack: GuessAck) => {
    if (!ack) return;
    if (!ack.ok) {
      if (ack.error) toast(ack.error, 'error', 1400);
      return;
    }
    if (ack.correct) {
      try {
        navigator.vibrate?.(60);
      } catch {
        /* ignore */
      }
    }
  });
}
/**
 * 用户主动点击「看广告解锁提示」：
 * 先播放激励广告（H5 为模拟版；以后小游戏替换 ads.ts 的适配器即可），
 * 完整看完后再请求服务端发放本回合的公开提示（拼音首字母，不直接给答案）。
 */
async function onRequestHint(): Promise<void> {
  if (adBusy.value) return;
  const r = room.value;
  const u = you.value;
  if (!r || !u || r.phase !== 'drawing' || r.paused || r.hint) return;
  if (u.isDrawer || u.isRelayDrawer || u.isUndercover || u.spectator) return;
  if (!socket.connected) {
    toast('网络断开，重连后再试', 'error', 1600);
    return;
  }
  const turnIndex = r.turnIndex;
  adBusy.value = true;
  try {
    const result = await rewardedAd.show();
    if (disposed) return;
    if (!result.completed) {
      toast('完整看完广告才能解锁提示哦', 'info', 1800);
      return;
    }
    const cur = room.value;
    if (!cur || cur.turnIndex !== turnIndex || cur.phase !== 'drawing') {
      toast('本回合已经结束，提示未解锁', 'info', 1800);
      return;
    }
    if (cur.hint) return; // 看广告期间已有人先解锁
    if (!socket.connected) {
      toast('网络断开，提示没有领到', 'error', 1800);
      return;
    }
    await new Promise<void>((resolve) => {
      socket.timeout(8000).emit('game:hint', {}, (err: Error | null, ack?: OkAck) => {
        if (!disposed) {
          if (err) toast('网络超时，提示没有领到', 'error', 1800);
          else if (!ack?.ok && !room.value?.hint) toast(ack?.error || '解锁提示失败', 'error', 1800);
        }
        resolve();
      });
    });
  } catch {
    if (!disposed) toast('广告加载失败，稍后再试', 'error', 1800);
  } finally {
    adBusy.value = false;
  }
}

function onAgain(): void {
  socket.emit('game:restart', { toLobby: false }, (ack: OkAck) => {
    if (!ack?.ok) toast(ack?.error || '开新局失败', 'error');
  });
}
function onLobby(): void {
  socket.emit('game:restart', { toLobby: true }, (ack: OkAck) => {
    if (!ack?.ok) toast(ack?.error || '操作失败', 'error');
  });
}
function onLeave(): void {
  const r = room.value;
  if (r && r.phase !== 'lobby') {
    const msg = r.phase === 'gameEnd' ? '确定退出房间吗？' : '游戏还在进行中，确定退出吗？退出后本局就少一个人啦';
    if (!window.confirm(msg)) return;
  }
  leaving = true;
  socket.emit('room:leave');
  clearCred(code);
  router.replace('/');
}

onMounted(() => {
  void loadConfig();
  socket.on('room:state', onState);
  socket.on('feed:new', onFeed);
  socket.on('draw:op', onDrawOp);
  socket.on('reaction:new', onReactionNew);
  socket.on('room:closed', onClosed);
  socket.on('connect', onConnect);
  socket.on('disconnect', onDisconnect);
  tick = window.setInterval(() => {
    now.value = Date.now() + offset.value;
  }, 100);
  if (socket.connected) onConnect();
  else if (!cred) router.replace(`/r/${code}`);
});

onBeforeUnmount(() => {
  disposed = true;
  socket.off('room:state', onState);
  socket.off('feed:new', onFeed);
  socket.off('draw:op', onDrawOp);
  socket.off('reaction:new', onReactionNew);
  socket.off('room:closed', onClosed);
  socket.off('connect', onConnect);
  socket.off('disconnect', onDisconnect);
  for (const timer of reactionTimers.values()) window.clearTimeout(timer);
  reactionTimers.clear();
  if (tick !== null) window.clearInterval(tick);
  // 浏览器后退 / 直接改地址离开房间时，Socket 不会自动断开：
  // 主动通知服务端离房，避免大厅里留下“幽灵玩家”或占着房主位置
  if (!leaving && socket.connected) socket.emit('room:leave');
});
</script>

<template>
  <div class="room-view">
    <template v-if="room">
      <div v-if="!connected" class="net-banner">📡 网络断开，正在重连…</div>

      <LobbyPanel
        v-if="room.phase === 'lobby'"
        :room="room"
        :you="you"
        :connected="connected"
        @set-config="onSetConfig"
        @custom-add="onCustomAdd"
        @custom-remove="onCustomRemove"
        @start="onStart"
        @leave="onLeave"
      />
      <ResultsPanel
        v-else-if="room.phase === 'gameEnd' && room.result"
        :result="room.result"
        :code="room.code"
        :you="you"
        :connected="connected"
        :host-name="hostName"
        :mode="room.config.mode"
        @again="onAgain"
        @lobby="onLobby"
        @leave="onLeave"
      />
      <PlayPanel
        v-else-if="you"
        ref="playRef"
        :room="room"
        :you="you"
        :connected="connected"
        :feed="feed"
        :remaining-ms="remainingMs"
        :total-ms="totalMs"
        :now="now"
        :reload-nonce="epoch"
        :hint-busy="adBusy"
        :reactions="reactions"
        @choose="onChoose"
        @reroll="onReroll"
        @op="onOp"
        @guess="onGuess"
        @request-hint="onRequestHint"
        @vote="onVote"
        @react="onReact"
        @leave="onLeave"
      />
      <div v-else class="room-loading">
        <BrandLogo size="lg" tagline />
        <div class="spinner" aria-hidden="true"></div>
        <p>正在进入房间 {{ code }}…</p>
      </div>
    </template>

    <div v-else class="room-loading">
      <BrandLogo size="lg" tagline />
      <div class="spinner" aria-hidden="true"></div>
      <p>正在进入房间 {{ code }}…</p>
    </div>
  </div>
</template>

<style scoped>
.room-view { min-height: 100dvh; }
.room-loading {
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
  padding: 24px;
  text-align: center;
  font-weight: 700;
  color: var(--ink-soft);
}
.spinner {
  width: 34px;
  height: 34px;
  border: 4px solid rgba(33, 28, 23, 0.15);
  border-top-color: var(--ink);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}
.net-banner {
  position: fixed;
  top: max(10px, env(safe-area-inset-top));
  left: 50%;
  transform: translateX(-50%);
  z-index: 2000;
  padding: 7px 14px;
  border: 2.5px solid var(--ink);
  border-radius: 999px;
  background: #ffe1db;
  font-size: 12px;
  font-weight: 800;
  box-shadow: 3px 3px 0 var(--ink);
  white-space: nowrap;
  pointer-events: none;
}
</style>
