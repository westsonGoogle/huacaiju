<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import type { Difficulty, DrawTime, GameMode, RoomConfig, RoomState, Rounds, YouState } from '../../../shared/types';
import {
  CUSTOM_WORD_MAX,
  DIFFICULTY_HINT,
  DIFFICULTY_LABEL,
  DIFFICULTY_OPTIONS,
  GAME_MODES,
  MAX_CUSTOM_WORDS,
  MAX_PLAYERS,
  MODE_HINT,
  MODE_LABEL,
  MODE_MIN_PLAYERS,
  ROUND_OPTIONS,
  TIME_OPTIONS,
  WORD_CATEGORY_OPTIONS,
} from '../../../shared/constants';
import { joinUrl } from '../lib/publicOrigin';
import BrandLogo from './BrandLogo.vue';
import QrPanel from './QrPanel.vue';

const props = defineProps<{
  room: RoomState;
  you: YouState | null;
  connected: boolean;
}>();

const emit = defineEmits<{
  (e: 'set-config', patch: Partial<RoomConfig>): void;
  (e: 'custom-add', word: string): void;
  (e: 'custom-remove', word: string): void;
  (e: 'start'): void;
  (e: 'leave'): void;
}>();

const router = useRouter();
const screenHref = computed(() => router.resolve({ name: 'screen-room', params: { code: props.room.code } }).href);

const isHost = computed(() => !!props.you?.isHost);
const mySpectator = computed(() => !!props.you?.spectator);
const activePlayers = computed(() => props.room.players.filter((p) => !p.spectator));
const connectedCount = computed(() => activePlayers.value.filter((p) => p.connected).length);
const minPlayers = computed(() => MODE_MIN_PLAYERS[props.room.config.mode] ?? 2);
const canStart = computed(() => isHost.value && props.connected && connectedCount.value >= minPlayers.value);
const inviteUrl = computed(() => joinUrl(props.room.code));
const hostName = computed(() => props.room.players.find((p) => p.isHost)?.name || '房主');
const tileColors = ['#FFE8A3', '#FFD9D1', '#D8E8FF', '#DBF3E1', '#F0DFFF', '#FFE2F0'];
const newWord = ref('');
const selectedCats = computed(() => new Set(props.room.config.categories ?? []));
const customFull = computed(() => props.room.customWords.length >= MAX_CUSTOM_WORDS);

function setTime(v: DrawTime): void {
  if (isHost.value && props.room.config.drawTime !== v) emit('set-config', { drawTime: v });
}
function setRounds(v: Rounds): void {
  if (isHost.value && props.room.config.rounds !== v) emit('set-config', { rounds: v });
}
function setDiff(v: Difficulty): void {
  if (isHost.value && props.room.config.difficulty !== v) emit('set-config', { difficulty: v });
}
function setMode(m: GameMode): void {
  if (isHost.value && props.room.config.mode !== m) emit('set-config', { mode: m });
}
function setCategories(cats: string[]): void {
  if (isHost.value) emit('set-config', { categories: cats });
}
function toggleCategory(cat: string): void {
  if (!isHost.value) return;
  const next = new Set(selectedCats.value);
  if (next.has(cat)) next.delete(cat);
  else next.add(cat);
  emit('set-config', { categories: WORD_CATEGORY_OPTIONS.filter((c) => next.has(c)) });
}
function addCustomWord(): void {
  const w = newWord.value.trim();
  if (!w || customFull.value) return;
  emit('custom-add', w);
  newWord.value = '';
}
</script>

