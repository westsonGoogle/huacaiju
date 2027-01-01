<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { NAME_MAX, TITLE_INFO } from '../../../shared/constants';
import type { CreateAck } from '../../../shared/types';
import { loadProfile, loadStats, saveProfile, setCred } from '../lib/profile';
import { loadConfig } from '../lib/publicOrigin';
import { socket } from '../lib/socket';
import { toast } from '../lib/toast';
import BrandLogo from '../components/BrandLogo.vue';
import AvatarPicker from '../components/AvatarPicker.vue';

const router = useRouter();
const saved = loadProfile();
const name = ref(saved.name);
const avatar = ref(saved.avatar);
const stats = ref(loadStats());
const winRate = (): string =>
  stats.value.gamesPlayed > 0 ? `${Math.round((stats.value.wins / stats.value.gamesPlayed) * 100)}%` : '—';
const joinCode = ref('');
const creating = ref(false);
const error = ref('');
const connected = ref(socket.connected);

function onConnect(): void {
  connected.value = true;
}
function onDisconnect(): void {
  connected.value = false;
}

function sanitizeCode(): void {
  joinCode.value = joinCode.value.replace(/\D/g, '').slice(0, 4);
}

function createRoom(): void {
  if (creating.value) return;
  error.value = '';
  const n = name.value.trim();
  if (!n) {
    error.value = '先起个昵称吧';
    return;
  }
  if (!socket.connected) {
    error.value = '还没连上服务器，等一秒再试';
    return;
  }
  creating.value = true;
  saveProfile({ name: n, avatar: avatar.value });
  // 超时兜底：弱网下 ack 丢失时不至于按钮永久卡在“正在建房…”
  socket.timeout(8000).emit('room:create', { name: n, avatar: avatar.value }, (err: Error | null, ack?: CreateAck) => {
    creating.value = false;
    if (err) {
      error.value = '服务器没响应，请检查网络后重试';
      toast(error.value, 'error');
      return;
    }
    if (ack?.ok && ack.code && ack.playerId && ack.token) {
      setCred(ack.code, { playerId: ack.playerId, token: ack.token });
      router.push(`/room/${ack.code}`);
    } else {
      error.value = ack?.error || '建房失败，再试一次';
      toast(error.value, 'error');
    }
  });
}

function joinByCode(): void {
  sanitizeCode();
  if (joinCode.value.length !== 4) {
    toast('房间号是 4 位数字', 'error');
    return;
  }
  router.push(`/r/${joinCode.value}`);
}

onMounted(() => {
  stats.value = loadStats();
  void loadConfig();
  socket.on('connect', onConnect);
  socket.on('disconnect', onDisconnect);
});
onBeforeUnmount(() => {
  socket.off('connect', onConnect);
  socket.off('disconnect', onDisconnect);
});
</script>

