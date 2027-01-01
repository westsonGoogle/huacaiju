<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { DrawOp, FeedItem, OkAck, ReactionItem, StatePayload } from '../../../shared/types';
import { DIFFICULTY_LABEL, MODE_LABEL, VOTE_OPTIONS, phaseTotalMs } from '../../../shared/constants';
import { joinUrl, loadConfig } from '../lib/publicOrigin';
import { socket } from '../lib/socket';
import { formatDate } from '../lib/format';
import BrandLogo from '../components/BrandLogo.vue';
import QrPanel from '../components/QrPanel.vue';
import TimerRing from '../components/TimerRing.vue';
import DrawingCanvas from '../components/DrawingCanvas.vue';
import StrokeThumb from '../components/StrokeThumb.vue';

const tileColors = ['#FFE8A3', '#FFD9D1', '#D8E8FF', '#DBF3E1', '#F0DFFF', '#FFE2F0'];

const route = useRoute();
const router = useRouter();
/** 大屏房间号来自路由 /screen/:code（兼容 history 与 hash 路由） */
const code = computed(() => {
  const raw = route.params.code;
  return typeof raw === 'string' && /^\d{4}$/.test(raw) ? raw : '';
});
const codeInput = ref('');
const payload = ref<StatePayload | null>(null);
const errorMsg = ref('');
const loading = ref(false);
const connected = ref(socket.connected);
const feed = ref<FeedItem[]>([]);
const reactions = ref<(ReactionItem & { left: number })[]>([]);
const epoch = ref(0);
const now = ref(Date.now());
const offset = ref(0);
const canvasRef = ref<InstanceType<typeof DrawingCanvas> | null>(null);
const reactionTimers = new Map<string, number>();

let tick: number | null = null;
/** 每次 screen:join 递增，用于丢弃切换房间后才回来的旧响应 */
let joinSeq = 0;

const room = computed(() => payload.value?.room ?? null);
const phase = computed(() => room.value?.phase ?? 'lobby');
const lastRound = computed(() => room.value?.lastRound ?? null);
const inviteUrl = computed(() => (room.value ? joinUrl(room.value.code) : ''));
const lobbyPlayers = computed(() => (room.value ? room.value.players.filter((p) => !p.spectator) : []));
const sorted = computed(() => {
  const list = (room.value?.players ?? []).filter((p) => !p.spectator);
  return [...list].sort(
    (a, b) => b.score - a.score || b.correctCount - a.correctCount || a.name.localeCompare(b.name, 'zh'),
  );
});
const feedTail = computed(() => feed.value.slice(-6));
const reloadKey = computed(() => `${room.value?.turnIndex ?? 0}:${epoch.value}`);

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
const pausedLeftSec = computed(() =>
  room.value?.paused ? Math.max(0, Math.ceil((room.value.paused.resumeAt - now.value) / 1000)) : 0,
);

const podiumOrder = computed(() => {
  const players = room.value?.result?.players ?? [];
  const top = players.slice(0, 3);
  const items: Array<{ p: (typeof top)[number]; rank: number; medal: string } | null> = [
    top[1] ? { p: top[1], rank: 2, medal: '🥈' } : null,
    top[0] ? { p: top[0], rank: 1, medal: '👑' } : null,
    top[2] ? { p: top[2], rank: 3, medal: '🥉' } : null,
  ];
  return items.filter((x): x is { p: (typeof top)[number]; rank: number; medal: string } => !!x);
});
const gallery = computed(() => {
  const history = room.value?.result?.history ?? [];
  return [...history].sort((a, b) => a.turnIndex - b.turnIndex);
});

function syncClock(serverTime: number): void {
  offset.value = serverTime - Date.now();
  now.value = Date.now() + offset.value;
}

function onState(p: StatePayload): void {
  if (!p?.room || p.room.code !== code.value) return;
  const prev = payload.value?.room;
  const prevKey = prev ? `${prev.turnIndex}:${prev.phase}` : '';
  const nextKey = `${p.room.turnIndex}:${p.room.phase}`;
  payload.value = p;
  errorMsg.value = '';
  syncClock(p.room.serverTime);
  if (prevKey !== nextKey) feed.value = [...p.room.feed];
  else if (p.room.feed.length >= feed.value.length) feed.value = [...p.room.feed];
}
function onFeed(item: FeedItem): void {
  if (!payload.value) return;
  feed.value = [...feed.value.slice(-29), item];
}
function onReactionNew(item: ReactionItem): void {
  if (!payload.value || !item?.id) return;
  const hash = Number.parseInt(item.id.slice(0, 4), 16);
  const left = 8 + ((Number.isFinite(hash) ? hash : Math.floor(Math.random() * 1000)) % 84);
  reactions.value = [...reactions.value.slice(-11), { ...item, left }];
  const timer = window.setTimeout(() => {
    reactions.value = reactions.value.filter((r) => r.id !== item.id);
    reactionTimers.delete(item.id);
  }, 2600);
  reactionTimers.set(item.id, timer);
}
function clearReactions(): void {
  for (const t of reactionTimers.values()) window.clearTimeout(t);
  reactionTimers.clear();
  reactions.value = [];
}
function onDrawOp(op: DrawOp): void {
  if (!payload.value) return;
  canvasRef.value?.applyOp(op);
}
function onClosed(info?: { message?: string }): void {
  joinSeq += 1;
  loading.value = false;
  payload.value = null;
  feed.value = [];
  clearReactions();
  errorMsg.value = info?.message || '房间已解散';
  codeInput.value = code.value;
}