<template>
  <div class="lobby">
    <header class="topbar">
      <BrandLogo size="sm" />
      <div class="topbar-right">
        <span class="chip chip-plain">房间 {{ room.code }}</span>
        <button type="button" class="btn btn-sm btn-ghost" @click="emit('leave')">退出</button>
      </div>
    </header>

    <main class="lobby-grid">
      <!-- 邀请 -->
      <section class="panel invite-card">
        <div class="tape" style="top: -13px; left: 32px"></div>
        <div class="card-title-row">
          <h2 class="display">喊人进局</h2>
          <span class="chip chip-yellow">扫码即玩</span>
        </div>
        <QrPanel :url="inviteUrl" :code="room.code" />
        <p class="invite-tip">手机扫码，或把链接发到群里。同一 Wi-Fi / 公网都能进。</p>
        <div class="invite-actions">
          <a class="btn btn-sm" :href="screenHref" target="_blank" rel="noopener">📺 打开大屏模式</a>
          <span class="muted small">投到电视/电脑，画布更大</span>
        </div>
      </section>

      <!-- 玩家 -->
      <section class="panel players-card">
        <div class="card-title-row">
          <h2 class="display">已经进局</h2>
          <span class="count-pill"><b>{{ activePlayers.length }}</b> / {{ MAX_PLAYERS }} 人</span>
        </div>
        <div class="players-grid">
          <div
            v-for="(p, i) in activePlayers"
            :key="p.id"
            class="player-tile"
            :class="{ me: p.id === you?.id, offline: !p.connected }"
            :style="{ background: tileColors[i % tileColors.length] }"
          >
            <span class="avatar">{{ p.avatar }}</span>
            <div class="player-meta">
              <span class="player-name">{{ p.name }}</span>
              <span class="player-tags">
                <span v-if="p.isHost" class="mini-tag host">房主</span>
                <span v-if="p.id === you?.id" class="mini-tag me">你</span>
                <span v-if="!p.connected" class="mini-tag off">掉线</span>
              </span>
            </div>
          </div>
          <div class="player-tile empty">
            <span class="plus">＋</span>
            <span class="empty-text">位置还空着<br />扫码进局</span>
          </div>
        </div>
        <p v-if="mySpectator" class="spectator-note">👀 你在旁观，下一局开始时会自动上场</p>
        <p v-else-if="connectedCount < minPlayers" class="need-more">
          还差 {{ minPlayers - connectedCount }} 个人（当前玩法至少 {{ minPlayers }} 人），快喊人 👋
        </p>
        <p v-else class="ready-text">人齐了就可以开画，当前玩法至少 {{ minPlayers }} 人，最多 {{ MAX_PLAYERS }} 人</p>
      </section>

      <!-- 设置 -->
      <section class="panel settings-card">
        <div class="card-title-row">
          <h2 class="display">这局怎么玩</h2>
          <span v-if="!isHost" class="muted small">房主可改</span>
        </div>

        <div class="setting-row">
          <span class="setting-label">⏱ 每回合时间</span>
          <div class="seg" :class="{ readonly: !isHost }">
            <button
              v-for="t in TIME_OPTIONS"
              :key="t"
              type="button"
              class="seg-btn"
              :class="{ active: room.config.drawTime === t }"
              :disabled="!isHost"
              @click="setTime(t)"
            >
              {{ t }} 秒
            </button>
          </div>
        </div>

        <div class="setting-row">
          <span class="setting-label">🔁 每人画几轮</span>
          <div class="seg" :class="{ readonly: !isHost }">
            <button
              v-for="r in ROUND_OPTIONS"
              :key="r"
              type="button"
              class="seg-btn"
              :class="{ active: room.config.rounds === r }"
              :disabled="!isHost"
              @click="setRounds(r)"
            >
              {{ r }} 轮
            </button>
          </div>
        </div>

        <div class="setting-row">
          <span class="setting-label">🎲 词库难度</span>
          <div class="seg four" :class="{ readonly: !isHost }">
            <button
              v-for="d in DIFFICULTY_OPTIONS"
              :key="d"
              type="button"
              class="seg-btn"
              :class="{ active: room.config.difficulty === d }"
              :disabled="!isHost"
              @click="setDiff(d)"
            >
              {{ DIFFICULTY_LABEL[d] }}
            </button>
          </div>
        </div>
        <p class="diff-hint">{{ DIFFICULTY_HINT[room.config.difficulty] }}</p>

        <div class="setting-block">
          <div class="setting-row">
            <span class="setting-label">🎮 玩法模式</span>
            <span class="muted small">{{ MODE_LABEL[room.config.mode] }}<template v-if="minPlayers > 2"> · 至少 {{ minPlayers }} 人</template></span>
          </div>
          <div class="mode-grid" :class="{ readonly: !isHost }">
            <button
              v-for="m in GAME_MODES"
              :key="m"
              type="button"
              class="mode-btn"
              :class="{ active: room.config.mode === m }"
              :disabled="!isHost"
              @click="setMode(m)"
            >
              {{ MODE_LABEL[m] }}
            </button>
          </div>
          <p class="diff-hint">{{ MODE_HINT[room.config.mode] }}</p>
        </div>

        <div class="setting-block">
          <div class="setting-row">
            <span class="setting-label">🎯 本局词库</span>
            <span class="muted small">
              {{ room.config.categories.length ? `已选 ${room.config.categories.length} 类` : '全部 25 类' }}
            </span>
          </div>
          <div class="cat-picker" :class="{ readonly: !isHost }">
            <button
              type="button"
              class="cat-chip"
              :class="{ active: room.config.categories.length === 0 }"
              :disabled="!isHost"
              @click="setCategories([])"
            >
              全部
            </button>
            <button
              v-for="c in WORD_CATEGORY_OPTIONS"
              :key="c"
              type="button"
              class="cat-chip"
              :class="{ active: selectedCats.has(c) }"
              :disabled="!isHost"
              @click="toggleCategory(c)"
            >
              {{ c }}
            </button>
          </div>
          <p class="diff-hint">不选就是全部；可多选，局内只会抽中已选分类的词。</p>
        </div>

        <div class="setting-block custom-block">
          <div class="setting-row">
            <span class="setting-label">✏️ 自定义词库</span>
            <span class="muted small">{{ room.customWords.length }} / {{ MAX_CUSTOM_WORDS }} · 仅本房间</span>
          </div>
          <form class="custom-form" @submit.prevent="addCustomWord">
            <input
              v-model="newWord"
              class="field custom-input"
              type="text"
              :maxlength="CUSTOM_WORD_MAX"
              placeholder="加个朋友才懂的词（最多 6 字）"
              autocomplete="off"
              :disabled="!connected || customFull"
            />
            <button
              type="submit"
              class="btn btn-sm custom-add-btn"
              :disabled="!connected || customFull || !newWord.trim()"
            >
              添加
            </button>
          </form>
          <div v-if="room.customWords.length" class="custom-list">
            <span v-for="w in room.customWords" :key="w" class="custom-chip">
              {{ w }}
              <button
                v-if="isHost"
                type="button"
                class="custom-del"
                :aria-label="`删除自定义词 ${w}`"
                @click="emit('custom-remove', w)"
              >
                ✕
              </button>
            </span>
          </div>
          <p class="diff-hint">只在本房间生效、会优先出题；公共词库已有的词和敏感词会被拦截，房主可删除。</p>
        </div>

        <div class="flow-note">
          <span class="flow-step">选词 15 秒</span>
          <span class="flow-arrow">→</span>
          <span class="flow-step">
            {{ room.config.mode === 'relay' ? '每人接力 10 秒' : `作画 ${room.config.drawTime} 秒` }}
          </span>
          <span class="flow-arrow">→</span>
          <span class="flow-step">抢答得分</span>
          <span class="flow-arrow">→</span>
          <span class="flow-step">{{ room.config.mode === 'relay' ? '接力轮换' : '换下一位' }}</span>
        </div>
      </section>

      <!-- 开始 -->
      <section class="panel start-card">
        <template v-if="isHost">
          <button type="button" class="btn btn-primary btn-lg btn-block" :disabled="!canStart" @click="emit('start')">
            开始游戏 <span class="arrow">→</span>
          </button>
          <p v-if="connectedCount < minPlayers" class="start-hint">
            还差 {{ minPlayers - connectedCount }} 个人（{{ MODE_LABEL[room.config.mode] }}至少 {{ minPlayers }} 人），先把二维码发群里
          </p>
          <p v-else class="start-hint">
            {{ connectedCount }} 人 · {{ MODE_LABEL[room.config.mode] }} ·
            {{ room.config.mode === 'relay' ? `接力 ${room.config.rounds} 轮` : `每人画 ${room.config.rounds} 轮` }} ·
            {{ DIFFICULTY_LABEL[room.config.difficulty] }}难度
          </p>
          <p v-if="!connected" class="start-hint warn">网络断开，重连后再开始</p>
        </template>
        <template v-else>
          <div class="waiting-box">
            <span class="waiting-dots"><i></i><i></i><i></i></span>
            等房主「{{ hostName }}」开始游戏
          </div>
          <p class="start-hint">{{ mySpectator ? '你在旁观，下一局开始时会自动上场' : '不用操作，房主点开始就开画' }}</p>
        </template>
        <div class="rule-row">
          <span>🔒 画手不能写字、不能说话</span>
          <span>⚡ 第一个猜中得分最高</span>
        </div>
      </section>
    </main>
  </div>
