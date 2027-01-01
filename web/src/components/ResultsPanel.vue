<script setup lang="ts">
import { computed, ref } from 'vue';
import type { GameMode, GameResult, HistoryItem, YouState } from '../../../shared/types';
import { formatDate } from '../lib/format';
import { buildPoster, downloadBlob } from '../lib/poster';
import { homeUrl } from '../lib/publicOrigin';
import { toast } from '../lib/toast';
import BrandLogo from './BrandLogo.vue';
import ReplayCanvas from './ReplayCanvas.vue';
import StrokeThumb from './StrokeThumb.vue';

const props = defineProps<{
  result: GameResult;
  code: string;
  you: YouState | null;
  connected: boolean;
  /** 当前房主昵称（对局结束后房主可能已移交，result 里是结算时的旧快照） */
  hostName?: string;
  /** 本局玩法模式（镜像画需要在回放/战报里翻转画作） */
  mode?: GameMode;
}>();

const emit = defineEmits<{
  (e: 'again'): void;
  (e: 'lobby'): void;
  (e: 'leave'): void;
}>();

const isHost = computed(() => !!props.you?.isHost);
const isSpectator = computed(() => !!props.you?.spectator);
const currentHostName = computed(
  () => props.hostName || props.result.players.find((p) => p.isHost)?.name || '房主',
);
const top3 = computed(() => props.result.players.slice(0, 3));
const podiumOrder = computed(() => {
  const [p1, p2, p3] = top3.value;
  return [
    { p: p2, rank: 2, medal: '🥈' },
    { p: p1, rank: 1, medal: '👑' },
    { p: p3, rank: 3, medal: '🥉' },
  ].filter((x): x is { p: NonNullable<typeof x.p>; rank: number; medal: string } => !!x.p);
});
const gallery = computed(() => [...props.result.history].sort((a, b) => a.turnIndex - b.turnIndex));
const selected = ref<HistoryItem | null>(null);
const posterBusy = ref(false);
const myResult = computed(() => props.result.players.find((p) => p.id === props.you?.id));
const mirrored = computed(() => props.mode === 'mirror' || props.result.mode === 'mirror');
const teamResult = computed(() => {
  const ts = props.result.teamScores;
  if (!ts) return null;
  return {
    red: ts.red,
    blue: ts.blue,
    winner: props.result.winnerTeam,
    text: props.result.winnerTeam === 'red' ? '红队获胜！' : props.result.winnerTeam === 'blue' ? '蓝队获胜！' : '平局！',
  };
});

async function savePoster(): Promise<void> {
  if (posterBusy.value) return;
  posterBusy.value = true;
  try {
    const blob = await buildPoster(props.result, props.code, homeUrl(), mirrored.value);
    downloadBlob(blob, `画猜局-战报-${props.code}.png`);
    toast('战报图已生成，去群里晒一下吧', 'ok');
  } catch {
    toast('战报生成失败，再试一次', 'error');
  } finally {
    posterBusy.value = false;
  }
}
function onAgain(): void {
  if (isHost.value && props.connected) emit('again');
}
function onLobby(): void {
  if (isHost.value && props.connected) emit('lobby');
}
</script>

