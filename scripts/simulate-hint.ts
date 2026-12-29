/**
 * 看广告解锁提示（模拟广告）的服务端回归：
 * - 选词阶段 / 画手 / 旁观者不能解锁
 * - 猜词者解锁后全房间（含大屏）拿到「拼音首字母」提示，不等于完整答案
 * - 每回合只能解锁一次；提示在回合结束后清空，新回合重置
 * 前置：server 已启动（默认 http://localhost:3010）
 */
import { io, type Socket } from 'socket.io-client';
import type { CreateAck, GuessAck, JoinAck, OkAck, StatePayload } from '../shared/types';
import { HINT_LABEL, pinyinInitials } from '../server/src/hint';

const URL = process.env.SIM_URL || 'http://localhost:3010';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
}
function waitFor<T>(fn: () => T | null | undefined | false, timeout = 10_000, label = ''): Promise<T> {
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

interface Client {
  socket: Socket;
  state: StatePayload | null;
  playerId: string;
  token: string;
}

function makeClient(): Promise<Client> {
  return new Promise((resolve, reject) => {
    const socket = io(URL, { transports: ['websocket'], forceNew: true, reconnection: false });
    const c: Client = { socket, state: null, playerId: '', token: '' };
    socket.on('room:state', (p: StatePayload) => {
      c.state = p;
    });
    socket.on('connect', () => resolve(c));
    socket.on('connect_error', reject);
    setTimeout(() => reject(new Error('connect timeout')), 5000);
  });
}

async function createRoom(c: Client, name: string): Promise<string> {
  const ack = await emitAck<CreateAck>(c.socket, 'room:create', { name, avatar: '🐶' });
  assert(ack.ok && ack.code && ack.playerId && ack.token, `create failed: ${ack.error}`);
  c.playerId = ack.playerId!;
  c.token = ack.token!;
  return ack.code!;
}

async function joinRoom(c: Client, code: string, name: string): Promise<JoinAck> {
  const ack = await emitAck<JoinAck>(c.socket, 'room:join', { code, name, avatar: '🐱' });
  assert(ack.ok && ack.playerId && ack.token, `join failed: ${ack.error}`);
  c.playerId = ack.playerId!;
  c.token = ack.token!;
  return ack;
}

async function main(): Promise<void> {
  const a = await makeClient();
  const b = await makeClient();
  const c = await makeClient();
  const code = await createRoom(a, '甲');
  await joinRoom(b, code, '乙');
  await joinRoom(c, code, '丙');
  await waitFor(() => (a.state?.room.players.length === 3 ? true : null), 3000, 'lobby 3');

  assert((await emitAck<OkAck>(a.socket, 'room:config', { config: { drawTime: 45, rounds: 1, difficulty: 'easy' } })).ok, 'config');
  assert((await emitAck<OkAck>(a.socket, 'game:start', {})).ok, 'start');
  await waitFor(() => (a.state?.room.phase === 'choosing' && b.state?.room.phase === 'choosing' ? true : null), 5000, 'choosing');

  const clients = [a, b, c];
  const drawer = clients.find((x) => x.state?.you?.isDrawer);
  assert(drawer, 'drawer found');
  const guessers = clients.filter((x) => x !== drawer);
  assert(guessers.length === 2, 'two guessers');

  console.log('1) 选词阶段不能解锁提示');
  const early = await emitAck<OkAck>(guessers[0].socket, 'game:hint', {});
  assert(!early.ok, 'hint should be rejected during choosing');

  assert((await emitAck<OkAck>(drawer.socket, 'game:choose', { index: 0 })).ok, 'choose');
  const dState = await waitFor(
    () => (drawer.state?.room.phase === 'drawing' && drawer.state.room.word ? drawer.state.room : null),
    3000,
    'drawing',
  );
  const word = dState.word!;
  const expected = pinyinInitials(word);
  assert(expected.replace(/\s+/g, '').toLowerCase() !== word.toLowerCase(), 'hint must not equal full answer');
  assert(!/[\u4e00-\u9fff]/.test(expected), 'hint should be initials only, not Chinese answer');
  console.log(`   word = ${word} → hint = ${expected}`);

  // 中途加入的旁观者
  const spec = await makeClient();
  const specAck = await joinRoom(spec, code, '旁观丁');
  assert(specAck.spectator === true, 'spec should be spectator');
  await waitFor(() => (spec.state?.room.phase === 'drawing' ? spec.state : null), 3000, 'spec state');

  // 大屏也加入，验证能收到提示
  const screen = await makeClient();
  const sj = await emitAck<OkAck>(screen.socket, 'screen:join', { code });
  assert(sj.ok, 'screen join failed');
  await waitFor(() => (screen.state?.room.hint === null ? true : null), 3000, 'screen state before hint');

  console.log('2) 画手 / 旁观者不能解锁提示');
  const byDrawer = await emitAck<OkAck>(drawer.socket, 'game:hint', {});
  assert(!byDrawer.ok, 'drawer should not unlock hint');
  const bySpec = await emitAck<OkAck>(spec.socket, 'game:hint', {});
  assert(!bySpec.ok, 'spectator should not unlock hint');
  assert((a.state?.room.hint ?? null) === null, 'no hint before unlock');

  console.log('3) 猜词者解锁提示：全房间 + 大屏同步收到拼音首字母');
  const unlock = await emitAck<OkAck>(guessers[0].socket, 'game:hint', {});
  assert(unlock.ok, `hint unlock failed: ${unlock.error}`);
  const g2State = await waitFor(
    () => (guessers[1].state?.room.hint ? guessers[1].state : null),
    3000,
    'guesser2 sees hint',
  );
  const hint = g2State.room.hint!;
  assert(hint.label === HINT_LABEL, `hint label: ${hint.label}`);
  assert(hint.text === expected, `hint text ${hint.text} !== ${expected}`);
  assert(hint.unlockedBy?.id === guessers[0].playerId, 'hint unlockedBy');
  assert(guessers[0].state?.room.word === null && guessers[1].state?.room.word === null, 'word stays hidden during drawing');
  assert(spec.state?.room.hint?.text === expected, 'spectator should see unlocked hint');
  const screenHint = await waitFor(
    () => (screen.state?.room.hint?.text === expected ? screen.state.room.hint : null),
    3000,
    'screen sees hint',
  );
  assert(screenHint.unlockedBy?.id === guessers[0].playerId, 'screen hint unlockedBy');
  console.log(`   everyone sees: ${hint.label}：${hint.text}（${hint.unlockedBy?.name} 解锁）`);

  console.log('4) 同一回合不能重复解锁；提示不会导致回合直接结束');
  const again = await emitAck<OkAck>(guessers[1].socket, 'game:hint', {});
  assert(!again.ok, 'second hint unlock should be rejected');
  assert(guessers[0].state?.room.phase === 'drawing', 'still drawing after hint');

  console.log('5) 猜错后提示仍在；猜中后 roundEnd 清空提示；下一回合重置');
  await new Promise((r) => setTimeout(r, 260));
  const wrong = await emitAck<GuessAck>(guessers[1].socket, 'guess', { text: '一定不对' });
  assert(wrong.ok && wrong.correct === false, 'wrong guess');
  assert(guessers[0].state?.room.hint?.text === expected, 'hint persists after wrong guess');

  await new Promise((r) => setTimeout(r, 260));
  const right = await emitAck<GuessAck>(guessers[1].socket, 'guess', { text: word });
  assert(right.ok && right.correct === true, `correct guess: ${JSON.stringify(right)}`);
  const roundEnd = await waitFor(
    () => (guessers[0].state?.room.phase === 'roundEnd' ? guessers[0].state.room : null),
    3000,
    'roundEnd',
  );
  assert(roundEnd.lastRound?.word === word, 'lastRound word');
  assert(roundEnd.hint === null, 'hint should be cleared at roundEnd');
  const nextTurn = await waitFor(
    () => (guessers[0].state?.room.phase === 'choosing' && guessers[0].state.room.turnIndex === 1 ? guessers[0].state.room : null),
    9000,
    'next turn choosing',
  );
  assert(nextTurn.hint === null, 'new turn hint resets');
  assert(nextTurn.wordHint === null, 'choosing wordHint empty');
  console.log('   ok');

  console.log('\n✅ ALL HINT CHECKS PASSED');
  for (const cl of [...clients, spec, screen]) cl.socket.disconnect();
  process.exit(0);
}

main().catch((e) => {
  console.error('\n❌ HINT SIMULATION FAILED:', e);
  process.exit(1);
});
