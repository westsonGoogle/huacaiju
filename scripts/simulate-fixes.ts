/**
 * 回归验证：大屏切房隔离、困难难度词池、非法建房不踢旧房、旁观者接任房主后可开下一局。
 * 前置：server 已启动（默认 http://localhost:3010）
 */
import { io, type Socket } from 'socket.io-client';
import type {
  CreateAck,
  DrawOp,
  FeedItem,
  JoinAck,
  OkAck,
  StatePayload,
} from '../shared/types';

const URL = process.env.SIM_URL || 'http://localhost:3010';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
  name: string;
  socket: Socket;
  state: StatePayload | null;
  states: StatePayload[];
  ops: DrawOp[];
  feeds: FeedItem[];
  playerId: string;
  token: string;
}

function makeClient(name: string): Promise<Client> {
  return new Promise((resolve, reject) => {
    const socket = io(URL, { transports: ['websocket'], forceNew: true, reconnection: false });
    const c: Client = { name, socket, state: null, states: [], ops: [], feeds: [], playerId: '', token: '' };
    socket.on('room:state', (p: StatePayload) => {
      c.state = p;
      c.states.push(p);
    });
    socket.on('draw:op', (op: DrawOp) => c.ops.push(op));
    socket.on('feed:new', (f: FeedItem) => c.feeds.push(f));
    socket.on('connect', () => resolve(c));
    socket.on('connect_error', reject);
    setTimeout(() => reject(new Error(`connect timeout: ${name}`)), 5000);
  });
}

async function createRoom(c: Client, name: string): Promise<string> {
  const ack = await emitAck<CreateAck>(c.socket, 'room:create', { name, avatar: '🐶' });
  assert(ack.ok && ack.code && ack.playerId && ack.token, `create failed: ${ack.error}`);
  c.playerId = ack.playerId!;
  c.token = ack.token!;
  return ack.code!;
}

async function joinRoom(c: Client, code: string, name: string): Promise<void> {
  const ack = await emitAck<JoinAck>(c.socket, 'room:join', { code, name, avatar: '🐱' });
  assert(ack.ok && ack.playerId && ack.token, `join failed: ${ack.error}`);
  c.playerId = ack.playerId!;
  c.token = ack.token!;
}

async function health(): Promise<{ rooms: number; players: number; screens: number }> {
  const res = await fetch(`${URL}/api/health`);
  return (await res.json()) as { rooms: number; players: number; screens: number };
}