function joinScreen(c: string = code.value): void {
  if (!/^\d{4}$/.test(c)) {
    errorMsg.value = '房间号是 4 位数字';
    return;
  }
  if (!socket.connected) {
    loading.value = false;
    return;
  }
  const seq = ++joinSeq;
  loading.value = true;
  errorMsg.value = '';
  socket.timeout(8000).emit('screen:join', { code: c }, (err: Error | null, ack?: OkAck) => {
    if (seq !== joinSeq) return;
    loading.value = false;
    if (err) {
      errorMsg.value = '连接超时，请检查网络后重试';
      return;
    }
    if (ack?.ok) {
      epoch.value += 1;
    } else {
      errorMsg.value = ack?.error || '房间不存在或已解散';
      payload.value = null;
    }
  });
}

function onCodeInput(): void {
  codeInput.value = codeInput.value.replace(/\D/g, '').slice(0, 4);
  errorMsg.value = '';
}

function enterScreen(): void {
  const c = codeInput.value.replace(/\D/g, '').slice(0, 4);
  if (c.length !== 4) {
    errorMsg.value = '房间号是 4 位数字';
    return;
  }
  if (!socket.connected) {
    errorMsg.value = '还没连上服务器，稍等一下';
    return;
  }
  if (c === code.value) {
    joinScreen(c);
  } else {
    // 路由变化后由 watch(code) 触发 screen:join
    void router.push({ name: 'screen-room', params: { code: c } });
  }
}

function onConnect(): void {
  connected.value = true;
  if (code.value) joinScreen(code.value);
}
function onDisconnect(): void {
  connected.value = false;
}

watch(code, (c, prev) => {
  if (c === prev) return;
  joinSeq += 1; // 作废上一个房间还在路上的 screen:join 响应
  loading.value = false;
  payload.value = null;
  feed.value = [];
  clearReactions();
  epoch.value = 0;
  errorMsg.value = '';
  if (c && socket.connected) joinScreen(c);
});

onMounted(() => {
  void loadConfig();
  socket.on('room:state', onState);
  socket.on('feed:new', onFeed);
  socket.on('reaction:new', onReactionNew);
  socket.on('draw:op', onDrawOp);
  socket.on('room:closed', onClosed);
  socket.on('connect', onConnect);
  socket.on('disconnect', onDisconnect);
  tick = window.setInterval(() => {
    now.value = Date.now() + offset.value;
  }, 100);
  // 已连接才立即加入；未连接时等 onConnect 统一触发，避免重复 screen:join
  if (code.value && socket.connected) joinScreen(code.value);
});

onBeforeUnmount(() => {
  socket.off('room:state', onState);
  socket.off('feed:new', onFeed);
  socket.off('reaction:new', onReactionNew);
  socket.off('draw:op', onDrawOp);
  socket.off('room:closed', onClosed);
  socket.off('connect', onConnect);
  socket.off('disconnect', onDisconnect);
  clearReactions();
  if (tick !== null) window.clearInterval(tick);
});
</script>

