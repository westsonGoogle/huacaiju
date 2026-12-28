/**
 * 无头对局模拟：3 个 socket 客户端跑完整一局（选词 → 作画 → 抢答 → 结算 → 再来一局）
 * 用法：先启动 server（默认 http://localhost:3010），再 npx tsx scripts/simulate.ts
 */
import { io, type Socket } from 'socket.io-client';
import type {
  CreateAck,
  DrawOp,
  FeedItem,
  GuessAck,
  JoinAck,
  OkAck,
  StatePayload,
} from '../shared/types';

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
  name: string;
  socket: Socket;
  state: StatePayload | null;
  playerId: string;
  token: string;
  ops: DrawOp[];
  feeds: FeedItem[];
}

function makeClient(name: string): Promise<C> {
  return new Promise((resolve, reject) => {
    const socket = io(URL, { transports: ['websocket'], forceNew: true, reconnection: false });
    const c: C = { name, socket, state: null, playerId: '', token: '', ops: [], feeds: [] };
    socket.on('room:state', (p: StatePayload) => {
      c.state = p;
    });
    socket.on('draw:op', (op: DrawOp) => c.ops.push(op));
    socket.on('feed:new', (f: FeedItem) => c.feeds.push(f));
    socket.on('connect', () => resolve(c));
    socket.on('connect_error', (e) => reject(e));
    setTimeout(() => reject(new Error('connect timeout')), 5000);
  });
}