</template>

<style scoped>
.lobby {
  min-height: 100dvh;
  max-width: 980px;
  margin: 0 auto;
  padding: max(10px, var(--safe-top)) 14px calc(24px + var(--safe-bottom));
}
.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 2px 12px;
}
.topbar-right {
  display: flex;
  align-items: center;
  gap: 6px;
}
.lobby-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 16px;
}
.invite-card,
.players-card,
.settings-card,
.start-card {
  position: relative;
  padding: 18px;
}
.card-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 12px;
}
.card-title-row h2 {
  font-size: 25px;
}
.invite-tip {
  margin-top: 12px;
  font-size: 13px;
  color: var(--ink-soft);
  line-height: 1.55;
}
.invite-actions {
  margin-top: 12px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
.small { font-size: 12px; }
.count-pill {
  font-size: 12px;
  font-weight: 700;
  color: var(--ink-soft);
  padding: 4px 10px;
  border-radius: 999px;
  background: rgba(33, 28, 23, 0.07);
  white-space: nowrap;
}
.count-pill b { color: var(--ink); font-size: 15px; }

.players-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  max-height: 280px;
  overflow-y: auto;
  padding: 2px;
}
.player-tile {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  min-width: 0;
  border: 2px solid var(--ink);
  border-radius: 14px;
  box-shadow: 2px 2px 0 var(--ink);
  background: #fff;
  transition: transform 0.15s ease;
}
.player-tile.me {
  outline: 3px solid var(--coral);
  outline-offset: 1px;
}
.player-tile.offline { opacity: 0.5; }
.player-tile .avatar {
  width: 36px;
  height: 36px;
  font-size: 20px;
  border-width: 2px;
  background: #fff;
}
.player-meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 3px;
}
.player-name {
  font-weight: 800;
  font-size: 14px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 120px;
}
.player-tags { display: flex; gap: 4px; flex-wrap: wrap; }
.mini-tag {
  font-size: 10px;
  font-weight: 800;
  line-height: 1;
  padding: 2px 5px;
  border-radius: 6px;
  border: 1.5px solid var(--ink);
  background: #fff;
}
.mini-tag.host { background: var(--yellow); }
.mini-tag.me { background: var(--coral); color: #fff; }
.mini-tag.off { background: #ddd; }
.player-tile.empty {
  background: transparent;
  border: 2px dashed rgba(33, 28, 23, 0.35);
  box-shadow: none;
  color: var(--muted);
  min-height: 56px;
}
.plus { font-size: 20px; font-weight: 900; }
.empty-text { font-size: 11px; line-height: 1.25; }
.need-more,
.ready-text,
.spectator-note {
  margin-top: 11px;
  font-size: 13px;
  font-weight: 700;
  color: var(--ink-soft);
}
.need-more { color: var(--coral); }
.spectator-note {
  background: #FFF3C4;
  border: 2px solid var(--ink);
  border-radius: 12px;
  padding: 8px 10px;
  color: var(--ink);
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 10px;
}
.setting-label {
  font-size: 13px;
  font-weight: 800;
  white-space: nowrap;
}
.seg {
  display: flex;
  gap: 5px;
  padding: 4px;
  background: #F5E9D2;
  border-radius: 14px;
  border: 2px solid rgba(33, 28, 23, 0.12);
}
.seg-btn {
  padding: 7px 11px;
  border-radius: 10px;
  font-size: 13px;
  font-weight: 800;
  color: var(--ink-soft);
  white-space: nowrap;
  transition: all 0.12s ease;
}
.seg-btn:active:not(:disabled) { transform: scale(0.96); }
.seg-btn.active {
  background: var(--ink);
  color: #fff;
  box-shadow: 0 2px 0 rgba(33, 28, 23, 0.25);
}
.seg.readonly .seg-btn:not(.active) { opacity: 0.55; }
.seg-btn:disabled { cursor: default; opacity: 0.7; }
.seg-btn.active:disabled { opacity: 1; }
.diff-hint {
  font-size: 12px;
  color: var(--ink-soft);
  margin: 2px 0 12px;
  line-height: 1.5;
}
.flow-note {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  padding-top: 12px;
  border-top: 2px dashed rgba(33, 28, 23, 0.16);
}
.flow-step {
  font-size: 11px;
  font-weight: 800;
  background: #fff;
  border: 1.5px solid var(--ink);
  border-radius: 8px;
  padding: 4px 7px;
  white-space: nowrap;
}
.flow-arrow { color: var(--muted); font-size: 12px; }

.start-card { display: flex; flex-direction: column; gap: 12px; }
.start-hint {
  font-size: 13px;
  font-weight: 700;
  color: var(--ink-soft);
  line-height: 1.5;
  text-align: center;
}
.start-hint.warn { color: var(--coral); }
.waiting-box {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  flex-wrap: wrap;
  text-align: center;
  padding: 16px 12px;
  border: 2.5px dashed var(--ink);
  border-radius: 16px;
  background: #FFF7DE;
  font-weight: 800;
  font-size: 16px;
}
.waiting-dots { display: inline-flex; gap: 4px; }
.waiting-dots i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--coral);
  display: block;
  animation: blink-dot 1.2s infinite;
}
.waiting-dots i:nth-child(2) { animation-delay: 0.2s; }
.waiting-dots i:nth-child(3) { animation-delay: 0.4s; }
.rule-row {
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  font-weight: 700;
  color: var(--ink-soft);
  text-align: center;
}