<template>
  <div class="screen-page">
    <!-- 入口 / 错误 -->
    <div v-if="!room" class="screen-entry">
      <header class="entry-top">
        <BrandLogo size="md" />
        <RouterLink to="/" class="btn btn-sm">← 回首页</RouterLink>
      </header>
      <main class="entry-main">
        <section class="entry-copy">
          <p class="eyebrow">📺 大屏模式</p>
          <h1 class="display">把画布<br /><span class="hl">投到大屏上</span></h1>
          <p class="entry-desc">手机当画板和抢答器，电视 / 电脑当大画布。先在手机上开一局「画猜局」，拿到 4 位房间号，再填到这里。</p>
          <ol class="entry-steps">
            <li><b class="display">1</b><span>手机开一局「画猜局」</span></li>
            <li><b class="display">2</b><span>大屏输入 4 位房间号</span></li>
            <li><b class="display">3</b><span>大家扫码进房，开画</span></li>
          </ol>
        </section>
        <form class="panel entry-card" @submit.prevent="enterScreen">
          <div class="tape" style="top: -13px; left: 50%; margin-left: -46px"></div>
          <h2 class="display">输入房间号</h2>
          <input
            v-model="codeInput"
            class="field entry-input display"
            inputmode="numeric"
            maxlength="4"
            placeholder="1234"
            aria-label="4 位房间号"
            autocomplete="off"
            @input="onCodeInput"
          />
          <p v-if="errorMsg" class="entry-error">⚠️ {{ errorMsg }}</p>
          <button type="submit" class="btn btn-primary btn-lg btn-block" :disabled="loading || codeInput.length !== 4">
            {{ loading ? '正在连接…' : '打开大屏' }} <span v-if="!loading" class="arrow">→</span>
          </button>
          <p class="entry-tip">打开后把这个页面投到电视 / 投影 / 电脑上就行</p>
        </form>
      </main>
      <footer class="entry-foot">画猜局 · 面对面你画我猜 · 今晚开个画猜局</footer>
    </div>

    <!-- 房间 -->
    <div v-else class="screen" :class="{ 'results-mode': phase === 'gameEnd' }">
      <div v-if="!connected" class="net-banner">📡 网络断开，正在重连…</div>

      <header class="s-top">
        <div class="s-brand">
          <BrandLogo size="md" />
          <span class="s-tag">大屏模式</span>
        </div>
        <div class="s-meta">
          <span class="chip chip-plain">🎮 {{ MODE_LABEL[room.config.mode] }}</span>
          <span v-if="phase !== 'lobby'" class="chip chip-plain">第 {{ room.round }}/{{ room.totalRounds }} 轮</span>
          <span class="chip chip-yellow">房间 {{ room.code }}</span>
        </div>
      </header>

      <!-- 大厅 -->
      <main v-if="phase === 'lobby'" class="s-lobby">
        <section class="lobby-left">
          <div class="lobby-kicker">🎨 面对面你画我猜</div>
          <h1 class="display">扫码进房，<br />一起画猜一局</h1>
          <QrPanel :url="inviteUrl" :code="room.code" xl />
          <p class="lobby-tip">手机扫码 → 填个昵称 → 等房主开始 · 2–16 人</p>
        </section>
        <section class="lobby-right panel">
          <div class="lr-head">
            <h2 class="display">已经进局</h2>
            <span class="count-pill"><b>{{ lobbyPlayers.length }}</b> / 16 人</span>
          </div>
          <div class="s-players">
            <div
              v-for="(p, i) in lobbyPlayers"
              :key="p.id"
              class="s-player"
              :style="{ background: tileColors[i % tileColors.length] }"
            >
              <span class="avatar">{{ p.avatar }}</span>
              <div class="s-player-text">
                <b>{{ p.name }}</b>
                <small>{{ p.isHost ? '👑 房主' : p.connected ? '已就位' : '掉线了' }}</small>
              </div>
            </div>
            <div v-if="lobbyPlayers.length < 2" class="s-player ghost">
              <span class="avatar">👋</span>
              <div class="s-player-text"><b>还差人</b><small>喊朋友扫码进房</small></div>
            </div>
          </div>
          <div class="lr-foot">
            <span>🎮 {{ MODE_LABEL[room.config.mode] }}</span>
            <span v-if="room.config.mode !== 'relay'">⏱ {{ room.config.drawTime }} 秒 / 回合</span>
            <span v-else>⏱ 每人接力 10 秒</span>
            <span>🔁 {{ room.config.rounds }} 轮</span>
            <span>🎲 {{ DIFFICULTY_LABEL[room.config.difficulty] }}难度</span>
            <span>🎯 {{ room.config.categories.length ? `${room.config.categories.length} 类` : '全部词库' }}</span>
          </div>
        </section>
      </main>

      <!-- 游戏中 -->
      <main v-else-if="phase !== 'gameEnd'" class="s-play">
        <section class="s-stage">
          <div class="s-stage-head">
            <div class="s-drawer">
              <span class="avatar">{{ room.drawer?.avatar || '🎨' }}</span>
              <div class="s-drawer-text">
                <small>
                  {{
                    phase === 'choosing'
                      ? room.relay
                        ? `接力选词 ${room.relay.index + 1}/${room.relay.count}`
                        : '正在选词'
                      : room.relay
                        ? `接力 ${room.relay.index + 1}/${room.relay.count} 棒`
                        : '本轮画手'
                  }}
                </small>
                <b class="display">{{ room.drawer?.name }}</b>
              </div>
            </div>
            <div class="s-hint">
              <template v-if="phase === 'choosing'">
                <span class="s-hint-sub">选词中</span>
                <span class="s-hint-main display">{{ room.drawer?.name }} 正在选词…</span>
              </template>
              <template v-else>
                <span class="s-hint-sub">猜一猜</span>
                <span class="s-hint-main display">{{ room.wordHint?.cat }} · {{ room.wordHint?.len }} 个字</span>
                <span v-if="room.hint" class="s-hint-tip">
                  💡 {{ room.hint.label }}：<b>{{ room.hint.text }}</b>
                  <template v-if="room.hint.unlockedBy"> · {{ room.hint.unlockedBy.name }} 看广告解锁</template>
                </span>
              </template>
            </div>
            <TimerRing :remaining-ms="remainingMs" :total-ms="totalMs" :size="92" />
          </div>

          <div class="s-canvas-shell">
            <DrawingCanvas
              ref="canvasRef"
              :editable="false"
              :strokes="room.strokes"
              :reload-key="reloadKey"
              tool="pen"
              color="#211C17"
              :size="14"
              :mirrored="room.config.mode === 'mirror'"
            />

            <div v-if="reactions.length" class="s-reaction-layer" aria-hidden="true">
              <span
                v-for="r in reactions"
                :key="r.id"
                class="s-reaction"
                :style="{ left: `${r.left}%` }"
              >
                <em>{{ r.emoji }}</em>
                <small>{{ r.name }} · {{ r.label }}</small>
              </span>
            </div>

            <div v-if="phase === 'choosing'" class="s-overlay">
              <div class="ov-emoji">✏️</div>
              <div class="ov-title display">{{ room.drawer?.name }} 正在选词…</div>
              <div class="ov-sub">选好词就开始画，准备好抢答</div>
            </div>

            <div v-if="room.paused" class="s-overlay paused">
              <div class="ov-emoji">📡</div>
              <div class="ov-title display">画手掉线了</div>
              <div class="ov-sub">等待 {{ room.drawer?.name }} 重连… {{ pausedLeftSec }} 秒后自动跳过</div>
            </div>

            <div v-if="phase === 'roundEnd' && lastRound" class="s-overlay roundend">
              <template v-if="lastRound.reason === 'guessed'">
                <div class="ov-kicker">🎉 {{ lastRound.winnerName }} 猜中了！</div>
                <div class="ov-word display">「{{ lastRound.word }}」</div>
                <div v-if="lastRound.points" class="ov-points">
                  <span class="pt-chip guesser">{{ lastRound.winnerAvatar }} {{ lastRound.winnerName }} <b>+{{ lastRound.points.guesser }}</b></span>
                  <span class="pt-chip drawer">{{ lastRound.drawerAvatar }} {{ lastRound.drawerName }} <b>+{{ lastRound.points.drawer }}</b></span>
                </div>
              </template>
              <template v-else-if="lastRound.reason === 'timeout'">
                <div class="ov-kicker">⏰ 时间到，没人猜中</div>
                <div class="ov-word display">「{{ lastRound.word }}」</div>
                <div class="ov-sub">这题有点抽象，下一位画手准备</div>
              </template>
              <template v-else>
                <div class="ov-kicker">📡 画手掉线，本回合跳过</div>
                <div class="ov-word display">「{{ lastRound.word }}」</div>
              </template>
              <div v-if="lastRound.undercover" class="ov-undercover" :class="{ success: lastRound.undercover.success }">
                🕵️ 卧底：{{ lastRound.undercover.avatar }} {{ lastRound.undercover.name }} ·
                {{ lastRound.undercover.success ? `得逞 +${lastRound.undercover.points}` : '没得逞' }}
              </div>
              <div class="ov-votes">
                <span v-for="v in VOTE_OPTIONS" :key="v.tag">
                  {{ v.emoji }} {{ v.label }} <b>{{ lastRound.votes?.[v.tag] ?? 0 }}</b>
                </span>
              </div>
              <div class="ov-next">马上进入下一回合…</div>
            </div>
          </div>
        </section>

        <aside class="s-side">
          <div class="side-qr panel"><QrPanel :url="inviteUrl" :code="room.code" compact /></div>
          <div class="side-board panel">
            <h3 class="display">实时比分</h3>
            <div v-if="room.teamScores" class="side-team-score">
              <span class="red">🔴 红队 <b>{{ room.teamScores.red }}</b></span>
              <span class="vs">VS</span>
              <span class="blue">🔵 蓝队 <b>{{ room.teamScores.blue }}</b></span>
            </div>
            <div class="board-list">
              <div
                v-for="(p, i) in sorted"
                :key="p.id"
                class="board-row"
                :class="{ drawer: p.id === room.drawer?.id, off: !p.connected }"
              >
                <span class="b-rank display">{{ i + 1 }}</span>
                <span class="b-av">{{ p.avatar }}</span>
                <span class="b-name">
                  <i v-if="p.team" class="team-dot" :class="p.team" aria-hidden="true"></i>{{ p.name }}
                </span>
                <b class="b-score display">{{ p.score }}</b>
              </div>
            </div>
          </div>
          <div class="side-feed panel">
            <h3 class="display">现场弹幕</h3>
            <div v-if="feedTail.length" class="feed-list">
              <div v-for="f in feedTail" :key="f.id" class="feed-row" :class="{ correct: f.correct }">
                <span>{{ f.avatar }}</span>
                <b>{{ f.name }}</b>
                <span class="feed-text">{{ f.correct ? `猜中了：${f.text}` : f.text }}</span>
              </div>
            </div>
            <p v-else class="feed-empty">还没人开口，快抢答…</p>
          </div>
        </aside>
      </main>

      <!-- 结算 -->
      <main v-else-if="room.result" class="s-results">
        <div class="sr-head">
          <h1 class="display">本局结束！</h1>
          <span>{{ formatDate(room.result.finishedAt) }} · 房间 {{ room.code }}</span>
        </div>
        <section v-if="room.result.teamScores" class="sr-team-result" :class="room.result.winnerTeam ?? 'tie'">
          <span class="red">🔴 红队 <b>{{ room.result.teamScores.red }}</b></span>
          <span class="vs">:</span>
          <span class="blue">🔵 蓝队 <b>{{ room.result.teamScores.blue }}</b></span>
          <em>
            {{ room.result.winnerTeam === 'red' ? '红队获胜！' : room.result.winnerTeam === 'blue' ? '蓝队获胜！' : '平局！' }}
          </em>
        </section>
        <section class="sr-podium">
          <div v-for="it in podiumOrder" :key="it.p.id" class="sr-pod" :class="`rank-${it.rank}`">
            <div class="pod-medal">{{ it.medal }}</div>
            <div class="pod-avatar">{{ it.p.avatar }}</div>
            <div class="pod-name">{{ it.p.name }}</div>
            <div class="pod-score display">{{ it.p.score }}<small>分</small></div>
          </div>
        </section>
        <section class="sr-titles">
          <div v-for="t in room.result.titles" :key="t.key" class="sr-title">
            <span>{{ t.emoji }}</span>
            <b>{{ t.title }}</b>
            <span class="sr-tname">{{ t.avatar }} {{ t.name }}</span>
            <small>{{ t.desc }}</small>
          </div>
        </section>
        <section class="sr-gallery">
          <div v-for="h in gallery" :key="`${h.turnIndex}-${h.word}`" class="sr-art">
            <div class="sr-art-thumb"><StrokeThumb :strokes="h.strokes" :res="480" :mirrored="room.config.mode === 'mirror'" /></div>
            <div class="sr-art-meta">
              <b>「{{ h.word }}」</b>
              <span>
                {{ h.drawerAvatar }} {{ h.drawerName }}
                <template v-if="h.reason === 'guessed'"> · {{ h.winnerName }} 猜中</template>
                <template v-else-if="h.reason === 'timeout'"> · 没人猜中</template>
              </span>
            </div>
          </div>
        </section>
        <footer class="sr-foot">在手机上点「再来一局」继续 · 房间号 {{ room.code }} · 今晚开个画猜局</footer>
      </main>
    </div>
  </div>