async function main(): Promise<void> {
  const c1 = await makeClient('甲');
  const c2 = await makeClient('乙');
  const c3 = await makeClient('丙');
  const clients = [c1, c2, c3];

  console.log('1) 建房 / 加房 / 锁配置');
  const a1 = await emitAck<CreateAck>(c1.socket, 'room:create', { name: '甲', avatar: '🐶' });
  assert(a1.ok && a1.code && a1.playerId && a1.token, `create failed: ${a1.error}`);
  c1.playerId = a1.playerId!;
  c1.token = a1.token!;
  const code = a1.code!;
  assert(/^\d{4}$/.test(code), 'room code is 4 digits');

  const j2 = await emitAck<JoinAck>(c2.socket, 'room:join', { code, name: '乙', avatar: '🐱' });
  assert(j2.ok && !j2.spectator, `join 2 failed: ${j2.error}`);
  c2.playerId = j2.playerId!;
  c2.token = j2.token!;
  const j3 = await emitAck<JoinAck>(c3.socket, 'room:join', { code, name: '丙', avatar: '🐼' });
  assert(j3.ok && !j3.spectator, `join 3 failed: ${j3.error}`);
  c3.playerId = j3.playerId!;
  c3.token = j3.token!;

  // 重名应被拒绝
  const dup = await emitAck<JoinAck>(c2.socket, 'room:join', { code, name: '甲', avatar: '🐶' });
  assert(!dup.ok, 'duplicate name should be rejected');

  const lobby = await waitFor(
    () => (c1.state?.room.phase === 'lobby' && c1.state.room.players.length === 3 ? c1.state.room : null),
    4000,
    'lobby 3 players',
  );
  assert(lobby.players.filter((p) => p.isHost).length === 1, 'one host');
  assert(c1.state?.you?.isHost === true && c2.state?.you?.isHost === false, 'you.isHost');
  assert(c1.state?.room.hostId === c1.playerId, 'hostId is c1');

  // 非房主不能改配置
  const badCfg = await emitAck<OkAck>(c2.socket, 'room:config', { config: { drawTime: 45 } });
  assert(!badCfg.ok, 'non-host cannot change config');
  const cfg = await emitAck<OkAck>(c1.socket, 'room:config', { config: { drawTime: 45, rounds: 1, difficulty: 'easy' } });
  assert(cfg.ok, 'host can change config');
  await waitFor(() => (c1.state?.room.config.drawTime === 45 ? true : null), 3000, 'config applied');

  // 非房主不能开局
  const badStart = await emitAck<OkAck>(c3.socket, 'game:start', {});
  assert(!badStart.ok, 'non-host cannot start');

  console.log('2) 开局');
  const start = await emitAck<OkAck>(c1.socket, 'game:start', {});
  assert(start.ok, `start failed: ${start.error}`);

  let turns = 0;
  let totalOpsChecked = 0;
  let totalFeedsChecked = 0;

  for (let guard = 0; guard < 10; guard++) {
    const s = await waitFor(
      () => {
        const ph = c1.state?.room.phase;
        return ph === 'choosing' || ph === 'gameEnd' ? c1.state!.room : null;
      },
      12_000,
      'next turn',
    );
    if (s.phase === 'gameEnd') break;
    turns++;

    const drawerId = s.drawer?.id;
    assert(drawerId, 'drawer exists');
    const drawer = clients.find((c) => c.playerId === drawerId)!;
    const guessers = clients.filter((c) => c.playerId !== drawerId);
    assert(guessers.length === 2, 'two guessers');

    // 选词阶段：只有画手看得到 choices / word
    const dRoom = await waitFor(
      () => (drawer.state?.room.phase === 'choosing' && drawer.state.room.choices ? drawer.state.room : null),
      3000,
      'drawer choosing state',
    );
    assert(dRoom.choices!.length === 3, 'drawer sees 3 choices');
    assert(dRoom.word === null, 'word hidden while choosing');
    await waitFor(
      () =>
        guessers.every(
          (g) => g.state?.room.phase === 'choosing' && g.state.room.turnIndex === dRoom.turnIndex,
        ),
      3000,
      'guessers choosing state',
    );
    for (const g of guessers) {
      assert(g.state!.room.choices === null, 'choices hidden from guessers');
      assert(g.state!.room.word === null, 'word hidden from guessers');
      assert(g.state!.you?.isDrawer === false, 'you.isDrawer false for guesser');
    }
    assert(drawer.state?.you?.isDrawer === true, 'you.isDrawer true for drawer');

    // 画手换一批一次，再选第一个
    const rr = await emitAck<OkAck>(drawer.socket, 'game:reroll', {});
    assert(rr.ok, 'reroll ok');
    await waitFor(() => (drawer.state?.room.rerollLeft === 0 ? true : null), 3000, 'reroll applied');
    const rr2 = await emitAck<OkAck>(drawer.socket, 'game:reroll', {});
    assert(!rr2.ok, 'second reroll rejected');

    const chosen = drawer.state!.room.choices![0].w;
    const pick = await emitAck<OkAck>(drawer.socket, 'game:choose', { index: 0 });
    assert(pick.ok, `choose failed: ${pick.error}`);

    const drawing = await waitFor(
      () => (drawer.state?.room.phase === 'drawing' && drawer.state.room.word ? drawer.state.room : null),
      3000,
      'drawing',
    );
    const word = drawing.word!;
    assert(word === chosen, 'chosen word matches');
    const beforeScores = new Map(drawing.players.map((p) => [p.id, p.score]));
    await waitFor(
      () => guessers.every((g) => g.state?.room.phase === 'drawing'),
      3000,
      'guessers drawing state',
    );
    for (const g of guessers) {
      const gr = g.state!.room;
      assert(gr.phase === 'drawing', 'guesser phase drawing');
      assert(gr.word === null, 'guesser cannot see word');
      assert(gr.wordHint && gr.wordHint.len === Array.from(word).length, 'guesser sees wordHint len');
      assert(gr.choices === null, 'guesser choices null');
    }

    // 画板同步：画手发笔画，其他人应收到 start + points
    for (const g of guessers) g.ops = [];
    drawer.socket.emit('draw:op', { op: 'start', id: `s${turns}`, color: '#FF5A3C', size: 14, tool: 'pen', pt: [0.2, 0.2] });
    drawer.socket.emit('draw:op', { op: 'points', id: `s${turns}`, pts: [[0.3, 0.3], [0.4, 0.35], [0.5, 0.3]] });
    await waitFor(() => guessers.every((g) => g.ops.length >= 2), 3000, 'draw ops broadcast');
    for (const g of guessers) {
      assert(g.ops[0].op === 'start' && g.ops[1].op === 'points', 'draw op order');
    }
    totalOpsChecked++;

    // 画手不能猜自己的词
    const selfGuess = await emitAck<GuessAck>(drawer.socket, 'guess', { text: word });
    assert(!selfGuess.ok, 'drawer cannot guess');

    // 错误猜测：广播 feed、不结束回合
    for (const c of clients) c.feeds = [];
    const [gA, gB] = guessers;
    // 带宽限制：等 250ms 免得 cooldown
    await new Promise((r) => setTimeout(r, 260));
    const wrong = await emitAck<GuessAck>(gA.socket, 'guess', { text: '肯定不是这个' });
    assert(wrong.ok && wrong.correct === false, `wrong guess: ${JSON.stringify(wrong)}`);
    await waitFor(() => c1.state?.room.phase === 'drawing' && c1.feeds.some((f) => f.text === '肯定不是这个'), 3000, 'wrong feed');
    assert(gA.state?.room.phase === 'drawing', 'still drawing after wrong guess');

    // 正确猜测：立刻结束回合，猜中者与画手加分
    await new Promise((r) => setTimeout(r, 260));
    const right = await emitAck<GuessAck>(gB.socket, 'guess', { text: ` ${word} ` });
    assert(right.ok && right.correct === true, `correct guess: ${JSON.stringify(right)}`);
    assert((right.points ?? 0) > 100, 'points include speed bonus');

    const re = await waitFor(
      () => (c1.state?.room.phase === 'roundEnd' && c1.state.room.lastRound ? c1.state.room : null),
      3000,
      'roundEnd',
    );
    assert(re.lastRound!.word === word, 'revealed word');
    assert(re.lastRound!.reason === 'guessed', 'reason guessed');
    assert(re.lastRound!.winnerId === gB.playerId, 'winner is guesser B');
    assert(re.lastRound!.points && re.lastRound!.points.guesser === right.points, 'points stored');
    assert(re.lastRound!.points!.drawer > 60, 'drawer got points');
    assert(re.word === word, 'word public at roundEnd');
    assert(re.strokes.length === 1 && re.strokes[0].pts.length === 4, 'strokes snapshot synced');
    for (const c of clients) {
      assert(c.feeds.some((f) => f.correct && f.playerId === gB.playerId), 'correct feed item');
    }
    totalFeedsChecked++;

    // 画手/猜中者分数增量检查
    const w = re.players.find((p) => p.id === gB.playerId)!;
    const d = re.players.find((p) => p.id === drawerId)!;
    const wDelta = w.score - (beforeScores.get(gB.playerId) ?? 0);
    const dDelta = d.score - (beforeScores.get(drawerId) ?? 0);
    assert(wDelta === re.lastRound!.points!.guesser, `winner delta ${wDelta} == ${re.lastRound!.points!.guesser}`);
    assert(dDelta === re.lastRound!.points!.drawer, `drawer delta ${dDelta} == ${re.lastRound!.points!.drawer}`);
    // 另外两个没猜中的人分数不变
    for (const p of re.players) {
      if (p.id === gB.playerId || p.id === drawerId) continue;
      assert(p.score === (beforeScores.get(p.id) ?? 0), 'bystander score unchanged');
    }
  }

  assert(turns === 3, `expected 3 turns, got ${turns}`);
  console.log(`3) 对局结束（${turns} 回合，${totalOpsChecked} 次画板同步，${totalFeedsChecked} 次猜词流）`);

  const fin = await waitFor(
    () => (c1.state?.room.phase === 'gameEnd' && c1.state.room.result ? c1.state : null),
    8000,
    'gameEnd',
  );
  const result = fin.room.result!;
  assert(result.players.length === 3, 'result 3 players');
  assert(result.history.length === 3, 'history 3 items');
  assert(result.titles.length === 4, '4 titles');
  const totalScore = result.players.reduce((s, p) => s + p.score, 0);
  assert(totalScore > 0, 'scores > 0');
  assert(result.players[0].score >= result.players[1].score, 'ranked desc');
  for (const p of result.players) {
    assert(p.score > 0, `${p.name} should have points`);
  }
  for (const t of result.titles) {
    assert(result.players.some((p) => p.id === t.playerId), `title ${t.key} points to a player`);
  }
  for (const h of result.history) {
    assert(h.strokes.length === 1, 'history keeps drawing');
    assert(h.points, 'history keeps points');
  }
  console.log('   ranking:', result.players.map((p) => `${p.rank}.${p.name} ${p.score}`).join(' | '));
  console.log('   titles :', result.titles.map((t) => `${t.emoji}${t.title}→${t.name}`).join(' | '));

  console.log('4) 断线重连拿快照');
  c2.socket.disconnect();
  const c2b = await makeClient('乙(重连)');
  const rj = await emitAck<OkAck>(c2b.socket, 'room:rejoin', { code, playerId: c2.playerId, token: c2.token });
  assert(rj.ok, `rejoin failed: ${rj.error}`);
  const snap = await waitFor(() => (c2b.state?.room.phase === 'gameEnd' && c2b.state.room.result ? c2b.state : null), 3000, 'rejoin snapshot');
  assert(snap.you?.id === c2.playerId, 'rejoin maps to same player');
  const badRejoin = await emitAck<OkAck>(c2b.socket, 'room:rejoin', { code, playerId: c2.playerId, token: 'wrong-token' });
  assert(!badRejoin.ok, 'bad token rejected');

  console.log('5) 再来一局 / 回到大厅');
  // 非房主不能重开
  const badAgain = await emitAck<OkAck>(c2b.socket, 'game:restart', { toLobby: false });
  assert(!badAgain.ok, 'non-host cannot restart');
  const again = await emitAck<OkAck>(c1.socket, 'game:restart', { toLobby: false });
  assert(again.ok, `restart failed: ${again.error}`);
  const newGame = await waitFor(
    () => (c1.state?.room.phase === 'choosing' && c1.state.room.turnIndex === 0 && c1.state.room.round === 1 ? c1.state.room : null),
    5000,
    'new game choosing',
  );
  assert(newGame.players.every((p) => p.score === 0 && !p.spectator), 'new game resets scores');
  assert(newGame.config.rounds === 1 && newGame.totalTurns === 3, 'same config 3 total turns');

  console.log('\n✅ ALL SIMULATION CHECKS PASSED');
  for (const c of [...clients, c2b]) c.socket.disconnect();
  process.exit(0);
}

main().catch((e) => {
  console.error('\n❌ SIMULATION FAILED:', e);
  process.exit(1);
});