/* ── 玩法模式 / 词库分类 / 自定义词库 ── */
.setting-block {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1.5px dashed rgba(33, 28, 23, 0.16);
}
.setting-block .setting-row { margin-bottom: 8px; }
.mode-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.mode-btn {
  padding: 6px 11px;
  border: 2px solid var(--ink);
  border-radius: 10px;
  background: #fff;
  font-size: 12px;
  font-weight: 800;
  line-height: 1.2;
  transition: transform 0.08s ease, background 0.12s ease;
}
.mode-btn:active:not(:disabled) { transform: scale(0.96); }
.mode-btn.active { background: var(--yellow); box-shadow: 2px 2px 0 var(--ink); }
.mode-btn:disabled { cursor: default; opacity: 0.62; }
.mode-btn.active:disabled { opacity: 1; }
.mode-grid.readonly .mode-btn:not(.active) { opacity: 0.55; }
.cat-picker {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  max-height: 132px;
  overflow-y: auto;
  padding: 2px 2px 4px;
}
.cat-chip {
  padding: 4px 9px;
  border: 1.5px solid var(--ink);
  border-radius: 999px;
  background: #fff;
  font-size: 11px;
  font-weight: 800;
  line-height: 1.2;
  white-space: nowrap;
}
.cat-chip.active { background: var(--yellow); box-shadow: 1.5px 1.5px 0 var(--ink); }
.cat-chip:disabled { cursor: default; opacity: 0.65; }
.cat-chip.active:disabled { opacity: 1; }
.cat-picker.readonly .cat-chip:not(.active) { opacity: 0.5; }
.custom-form {
  display: flex;
  gap: 7px;
  align-items: stretch;
}
.custom-input {
  flex: 1;
  min-width: 0;
  height: 40px;
  padding: 0 12px;
  font-size: 13px;
  font-weight: 700;
  border-radius: 12px;
}
.custom-add-btn {
  flex: none;
  min-height: 40px;
  padding: 0 14px;
  border-radius: 12px;
  box-shadow: 2px 2px 0 var(--ink);
}
.custom-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}
.custom-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border: 1.5px solid var(--ink);
  border-radius: 999px;
  background: #ffe8a3;
  font-size: 12px;
  font-weight: 800;
  line-height: 1.2;
}
.custom-del {
  width: 17px;
  height: 17px;
  display: grid;
  place-items: center;
  border: 1.5px solid var(--ink);
  border-radius: 50%;
  background: #fff;
  font-size: 9px;
  font-weight: 900;
  line-height: 1;
  padding: 0;
}

@media (min-width: 860px) {
  .lobby { padding-top: 22px; }
  .lobby-grid {
    grid-template-columns: 1.04fr 0.96fr;
    grid-template-areas:
      'invite players'
      'settings start';
    grid-template-rows: auto 1fr;
    align-items: stretch;
  }
  .invite-card { grid-area: invite; }
  .players-card { grid-area: players; }
  .settings-card { grid-area: settings; }
  .start-card { grid-area: start; justify-content: center; }
  .players-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); max-height: 310px; }
}
@media (max-width: 360px) {
  .players-grid { grid-template-columns: 1fr; }
  .setting-row { flex-direction: column; align-items: stretch; }
  .seg { justify-content: space-between; }
}
</style>
