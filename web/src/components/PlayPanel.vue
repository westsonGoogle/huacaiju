<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  COLORS,
  GUESS_MAX,
  LIMITED_COLORS,
  REACTION_OPTIONS,
  STROKE_SIZES,
  UNDERCOVER_BONUS,
  VOTE_OPTIONS,
} from '../../../shared/constants';
import type { DrawOp, FeedItem, ReactionItem, RoomState, Tool, VoteTag, YouState } from '../../../shared/types';
import BrandLogo from './BrandLogo.vue';
import DrawingCanvas from './DrawingCanvas.vue';
import TimerRing from './TimerRing.vue';

const props = defineProps<{
  room: RoomState;
  you: YouState;
  connected: boolean;
  feed: FeedItem[];
  remainingMs: number;
  totalMs: number;
  now: number;
  reloadNonce: number;
  hintBusy?: boolean;
  reactions?: (ReactionItem & { left: number })[];
}>();

const emit = defineEmits<{
  (e: 'choose', index: number): void;
  (e: 'reroll'): void;
  (e: 'op', op: DrawOp): void;
  (e: 'guess', text: string): void;
  (e: 'request-hint'): void;
  (e: 'vote', tag: VoteTag): void;
  (e: 'react', emoji: string): void;
  (e: 'leave'): void;
}>();

const canvasRef = ref<InstanceType<typeof DrawingCanvas> | null>(null);

const tool = ref<Tool>('pen');
const color = ref(COLORS[0]);
const size = ref(STROKE_SIZES[1]);
const guessText = ref('');
const localStrokes = ref(0);

const phase = computed(() => props.room.phase);
const mode = computed(() => props.room.config.mode);
const isDrawer = computed(() => props.you.isDrawer);
const isRelayDrawer = computed(() => props.you.isRelayDrawer);
const isRelayWaiting = computed(() => phase.value === 'drawing' && isRelayDrawer.value && !isDrawer.value);
const isUndercover = computed(() => props.you.isUndercover);
const isSpectator = computed(() => props.you.spectator);
const drawer = computed(() => props.room.drawer);
const lastRound = computed(() => props.room.lastRound);
const hint = computed(() => props.room.hint);
const relay = computed(() => props.room.relay);
const reactionsList = computed(() => props.reactions ?? []);
const myScore = computed(() => props.room.players.find((p) => p.id === props.you.id)?.score ?? 0);

const activePlayers = computed(() => props.room.players.filter((p) => !p.spectator));
const sortedPlayers = computed(() => [...activePlayers.value].sort((a, b) => b.score - a.score));
const palette = computed(() => (mode.value === 'limitedColors' ? LIMITED_COLORS : COLORS));
const strokeLimit = computed(() => (mode.value === 'oneStroke' ? 1 : mode.value === 'threeStrokes' ? 3 : 0));
const strokesLeft = computed(() =>
  strokeLimit.value > 0 ? Math.max(0, strokeLimit.value - localStrokes.value) : null,
);

const canDraw = computed(
  () => isDrawer.value && phase.value === 'drawing' && props.connected && !props.room.paused,
);
const canGuess = computed(
  () =>
    phase.value === 'drawing' &&
    !isDrawer.value &&
    !isRelayDrawer.value &&
    !isSpectator.value &&
    !props.room.paused &&
    props.connected,
);
// 盲画：画手在前段看不到画布，最后 10 秒揭晓
const blindHidden = computed(
  () => mode.value === 'blind' && isDrawer.value && phase.value === 'drawing' && props.remainingMs > 10_000,
);
const blindLeftSec = computed(() => Math.max(0, Math.ceil((props.remainingMs - 10_000) / 1000)));
// 接力画：总时长取 relay.totalMs（由服务端按棒次计算）
const turnTimerTotal = computed(() => {
  if (phase.value === 'drawing' && relay.value) return relay.value.totalMs;
  return props.totalMs;
});

const reloadKey = computed(() => `${props.room.turnIndex}:${props.reloadNonce}`);

const feedTail = computed(() => props.feed.slice(-2));
const lastFeed = computed(() => {
  for (let i = props.feed.length - 1; i >= 0; i--) {
    if (!props.feed[i].correct) return props.feed[i];
  }
  return null;
});

const pausedLeftSec = computed(() =>
  props.room.paused ? Math.max(0, Math.ceil((props.room.paused.resumeAt - props.now) / 1000)) : 0,
);

const choices = computed(() => props.room.choices ?? []);
const diffLabel = (d: number): string => (d === 1 ? '简单' : d === 2 ? '普通' : '困难');

// 换回合 / 换阶段时清空上一轮没提交的猜词，避免带着旧输入进入下一题
watch(
  () => `${props.room.turnIndex}:${props.room.phase}`,
  () => {
    guessText.value = '';
  },
);

function pickColor(c: string): void {
  color.value = c;
  tool.value = 'pen';
}
function pickEraser(): void {
  tool.value = 'eraser';
}
function pickSize(s: number): void {
  size.value = s;
}
function undo(): void {
  if (canDraw.value) canvasRef.value?.undo();
}
function clearCanvas(): void {
  if (canDraw.value) canvasRef.value?.clear();
}
function submitGuess(): void {
  const text = guessText.value.trim();
  if (!text || !canGuess.value) return;
  emit('guess', text);
  guessText.value = '';
}