<template>
  <div class="home">
    <!-- 背景涂鸦 -->
    <span class="doodle d-star" aria-hidden="true">✦</span>
    <span class="doodle d-bolt" aria-hidden="true">⚡</span>
    <span class="doodle d-spiral" aria-hidden="true">〰</span>
    <span class="doodle d-q" aria-hidden="true">?</span>
    <svg class="doodle d-squiggle" viewBox="0 0 160 40" aria-hidden="true">
      <path d="M6 24c14-20 28 8 42-6s28 10 42-4 28 12 44-2 16 4 20 2" fill="none" stroke="#FF5A3C" stroke-width="5" stroke-linecap="round" />
    </svg>

    <header class="home-nav">
      <BrandLogo size="md" />
      <div class="nav-right">
        <span class="chip chip-plain nav-chip">局域网 / 公网都能玩</span>
        <RouterLink to="/screen" class="btn btn-sm btn-plain">📺 大屏模式</RouterLink>
      </div>
    </header>

    <main class="hero">
      <section class="hero-copy">
        <p class="eyebrow"><i></i> 面对面你画我猜 · 聚会神器</p>
        <h1 class="hero-title display">
          <span class="line">今晚开个</span>
          <span class="line"><span class="hl">画猜局</span></span>
          <svg class="squiggle" viewBox="0 0 300 20" preserveAspectRatio="none" aria-hidden="true">
            <path d="M5 12C40 3 70 19 110 10S180 2 222 12S282 16 296 7" fill="none" stroke="#FF5A3C" stroke-width="5" stroke-linecap="round" />
          </svg>
        </h1>
        <p class="hero-sub">一台手机建房，朋友扫码就进。轮流画、抢着猜，<b>笑到邻居来敲门。</b></p>

        <ul class="hero-points">
          <li class="point">
            <span class="p-ico">📱</span>
            <div><b>扫码即玩</b><small>不用下载，不用注册</small></div>
          </li>
          <li class="point">
            <span class="p-ico">⚡</span>
            <div><b>实时同步</b><small>每一笔大家都看得见</small></div>
          </li>
          <li class="point">
            <span class="p-ico">📺</span>
            <div><b>投屏更爽</b><small>手机当画板，电视当画布</small></div>
          </li>
        </ul>
      </section>

      <section class="card-zone">
        <div class="sticker-top">🔥 今晚组局了吗？</div>
        <div class="panel create-card">
          <div class="tape" style="top: -13px; left: 50%; margin-left: -46px"></div>

          <div class="card-head">
            <span class="step-no display">1</span>
            <h2 class="display">开一局</h2>
            <span class="chip chip-yellow">2–16 人</span>
          </div>

          <label class="field-label" for="home-name">你的昵称</label>
          <input
            id="home-name"
            v-model="name"
            class="field"
            :maxlength="NAME_MAX"
            placeholder="比如：灵魂画手小周"
            autocomplete="off"
            @keyup.enter="createRoom"
          />

          <div class="field-label row">
            <span>选个头像</span>
            <span class="muted tiny">点一下就换</span>
          </div>
          <AvatarPicker v-model="avatar" />

          <p v-if="error" class="form-error">⚠️ {{ error }}</p>

          <button type="button" class="btn btn-primary btn-lg btn-block create-btn" :disabled="creating" @click="createRoom">
            {{ creating ? '正在建房…' : '开一局' }} <span v-if="!creating" class="arrow">→</span>
          </button>
          <p class="card-foot">开好后会拿到 4 位房间号和二维码，发群里喊人</p>

          <div class="or-line"><span>已有房间号？</span></div>
          <form class="join-row" @submit.prevent="joinByCode">
            <input
              v-model="joinCode"
              class="field code-input display"
              inputmode="numeric"
              maxlength="4"
              placeholder="4 位房间号"
              aria-label="4 位房间号"
              autocomplete="off"
              @input="sanitizeCode"
            />
            <button type="submit" class="btn btn-ink join-btn">进局</button>
          </form>
          <p v-if="!connected" class="offline-note">📡 正在连接服务器…</p>
        </div>
      </section>
    </main>

    <section class="steps" aria-label="怎么玩">
      <div class="step panel">
        <span class="step-no display">1</span>
        <div><b>开一局，亮出二维码</b><p>也可以顺手打开大屏模式，投到电视或电脑上</p></div>
      </div>
      <div class="step panel">
        <span class="step-no display">2</span>
        <div><b>朋友扫码，填个昵称就进</b><p>2–16 人，不用下载 App，不用注册账号</p></div>
      </div>
      <div class="step panel">
        <span class="step-no display">3</span>
        <div><b>轮流画，抢着猜，看谁最会读心</b><p>画手不能写字说话；第一个猜中的人得分最高</p></div>
      </div>
    </section>

    <!-- 我的画猜档案（本机记录） -->
    <section class="archive panel" aria-label="我的画猜档案">
      <div class="archive-head">
        <div>
          <p class="archive-kicker">📒 我的画猜档案</p>
          <h2 class="display">今晚的战绩都记在这里</h2>
        </div>
        <span class="chip chip-yellow">本机记录</span>
      </div>
      <template v-if="stats.gamesPlayed > 0">
        <div class="archive-stats">
          <div class="archive-stat"><b class="display">{{ stats.gamesPlayed }}</b><small>对局</small></div>
          <div class="archive-stat"><b class="display">{{ stats.wins }}</b><small>胜场</small></div>
          <div class="archive-stat"><b class="display">{{ winRate() }}</b><small>胜率</small></div>
          <div class="archive-stat"><b class="display">{{ stats.bestScore }}</b><small>最高分</small></div>
          <div class="archive-stat"><b class="display">{{ stats.totalCorrect }}</b><small>猜中次数</small></div>
          <div class="archive-stat"><b class="display">{{ stats.totalDrawSuccess }}/{{ stats.totalDrawTurns }}</b><small>画中/作画</small></div>
        </div>
        <div class="archive-titles">
          <span
            v-for="t in TITLE_INFO"
            :key="t.key"
            class="archive-title"
            :class="{ owned: (stats.titles[t.key] || 0) > 0 }"
            :title="(stats.titles[t.key] || 0) > 0 ? `已获得 ${stats.titles[t.key]} 次` : '还没获得'"
          >
            <span class="at-emoji">{{ t.emoji }}</span>
            <span class="at-label">{{ t.label }}</span>
            <b v-if="(stats.titles[t.key] || 0) > 0">×{{ stats.titles[t.key] }}</b>
            <b v-else class="at-lock">未解锁</b>
          </span>
        </div>
      </template>
      <p v-else class="archive-empty">
        完成一局并进入结算后，这里会自动记录你的对局数、胜场、最高分和收集到的称号（只保存在当前浏览器，不上传账号）。
      </p>
    </section>

    <div class="scene-row">
      <span class="scene-label">适合这些局</span>
      <span class="chip chip-plain">宿舍夜聊</span>
      <span class="chip chip-plain">情侣约会</span>
      <span class="chip chip-plain">年会破冰</span>
      <span class="chip chip-plain">KTV 等位</span>
      <span class="chip chip-plain">过年亲戚局</span>
      <span class="chip chip-plain">社团团建</span>
    </div>

    <footer class="home-foot">
      <span>画猜局 · 面对面你画我猜</span>
      <span class="dot-sep">·</span>
      <span>今晚开个画猜局</span>
    </footer>
  </div>