<template>
  <div class="results">
    <header class="topbar">
      <BrandLogo size="sm" />
      <div class="topbar-right">
        <span class="chip chip-plain">房间 {{ code }}</span>
        <button type="button" class="btn btn-sm btn-ghost" @click="emit('leave')">退出</button>
      </div>
    </header>

    <main class="res-main">
      <section class="res-head">
        <div class="kicker">🎉 房间 {{ code }} · {{ formatDate(result.finishedAt) }}</div>
        <h1 class="display">本局结束！</h1>
        <p v-if="myResult" class="sub">
          你拿到 <b>{{ myResult.score }}</b> 分，排名第 <b>{{ myResult.rank }}</b> / {{ result.players.length }}
        </p>
        <p v-else-if="isSpectator" class="sub">这局你在旁观，下一局一起上</p>
      </section>

      <section v-if="teamResult" class="team-result" :class="teamResult.winner ?? 'tie'" aria-label="红蓝对抗结果">
        <span class="tr-team red">🔴 红队 <b>{{ teamResult.red }}</b></span>
        <span class="tr-colon">:</span>
        <span class="tr-team blue">🔵 蓝队 <b>{{ teamResult.blue }}</b></span>
        <span class="tr-winner">{{ teamResult.text }}</span>
      </section>

      <section class="podium" aria-label="前三名">
        <div
          v-for="it in podiumOrder"
          :key="it.p.id"
          class="podium-card"
          :class="[`rank-${it.rank}`, { me: it.p.id === you?.id }]"
        >
          <div class="pod-medal">{{ it.medal }}</div>
          <div class="pod-avatar">{{ it.p.avatar }}</div>
          <div class="pod-name">
            {{ it.p.name }}<span v-if="it.p.id === you?.id" class="me-tag">你</span>
          </div>
          <div class="pod-score display">{{ it.p.score }}<small>分</small></div>
        </div>
      </section>

      <section class="titles" aria-label="本局称号">
        <div
          v-for="t in result.titles"
          :key="t.key"
          class="title-card"
          :class="{ mine: t.playerId === you?.id }"
        >
          <span class="t-emoji">{{ t.emoji }}</span>
          <div class="t-body">
            <div class="t-line">
              <b>{{ t.title }}</b>
              <span class="t-name">{{ t.avatar }} {{ t.name }}</span>
            </div>
            <small>{{ t.desc }}</small>
          </div>
        </div>
      </section>

      <section class="panel ranking">
        <h2 class="display sec-title">完整排名</h2>
        <div
          v-for="p in result.players"
          :key="p.id"
          class="rank-row"
          :class="{ me: p.id === you?.id, top: p.rank <= 3 }"
        >
          <span class="rank-no display">{{ p.rank }}</span>
          <span class="avatar avatar-sm">{{ p.avatar }}</span>
          <div class="rank-meta">
            <b><i v-if="p.team" class="team-dot" :class="p.team" :title="p.team === 'red' ? '红队' : '蓝队'"></i>{{ p.name }}<em v-if="p.id === you?.id">你</em></b>
            <small>猜中 {{ p.correctCount }} 次 · 画中 {{ p.drawSuccess }}/{{ p.drawTurns }}</small>
          </div>
          <b class="rank-score display">{{ p.score }}</b>
        </div>
      </section>

      <section class="gallery">
        <div class="sec-head">
          <h2 class="display sec-title">本局灵魂画廊</h2>
          <span class="muted small">点开看大图 · 共 {{ gallery.length }} 幅</span>
        </div>
        <div v-if="gallery.length" class="gallery-grid">
          <button
            v-for="h in gallery"
            :key="`${h.turnIndex}-${h.word}`"
            type="button"
            class="art-card"
            @click="selected = h"
          >
            <div class="art-thumb"><StrokeThumb :strokes="h.strokes" :res="420" :mirrored="mirrored" /></div>
            <div class="art-meta">
              <b>「{{ h.word }}」</b>
              <span>
                {{ h.drawerAvatar }} {{ h.drawerName }}
                <template v-if="h.reason === 'guessed'"> · {{ h.winnerName }} 猜中</template>
                <template v-else-if="h.reason === 'timeout'"> · 没人猜中</template>
              </span>
            </div>
          </button>
        </div>
        <p v-else class="muted">这一局没有留下画作</p>
      </section>

      <section class="actions">
        <!-- 先判断房主：房主掉线后房主可能移交给旁观者，此时也要能开下一局 -->
        <template v-if="isHost">
          <button type="button" class="btn btn-primary btn-lg" :disabled="!connected" @click="onAgain">
            再来一局 <span class="arrow">→</span>
          </button>
          <button type="button" class="btn" :disabled="!connected" @click="onLobby">回到房间</button>
        </template>
        <template v-else-if="isSpectator">
          <div class="waiting-box">👀 你在旁观 · 房主开下一局时你会上场</div>
        </template>
        <template v-else>
          <div class="waiting-box">
            <span class="waiting-dots"><i></i><i></i><i></i></span>
            等房主 {{ currentHostName }} 开下一局
          </div>
        </template>
        <button type="button" class="btn" :disabled="posterBusy" @click="savePoster">
          {{ posterBusy ? '正在生成…' : '📸 保存战报图' }}
        </button>
      </section>
      <p v-if="isHost" class="res-foot">
        「再来一局」立刻用同样设置开新局；想改时间/难度点「回到房间」
      </p>
      <p v-else-if="!isSpectator" class="res-foot">急的话先保存战报图，发群里馋一下没来的人</p>
    </main>

    <Teleport to="body">
      <div v-if="selected" class="lightbox" @click.self="selected = null">
        <div class="lightbox-card">
          <button type="button" class="lightbox-close" aria-label="关闭大图" @click="selected = null">✕</button>
          <div class="lightbox-art">
            <ReplayCanvas :strokes="selected.strokes" :res="900" :mirrored="mirrored" />
          </div>
          <div class="lightbox-meta">
            <b class="display">「{{ selected.word }}」</b>
            <span>
              {{ selected.drawerAvatar }} {{ selected.drawerName }} 画
              <template v-if="selected.reason === 'guessed'"> · {{ selected.winnerName }} 猜中（+{{ selected.points?.guesser }} 分）</template>
              <template v-else-if="selected.reason === 'timeout'"> · 没人猜中</template>
              <template v-else> · 画手掉线</template>
            </span>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.results {
  min-height: 100dvh;
  max-width: 860px;
  margin: 0 auto;
  padding: max(10px, var(--safe-top)) 14px calc(30px + var(--safe-bottom));
}
.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 2px 0 10px;
}
.topbar-right { display: flex; align-items: center; gap: 6px; }
.res-main { display: flex; flex-direction: column; gap: 16px; }
.res-head { text-align: center; padding-top: 4px; }
.kicker {
  display: inline-block;
  font-size: 12px;
  font-weight: 800;
  color: var(--ink-soft);
  background: #fff7de;
  border: 2px solid var(--ink);
  border-radius: 999px;
  padding: 4px 12px;
  margin-bottom: 8px;
}
.res-head h1 { font-size: clamp(38px, 9vw, 60px); line-height: 1; }
.res-head .sub { margin-top: 8px; font-size: 14px; font-weight: 700; color: var(--ink-soft); }
.res-head .sub b { color: var(--ink); font-weight: 900; font-size: 17px; }