function applyOp(op: DrawOp): void {
  canvasRef.value?.applyOp(op);
}

defineExpose({ applyOp });
</script>

<template>
  <div class="play" :class="`phase-${phase}`">
    <header class="play-top">
      <BrandLogo size="sm" />
      <div class="play-meta">
        <span class="chip chip-plain">第 {{ room.round }}/{{ room.totalRounds }} 轮</span>
        <span class="chip chip-yellow">回合 {{ Math.min(room.turnIndex + 1, room.totalTurns) }}/{{ room.totalTurns }}</span>
        <span v-if="relay" class="chip chip-plain">🤝 接力 {{ relay.index + 1 }}/{{ relay.count }}</span>
      </div>
      <button type="button" class="leave-btn" aria-label="退出房间" @click="emit('leave')">✕</button>
    </header>

    <div class="score-strip" aria-label="实时比分">
      <div
        v-for="p in activePlayers"
        :key="p.id"
        class="score-chip"
        :class="{ me: p.id === you.id, drawer: p.id === drawer?.id, off: !p.connected, [`team-${p.team}`]: !!p.team }"
      >
        <i v-if="p.team" class="team-dot" :class="p.team" aria-hidden="true"></i>
        <span class="sc-av">{{ p.avatar }}</span>
        <span class="sc-name">{{ p.name }}<em v-if="p.id === you.id">你</em></span>
        <b class="sc-score">{{ p.score }}</b>
      </div>
    </div>

    <div v-if="room.teamScores" class="team-score-bar" aria-label="红蓝队总分">
      <span class="team-total red">🔴 红队 <b>{{ room.teamScores.red }}</b></span>
      <span class="team-vs">VS</span>
      <span class="team-total blue">🔵 蓝队 <b>{{ room.teamScores.blue }}</b></span>
    </div>

    <main class="stage">
      <div class="stage-head">
        <div class="drawer-pill">
          <span class="avatar avatar-sm">{{ drawer?.avatar || '🎨' }}</span>
          <div class="dp-text">
            <b>{{ isDrawer ? '你' : drawer?.name }}</b>
            <small>
              {{
                phase === 'choosing'
                  ? isDrawer
                    ? '选词中'
                    : '正在选词'
                  : phase === 'drawing'
                    ? isDrawer
                      ? relay
                        ? '接力作画中'
                        : '正在作画'
                      : isRelayWaiting
                        ? '等待接棒'
                        : '正在画'
                    : '本回合结束'
              }}
            </small>
          </div>
        </div>

        <div class="stage-hint">
          <template v-if="phase === 'choosing'">
            <span class="hint-plain">{{ isDrawer ? '选一个词开画' : '等画手选好词…' }}</span>
          </template>
          <template v-else-if="phase === 'drawing'">
            <span v-if="isDrawer || isRelayWaiting" class="word-chip">
              {{ isDrawer ? (relay ? '本棒你要画：' : '你要画：') : '本棒题目：' }}<b class="display">{{ room.word }}</b>
            </span>
            <span v-else class="hint-chip">猜一猜 · {{ room.wordHint?.cat }} · {{ room.wordHint?.len }} 个字</span>
          </template>
          <template v-else>
            <span class="hint-plain">答案揭晓</span>
          </template>
        </div>

        <TimerRing :remaining-ms="remainingMs" :total-ms="turnTimerTotal" :size="54" />
      </div>

      <div class="canvas-shell">
        <span class="tape canvas-tape"></span>
        <DrawingCanvas
          ref="canvasRef"
          :editable="canDraw"
          :strokes="room.strokes"
          :reload-key="reloadKey"
          :tool="tool"
          :color="color"
          :size="size"
          :mirrored="mode === 'mirror'"
          :max-strokes="strokeLimit"
          @op="emit('op', $event)"
          @count="localStrokes = $event"
        />

        <!-- 接力画：当前棒次横幅 -->
        <div v-if="relay && (phase === 'drawing' || phase === 'choosing')" class="relay-banner">
          🤝 接力画 第 {{ relay.index + 1 }}/{{ relay.count }} 棒 ·
          {{ phase === 'choosing' ? `${drawer?.name} 选词` : `当前画手 ${drawer?.name}` }}
        </div>

        <!-- 盲画：画手前段看不到画布 -->
        <div v-if="blindHidden" class="blind-cover" aria-hidden="true">
          <div class="blind-emoji">🙈</div>
          <b>盲画模式</b>
          <small>前段看不到画布，最后 10 秒揭晓<br />还有 {{ blindLeftSec }} 秒</small>
        </div>

        <!-- 快捷表情飘字 -->
        <div v-if="reactionsList.length" class="reaction-layer" aria-hidden="true">
          <span
            v-for="r in reactionsList"
            :key="r.id"
            class="reaction-bubble"
            :style="{ left: `${r.left}%` }"
          >
            <em>{{ r.emoji }}</em>
            <small>{{ r.name }}</small>
          </span>
        </div>

        <!-- 选词：画手 -->
        <div v-if="phase === 'choosing' && isDrawer" class="overlay choose-overlay">
          <div class="choose-head">
            <h2 class="display">你来画！<small>选一个词</small></h2>
            <span class="muted tiny">15 秒不选会自动选第一个</span>
          </div>
          <div class="choice-list">
            <button
              v-for="(c, i) in choices"
              :key="c.w"
              type="button"
              class="choice-btn"
              :disabled="!connected || !!room.paused"
              @click="emit('choose', i)"
            >
              <span class="choice-word display">{{ c.w }}</span>
              <span class="choice-tags">
                <span class="mini-tag">{{ c.cat }}</span>
                <span class="mini-tag">{{ diffLabel(c.diff) }}</span>
              </span>
            </button>
          </div>
          <button
            type="button"
            class="btn btn-sm reroll-btn"
            :disabled="!connected || !!room.paused || !(room.rerollLeft && room.rerollLeft > 0)"
            @click="emit('reroll')"
          >
            🔄 换一批{{ room.rerollLeft ? `（还剩 ${room.rerollLeft} 次）` : '（已用完）' }}
          </button>
        </div>

        <!-- 选词：其他人 -->
        <div v-else-if="phase === 'choosing'" class="overlay wait-overlay">
          <div class="wait-emoji">✏️</div>
          <div class="wait-title display">{{ drawer?.name }} 正在选词</div>
          <div class="wait-sub">选好词就开始画，准备好抢答</div>
          <div class="wait-dots"><i></i><i></i><i></i></div>
        </div>

        <!-- 画手掉线 -->
        <div v-if="room.paused" class="overlay pause-overlay">
          <div class="wait-emoji">📡</div>
          <div class="wait-title display">画手掉线了</div>
          <div class="wait-sub">等待 {{ drawer?.name }} 重连… {{ pausedLeftSec }} 秒后自动跳过</div>
        </div>

        <!-- 回合结算 -->
        <div v-if="phase === 'roundEnd' && lastRound" class="overlay roundend-overlay">
          <template v-if="lastRound.reason === 'guessed'">
            <div class="confetti" aria-hidden="true">
              <i
                v-for="n in 12"
                :key="n"
                :style="{
                  left: `${(n * 8.3) % 100}%`,
                  animationDelay: `${(n % 5) * 0.1}s`,
                  background: n % 3 === 0 ? '#FF5A3C' : n % 3 === 1 ? '#FFD23F' : '#3B6CF6',
                }"
              ></i>
            </div>
            <div class="re-kicker">🎉 {{ lastRound.winnerName }} 猜中了！</div>
            <div class="re-word display">「{{ lastRound.word }}」</div>
            <div v-if="lastRound.points" class="re-points">
              <span class="pt-chip guesser">{{ lastRound.winnerAvatar }} {{ lastRound.winnerName }} <b>+{{ lastRound.points.guesser }}</b></span>
              <span class="pt-chip drawer">{{ lastRound.drawerAvatar }} {{ lastRound.drawerName }} <b>+{{ lastRound.points.drawer }}</b></span>
            </div>
          </template>
          <template v-else-if="lastRound.reason === 'timeout'">
            <div class="re-kicker">⏰ 时间到，没人猜中</div>
            <div class="re-word display">「{{ lastRound.word }}」</div>
            <div class="re-sub">这题有点抽象，下一位画手准备</div>
          </template>
          <template v-else>
            <div class="re-kicker">📡 画手掉线，本回合跳过</div>
            <div class="re-word display">「{{ lastRound.word }}」</div>
            <div class="re-sub">下一位画手准备</div>
          </template>
          <div v-if="lastRound.undercover" class="re-undercover" :class="{ success: lastRound.undercover.success }">
            🕵️ 卧底：{{ lastRound.undercover.avatar }} {{ lastRound.undercover.name }} ·
            {{ lastRound.undercover.success
              ? `成功带偏全场 +${lastRound.undercover.points}`
              : '被猜中了，没得逞' }}
          </div>
          <div class="re-next">马上进入下一回合…</div>
        </div>

        <!-- 画手看到的弹幕 -->
        <div v-if="phase === 'drawing' && isDrawer && lastFeed && !room.paused" class="drawer-feed">
          {{ lastFeed.avatar }} {{ lastFeed.name }}：{{ lastFeed.text }}
        </div>
      </div>

      <div class="controls">
        <template v-if="phase === 'drawing' && isDrawer">
          <div class="tools" :class="{ disabled: !canDraw }">
            <div class="tool-row">
              <div class="swatches">
                <button
                  v-for="c in palette"
                  :key="c"
                  type="button"
                  class="swatch"
                  :class="{ active: tool === 'pen' && color === c }"
                  :style="{ background: c }"
                  :aria-label="`画笔颜色 ${c}`"
                  @click="pickColor(c)"
                ></button>
              </div>
              <span class="tool-sep"></span>
              <button
                v-if="mode !== 'oneStroke' && mode !== 'threeStrokes'"
                type="button"
                class="tool-btn"
                :class="{ active: tool === 'eraser' }"
                @click="pickEraser"
              >
                🧽 橡皮
              </button>
            </div>
            <div class="tool-row second">
              <div class="sizes">
                <button
                  v-for="s in STROKE_SIZES"
                  :key="s"
                  type="button"
                  class="size-btn"
                  :class="{ active: size === s }"
                  :aria-label="`笔粗 ${s}`"
                  @click="pickSize(s)"
                >
                  <i :style="{ width: `${Math.max(5, s * 0.85)}px`, height: `${Math.max(5, s * 0.85)}px` }"></i>
                </button>
              </div>
              <span v-if="strokeLimit" class="stroke-left" :class="{ out: strokesLeft === 0 }">
                {{ strokesLeft && strokesLeft > 0 ? `还能画 ${strokesLeft} 笔` : '笔数用完了' }}
              </span>
              <span class="tool-sep"></span>
              <button v-if="mode !== 'oneStroke'" type="button" class="tool-btn" @click="undo">↩ 撤销</button>
              <button
                v-if="mode !== 'oneStroke' && mode !== 'threeStrokes'"
                type="button"
                class="tool-btn danger"
                @click="clearCanvas"
              >
                🗑 清空
              </button>
            </div>
          </div>
          <p class="rule-tip">
            <template v-if="mode === 'oneStroke'">✍️ 一笔画：只能落笔一次，不能撤销、清空或换橡皮</template>
            <template v-else-if="mode === 'threeStrokes'">✍️ 三笔画：最多 3 笔，可撤销；不能清空重来</template>
            <template v-else-if="mode === 'blind'">🙈 盲画：前段看不到画布，最后 10 秒揭晓</template>
            <template v-else-if="mode === 'mirror'">🪞 镜像画：画布左右翻转，反着画就对了</template>
            <template v-else>✍️ 不能写字 / 数字，不能说话或比口型</template>
          </p>
        </template>

        <template v-else-if="phase === 'drawing' && isRelayWaiting">
          <div class="relay-wait-bar">
            🤝 你是接力画手，等 <b>{{ drawer?.name }}</b> 画完交棒
            <small>下一棒就是你 · 题目：{{ room.word }}</small>
          </div>
          <p class="rule-tip">接力棒次会自动轮换，轮到你时就能直接接着画</p>
        </template>

        <template v-else-if="phase === 'drawing' && !isDrawer">
          <!-- 看广告解锁的公开提示（拼音首字母，不直接给答案） -->
          <div v-if="hint && !isUndercover" class="hint-bar">
            <span class="hint-ico" aria-hidden="true">💡</span>
            <div class="hint-body">
              <b>{{ hint.label }}：<span class="hint-letters">{{ hint.text }}</span></b>
              <small v-if="hint.unlockedBy">{{ hint.unlockedBy.avatar }} {{ hint.unlockedBy.name }} 看广告解锁</small>
            </div>
          </div>

          <div v-if="isSpectator" class="spectator-bar">👀 旁观中 · 下一局开始时自动上场</div>
          <template v-else>
            <div v-if="isUndercover" class="undercover-bar">
              🕵️ 你是卧底：答案《{{ room.word }}》不能直接猜中，用错误猜测把大家带偏！
            </div>
            <div v-if="feedTail.length" class="guess-feed">
              <span
                v-for="f in feedTail"
                :key="f.id"
                class="feed-pill"
                :class="{ mine: f.playerId === you.id }"
              >
                <b>{{ f.name }}</b>：{{ f.text }}
              </span>
            </div>
            <form class="guess-form" @submit.prevent="submitGuess">
              <input
                v-model="guessText"
                class="field guess-input"
                type="text"
                :maxlength="GUESS_MAX"
                :placeholder="isUndercover ? '你是卧底：发错误猜测带偏大家' : '你猜是什么？输入后抢答'"
                enterkeyhint="send"
                autocomplete="off"
                autocapitalize="off"
                spellcheck="false"
                :disabled="!canGuess"
              />
              <button type="submit" class="btn btn-primary guess-btn" :disabled="!canGuess || !guessText.trim()">
                抢答
              </button>
            </form>
            <button
              v-if="!hint && !isUndercover"
              type="button"
              class="hint-btn"
              :disabled="!canGuess || !!hintBusy"
              @click="emit('request-hint')"
            >
              <span class="hint-btn-ico" aria-hidden="true">🎬</span>
              <span class="hint-btn-copy">
                <b>{{ hintBusy ? '广告播放中…' : '看广告解锁提示' }}</b>
                <small>只给拼音首字母 · 不直接给答案</small>
              </span>
            </button>
            <p v-if="room.paused" class="rule-tip warn">画手掉线了，等他回来再猜</p>
            <p v-else-if="!connected" class="rule-tip warn">网络断开，重连中…</p>
            <p v-else-if="isUndercover" class="rule-tip">🕵️ 别直接输入答案（会被拒绝）；没人猜中你就能拿 {{ UNDERCOVER_BONUS }} 分</p>
            <p v-else class="rule-tip">⚡ 第一个猜中的人得分最高，答对就结束本回合</p>
          </template>
        </template>

        <template v-else-if="phase === 'choosing'">
          <p class="rule-tip center">
            {{ isDrawer ? '从上面挑一个最有把握画出来的词' : `等 ${drawer?.name} 选词…` }}
          </p>
        </template>

        <template v-else>
          <!-- 每回合画作投票 -->
          <div v-if="lastRound" class="vote-box">
            <p class="vote-title">🖼️ 这幅画怎么样？投一票</p>
            <div class="vote-row">
              <button
                v-for="v in VOTE_OPTIONS"
                :key="v.tag"
                type="button"
                class="vote-btn"
                :class="{ active: you.vote === v.tag }"
                :disabled="!connected || !!you.vote || you.spectator"
                @click="emit('vote', v.tag)"
              >
                <span class="vote-emoji">{{ v.emoji }}</span>
                <b>{{ v.label }}</b>
                <em>{{ lastRound.votes?.[v.tag] ?? 0 }}</em>
              </button>
            </div>
            <p class="rule-tip center">
              {{ you.spectator ? '旁观中，看大家投票' : you.vote ? '已投票，马上进入下一回合…' : '每人 1 票，结算后会评出画作称号' }}
            </p>
          </div>
          <p v-else class="rule-tip center">🎉 本回合结束，马上进入下一回合</p>
        </template>
      </div>

      <div v-if="connected" class="reaction-bar" aria-label="快捷表情互动">
        <span class="reaction-label">互动</span>
        <button
          v-for="r in REACTION_OPTIONS"
          :key="r.emoji"
          type="button"
          class="reaction-btn"
          :title="r.label"
          :aria-label="r.label"
          @click="emit('react', r.emoji)"
        >
          {{ r.emoji }}
        </button>
      </div>

    </main>

    <div class="sr-only" aria-live="polite">
      当前第 {{ room.round }} 轮，回合 {{ room.turnIndex + 1 }}，你的分数 {{ myScore }}，领先者 {{ sortedPlayers[0]?.name }}
    </div>
  </div>