</template>

<style scoped>
.home {
  position: relative;
  max-width: 1160px;
  margin: 0 auto;
  padding: max(12px, var(--safe-top)) 22px 30px;
  overflow: hidden;
}
.home-nav {
  position: relative;
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 4px 2px;
}
.nav-right { display: flex; align-items: center; gap: 8px; }
.btn-plain {
  background: var(--paper-2);
  text-decoration: none;
}
.nav-chip { font-size: 12px; }

.hero {
  position: relative;
  z-index: 2;
  display: grid;
  grid-template-columns: 1.05fr 0.9fr;
  align-items: center;
  gap: clamp(24px, 5vw, 64px);
  min-height: min(640px, calc(100dvh - 190px));
  padding: 20px 0 26px;
}
.eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 6px 12px;
  border: 2px solid var(--ink);
  border-radius: 999px;
  background: #fff;
  font-size: 13px;
  font-weight: 800;
  box-shadow: 2px 2px 0 var(--ink);
}
.eyebrow i {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--coral);
  animation: blink-dot 1.6s infinite;
}
.hero-title {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 18px 0 0;
  font-size: clamp(64px, 8.2vw, 108px);
  line-height: 0.98;
  letter-spacing: 0.01em;
  color: var(--ink);
}
.hero-title .line { display: block; white-space: nowrap; }
.hl {
  position: relative;
  display: inline-block;
  padding: 0 0.04em;
  background: linear-gradient(180deg, transparent 54%, var(--yellow) 54%, var(--yellow) 93%, transparent 93%);
  transform: rotate(-1.2deg);
  z-index: 1;
}
.squiggle {
  position: absolute;
  left: 4px;
  bottom: -16px;
  width: 78%;
  height: 18px;
  overflow: visible;
}
.hero-sub {
  max-width: 30em;
  margin-top: 28px;
  font-size: clamp(15px, 1.5vw, 18px);
  line-height: 1.65;
  color: var(--ink-soft);
  font-weight: 600;
}
.hero-sub b { color: var(--ink); font-weight: 800; background: linear-gradient(transparent 60%, rgba(255, 90, 60, 0.28) 60%); }