</template>

<style scoped>
.screen-page { min-height: 100dvh; }

/* ── 入口 ── */
.screen-entry {
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  padding: clamp(14px, 2.4vw, 28px) clamp(16px, 4vw, 48px) 18px;
  max-width: 1180px;
  margin: 0 auto;
}
.entry-top { display: flex; align-items: center; justify-content: space-between; }
.entry-top .btn { text-decoration: none; }
.entry-main {
  flex: 1;
  display: grid;
  grid-template-columns: 1.05fr 0.9fr;
  align-items: center;
  gap: clamp(24px, 5vw, 64px);
  padding: 20px 0;
}
.eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border: 2px solid var(--ink);
  border-radius: 999px;
  background: #fff;
  font-size: clamp(12px, 1.2vw, 15px);
  font-weight: 800;
  box-shadow: 2px 2px 0 var(--ink);
}
.entry-copy h1 { font-size: clamp(42px, 5vw, 76px); line-height: 1.05; margin: 18px 0 16px; }
.hl {
  display: inline-block;
  padding: 0 0.04em;
  background: linear-gradient(180deg, transparent 54%, var(--yellow) 54%, var(--yellow) 93%, transparent 93%);
  transform: rotate(-1.2deg);
}
.entry-desc { max-width: 28em; font-size: clamp(14px, 1.35vw, 18px); line-height: 1.7; color: var(--ink-soft); font-weight: 600; }
.entry-steps { list-style: none; padding: 0; margin: 22px 0 0; display: flex; flex-direction: column; gap: 10px; }
.entry-steps li { display: flex; align-items: center; gap: 10px; font-size: clamp(13px, 1.25vw, 17px); font-weight: 800; }
.entry-steps b {
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  background: var(--ink);
  color: #fff;
  border-radius: 9px;
  font-size: 18px;
  font-weight: 400;
  transform: rotate(-4deg);
  flex: none;
}
.entry-card {
  position: relative;
  padding: clamp(20px, 2.6vw, 34px);
  max-width: 440px;
  width: 100%;
  justify-self: end;
}
.entry-card h2 { font-size: clamp(26px, 2.8vw, 36px); margin-bottom: 14px; }
.entry-input {
  height: 72px;
  text-align: center;
  font-family: var(--font-body);
  font-weight: 900;
  font-size: clamp(32px, 3.6vw, 42px);
  letter-spacing: 0.22em;
  padding: 6px 18px 6px 24px;
}
.entry-input::placeholder { font-family: var(--font-body); font-size: 20px; letter-spacing: 0.1em; color: var(--muted); font-weight: 600; }
.entry-error {
  margin-top: 10px;
  padding: 8px 10px;
  border-radius: 12px;
  background: #ffe1db;
  border: 2px solid var(--ink);
  font-size: 13px;
  font-weight: 800;
}
.entry-card .btn-lg { margin-top: 14px; }
.entry-tip { margin-top: 11px; text-align: center; font-size: 11px; color: var(--ink-soft); font-weight: 600; line-height: 1.5; }
.entry-foot { text-align: center; font-size: 12px; color: var(--muted); font-weight: 700; }