</template>

<style scoped>
.play {
  min-height: 100dvh;
  max-width: 760px;
  margin: 0 auto;
  padding: max(8px, var(--safe-top)) 12px calc(10px + var(--safe-bottom));
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.play-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.play-meta {
  display: flex;
  gap: 5px;
  margin-left: auto;
}
.play-meta .chip {
  font-size: 11px;
  padding: 3px 8px;
}
.leave-btn {
  width: 34px;
  height: 34px;
  flex: none;
  border: 2px solid var(--ink);
  border-radius: 50%;
  background: var(--paper-2);
  font-weight: 900;
  font-size: 13px;
  box-shadow: 2px 2px 0 var(--ink);
}
.leave-btn:active { transform: translate(2px, 2px); box-shadow: none; }

.score-strip {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding: 2px 2px 4px;
  scrollbar-width: none;
}
.score-strip::-webkit-scrollbar { display: none; }
.score-chip {
  display: flex;
  align-items: center;
  gap: 3px;
  flex: none;
  padding: 3px 8px 3px 4px;
  background: #fff;
  border: 2px solid var(--ink);
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
  box-shadow: 1.5px 1.5px 0 var(--ink);
}
.score-chip.me { background: #ffe8a3; }
.score-chip.drawer { background: var(--yellow); }
.score-chip.off { opacity: 0.45; }
.sc-av { font-size: 15px; line-height: 1; }
.sc-name em {
  font-style: normal;
  font-size: 9px;
  background: var(--coral);
  color: #fff;
  border-radius: 4px;
  padding: 1px 3px;
  margin-left: 3px;
  vertical-align: 1px;
}
.sc-score {
  font-weight: 900;
  font-size: 13px;
  margin-left: 2px;
  font-variant-numeric: tabular-nums;
}

.stage {
  width: 100%;
  max-width: min(680px, max(300px, calc((100dvh - 300px) * 4 / 3)));
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.stage-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 46px;
}
.drawer-pill {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.drawer-pill .avatar { background: #fff7de; }
.dp-text {
  display: flex;
  flex-direction: column;
  line-height: 1.15;
  min-width: 0;
}
.dp-text b {
  font-size: 14px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 86px;
}
.dp-text small {
  font-size: 10px;
  font-weight: 800;
  color: var(--ink-soft);
}
.stage-hint {
  flex: 1;
  display: flex;
  justify-content: center;
  min-width: 0;
}
.hint-chip {
  font-size: 12px;
  font-weight: 800;
  background: #fff;
  border: 2px solid var(--ink);
  border-radius: 999px;
  padding: 5px 10px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
}
.hint-plain {
  font-size: 12px;
  font-weight: 800;
  color: var(--ink-soft);
  white-space: nowrap;
}
.word-chip {
  font-size: 12px;
  font-weight: 700;
  background: var(--yellow);
  border: 2px solid var(--ink);
  border-radius: 12px;
  padding: 4px 10px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
  box-shadow: 2px 2px 0 var(--ink);
}
.word-chip b {
  font-size: 19px;
  font-weight: 400;
  margin-left: 2px;
  vertical-align: -1px;
}

.canvas-shell { position: relative; }
.canvas-tape {
  top: -10px;
  left: 50%;
  margin-left: -40px;
  width: 80px;
  height: 18px;
  z-index: 6;
}

.overlay {
  position: absolute;
  inset: 0;
  z-index: 5;
  border-radius: 18px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 12px;
  text-align: center;
  overflow: hidden;
}
.choose-overlay {
  background: rgba(255, 253, 246, 0.97);
  border: 2.5px solid var(--ink);
  gap: 7px;
  overflow-y: auto;
}
.choose-head {
  display: flex;
  align-items: baseline;
  justify-content: center;
  flex-wrap: wrap;
  gap: 4px 8px;
}
.choose-head h2 {
  font-size: clamp(19px, 5.2vw, 25px);
  color: var(--ink);
}
.choose-head h2 small {
  font-family: var(--font-body);
  font-size: 12px;
  font-weight: 800;
  color: var(--ink-soft);
  margin-left: 5px;
}
.tiny { font-size: 11px; }
.choice-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: min(100%, 310px);
}
.choice-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 7px 12px;
  background: #fff;
  border: 2.5px solid var(--ink);
  border-radius: 14px;
  box-shadow: 3px 3px 0 var(--ink);
  transition: transform 0.08s ease, box-shadow 0.08s ease, background 0.12s ease;
}
.choice-btn:hover:not(:disabled) { background: var(--yellow); }
.choice-btn:active:not(:disabled) { transform: translate(3px, 3px); box-shadow: 0 0 0 var(--ink); }
.choice-btn:disabled { opacity: 0.5; }
.choice-word {
  font-size: clamp(19px, 5vw, 24px);
  line-height: 1.1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.choice-tags { display: flex; gap: 4px; flex: none; }
.mini-tag {
  font-size: 10px;
  font-weight: 800;
  line-height: 1;
  padding: 3px 6px;
  border-radius: 6px;
  border: 1.5px solid var(--ink);
  background: #fff;
  white-space: nowrap;
}
.reroll-btn {
  box-shadow: none;
  min-height: 30px;
  padding: 4px 10px;
  font-size: 12px;
  background: transparent;
}
.reroll-btn:active:not(:disabled) { transform: scale(0.97); box-shadow: none; }

.wait-overlay,
.pause-overlay {
  background: rgba(255, 248, 231, 0.94);
  gap: 4px;
}
.pause-overlay { z-index: 7; background: rgba(255, 246, 230, 0.96); }
.wait-emoji { font-size: 32px; line-height: 1; animation: wiggle 1.6s ease-in-out infinite; }
.wait-title { font-size: clamp(19px, 5vw, 25px); }
.wait-sub { font-size: 12px; font-weight: 700; color: var(--ink-soft); }
.wait-dots { display: flex; gap: 5px; margin-top: 4px; }
.wait-dots i {
  width: 7px; height: 7px; border-radius: 50%; background: var(--ink);
  animation: blink-dot 1.1s infinite;
}
.wait-dots i:nth-child(2) { animation-delay: 0.18s; }
.wait-dots i:nth-child(3) { animation-delay: 0.36s; }

.roundend-overlay {
  z-index: 8;
  background: rgba(255, 253, 246, 0.94);
  gap: 5px;
  animation: pop-in 0.28s ease both;
}
.re-kicker { font-size: clamp(14px, 4vw, 17px); font-weight: 800; color: var(--ink); }
.re-word {
  font-size: clamp(31px, 9vw, 46px);
  color: var(--ink);
  background: linear-gradient(transparent 58%, var(--yellow) 58%, var(--yellow) 92%, transparent 92%);
  padding: 0 6px;
  line-height: 1.15;
}
.re-points { display: flex; gap: 6px; flex-wrap: wrap; justify-content: center; }
.pt-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 9px;
  border: 2px solid var(--ink);
  border-radius: 999px;
  background: #fff;
  font-size: 12px;
  font-weight: 800;
  white-space: nowrap;
  box-shadow: 2px 2px 0 var(--ink);
}
.pt-chip.guesser { background: #d6f5df; }
.pt-chip.drawer { background: #ffe8a3; }
.pt-chip b { font-weight: 900; font-size: 14px; }
.re-sub { font-size: 12px; font-weight: 700; color: var(--ink-soft); }
.re-next { font-size: 11px; font-weight: 800; color: var(--muted); margin-top: 1px; }
.confetti { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
.confetti i {
  position: absolute;
  top: -12px;
  width: 8px;
  height: 12px;
  border: 1.5px solid var(--ink);
  border-radius: 2px;
  animation: confetti-fall 1.6s ease-in forwards;
}

.drawer-feed {
  position: absolute;
  left: 50%;
  bottom: 8px;
  transform: translateX(-50%);
  z-index: 4;
  max-width: 90%;
  padding: 4px 11px;
  border-radius: 999px;
  background: rgba(33, 28, 23, 0.84);
  color: #fff;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  pointer-events: none;
}

.controls { min-height: 54px; }
.tools {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  background: var(--paper-2);
  border: 2.5px solid var(--ink);
  border-radius: 16px;
  box-shadow: 3px 3px 0 var(--ink);
}
.tools.disabled { opacity: 0.45; pointer-events: none; }
.tool-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.swatches {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
  align-items: center;
  flex: 1;
  min-width: 0;
}
.swatch {
  width: 24px;
  height: 24px;
  flex: none;
  border-radius: 50%;
  border: 2px solid var(--ink);
  transition: transform 0.1s ease;
}
.swatch.active {
  transform: scale(1.15);
  box-shadow: 0 0 0 2px #fff, 0 0 0 4.5px var(--coral);
}
.tool-sep {
  width: 2px;
  height: 22px;
  flex: none;
  background: rgba(33, 28, 23, 0.14);
  margin: 0 2px;
}
.tool-btn {
  flex: none;
  border: 2px solid var(--ink);
  border-radius: 10px;
  background: #fff;
  padding: 5px 9px;
  font-size: 12px;
  font-weight: 800;
  white-space: nowrap;
}
.tool-btn.active { background: var(--yellow); }
.tool-btn.danger { background: #ffe1db; }
.tool-btn:active { transform: scale(0.95); }
.sizes { display: flex; gap: 4px; flex: none; }
.size-btn {
  width: 34px;
  height: 30px;
  border: 2px solid transparent;
  border-radius: 9px;
  display: grid;
  place-items: center;
  background: rgba(33, 28, 23, 0.05);
}
.size-btn i { display: block; border-radius: 50%; background: var(--ink); }
.size-btn.active { border-color: var(--ink); background: var(--yellow); }

.rule-tip {
  margin: 7px 2px 0;
  font-size: 11px;
  font-weight: 700;
  color: var(--ink-soft);
  text-align: center;
  line-height: 1.4;
}
.rule-tip.center { margin-top: 12px; }
.rule-tip.warn { color: var(--coral); }

.guess-feed {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 4px;
  margin-bottom: 6px;
  max-height: 52px;
  overflow: hidden;
}
.feed-pill {
  max-width: 100%;
  padding: 3px 10px;
  background: #fff;
  border: 2px solid var(--ink);
  border-radius: 999px;
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  animation: pop-in 0.18s ease both;
}
.feed-pill.mine { background: #ffe8a3; }
.feed-pill b { font-weight: 800; }

.guess-form { display: flex; gap: 8px; }
.guess-input {
  flex: 1;
  min-width: 0;
  border-radius: 16px;
  font-weight: 700;
}
.guess-input:disabled { background: #f3ead8; }
.guess-btn {
  flex: none;
  min-height: 46px;
  padding: 0 18px;
  border-radius: 16px;
  font-size: 16px;
  box-shadow: 3px 3px 0 var(--ink);
}
.hint-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 7px;
  padding: 8px 12px;
  border: 2.5px solid var(--ink);
  border-radius: 14px;
  background: var(--yellow);
  box-shadow: 2px 2px 0 var(--ink);
  text-align: left;
  animation: pop-in 0.2s ease both;
}
.hint-ico { font-size: 20px; line-height: 1; flex: none; }
.hint-body { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.hint-body b { font-size: 13px; font-weight: 900; line-height: 1.25; word-break: break-word; }
.hint-letters {
  font-family: var(--font-display);
  font-size: 16px;
  letter-spacing: 0.08em;
  margin-left: 2px;
}
.hint-body small { font-size: 10px; font-weight: 700; color: var(--ink-soft); line-height: 1.3; }
.hint-btn {
  width: 100%;
  margin-top: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 8px 12px;
  border: 2px dashed var(--ink);
  border-radius: 14px;
  background: #fff7de;
  color: var(--ink);
  transition: transform 0.08s ease, background 0.12s ease;
}
.hint-btn:hover:not(:disabled) { background: #ffe8a3; }
.hint-btn:active:not(:disabled) { transform: scale(0.98); }
.hint-btn:disabled { opacity: 0.45; }
.hint-btn-ico { font-size: 19px; line-height: 1; flex: none; }
.hint-btn-copy { display: flex; flex-direction: column; align-items: flex-start; line-height: 1.25; }
.hint-btn-copy b { font-size: 13px; font-weight: 900; }
.hint-btn-copy small { font-size: 10px; font-weight: 700; color: var(--ink-soft); }
.spectator-bar {
  padding: 13px 14px;
  border: 2.5px dashed var(--ink);
  border-radius: 16px;
  background: #fff7de;
  text-align: center;
  font-weight: 800;
  font-size: 14px;
}

/* ── 队伍 / 接力 / 盲画 / 表情 / 卧底 / 投票 ── */
.play-meta { flex-wrap: wrap; justify-content: flex-end; }
.team-dot {
  display: inline-block;
  width: 9px;
  height: 9px;
  flex: none;
  border-radius: 50%;
  border: 1.5px solid var(--ink);
}
.team-dot.red { background: #ff5a3c; }
.team-dot.blue { background: #2b7fff; }
.score-chip.team-red { background: #ffe8e3; }
.score-chip.team-blue { background: #e3ecff; }
.score-chip.team-red.me { background: #ffd4ca; }
.score-chip.team-blue.me { background: #cddcff; }
.team-score-bar {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 5px 10px;
  border: 2px solid var(--ink);
  border-radius: 999px;
  background: #fff;
  box-shadow: 2px 2px 0 var(--ink);
  font-size: 12px;
  font-weight: 800;
}
.team-total.red { color: #c92a2a; }
.team-total.blue { color: #1c4ed8; }
.team-total b { font-family: var(--font-display); font-size: 18px; font-weight: 400; margin-left: 2px; }
.team-vs { color: var(--ink-soft); font-size: 11px; }

.relay-banner {
  position: absolute;
  top: 8px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 6;
  max-width: 92%;
  padding: 4px 10px;
  border: 2px solid var(--ink);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.94);
  box-shadow: 2px 2px 0 var(--ink);
  font-size: 11px;
  font-weight: 800;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  pointer-events: none;
}
.blind-cover {
  position: absolute;
  inset: 0;
  z-index: 4;
  border-radius: 18px;
  background: repeating-linear-gradient(135deg, #fff8e7 0 14px, #ffecc4 14px 28px);
  border: 2.5px dashed var(--ink);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  text-align: center;
  padding: 14px;
  pointer-events: none;
}
.blind-emoji { font-size: 38px; line-height: 1; }
.blind-cover b { font-size: 18px; font-weight: 900; }
.blind-cover small { font-size: 12px; font-weight: 700; color: var(--ink-soft); line-height: 1.5; }

.reaction-layer {
  position: absolute;
  inset: 0;
  z-index: 7;
  overflow: hidden;
  pointer-events: none;
}
.reaction-bubble {
  position: absolute;
  bottom: 14%;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: 1px;
  animation: reaction-float 2.2s ease-out forwards;
  will-change: transform, opacity;
}
.reaction-bubble em {
  font-style: normal;
  font-size: 32px;
  line-height: 1;
  filter: drop-shadow(1.5px 1.5px 0 #fff) drop-shadow(-1px -1px 0 #fff);
}
.reaction-bubble small {
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(33, 28, 23, 0.78);
  color: #fff;
  font-size: 9px;
  font-weight: 800;
  white-space: nowrap;
}
@keyframes reaction-float {
  0% { transform: translate(-50%, 10px) scale(0.6); opacity: 0; }
  15% { transform: translate(-50%, -10px) scale(1.08); opacity: 1; }
  100% { transform: translate(-50%, -150px) scale(1); opacity: 0; }
}

.reaction-bar {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 6px;
  padding: 2px 0 4px;
}
.reaction-label {
  font-size: 11px;
  font-weight: 800;
  color: var(--ink-soft);
  margin-right: 2px;
}
.reaction-btn {
  width: 36px;
  height: 36px;
  display: grid;
  place-items: center;
  font-size: 20px;
  line-height: 1;
  border: 2px solid var(--ink);
  border-radius: 50%;
  background: #fff;
  box-shadow: 1.5px 1.5px 0 var(--ink);
  transition: transform 0.08s ease, background 0.12s ease;
}
.reaction-btn:hover { background: var(--yellow); }
.reaction-btn:active { transform: translate(1.5px, 1.5px) scale(1.05); box-shadow: none; }

.stroke-left {
  flex: none;
  padding: 3px 8px;
  border: 1.5px solid var(--ink);
  border-radius: 999px;
  background: #fff3c4;
  font-size: 11px;
  font-weight: 900;
  white-space: nowrap;
}
.stroke-left.out { background: #ffe1db; color: var(--coral); }

.relay-wait-bar {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  padding: 10px 12px;
  border: 2.5px dashed var(--ink);
  border-radius: 16px;
  background: #e8f1ff;
  text-align: center;
  font-size: 13px;
  font-weight: 800;
}
.relay-wait-bar small { font-size: 11px; font-weight: 700; color: var(--ink-soft); }

.undercover-bar {
  margin-bottom: 7px;
  padding: 8px 12px;
  border: 2.5px solid var(--ink);
  border-radius: 14px;
  background: #e4dcff;
  box-shadow: 2px 2px 0 var(--ink);
  font-size: 12px;
  font-weight: 800;
  line-height: 1.45;
  text-align: center;
  animation: pop-in 0.2s ease both;
}
.re-undercover {
  padding: 4px 10px;
  border: 2px solid var(--ink);
  border-radius: 999px;
  background: #fff;
  font-size: 11px;
  font-weight: 800;
  line-height: 1.4;
}
.re-undercover.success { background: #e4dcff; }

.vote-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 9px 10px 7px;
  border: 2.5px solid var(--ink);
  border-radius: 16px;
  background: var(--paper-2);
  box-shadow: 3px 3px 0 var(--ink);
}
.vote-title {
  margin: 0;
  text-align: center;
  font-size: 12px;
  font-weight: 900;
}
.vote-row { display: flex; gap: 6px; }
.vote-btn {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 6px 4px;
  border: 2px solid var(--ink);
  border-radius: 12px;
  background: #fff;
  font-size: 11px;
  font-weight: 800;
  white-space: nowrap;
  transition: transform 0.08s ease, background 0.12s ease;
}
.vote-btn .vote-emoji { font-size: 15px; line-height: 1; }
.vote-btn b { font-weight: 800; overflow: hidden; text-overflow: ellipsis; }
.vote-btn em {
  font-style: normal;
  min-width: 16px;
  padding: 0 4px;
  border-radius: 999px;
  background: rgba(33, 28, 23, 0.08);
  font-size: 10px;
  font-weight: 900;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
}
.vote-btn.active { background: var(--yellow); box-shadow: 2px 2px 0 var(--ink); }
.vote-btn:disabled { opacity: 0.65; }
.vote-btn.active:disabled { opacity: 1; }
.vote-box .rule-tip { margin-top: 0; }

@media (max-width: 370px) {
  .stage-head { gap: 4px; }
  .dp-text b { max-width: 58px; }
  .hint-chip { font-size: 11px; padding: 4px 7px; }
  .word-chip b { font-size: 17px; }
  .swatch { width: 21px; height: 21px; }
  .choice-btn { padding: 6px 9px; }
}
</style>