.hero-points {
  list-style: none;
  margin: 26px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.point { display: flex; align-items: center; gap: 11px; }
.p-ico {
  width: 42px;
  height: 42px;
  flex: none;
  display: grid;
  place-items: center;
  font-size: 21px;
  background: #fff;
  border: 2.5px solid var(--ink);
  border-radius: 13px;
  box-shadow: 3px 3px 0 var(--ink);
  transform: rotate(-3deg);
}
.point:nth-child(2) .p-ico { background: #ffe8a3; transform: rotate(2deg); }
.point:nth-child(3) .p-ico { background: #ffe1db; transform: rotate(-2deg); }
.point div { display: flex; flex-direction: column; line-height: 1.3; }
.point b { font-size: 15px; font-weight: 800; }
.point small { font-size: 12px; color: var(--ink-soft); }

.card-zone { position: relative; width: 100%; max-width: 460px; justify-self: end; }
.sticker-top {
  position: absolute;
  top: -22px;
  right: -10px;
  z-index: 5;
  padding: 7px 13px;
  background: var(--coral);
  color: #fff;
  border: 2.5px solid var(--ink);
  border-radius: 14px;
  box-shadow: 3px 3px 0 var(--ink);
  font-size: 13px;
  font-weight: 800;
  transform: rotate(4deg);
  white-space: nowrap;
  animation: floaty 3.6s ease-in-out infinite;
  --rot: 4deg;
}
.create-card {
  position: relative;
  padding: 22px 22px 20px;
}
.card-head {
  display: flex;
  align-items: center;
  gap: 9px;
  margin-bottom: 14px;
}
.card-head h2 { font-size: 30px; line-height: 1; }
.card-head .chip { margin-left: auto; }
.step-no {
  display: inline-grid;
  place-items: center;
  width: 32px;
  height: 32px;
  flex: none;
  font-size: 20px;
  line-height: 1;
  color: #fff;
  background: var(--ink);
  border-radius: 10px;
  transform: rotate(-4deg);
}
.field-label {
  display: block;
  margin: 0 0 6px;
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.03em;
  color: var(--ink-soft);
}
.field-label.row { display: flex; align-items: baseline; justify-content: space-between; margin-top: 13px; }
.tiny { font-size: 11px; font-weight: 600; }
.create-btn { margin-top: 15px; }
.card-foot {
  margin-top: 9px;
  text-align: center;
  font-size: 11px;
  font-weight: 600;
  color: var(--ink-soft);
  line-height: 1.5;
}
.or-line {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 15px 0 10px;
  font-size: 11px;
  font-weight: 800;
  color: var(--muted);
  white-space: nowrap;
}
.or-line::before,
.or-line::after {
  content: '';
  flex: 1;
  height: 2px;
  background: repeating-linear-gradient(90deg, rgba(33, 28, 23, 0.2) 0 6px, transparent 6px 11px);
}
.join-row { display: flex; gap: 8px; }
.code-input {
  flex: 1;
  min-width: 0;
  text-align: center;
  font-size: 22px;
  letter-spacing: 0.16em;
  padding: 10px 8px;
  min-height: 48px;
}
.code-input::placeholder { font-family: var(--font-body); font-size: 14px; letter-spacing: 0.04em; font-weight: 600; }
.join-btn { min-height: 48px; padding: 0 20px; font-size: 16px; border-radius: 14px; flex: none; }
.form-error {
  margin: 12px 0 0;
  padding: 8px 10px;
  border-radius: 12px;
  background: #ffe1db;
  border: 2px solid var(--ink);
  font-size: 13px;
  font-weight: 800;
}
.offline-note { margin-top: 8px; text-align: center; font-size: 11px; font-weight: 800; color: var(--coral); }

.steps {
  position: relative;
  z-index: 2;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 14px;
  margin-top: 6px;
}
.step {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 15px 16px;
  box-shadow: 3px 3px 0 var(--ink);
  border-radius: 18px;
}
.step > div { min-width: 0; }
.step b { display: block; font-size: 14px; font-weight: 800; line-height: 1.35; }
.step p { margin: 3px 0 0; font-size: 12px; color: var(--ink-soft); line-height: 1.5; }
.step .step-no { width: 28px; height: 28px; font-size: 18px; }
.step:nth-child(2) .step-no { background: var(--coral); }
.step:nth-child(3) .step-no { background: var(--blue); }

.scene-row {
  position: relative;
  z-index: 2;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 7px;
  margin-top: 22px;
}
.scene-label { font-size: 12px; font-weight: 800; color: var(--ink-soft); margin-right: 3px; }
.scene-row .chip { font-size: 12px; background: #fff; }

.home-foot {
  position: relative;
  z-index: 2;
  display: flex;
  justify-content: center;
  gap: 8px;
  margin-top: 26px;
  padding-top: 16px;
  border-top: 2px dashed rgba(33, 28, 23, 0.14);
  font-size: 12px;
  font-weight: 700;
  color: var(--muted);
}
.dot-sep { opacity: 0.6; }

/* 涂鸦 */
.doodle {
  position: absolute;
  z-index: 0;
  pointer-events: none;
  user-select: none;
  line-height: 1;
}
.d-star {
  top: 120px;
  left: 46%;
  font-size: 34px;
  color: var(--yellow);
  -webkit-text-stroke: 1.5px var(--ink);
  animation: floaty 4.2s ease-in-out infinite;
  --rot: 8deg;
}
.d-bolt {
  top: 100px;
  right: 18px;
  font-size: 30px;
  transform: rotate(12deg);
  animation: floaty 5s ease-in-out infinite 0.6s;
  --rot: 12deg;
}
.d-spiral {
  bottom: 120px;
  left: 18px;
  font-size: 44px;
  color: var(--coral);
  font-weight: 900;
  transform: rotate(75deg);
  opacity: 0.75;
}
.d-q {
  top: 320px;
  left: 45%;
  font-family: var(--font-display);
  font-size: 64px;
  color: #fff;
  -webkit-text-stroke: 2.5px var(--ink);
  transform: rotate(14deg);
  animation: floaty 5.4s ease-in-out infinite 0.3s;
  --rot: 14deg;
}
.d-squiggle {
  width: 150px;
  height: 40px;
  bottom: 18px;
  right: 26px;
  opacity: 0.9;
}

/* ── 我的画猜档案 ── */
.archive {
  margin-top: 18px;
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.archive-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.archive-kicker {
  margin: 0 0 2px;
  font-size: 11px;
  font-weight: 800;
  color: var(--ink-soft);
  letter-spacing: 0.06em;
}
.archive-head h2 { font-size: clamp(20px, 2.6vw, 28px); }
.archive-stats {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 8px;
}
.archive-stat {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 8px 4px;
  border: 2px solid var(--ink);
  border-radius: 12px;
  background: #fff;
  text-align: center;
}
.archive-stat b { font-size: clamp(18px, 2.2vw, 26px); font-weight: 400; line-height: 1.1; }
.archive-stat small { font-size: 10px; font-weight: 800; color: var(--ink-soft); white-space: nowrap; }
.archive-titles { display: flex; flex-wrap: wrap; gap: 6px; }
.archive-title {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 9px;
  border: 2px dashed rgba(33, 28, 23, 0.28);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.5);
  font-size: 11px;
  font-weight: 800;
  color: var(--muted);
  white-space: nowrap;
}
.archive-title.owned {
  border-style: solid;
  border-color: var(--ink);
  background: var(--yellow);
  color: var(--ink);
  box-shadow: 1.5px 1.5px 0 var(--ink);
}
.archive-title .at-emoji { font-size: 14px; line-height: 1; }
.archive-title b { font-size: 10px; font-weight: 900; margin-left: 1px; }
.archive-title .at-lock { color: var(--muted); font-weight: 700; font-size: 9px; }
.archive-empty {
  margin: 0;
  padding: 12px;
  border: 2px dashed rgba(33, 28, 23, 0.22);
  border-radius: 12px;
  font-size: 12px;
  font-weight: 700;
  color: var(--ink-soft);
  line-height: 1.6;
  text-align: center;
  background: rgba(255, 255, 255, 0.5);
}

@media (max-width: 900px) {
  .home { padding: max(10px, var(--safe-top)) 14px 26px; }
  .nav-chip { display: none; }
  .hero {
    grid-template-columns: 1fr;
    gap: 26px;
    min-height: 0;
    padding: 16px 0 10px;
    text-align: center;
  }
  .hero-copy { display: flex; flex-direction: column; align-items: center; }
  .hero-title { font-size: clamp(62px, 18.5vw, 92px); margin-top: 14px; align-items: flex-start; }
  .squiggle { bottom: -13px; left: 2px; height: 14px; }
  .hero-sub { margin-top: 22px; font-size: 14px; line-height: 1.6; }
  .hero-points { flex-direction: row; flex-wrap: wrap; justify-content: center; gap: 7px; margin-top: 16px; }
  .point {
    padding: 4px 10px 4px 5px;
    background: #fff;
    border: 2px solid var(--ink);
    border-radius: 999px;
    box-shadow: 2px 2px 0 var(--ink);
    gap: 5px;
  }
  .p-ico {
    width: 24px;
    height: 24px;
    font-size: 13px;
    border: none;
    box-shadow: none;
    border-radius: 50%;
    transform: none !important;
    background: transparent !important;
  }
  .point b { font-size: 12px; }
  .point small { display: none; }
  .card-zone { max-width: 440px; justify-self: center; }
  .sticker-top { right: 2px; top: -18px; font-size: 12px; padding: 5px 10px; }
  .create-card { padding: 20px 16px 18px; }
  .card-head h2 { font-size: 26px; }
  .d-q { display: none; }
  .d-star { top: 92px; left: 8%; font-size: 26px; }
  .d-bolt { top: 42px; right: 16px; }
  .d-spiral { display: none; }
  .d-squiggle { display: none; }
  .steps { grid-template-columns: 1fr; gap: 8px; margin-top: 20px; }
  .step { padding: 10px 12px; align-items: center; gap: 10px; }
  .step p { font-size: 11px; margin-top: 1px; }
  .archive-stats { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .archive { padding: 14px 12px; }
  .scene-row { margin-top: 18px; gap: 6px; }
  .scene-label { flex-basis: 100%; text-align: center; margin: 0 0 2px; }
  .home-foot { margin-top: 20px; font-size: 11px; }
}
@media (max-width: 360px) {
  .steps { display: none; }
}
</style>