/* ── 大屏通用 ── */
.screen {
  height: 100dvh;
  display: flex;
  flex-direction: column;
  gap: clamp(8px, 1.2vh, 16px);
  padding: clamp(10px, 1.5vw, 22px) clamp(14px, 2.2vw, 34px);
  overflow: hidden;
}
.screen.results-mode {
  height: auto;
  min-height: 100dvh;
  overflow: visible;
}
.net-banner {
  position: fixed;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 2000;
  padding: 8px 16px;
  border: 2.5px solid var(--ink);
  border-radius: 999px;
  background: #ffe1db;
  font-size: 13px;
  font-weight: 800;
  box-shadow: 3px 3px 0 var(--ink);
  white-space: nowrap;
  pointer-events: none;
}
.s-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex: none; }
.s-brand { display: flex; align-items: center; gap: 12px; }
.s-tag {
  font-size: clamp(11px, 0.9vw, 14px);
  font-weight: 800;
  color: var(--ink-soft);
  background: #fff7de;
  border: 2px solid var(--ink);
  border-radius: 999px;
  padding: 4px 10px;
  white-space: nowrap;
}
.s-meta { display: flex; align-items: center; gap: 8px; }
.s-meta .chip { font-size: clamp(12px, 1vw, 15px); padding: 5px 11px; }