async function main(): Promise<void> {
  console.log('1) 大屏切换房间：不再收到旧房间的状态和笔画');
  const a1 = await makeClient('A房主');
  const a2 = await makeClient('A玩家');
  const b1 = await makeClient('B房主');
  const screen = await makeClient('大屏');

  const codeA = await createRoom(a1, '甲');
  await joinRoom(a2, codeA, '乙');
  const codeB = await createRoom(b1, '丙');
  await waitFor(() => (a1.state?.room.players.length === 2 ? true : null), 3000, 'A lobby 2');

  const sjA = await emitAck<OkAck>(screen.socket, 'screen:join', { code: codeA });
  assert(sjA.ok, `screen join A: ${sjA.error}`);
  await waitFor(() => (screen.state?.room.code === codeA ? true : null), 3000, 'screen state A');
  assert((await health()).screens >= 1, 'health.screens should be >= 1');

  const sjB = await emitAck<OkAck>(screen.socket, 'screen:join', { code: codeB });
  assert(sjB.ok, `screen join B: ${sjB.error}`);
  await waitFor(() => (screen.state?.room.code === codeB ? true : null), 3000, 'screen state B');

  const before = screen.states.length;
  assert((await emitAck<OkAck>(a1.socket, 'room:config', { config: { drawTime: 45 } })).ok, 'A config');
  await sleep(350);
  assert(
    !screen.states.slice(before).some((s) => s.room.code === codeA),
    'screen still receives old room A state after switching to B',
  );
  assert((await emitAck<OkAck>(b1.socket, 'room:config', { config: { drawTime: 45 } })).ok, 'B config');
  await waitFor(
    () => (screen.state?.room.code === codeB && screen.state.room.config.drawTime === 45 ? true : null),
    3000,
    'screen receives B config',
  );

  // 让 A 开局并画一笔，大屏（已切到 B）不应收到 A 的 draw:op
  assert((await emitAck<OkAck>(a1.socket, 'game:start', {})).ok, 'A start');
  await waitFor(
    () => (a1.state?.room.phase === 'choosing' && a2.state?.room.phase === 'choosing' ? true : null),
    5000,
    'A choosing',
  );
  const drawerA = a1.state?.you?.isDrawer ? a1 : a2;
  assert(drawerA.state?.room.choices?.length === 3, 'A drawer has choices');
  assert((await emitAck<OkAck>(drawerA.socket, 'game:choose', { index: 0 })).ok, 'A choose');
  await waitFor(() => (drawerA.state?.room.phase === 'drawing' ? true : null), 3000, 'A drawing');
  drawerA.socket.emit('draw:op', { op: 'start', id: 'x', color: '#211C17', size: 14, tool: 'pen', pt: [0.5, 0.5] });
  const otherA = drawerA === a1 ? a2 : a1;
  await waitFor(() => otherA.ops.some((o) => o.op === 'start'), 3000, 'A other receives draw op');
  await sleep(150);
  assert(!screen.ops.some((o) => o.op === 'start'), 'screen on B received A draw:op');
  console.log('   ok');

  console.log('2) 非法建房参数不会把玩家从原房间踢掉');
  const bad = await emitAck<CreateAck>(b1.socket, 'room:create', { name: '', avatar: '🐶' });
  assert(!bad.ok, 'empty name create should fail');
  const c2 = await emitAck<OkAck>(b1.socket, 'room:config', { config: { drawTime: 60, difficulty: 'hard', rounds: 1 } });
  assert(c2.ok, `b1 should still be host in room B: ${c2.error}`);
  await waitFor(() => (b1.state?.room.config.difficulty === 'hard' ? true : null), 3000, 'B hard config');
  console.log('   ok');

  console.log('3) 困难难度只出 diff=3 的烧脑词');
  const b2 = await makeClient('B玩家');
  await joinRoom(b2, codeB, '丁');
  await waitFor(() => (b1.state?.room.players.length === 2 ? true : null), 3000, 'B lobby 2');
  assert((await emitAck<OkAck>(b1.socket, 'game:start', {})).ok, 'B start');
  await waitFor(
    () => (b1.state?.room.phase === 'choosing' && b2.state?.room.phase === 'choosing' ? true : null),
    5000,
    'B choosing',
  );
  const drawerB = b1.state?.you?.isDrawer ? b1 : b2;
  const choicesB = drawerB.state?.room.choices ?? [];
  assert(choicesB.length === 3, 'B drawer has 3 choices');
  assert(choicesB.every((c) => c.diff === 3), `hard mode gave non-hard words: ${choicesB.map((c) => `${c.w}(${c.diff})`).join(',')}`);
  console.log(`   choices = ${choicesB.map((c) => c.w).join(' / ')}`);

  console.log('4) 玩家全部离开后旁观者接任房主；有人重连后可以开下一局');
  const c = await makeClient('C房主');
  const d = await makeClient('D玩家');
  const codeC = await createRoom(c, '戊');
  await joinRoom(d, codeC, '己');
  await waitFor(() => (c.state?.room.players.length === 2 ? true : null), 3000, 'C lobby 2');
  assert((await emitAck<OkAck>(c.socket, 'room:config', { config: { drawTime: 45, difficulty: 'easy', rounds: 1 } })).ok, 'C config');
  assert((await emitAck<OkAck>(c.socket, 'game:start', {})).ok, 'C start');
  await waitFor(() => (c.state?.room.phase === 'choosing' ? true : null), 5000, 'C choosing');

  const spec = await makeClient('旁观者');
  await joinRoom(spec, codeC, '庚');
  await waitFor(() => (spec.state?.you?.spectator === true ? true : null), 3000, 'spec spectator');
  assert(spec.state?.room.phase !== 'lobby', 'spectator should join mid-game');

  await emitAck<OkAck>(c.socket, 'room:leave', {});
  await emitAck<OkAck>(d.socket, 'room:leave', {});
  const ended = await waitFor(
    () => (spec.state?.room.phase === 'gameEnd' && spec.state.room.result ? spec.state : null),
    6000,
    'C gameEnd',
  );
  assert(ended.you?.isHost === true, 'connected spectator should take over as host');
  assert(ended.you?.spectator === true, 'spectator flag remains until next game');

  // D 用原凭证重连回房间（仍保持当前房主 = 旁观者）
  const d2 = await makeClient('D重连');
  const rj = await emitAck<OkAck>(d2.socket, 'room:rejoin', { code: codeC, playerId: d.playerId, token: d.token });
  assert(rj.ok, `D rejoin: ${rj.error}`);
  await waitFor(() => (spec.state?.room.players.find((p) => p.id === d.playerId)?.connected === true ? true : null), 3000, 'D connected');
  assert(spec.state?.room.hostId === spec.playerId, 'host should stay with spectator');

  const again = await emitAck<OkAck>(spec.socket, 'game:restart', { toLobby: false });
  assert(again.ok, `spectator host restart failed: ${again.error}`);
  const restarted = await waitFor(
    () => (spec.state && (spec.state.room.phase === 'choosing' || spec.state.room.phase === 'drawing') ? spec.state : null),
    5000,
    'restart choosing',
  );
  assert(restarted.you?.isHost === true && restarted.you?.spectator === false, 'spectator host should now be a player');
  assert(restarted.room.players.filter((p) => !p.spectator).length === 2, 'two active players in new game');
  console.log('   ok');

  // 清理：断开大屏后 screens 计数归零（该大屏所在房间 B 此时在游戏中）
  screen.socket.disconnect();
  await sleep(200);
  const h = await health();
  assert(h.screens === 0, `screens should be 0 after disconnect, got ${h.screens}`);

  console.log('\n✅ ALL FIX CHECKS PASSED');
  for (const cl of [a1, a2, b1, b2, c, d, d2, spec]) cl.socket.disconnect();
  process.exit(0);
}

main().catch((e) => {
  console.error('\n❌ FIX SIMULATION FAILED:', e);
  process.exit(1);
});
