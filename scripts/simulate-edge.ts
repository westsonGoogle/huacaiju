/**
 * 边界场景模拟：画手掉线暂停/重连、旁观者中途加入、画手掉线超时跳过、回到大厅
 * 前置：server 已启动（默认 http://localhost:3010）
 */
import { io, type Socket } from 'socket.io-client';
import type { CreateAck, GuessAck, JoinAck, OkAck, StatePayload } from '../shared/types';

const URL = process.env.SIM_URL || 'http://localhost:3010';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
}
function waitFor<T>(fn: () => T | null | undefined | false, timeout = 12_000, label = ''): Promise<T> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      try {
        const v = fn();
        if (v) return resolve(v);
      } catch (e) {
        return reject(e);
      }
      if (Date.now() - start > timeout) return reject(new Error(`timeout waiting for ${label}`));
      setTimeout(tick, 25);
    };
    tick();
  });
}
function emitAck<T>(socket: Socket, event: string, payload: unknown, timeout = 5000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`ack timeout: ${event}`)), timeout);
    socket.emit(event, payload, (ack: T) => {
      clearTimeout(timer);
      resolve(ack);
    });
  });
}
interface C {
  socket: Socket;
  state: StatePayload | null;
  playerId: string;
  token: string;
}
function makeClient(): Promise<C> {
  return new Promise((resolve, reject) => {
    const socket = io(URL, { transports: ['websocket'], forceNew: true, reconnection: false });
    const c: C = { socket, state: null, playerId: '', token: '' };
    socket.on('room:state', (p: StatePayload) => {
      c.state = p;
    });
    socket.on('connect', () => resolve(c));
    socket.on('connect_error', reject);
    setTimeout(() => reject(new Error('connect timeout')), 5000);
  });
}
async function rejoin(code: string, c: { playerId: string; token: string }, label: string): Promise<{ client: C; socket: Socket }> {
  const fresh = await makeClient();
  const ack = await emitAck<OkAck>(fresh.socket, 'room:rejoin', { code, playerId: c.playerId, token: c.token });
  assert(ack.ok, `${label} rejoin failed: ${ack.error}`);
  // 用新 socket 继续，保留同一 player 身份
  const out = { client: { socket: fresh.socket, state: fresh.state, playerId: c.playerId, token: c.token } as C, socket: fresh.socket };
  // 把状态更新绑到 out.client
  fresh.socket.on('room:state', (p: StatePayload) => {
    out.client.state = p;
  });
  // 上面的监听晚于首次 state，手动用 fresh.state 兜底
  await waitFor(() => (fresh.state ? true : null), 2000, `${label} first state`).catch(() => undefined);
  return out;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  const a = await makeClient();
  const b = await makeClient();

  console.log('1) 建房 / 加房 / 改配置 / 开局');
  const ca = await emitAck<CreateAck>(a.socket, 'room:create', { name: '甲', avatar: '🐶' });
  assert(ca.ok && ca.code && ca.playerId && ca.token, `create: ${ca.error}`);
  a.playerId = ca.playerId!;
  a.token = ca.token!;
  const code = ca.code!;
  const jb = await emitAck<JoinAck>(b.socket, 'room:join', { code, name: '乙', avatar: '🐱' });
  assert(jb.ok && jb.playerId && jb.token, `join b: ${jb.error}`);
  b.playerId = jb.playerId!;
  b.token = jb.token!;
  await waitFor(() => (a.state?.room.players.length === 2 ? true : null), 3000, 'lobby 2');
  assert((await emitAck<OkAck>(a.socket, 'room:config', { config: { drawTime: 45, rounds: 1, difficulty: 'easy' } })).ok, 'config');
  await waitFor(() => (a.state?.room.config.drawTime === 45 ? true : null), 3000, 'config applied');
  assert((await emitAck<OkAck>(a.socket, 'game:start', {})).ok, 'start');

  // 等选词阶段，分辨谁是画手
  await waitFor(() => (a.state?.room.phase === 'choosing' && b.state?.room.phase === 'choosing' ? true : null), 5000, 'choosing');
  const drawerIsA = a.state?.you?.isDrawer === true;
  const origDrawer = drawerIsA ? a : b;
  const other = drawerIsA ? b : a;
  assert(origDrawer.state!.room.choices?.length === 3, 'drawer has choices');
  assert(other.state!.room.choices === null, 'other has no choices');
  console.log(`   drawer = ${drawerIsA ? '甲' : '乙'}`);

  console.log('2) 画手在选词阶段掉线 → 暂停 → 重连恢复');
  origDrawer.socket.disconnect();
  await waitFor(() => (other.state?.room.paused && other.state.room.phase === 'choosing' ? true : null), 4000, 'paused in choosing');
  assert(other.state!.room.deadline === null, 'choosing deadline cleared when paused');
  assert(other.state!.room.paused!.remainingMs > 0, 'paused remainingMs kept');
  await sleep(300);
  let d = await rejoin(code, origDrawer, 'drawer-choose');
  await waitFor(() => (d.client.state?.room.phase === 'choosing' && d.client.state.room.choices?.length === 3 && !d.client.state.room.paused ? true : null), 4000, 'resume choosing');
  await waitFor(() => (other.state?.room.paused === null ? true : null), 3000, 'other sees paused cleared');
  assert((await emitAck<OkAck>(d.client.socket, 'game:choose', { index: 0 })).ok, 'choose after reconnect');
  const drawing = await waitFor(() => (d.client.state?.room.phase === 'drawing' && d.client.state.room.word ? d.client.state.room : null), 3000, 'drawing after choose');
  const word = drawing.word!;
  const origDrawerCred = { playerId: origDrawer.playerId, token: origDrawer.token };

  console.log('3) 画手在作画阶段掉线 → 暂停 → 重连恢复（保留剩余时间与题目）');
  d.client.socket.disconnect();
  await waitFor(() => (other.state?.room.paused && other.state.room.phase === 'drawing' ? true : null), 4000, 'paused in drawing');
  const rem1 = other.state!.room.paused!.remainingMs;
  await sleep(400);
  d = await rejoin(code, origDrawerCred, 'drawer-draw');
  const resumed = await waitFor(() => (d.client.state?.room.phase === 'drawing' && d.client.state.room.deadline && !d.client.state.room.paused && d.client.state.room.word === word ? d.client.state.room : null), 4000, 'resume drawing');
  assert(resumed.word === word, 'same word after reconnect');
  assert((resumed.paused ?? null) === null, 'not paused after reconnect');
  console.log(`   remaining before pause ≈ ${Math.round(rem1 / 1000)}s, resumed deadline in ≈ ${Math.round(((resumed.deadline ?? 0) - resumed.serverTime) / 1000)}s`);

  console.log('4) 旁观者中途加入：看不到答案、不能猜、不参与本局排名');
  const spec = await makeClient();
  const js = await emitAck<JoinAck>(spec.socket, 'room:join', { code, name: '旁观丙', avatar: '🐸' });
  assert(js.ok && js.spectator === true, `spectator join: ${JSON.stringify(js)}`);
  spec.playerId = js.playerId!;
  const specState = await waitFor(() => (spec.state?.room.phase === 'drawing' ? spec.state : null), 3000, 'spectator drawing state');
  assert(specState.room.word === null, 'spectator cannot see word');
  assert(specState.you?.spectator === true && specState.you?.isDrawer === false, 'spectator flags');
  await sleep(260);
  const sg = await emitAck<GuessAck>(spec.socket, 'guess', { text: word });
  assert(!sg.ok, 'spectator cannot guess');

  console.log('5) 猜中结束本回合 → 下一回合轮到另一位画手');
  await sleep(260);
  const okGuess = await emitAck<GuessAck>(other.socket, 'guess', { text: word });
  assert(okGuess.ok && okGuess.correct === true, `guesser correct: ${JSON.stringify(okGuess)}`);
  const re = await waitFor(() => (d.client.state?.room.phase === 'roundEnd' && d.client.state.room.lastRound ? d.client.state.room : null), 3000, 'roundEnd');
  assert(re.lastRound!.word === word && re.lastRound!.reason === 'guessed', 'roundEnd info');
  assert(re.result === null, 'no result yet');
  // 下一回合：other 是画手
  await waitFor(() => (other.state?.room.phase === 'choosing' && other.state.room.turnIndex === 1 ? true : null), 9000, 'turn 2 choosing');
  assert(other.state?.you?.isDrawer === true, 'other is drawer on turn 2');
  assert(d.client.state?.room.phase === 'choosing' && d.client.state.you?.isDrawer === false, 'first drawer is not drawer now');

  console.log('6) 画手在选词阶段掉线且不回来：20 秒后跳过，触发结算（等真实 20s 宽限）');
  other.socket.disconnect();
  await waitFor(() => (d.client.state?.room.paused && d.client.state.room.phase === 'choosing' ? true : null), 4000, 'paused turn 2');
  const t0 = Date.now();
  const fin = await waitFor(() => (d.client.state?.room.phase === 'gameEnd' && d.client.state.room.result ? d.client.state : null), 30_000, 'gameEnd after grace');
  const waited = ((Date.now() - t0) / 1000).toFixed(1);
  const result = fin.room.result!;
  console.log(`   gameEnd after ${waited}s; history=${result.history.length}, players=${result.players.map((p) => p.name).join('/')}`);
  assert(result.players.length === 2, 'spectator not ranked in this game');
  assert(result.history.length === 1, 'only completed turn in history');
  assert(result.totalTurns === 2, 'totalTurns 2');
  assert(fin.you?.isHost === true, 'remaining connected player became host');
  // 不同 socket 收到 broadcast 的先后顺序不保证，等旁观者自己的 gameEnd 状态到齐再断言
  const specEnd = await waitFor(
    () => (spec.state?.room.phase === 'gameEnd' && spec.state.room.result ? spec.state : null),
    3000,
    'spectator gameEnd state',
  );
  assert(specEnd.you?.spectator === true, 'spectator remains spectator at gameEnd');

  console.log('7) 回到大厅：离线玩家移除，旁观者转为正式玩家');
  const rl = await emitAck<OkAck>(d.client.socket, 'game:restart', { toLobby: true });
  assert(rl.ok, `back to lobby: ${rl.error}`);
  const lob = await waitFor(() => (d.client.state?.room.phase === 'lobby' ? d.client.state.room : null), 4000, 'lobby');
  assert(lob.players.length === 2, `lobby players = ${lob.players.map((p) => p.name).join('/')}`);
  assert(lob.players.some((p) => p.name === '旁观丙' && !p.spectator), 'spectator promoted in lobby');
  const otherName = drawerIsA ? '乙' : '甲';
  assert(!lob.players.some((p) => p.name === otherName), 'offline player removed from lobby');
  const specLobby = await waitFor(() => (spec.state?.room.phase === 'lobby' ? spec.state : null), 3000, 'spec lobby');
  assert(specLobby.you?.spectator === false, 'spec is regular player now');
  assert(lob.players.every((p) => p.score === 0), 'stats reset');

  console.log('\n✅ ALL EDGE CHECKS PASSED');
  for (const s of [d.client.socket, spec.socket, a.socket, b.socket]) s.disconnect();
  process.exit(0);
}

main().catch((e) => {
  console.error('\n❌ EDGE SIMULATION FAILED:', e);
  process.exit(1);
});