/* ── 大屏大厅 ── */
.s-lobby {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 1.05fr 0.95fr;
  align-items: center;
  gap: clamp(20px, 3.4vw, 56px);
}
.lobby-left {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: clamp(8px, 1.6vh, 18px);
  min-width: 0;
}
.lobby-kicker { font-size: clamp(13px, 1.2vw, 18px); font-weight: 800; color: var(--ink-soft); letter-spacing: 0.06em; }
.lobby-left h1 { font-size: clamp(36px, 4.2vw, 68px); line-height: 1.08; }
.lobby-tip { font-size: clamp(13px, 1.15vw, 18px); font-weight: 700; color: var(--ink-soft); text-align: center; }
.lobby-right {
  padding: clamp(16px, 2vw, 28px);
  display: flex;
  flex-direction: column;
  gap: clamp(10px, 1.6vh, 18px);
  max-height: 80vh;
  min-height: 0;
}
.lr-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.lr-head h2 { font-size: clamp(22px, 2vw, 32px); }
.count-pill {
  font-size: clamp(12px, 1vw, 15px);
  font-weight: 700;
  color: var(--ink-soft);
  padding: 5px 12px;
  border-radius: 999px;
  background: rgba(33, 28, 23, 0.07);
  white-space: nowrap;
}
.count-pill b { color: var(--ink); font-size: 1.25em; }
.s-players {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: clamp(7px, 0.9vw, 12px);
  overflow-y: auto;
  align-content: start;
  min-height: 0;
  padding: 2px;
}
.s-player {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: clamp(7px, 1vh, 11px) 11px;
  border: 2.5px solid var(--ink);
  border-radius: 16px;
  box-shadow: 3px 3px 0 var(--ink);
  min-width: 0;
  animation: pop-in 0.25s ease both;
}
.s-player .avatar {
  width: clamp(34px, 3.2vw, 48px);
  height: clamp(34px, 3.2vw, 48px);
  font-size: clamp(18px, 1.9vw, 27px);
  background: #fff;
}
.s-player-text { min-width: 0; display: flex; flex-direction: column; line-height: 1.25; }
.s-player-text b { font-size: clamp(13px, 1.25vw, 19px); font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.s-player-text small { font-size: clamp(10px, 0.85vw, 13px); color: var(--ink-soft); font-weight: 700; white-space: nowrap; }
.s-player.ghost { background: transparent; border-style: dashed; box-shadow: none; color: var(--muted); }
.s-player.ghost .avatar { background: transparent; border-style: dashed; }
.lr-foot {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
  padding-top: 10px;
  border-top: 2px dashed rgba(33, 28, 23, 0.16);
  font-size: clamp(11px, 0.95vw, 15px);
  font-weight: 800;
  color: var(--ink-soft);
}

/* ── 大屏游戏 ── */
.s-play {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(270px, 26vw, 390px);
  gap: clamp(12px, 1.8vw, 28px);
}
.s-stage {
  min-height: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: clamp(8px, 1.4vh, 16px);
}
.s-stage-head {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
}
.s-drawer { display: flex; align-items: center; gap: 10px; min-width: 0; }
.s-drawer .avatar { width: clamp(38px, 3.4vw, 54px); height: clamp(38px, 3.4vw, 54px); font-size: clamp(20px, 2vw, 30px); background: #fff7de; }
.s-drawer-text { display: flex; flex-direction: column; line-height: 1.15; min-width: 0; }
.s-drawer-text small { font-size: clamp(10px, 0.85vw, 13px); font-weight: 800; color: var(--ink-soft); }
.s-drawer-text b {
  font-size: clamp(18px, 1.9vw, 28px);
  font-weight: 400;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 11vw;
}
.s-hint { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 1px; text-align: center; min-width: 0; }
.s-hint-sub { font-size: clamp(11px, 0.9vw, 14px); font-weight: 800; color: var(--ink-soft); letter-spacing: 0.12em; }
.s-hint-main {
  font-size: clamp(20px, 2.3vw, 34px);
  line-height: 1.15;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
}
.s-hint-tip {
  display: inline-block;
  max-width: 100%;
  margin-top: 2px;
  padding: 2px 10px;
  border: 2px solid var(--ink);
  border-radius: 999px;
  background: var(--yellow);
  font-size: clamp(11px, 1vw, 15px);
  font-weight: 800;
  line-height: 1.35;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  animation: pop-in 0.2s ease both;
}
.s-hint-tip b {
  font-family: var(--font-display);
  font-weight: 400;
  letter-spacing: 0.08em;
  font-size: 1.12em;
}
.s-canvas-shell {
  position: relative;
  width: 100%;
  max-width: min(100%, calc((100dvh - 235px) * 4 / 3));
}
.s-canvas-shell :deep(.drawing-canvas) {
  border-width: 3.5px;
  border-radius: 24px;
  box-shadow: 8px 8px 0 var(--ink);
}
.s-overlay {
  position: absolute;
  inset: 0;
  z-index: 5;
  border-radius: 24px;
  border: 3.5px solid var(--ink);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: clamp(8px, 1.4vh, 16px);
  padding: clamp(14px, 2vw, 28px);
  background: rgba(255, 248, 231, 0.96);
  overflow: hidden;
}
.s-overlay.roundend { background: rgba(255, 253, 246, 0.94); animation: pop-in 0.3s ease both; }
.s-overlay.paused { background: rgba(255, 246, 230, 0.97); }
.ov-emoji { font-size: clamp(40px, 4.6vw, 78px); line-height: 1; animation: wiggle 1.6s ease-in-out infinite; }
.ov-title { font-size: clamp(28px, 3.2vw, 52px); line-height: 1.1; }
.ov-sub { font-size: clamp(14px, 1.3vw, 21px); font-weight: 700; color: var(--ink-soft); }
.ov-kicker { font-size: clamp(20px, 2.2vw, 36px); font-weight: 800; }
.ov-word {
  font-size: clamp(52px, 6.8vw, 112px);
  line-height: 1.08;
  padding: 0 10px;
  background: linear-gradient(180deg, transparent 60%, var(--yellow) 60%, var(--yellow) 94%, transparent 94%);
}
.ov-points { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px; }
.ov-points .pt-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 7px 15px;
  border: 2.5px solid var(--ink);
  border-radius: 999px;
  background: #fff;
  font-size: clamp(14px, 1.35vw, 21px);
  font-weight: 800;
  white-space: nowrap;
  box-shadow: 3px 3px 0 var(--ink);
}
.ov-points .pt-chip.guesser { background: #d6f5df; }
.ov-points .pt-chip.drawer { background: #ffe8a3; }
.ov-points .pt-chip b { font-weight: 900; font-size: 1.15em; margin-left: 3px; font-variant-numeric: tabular-nums; }
.ov-next { font-size: clamp(11px, 0.95vw, 15px); font-weight: 800; color: var(--muted); }

.s-side {
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: clamp(8px, 1.2vh, 14px);
  overflow: hidden;
}
.side-qr { padding: 10px 12px; flex: none; }
.side-board {
  padding: 11px 13px;
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 0 1 auto;
  max-height: 46%;
}
.side-feed {
  padding: 11px 13px;
  display: flex;
  flex-direction: column;
  min-height: 96px;
  flex: 1 1 120px;
  overflow: hidden;
}
.side-board h3, .side-feed h3 { font-size: clamp(15px, 1.3vw, 21px); margin-bottom: 6px; flex: none; }
.board-list { overflow-y: auto; display: flex; flex-direction: column; gap: 5px; padding-right: 2px; min-height: 0; }
.board-row {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 5px 8px;
  border-radius: 12px;
  border: 2px solid transparent;
  background: rgba(33, 28, 23, 0.05);
  font-size: clamp(12px, 1.1vw, 18px);
  font-weight: 700;
  flex: none;
}
.board-row.drawer { background: var(--yellow); border-color: var(--ink); }
.board-row.off { opacity: 0.45; }
.b-rank { width: 1.5em; text-align: center; font-family: var(--font-body); font-weight: 800; font-size: 0.85em; color: var(--ink-soft); flex: none; font-variant-numeric: tabular-nums; }
.b-av { font-size: 1.15em; line-height: 1; flex: none; }
.b-name { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.b-score { font-family: var(--font-body); font-weight: 900; font-size: 1.18em; letter-spacing: -0.02em; flex: none; font-variant-numeric: tabular-nums; }
.feed-list { flex: 1; min-height: 0; display: flex; flex-direction: column; justify-content: flex-end; gap: 4px; overflow: hidden; }
.feed-row {
  display: flex;
  align-items: baseline;
  gap: 5px;
  font-size: clamp(11px, 0.95vw, 15px);
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  flex: none;
}
.feed-row b { flex: none; }
.feed-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--ink-soft); }
.feed-row.correct .feed-text { color: #117a3d; font-weight: 800; }
.feed-empty { font-size: clamp(11px, 0.95vw, 14px); color: var(--muted); font-weight: 600; margin-top: 4px; }

/* ── 大屏结算 ── */
.s-results {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: clamp(10px, 1.6vh, 18px);
  min-height: 0;
}
.sr-head { display: flex; align-items: baseline; justify-content: center; gap: 14px; flex-wrap: wrap; }
.sr-head h1 { font-size: clamp(32px, 3.6vw, 56px); line-height: 1; }
.sr-head span { font-weight: 700; color: var(--ink-soft); font-size: clamp(12px, 1vw, 17px); }
.sr-podium { display: flex; align-items: flex-end; justify-content: center; gap: clamp(10px, 1.4vw, 22px); padding-top: 6px; }
.sr-pod {
  min-width: clamp(140px, 15vw, 230px);
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: clamp(8px, 1.2vh, 16px) 14px clamp(10px, 1.3vh, 16px);
  border: 3px solid var(--ink);
  border-radius: 24px;
  box-shadow: 6px 6px 0 var(--ink);
  background: var(--paper-2);
  animation: pop-in 0.35s ease both;
}
.sr-pod.rank-1 { background: var(--yellow); transform: scale(1.06); transform-origin: bottom center; animation-delay: 0.08s; }
.sr-pod.rank-2 { background: #e6eeff; animation-delay: 0.16s; }
.sr-pod.rank-3 { background: #ffe4d6; animation-delay: 0.24s; }
.sr-pod .pod-medal { font-size: clamp(20px, 1.9vw, 32px); line-height: 1; }
.sr-pod .pod-avatar { font-size: clamp(36px, 3.8vw, 64px); line-height: 1.15; }
.sr-pod .pod-name { font-weight: 800; font-size: clamp(14px, 1.4vw, 22px); max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sr-pod .pod-score { font-family: var(--font-body); font-weight: 900; font-size: clamp(28px, 2.9vw, 48px); letter-spacing: -0.02em; line-height: 1.05; font-variant-numeric: tabular-nums; }
.sr-pod .pod-score small { font-family: var(--font-body); font-size: 0.36em; font-weight: 800; margin-left: 3px; }
.sr-titles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: clamp(8px, 1vw, 14px); }
.sr-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 3px 6px;
  padding: clamp(7px, 1vh, 11px) 12px;
  border: 2.5px solid var(--ink);
  border-radius: 16px;
  background: var(--paper-2);
  box-shadow: 3px 3px 0 var(--ink);
  font-size: clamp(11px, 1vw, 16px);
  min-width: 0;
}
.sr-title > span:first-child { font-size: 1.5em; line-height: 1; }
.sr-title b { font-weight: 800; white-space: nowrap; }
.sr-tname { font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
.sr-title small { flex-basis: 100%; color: var(--ink-soft); font-size: 0.82em; line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sr-gallery {
  display: flex;
  gap: clamp(10px, 1.2vw, 18px);
  overflow-x: auto;
  padding: 4px 8px 12px;
  min-height: 0;
}
.sr-art {
  flex: 0 0 clamp(170px, 18vw, 280px);
  background: var(--paper-2);
  border: 2.5px solid var(--ink);
  border-radius: 18px;
  padding: 7px;
  box-shadow: 3px 3px 0 var(--ink);
}
.sr-art-thumb { aspect-ratio: 4 / 3; border: 2px solid var(--ink); border-radius: 12px; overflow: hidden; background: #fffdf5; }
.sr-art-meta { padding: 6px 2px 2px; display: flex; flex-direction: column; gap: 1px; }
.sr-art-meta b { font-size: clamp(12px, 1vw, 16px); font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sr-art-meta span { font-size: clamp(10px, 0.82vw, 13px); color: var(--ink-soft); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sr-foot { text-align: center; font-size: clamp(11px, 0.95vw, 15px); font-weight: 700; color: var(--ink-soft); padding-bottom: 2px; }

/* ── 玩法模式扩展：队伍 / 表情 / 卧底 / 投票 ── */
.s-meta { flex-wrap: wrap; justify-content: flex-end; }
.s-reaction-layer {
  position: absolute;
  inset: 0;
  z-index: 9;
  overflow: hidden;
  pointer-events: none;
}
.s-reaction {
  position: absolute;
  bottom: 8%;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  animation: s-reaction-float 2.5s ease-out forwards;
  will-change: transform, opacity;
}
.s-reaction em {
  font-style: normal;
  font-size: clamp(38px, 4.6vw, 64px);
  line-height: 1;
  filter: drop-shadow(2px 2px 0 #fff) drop-shadow(-1.5px -1.5px 0 #fff);
}
.s-reaction small {
  padding: 2px 9px;
  border-radius: 999px;
  background: rgba(33, 28, 23, 0.82);
  color: #fff;
  font-size: clamp(10px, 0.85vw, 14px);
  font-weight: 800;
  white-space: nowrap;
}
@keyframes s-reaction-float {
  0% { transform: translate(-50%, 16px) scale(0.6); opacity: 0; }
  15% { transform: translate(-50%, -14px) scale(1.08); opacity: 1; }
  100% { transform: translate(-50%, -210px) scale(1); opacity: 0; }
}
.ov-undercover {
  padding: 4px 12px;
  border: 2px solid var(--ink);
  border-radius: 999px;
  background: #fff;
  font-size: clamp(11px, 1vw, 15px);
  font-weight: 800;
}
.ov-undercover.success { background: #e4dcff; }
.ov-votes {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: clamp(11px, 0.95vw, 14px);
  font-weight: 800;
}
.ov-votes span {
  padding: 3px 9px;
  border: 2px solid var(--ink);
  border-radius: 999px;
  background: var(--paper-2);
}
.ov-votes b { font-family: var(--font-display); font-weight: 400; font-size: 1.15em; margin-left: 2px; }
.side-team-score {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-bottom: 6px;
  padding: 5px 8px;
  border: 2px solid var(--ink);
  border-radius: 12px;
  background: #fff;
  font-size: clamp(11px, 1vw, 15px);
  font-weight: 800;
  flex: none;
}
.side-team-score .red { color: #c92a2a; }
.side-team-score .blue { color: #1c4ed8; }
.side-team-score b { font-family: var(--font-display); font-size: 1.25em; font-weight: 400; margin-left: 2px; }
.side-team-score .vs { color: var(--ink-soft); font-size: 0.8em; }
.team-dot {
  display: inline-block;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  border: 1.5px solid var(--ink);
  margin-right: 4px;
  vertical-align: 0;
}
.team-dot.red { background: #ff5a3c; }
.team-dot.blue { background: #2b7fff; }
.sr-team-result {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: clamp(8px, 1.2vw, 14px);
  padding: 8px 18px;
  border: 2.5px solid var(--ink);
  border-radius: 16px;
  background: #fff;
  box-shadow: 3px 3px 0 var(--ink);
  font-size: clamp(14px, 1.4vw, 22px);
  font-weight: 900;
}
.sr-team-result.red { background: #ffe1db; }
.sr-team-result.blue { background: #dbe8ff; }
.sr-team-result .red { color: #c92a2a; }
.sr-team-result .blue { color: #1c4ed8; }
.sr-team-result b { font-family: var(--font-display); font-weight: 400; font-size: 1.35em; margin-left: 3px; }
.sr-team-result em {
  font-style: normal;
  padding: 2px 12px;
  border: 2px solid var(--ink);
  border-radius: 999px;
  background: var(--yellow);
  font-size: 0.72em;
}
.sr-titles { grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); }

/* 小屏（横屏手机/小笔记本）兜底：允许大屏页滚动 */
@media (max-width: 860px) {
  .screen-entry { padding: 14px; }
  .entry-main { grid-template-columns: 1fr; gap: 22px; padding: 10px 0 20px; }
  .entry-copy { text-align: center; display: flex; flex-direction: column; align-items: center; }
  .entry-card { justify-self: center; }
  .screen { height: auto; min-height: 100dvh; overflow: visible; }
  .s-lobby { grid-template-columns: 1fr; }
  .lobby-right { max-height: none; }
  .s-play { grid-template-columns: 1fr; }
  .s-canvas-shell { max-width: 100%; }
  .s-side { order: 2; }
  .side-board { max-height: none; }
  .sr-titles { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