.team-result {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 10px;
  padding: 10px 14px;
  border: 2.5px solid var(--ink);
  border-radius: 16px;
  background: #fff;
  box-shadow: 3px 3px 0 var(--ink);
  font-weight: 900;
}
.team-result.red { background: #ffe1db; }
.team-result.blue { background: #dbe8ff; }
.tr-team { font-size: 15px; }
.tr-team b { font-size: 22px; font-family: var(--font-display); font-weight: 400; }
.tr-team.red b { color: #c92a2a; }
.tr-team.blue b { color: #1c4ed8; }
.tr-colon { font-size: 20px; color: var(--ink-soft); }
.tr-winner {
  padding: 2px 10px;
  border-radius: 999px;
  background: var(--yellow);
  border: 2px solid var(--ink);
  font-size: 12px;
}
.team-dot {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 1.5px solid var(--ink);
  margin-right: 4px;
  vertical-align: 0;
}
.team-dot.red { background: #ff5a3c; }
.team-dot.blue { background: #2b7fff; }
.podium {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  gap: 10px;
  padding-top: 6px;
}
.podium-card {
  position: relative;
  flex: 1 1 0;
  min-width: 0;
  max-width: 168px;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 10px 8px 12px;
  border: 2.5px solid var(--ink);
  border-radius: 20px;
  box-shadow: 4px 4px 0 var(--ink);
  text-align: center;
  animation: pop-in 0.35s ease both;
}
.podium-card.rank-1 { max-width: 194px; background: var(--yellow); padding-bottom: 14px; animation-delay: 0.08s; }
.podium-card.rank-2 { background: #e6eeff; animation-delay: 0.16s; }
.podium-card.rank-3 { background: #ffe4d6; animation-delay: 0.24s; }
.podium-card.me { outline: 3px solid var(--coral); outline-offset: 2px; }
.pod-medal { font-size: 24px; line-height: 1; }
.rank-1 .pod-medal { font-size: 30px; }
.pod-avatar { font-size: 40px; line-height: 1.15; margin-top: 2px; }
.rank-1 .pod-avatar { font-size: 52px; }
.pod-name {
  font-weight: 800;
  font-size: 14px;
  max-width: 100%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rank-1 .pod-name { font-size: 16px; }
.me-tag {
  font-style: normal;
  font-size: 9px;
  background: var(--coral);
  color: #fff;
  border-radius: 4px;
  padding: 1px 4px;
  margin-left: 4px;
  vertical-align: 1px;
}
.pod-score {
  font-family: var(--font-body);
  font-weight: 900;
  letter-spacing: -0.02em;
  font-size: 26px;
  line-height: 1;
  margin-top: 5px;
  font-variant-numeric: tabular-nums;
}
.rank-1 .pod-score { font-size: 34px; }
.pod-score small { font-family: var(--font-body); font-size: 11px; font-weight: 800; margin-left: 2px; }

.titles {
  display: grid;
  grid-template-columns: 1fr;
  gap: 8px;
}
.title-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  background: var(--paper-2);
  border: 2.5px solid var(--ink);
  border-radius: 16px;
  box-shadow: 3px 3px 0 var(--ink);
}
.title-card.mine { background: #fff3c4; }
.t-emoji { font-size: 26px; line-height: 1; flex: none; }
.t-body { min-width: 0; flex: 1; }
.t-line { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.t-line b { font-size: 14px; font-weight: 800; white-space: nowrap; }
.t-name {
  font-size: 12px;
  font-weight: 800;
  color: var(--ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.t-body small { display: block; font-size: 11px; color: var(--ink-soft); line-height: 1.35; margin-top: 1px; }

.ranking { padding: 14px 16px 10px; }
.sec-title { font-size: 24px; }
.ranking .sec-title { margin-bottom: 8px; }
.rank-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 4px;
  border-top: 1.5px dashed rgba(33, 28, 23, 0.14);
}
.rank-row:first-of-type { border-top: none; }
.rank-no {
  width: 24px;
  text-align: center;
  font-size: 19px;
  color: var(--ink-soft);
  flex: none;
}
.rank-row.top .rank-no { color: var(--ink); }
.rank-row.me .rank-no,
.rank-row.me .rank-meta b { color: var(--coral); }
.rank-meta { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.25; }
.rank-meta b { font-size: 14px; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.rank-meta em {
  font-style: normal;
  font-size: 9px;
  background: var(--coral);
  color: #fff;
  border-radius: 4px;
  padding: 1px 4px;
  margin-left: 4px;
  vertical-align: 1px;
}
.rank-meta small { font-size: 11px; color: var(--ink-soft); }
.rank-score { font-family: var(--font-body); font-weight: 900; font-size: 21px; flex: none; letter-spacing: -0.02em; }

.gallery { display: flex; flex-direction: column; gap: 10px; }
.sec-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.small { font-size: 12px; }
.gallery-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.art-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 7px;
  background: var(--paper-2);
  border: 2.5px solid var(--ink);
  border-radius: 16px;
  box-shadow: 3px 3px 0 var(--ink);
  text-align: left;
  transition: transform 0.1s ease;
}
.art-card:active { transform: translate(2px, 2px); box-shadow: 1px 1px 0 var(--ink); }
.art-thumb {
  aspect-ratio: 4 / 3;
  overflow: hidden;
  border: 2px solid var(--ink);
  border-radius: 10px;
  background: #fffdf5;
}
.art-meta { display: flex; flex-direction: column; gap: 1px; min-width: 0; padding: 0 2px 2px; }
.art-meta b { font-size: 13px; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.art-meta span { font-size: 11px; color: var(--ink-soft); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding-top: 4px;
}
.waiting-box {
  flex: 1 1 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 11px 12px;
  border: 2.5px dashed var(--ink);
  border-radius: 16px;
  background: #fff7de;
  font-size: 14px;
  font-weight: 800;
  text-align: center;
}
.waiting-dots { display: inline-flex; gap: 4px; }
.waiting-dots i {
  display: block;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--coral);
  animation: blink-dot 1.2s infinite;
}
.waiting-dots i:nth-child(2) { animation-delay: 0.2s; }
.waiting-dots i:nth-child(3) { animation-delay: 0.4s; }
.res-foot { text-align: center; font-size: 11px; color: var(--muted); font-weight: 600; }

.lightbox {
  position: fixed;
  inset: 0;
  z-index: 2500;
  display: grid;
  place-items: center;
  padding: 18px;
  background: rgba(33, 28, 23, 0.74);
  animation: pop-in 0.16s ease both;
}
.lightbox-card {
  position: relative;
  width: min(100%, 660px);
  max-height: 92dvh;
  overflow-y: auto;
  padding: 12px;
  background: var(--paper-2);
  border: 3px solid var(--ink);
  border-radius: 22px;
  box-shadow: 6px 6px 0 rgba(0, 0, 0, 0.35);
}
.lightbox-art {
  overflow: hidden;
  border: 2.5px solid var(--ink);
  border-radius: 14px;
  background: #fffdf5;
}
.lightbox-meta {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px 4px 2px;
}
.lightbox-meta b { font-size: 24px; font-weight: 400; }
.lightbox-meta span { font-size: 12px; font-weight: 700; color: var(--ink-soft); }
.lightbox-close {
  position: absolute;
  top: -12px;
  right: -8px;
  z-index: 2;
  width: 36px;
  height: 36px;
  border: 2.5px solid var(--ink);
  border-radius: 50%;
  background: var(--yellow);
  font-weight: 900;
  box-shadow: 2px 2px 0 var(--ink);
}

@media (min-width: 640px) {
  .titles { grid-template-columns: 1fr 1fr; }
  .gallery-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .res-main { gap: 20px; }
}
@media (max-width: 350px) {
  .gallery-grid { grid-template-columns: 1fr; }
  .podium { gap: 6px; }
  .pod-avatar { font-size: 34px; }
  .rank-1 .pod-avatar { font-size: 44px; }
}
</style>
