/**
 * 新玩法回归：词库分类/自定义词/快捷表情/一笔画/三笔画/限色/接力画/红蓝对抗/卧底/画作投票。
 * 前置：server 已启动（默认 http://localhost:3010）
 */
import { io, type Socket } from 'socket.io-client';
import type {
  CreateAck,
  DrawOp,
  FeedItem,
  GuessAck,
  JoinAck,
  OkAck,
  ReactionItem,
  RoomConfig,
  StatePayload,
} from '../shared/types';

const URL = process.env.SIM_URL || 'http://localhost:3010';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

interface Client {
  name: string;
  socket: Socket;
  state: StatePayload | null;
  ops: DrawOp[];
  feeds: FeedItem[];
  reactions: ReactionItem[];
  playerId: string;
  token: string;
}

function makeClient(name: string): Promise<Client> {
  return new Promise((resolve, reject) => {
    const socket = io(URL, { transports: ['websocket'], forceNew: true, reconnection: false });
    const c: Client = { name, socket, state: null, ops: [], feeds: [], reactions: [], playerId: '', token: '' };
    socket.on('room:state', (p: StatePayload) => {
      c.state = p;
    });
    socket.on('draw:op', (op: DrawOp) => c.ops.push(op));
    socket.on('feed:new', (f: FeedItem) => c.feeds.push(f));
    socket.on('reaction:new', (r: ReactionItem) => c.reactions.push(r));
    socket.on('connect', () => resolve(c));
    socket.on('connect_error', reject);
    setTimeout(() => reject(new Error(`connect timeout: ${name}`)), 5000);
  });
}

async function createRoom(c: Client, name = c.name): Promise<string> {
  const ack = await emitAck<CreateAck>(c.socket, 'room:create', { name, avatar: '🐶' });
  assert(ack.ok && ack.code && ack.playerId && ack.token, `create failed: ${ack.error}`);
  c.playerId = ack.playerId!;
  c.token = ack.token!;
  return ack.code!;
}
async function joinRoom(c: Client, code: string, name = c.name): Promise<JoinAck> {
  const ack = await emitAck<JoinAck>(c.socket, 'room:join', { code, name, avatar: '🐱' });
  assert(ack.ok && ack.playerId && ack.token, `join failed: ${ack.error}`);
  c.playerId = ack.playerId!;
  c.token = ack.token!;
  return ack;
}
async function config(c: Client, patch: Partial<RoomConfig>): Promise<OkAck> {
  return emitAck<OkAck>(c.socket, 'room:config', { config: patch });
}
async function startAndWaitChoosing(clients: Client[], timeout = 8000): Promise<void> {
  const host = clients[0];
  const ack = await emitAck<OkAck>(host.socket, 'game:start', {});
  assert(ack.ok, `start failed: ${ack.error}`);
  await waitFor(
    () => (clients.every((c) => c.state?.room.phase === 'choosing') ? true : null),
    timeout,
    'all choosing',
  );
}
function currentDrawer(clients: Client[]): Client {
  const d = clients.find((c) => c.state?.you?.isDrawer);
  assert(d, 'drawer found');
  return d;
}
async function chooseFirst(drawer: Client, clients: Client[]): Promise<string> {
  assert((await emitAck<OkAck>(drawer.socket, 'game:choose', { index: 0 })).ok, 'choose');
  await waitFor(
    () => (clients.every((c) => c.state?.room.phase === 'drawing') ? true : null),
    5000,
    'all drawing',
  );
  const word = drawer.state?.room.word;
  assert(word, 'drawer sees word');
  return word;
}
function startStroke(c: Client, id: string, color = '#211C17'): void {
  c.socket.emit('draw:op', { op: 'start', id, color, size: 14, tool: 'pen', pt: [0.5, 0.5] });
}

async function testCategoriesAndCustomWords(): Promise<void> {
  console.log('1) 词库分类筛选 + 自定义词库 + 快捷表情');
  const host = await makeClient('分类房主');
  const p2 = await makeClient('分类玩家');
  const code = await createRoom(host, '甲');
  await joinRoom(p2, code, '乙');
  await waitFor(() => (host.state?.room.players.length === 2 ? true : null), 3000, 'lobby 2');

  // 非法分类
  assert(!(await config(host, { categories: ['不存在的分类'] })).ok, 'invalid category should fail');
  // 分类 + 简单 → 网络热梗没有简单词，开局应被拒绝
  assert((await config(host, { difficulty: 'easy', categories: ['网络热梗'] })).ok, 'config heat+easy');
  const badStart = await emitAck<OkAck>(host.socket, 'game:start', {});
  assert(!badStart.ok, 'empty pool combo should fail to start');

  // 自定义词校验
  const add = async (c: Client, word: string): Promise<OkAck> =>
    emitAck<OkAck>(c.socket, 'room:custom-add', { word });
  assert(!(await add(host, '苹果')).ok, 'public word should be rejected');
  assert(!(await add(host, '傻逼')).ok, 'bad word should be rejected');
  assert(!(await add(host, '一二三四五六七')).ok, 'too long custom word should be rejected');
  assert(!(await add(host, 'abc!')).ok, 'punctuation custom word should be rejected');
  assert((await add(p2, '小明的猫')).ok, 'non-host can add custom word');
  assert((await add(host, '公司年会')).ok, 'host can add custom word');
  assert(!(await add(p2, '小明的猫')).ok, 'duplicate custom word should be rejected');
  assert(!(await emitAck<OkAck>(p2.socket, 'room:custom-remove', { word: '小明的猫' })).ok, 'non-host cannot remove');
  await waitFor(() => (host.state?.room.customWords.length === 2 ? true : null), 3000, 'custom words synced');
  for (let i = 0; i < 8; i++) assert((await add(host, `测试词${i}`)).ok, 'fill custom words');
  assert(!(await add(host, '第十一个')).ok, 'custom word limit should be enforced');
  await waitFor(() => (host.state?.room.customWords.length === 10 ? true : null), 3000, '10 custom words');
  assert((await emitAck<OkAck>(host.socket, 'room:custom-remove', { word: '公司年会' })).ok, 'host remove ok');

  // 配置：只选食物 + 简单，保留 9 个自定义词 → 开局后自定义词优先，其余来自食物
  assert((await config(host, { difficulty: 'easy', categories: ['食物'], drawTime: 45, rounds: 1 })).ok, 'config food+easy');
  await waitFor(() => (host.state?.room.config.categories.includes('食物') ? true : null), 3000, 'food config synced');
  await startAndWaitChoosing([host, p2]);
  const drawer = currentDrawer([host, p2]);
  const other = drawer === host ? p2 : host;
  const choices = drawer.state!.room.choices ?? [];
  assert(choices.length === 3, '3 choices');
  assert(choices[0].cat === '自定义', `first choice should be custom, got ${choices[0].w}/${choices[0].cat}`);
  assert(choices.slice(1).every((c) => c.cat === '食物'), 'other choices should be 食物');
  assert(!(await add(host, '开局后加的词')).ok, 'cannot add custom word after start');

  // 快捷表情
  const before = other.reactions.length;
  assert((await emitAck<OkAck>(other.socket, 'reaction:send', { emoji: '😂' })).ok, 'reaction ok');
  await waitFor(() => (host.reactions.length > before ? true : null), 2000, 'reaction broadcast');
  assert(host.reactions[host.reactions.length - 1].label === '笑死', 'reaction label');
  assert(!(await emitAck<OkAck>(other.socket, 'reaction:send', { emoji: '👻' })).ok, 'invalid reaction rejected');
  assert(!(await emitAck<OkAck>(other.socket, 'reaction:send', { emoji: '👏' })).ok, 'reaction cooldown');
  for (const c of [host, p2]) c.socket.disconnect();
  console.log('   ok');
}

async function testStrokeModes(): Promise<void> {
  console.log('2) 一笔画 / 三笔画 / 限色模式 + 变体加分');
  // 一笔画
  {
    const host = await makeClient('一笔画甲');
    const p2 = await makeClient('一笔画乙');
    const code = await createRoom(host);
    await joinRoom(p2, code);
    assert((await config(host, { mode: 'oneStroke', difficulty: 'easy', drawTime: 45, rounds: 1 })).ok, 'oneStroke config');
    await waitFor(() => (host.state?.room.config.mode === 'oneStroke' ? true : null), 3000, 'oneStroke synced');
    await startAndWaitChoosing([host, p2]);
    const drawer = currentDrawer([host, p2]);
    const guesser = drawer === host ? p2 : host;
    const word = await chooseFirst(drawer, [host, p2]);
    startStroke(drawer, 's1');
    await waitFor(() => (guesser.ops.length === 1 ? true : null), 2000, 's1 received');
    startStroke(drawer, 's2');
    drawer.socket.emit('draw:op', { op: 'undo' });
    drawer.socket.emit('draw:op', { op: 'clear' });
    await sleep(200);
    assert(guesser.ops.length === 1 && guesser.ops[0].op === 'start' && guesser.ops[0].id === 's1', 'oneStroke should ignore extra stroke/undo/clear');
    assert((await emitAck<GuessAck>(guesser.socket, 'guess', { text: word })).ok, 'oneStroke guess');
    const re = await waitFor(() => (drawer.state?.room.phase === 'roundEnd' && drawer.state.room.lastRound ? drawer.state.room.lastRound : null), 3000, 'oneStroke roundEnd');
    assert(re.points, 'oneStroke points');
    const remSec = Math.max(0, Math.ceil((45000 - (re.elapsedMs ?? 0)) / 1000));
    assert(re.points!.drawer === 60 + remSec + 20, `oneStroke drawer bonus expected ${60 + remSec + 20}, got ${re.points!.drawer}`);
    assert(re.points!.guesser === 100 + remSec * 2 + 20, `oneStroke guesser bonus expected ${100 + remSec * 2 + 20}, got ${re.points!.guesser}`);
    host.socket.disconnect();
    p2.socket.disconnect();
  }
  // 三笔画
  {
    const host = await makeClient('三笔甲');
    const p2 = await makeClient('三笔乙');
    const code = await createRoom(host);
    await joinRoom(p2, code);
    assert((await config(host, { mode: 'threeStrokes', difficulty: 'easy', drawTime: 45, rounds: 1 })).ok, 'three config');
    await waitFor(() => (host.state?.room.config.mode === 'threeStrokes' ? true : null), 3000, 'three synced');
    await startAndWaitChoosing([host, p2]);
    const drawer = currentDrawer([host, p2]);
    const guesser = drawer === host ? p2 : host;
    await chooseFirst(drawer, [host, p2]);
    for (const id of ['a', 'b', 'c']) startStroke(drawer, id);
    await waitFor(() => (guesser.ops.filter((o) => o.op === 'start').length === 3 ? true : null), 2000, '3 strokes');
    startStroke(drawer, 'd');
    await sleep(150);
    assert(guesser.ops.filter((o) => o.op === 'start').length === 3, '4th stroke should be ignored');
    drawer.socket.emit('draw:op', { op: 'undo' });
    await waitFor(() => (guesser.ops.some((o) => o.op === 'undo') ? true : null), 2000, 'undo allowed');
    startStroke(drawer, 'e');
    await waitFor(() => (guesser.ops.some((o) => o.op === 'start' && o.id === 'e') ? true : null), 2000, 'stroke after undo');
    drawer.socket.emit('draw:op', { op: 'clear' });
    await sleep(150);
    assert(!guesser.ops.some((o) => o.op === 'clear'), 'clear should be ignored in threeStrokes');
    host.socket.disconnect();
    p2.socket.disconnect();
  }
  // 限色
  {
    const host = await makeClient('限色甲');
    const p2 = await makeClient('限色乙');
    const code = await createRoom(host);
    await joinRoom(p2, code);
    assert((await config(host, { mode: 'limitedColors', difficulty: 'easy', drawTime: 45, rounds: 1 })).ok, 'limited config');
    await waitFor(() => (host.state?.room.config.mode === 'limitedColors' ? true : null), 3000, 'limited synced');
    await startAndWaitChoosing([host, p2]);
    const drawer = currentDrawer([host, p2]);
    const guesser = drawer === host ? p2 : host;
    await chooseFirst(drawer, [host, p2]);
    startStroke(drawer, 'green', '#2F9E44');
    await sleep(150);
    assert(guesser.ops.length === 0, 'non-palette color should be rejected');
    startStroke(drawer, 'red', '#FF5A3C');
    await waitFor(() => (guesser.ops.length === 1 && guesser.ops[0].op === 'start' ? true : null), 2000, 'palette color accepted');
    host.socket.disconnect();
    p2.socket.disconnect();
  }
  console.log('   ok');
}

async function testRelay(): Promise<void> {
  console.log('3) 接力画：3 人 2+1 分组、2 人开局被拒、10 秒换棒、仅当前画手可画、接力成员不能猜/解锁提示');
  const c1 = await makeClient('接力甲');
  const c2 = await makeClient('接力乙');
  const c3 = await makeClient('接力丙');
  const code = await createRoom(c1);
  await joinRoom(c2, code, '接力乙');
  assert((await config(c1, { mode: 'relay', difficulty: 'easy', rounds: 1 })).ok, 'relay config');
  await waitFor(() => (c1.state?.room.config.mode === 'relay' ? true : null), 3000, 'relay synced');
  assert(!(await emitAck<OkAck>(c1.socket, 'game:start', {})).ok, 'relay needs >=3 players');
  await joinRoom(c3, code, '接力丙');
  await waitFor(() => (c1.state?.room.players.length === 3 ? true : null), 3000, 'relay lobby 3');
  const clients = [c1, c2, c3];
  await startAndWaitChoosing(clients);
  assert(c1.state?.room.totalTurns === 2, `3 players relay should have 2 turns, got ${c1.state?.room.totalTurns}`);
  assert(c1.state?.room.relay?.count === 2, 'first relay group size 2');
  const drawer1 = currentDrawer(clients);
  const relayOther = clients.find((c) => c.state?.you?.isRelayDrawer && !c.state?.you?.isDrawer);
  assert(relayOther, 'second relay drawer exists');
  const guesser = clients.find((c) => c !== drawer1 && c !== relayOther);
  assert(guesser, 'normal guesser exists');
  const word = await chooseFirst(drawer1, clients);
  assert(drawer1.state?.room.word === word && relayOther.state?.room.word === word, 'relay drawers both see word');
  assert(guesser.state?.room.word === null, 'normal guesser cannot see word');
  assert(drawer1.state?.room.relay?.totalMs === 20_000, 'relay totalMs = 2 * 10s');
  assert(!(await emitAck<OkAck>(relayOther.socket, 'game:hint', {})).ok, 'relay drawer cannot unlock hint');
  await sleep(250);
  assert(!(await emitAck<GuessAck>(relayOther.socket, 'guess', { text: word })).ok, 'relay drawer cannot guess');

  startStroke(drawer1, 'r1');
  await waitFor(() => (guesser.ops.some((o) => o.op === 'start' && o.id === 'r1') ? true : null), 2000, 'first relay stroke');
  // 等待 10 秒自动换棒
  await waitFor(
    () => (relayOther.state?.you?.isDrawer && relayOther.state.room.relay?.index === 1 ? true : null),
    11_500,
    'relay rotation',
  );
  assert(drawer1.state?.you?.isDrawer === false && drawer1.state?.you?.isRelayDrawer === true, 'first drawer handed over');
  startStroke(drawer1, 'r-old');
  startStroke(relayOther, 'r2');
  await waitFor(() => (guesser.ops.some((o) => o.op === 'start' && o.id === 'r2') ? true : null), 2000, 'second relay stroke');
  await sleep(150);
  assert(!guesser.ops.some((o) => o.op === 'start' && o.id === 'r-old'), 'old drawer cannot draw after handover');

  await sleep(250);
  assert((await emitAck<GuessAck>(guesser.socket, 'guess', { text: word })).ok, 'guesser correct in relay');
  const re = await waitFor(
    () => (guesser.state?.room.phase === 'roundEnd' && guesser.state.room.lastRound ? guesser.state.room.lastRound : null),
    3000,
    'relay roundEnd',
  );
  assert(re.drawerName.includes(drawer1.name) && re.drawerName.includes(relayOther.name), `relay drawerName: ${re.drawerName}`);
  assert(re.points?.drawer && re.points.drawer > 60, 'relay drawer points total');
  for (const c of clients) c.socket.disconnect();
  console.log('   ok');
}

async function testUndercover(): Promise<void> {
  console.log('4) 卧底模式：1 名卧底看到答案但不能直接猜中，猜中后揭晓身份');
  const cs = [await makeClient('卧底甲'), await makeClient('卧底乙'), await makeClient('卧底丙')];
  const code = await createRoom(cs[0]);
  await joinRoom(cs[1], code, '卧底乙');
  await joinRoom(cs[2], code, '卧底丙');
  assert((await config(cs[0], { mode: 'undercover', difficulty: 'easy', rounds: 1, drawTime: 45 })).ok, 'undercover config');
  await waitFor(() => (cs[0].state?.room.config.mode === 'undercover' ? true : null), 3000, 'undercover synced');
  await startAndWaitChoosing(cs);
  const drawer = currentDrawer(cs);
  const others = cs.filter((c) => c !== drawer);
  const word = await chooseFirst(drawer, cs);
  const spy = others.find((c) => c.state?.you?.isUndercover);
  const normal = others.find((c) => !c.state?.you?.isUndercover);
  assert(spy && normal, 'one undercover and one normal guesser');
  assert(spy.state?.room.word === word, 'undercover sees the word');
  assert(normal.state?.room.word === null, 'normal guesser does not see word');
  assert(drawer.state?.you?.isUndercover === false, 'drawer is not undercover');
  assert(!(await emitAck<OkAck>(spy.socket, 'game:hint', {})).ok, 'undercover cannot unlock hint');
  await sleep(250);
  const direct = await emitAck<GuessAck>(spy.socket, 'guess', { text: word });
  assert(!direct.ok && /卧底/.test(direct.error ?? ''), `undercover direct guess should be rejected: ${JSON.stringify(direct)}`);
  await sleep(250);
  const mislead = await emitAck<GuessAck>(spy.socket, 'guess', { text: '乱猜一个' });
  assert(mislead.ok && mislead.correct === false, 'undercover can send wrong guess');
  await sleep(250);
  assert((await emitAck<GuessAck>(normal.socket, 'guess', { text: word })).ok, 'normal guesser correct');
  const re = await waitFor(
    () => (normal.state?.room.phase === 'roundEnd' && normal.state.room.lastRound ? normal.state.room.lastRound : null),
    3000,
    'undercover roundEnd',
  );
  assert(re.undercover?.id === spy.playerId, 'roundEnd reveals undercover');
  assert(re.undercover?.success === false && re.undercover?.points === 0, 'undercover failed');
  for (const c of cs) c.socket.disconnect();
  console.log('   ok');
}

async function testVotesAndTitles(): Promise<void> {
  console.log('5) 每回合画作投票 + 结算画作称号');
  const host = await makeClient('投票甲');
  const p2 = await makeClient('投票乙');
  const code = await createRoom(host);
  await joinRoom(p2, code, '投票乙');
  assert((await config(host, { difficulty: 'easy', rounds: 1, drawTime: 45 })).ok, 'vote config');
  await waitFor(() => (host.state?.room.config.rounds === 1 ? true : null), 3000, 'vote config synced');
  const clients = [host, p2];
  await startAndWaitChoosing(clients);

  let turn = 0;
  let firstDrawerId = '';
  let firstWord = '';
  let secondDrawerId = '';
  let secondWord = '';
  while (turn < 2) {
    if (turn > 0) {
      await waitFor(
        () => (clients.every((c) => c.state?.room.phase === 'choosing') ? true : null),
        9000,
        `turn ${turn + 1} choosing`,
      );
    }
    const drawer = currentDrawer(clients);
    const guesser = drawer === host ? p2 : host;
    const word = await chooseFirst(drawer, clients);
    if (turn === 0) {
      firstDrawerId = drawer.playerId;
      firstWord = word;
    } else {
      secondDrawerId = drawer.playerId;
      secondWord = word;
    }
    await sleep(260);
    assert((await emitAck<GuessAck>(guesser.socket, 'guess', { text: word })).ok, 'guess for voting');
    await waitFor(
      () => (clients.every((c) => c.state?.room.phase === 'roundEnd') ? true : null),
      3000,
      'roundEnd for voting',
    );
    if (turn === 0) {
      assert((await emitAck<OkAck>(host.socket, 'game:vote', { tag: 'funny' })).ok, 'host vote funny');
      assert((await emitAck<OkAck>(p2.socket, 'game:vote', { tag: 'funny' })).ok, 'p2 vote funny');
      assert(!(await emitAck<OkAck>(host.socket, 'game:vote', { tag: 'abstract' })).ok, 'duplicate vote rejected');
      await waitFor(
        () => (host.state?.room.lastRound?.votes.funny === 2 && p2.state?.room.lastRound?.votes.abstract === 0 ? true : null),
        3000,
        'vote counts synced',
      );
      assert(host.state?.you?.vote === 'funny', 'you.vote reflects own vote');
    } else {
      assert((await emitAck<OkAck>(host.socket, 'game:vote', { tag: 'favorite' })).ok, 'host vote favorite');
      assert((await emitAck<OkAck>(p2.socket, 'game:vote', { tag: 'abstract' })).ok, 'p2 vote abstract');
      await waitFor(() => (host.state?.room.lastRound?.votes.favorite === 1 ? true : null), 3000, 'turn2 votes');
    }
    turn++;
  }
  const end = await waitFor(
    () => (clients.every((c) => c.state?.room.phase === 'gameEnd' && c.state.room.result) ? host.state : null),
    9000,
    'gameEnd after voting',
  );
  const result = end!.room.result!;
  assert(result.history[0]?.votes.funny === 2, 'result.history[0].votes.funny === 2');
  assert(result.history[1]?.votes.favorite === 1 && result.history[1]?.votes.abstract === 1, 'result.history[1].votes updated');
  const funny = result.titles.find((t) => t.key === 'funny');
  assert(funny, 'funny title awarded');
  assert(funny!.playerId === firstDrawerId && funny!.desc.includes(firstWord), 'funny title points to turn1 artwork');
  const favorite = result.titles.find((t) => t.key === 'favorite');
  const abstract = result.titles.find((t) => t.key === 'abstract');
  assert(favorite && favorite.playerId === secondDrawerId && favorite.desc.includes(secondWord), 'favorite title for turn2 artwork');
  assert(abstract && abstract.playerId === secondDrawerId && abstract.desc.includes(secondWord), 'abstract title for turn2 artwork');
  for (const c of clients) c.socket.disconnect();
  console.log('   ok');
}

async function testTeamBattle(): Promise<void> {
  console.log('6) 红蓝对抗：至少 4 人、分队均衡、交替出场、队伍总分与获胜方');
  const cs = [
    await makeClient('红蓝甲'),
    await makeClient('红蓝乙'),
    await makeClient('红蓝丙'),
    await makeClient('红蓝丁'),
  ];
  const code = await createRoom(cs[0]);
  await joinRoom(cs[1], code, '红蓝乙');
  await joinRoom(cs[2], code, '红蓝丙');
  assert((await config(cs[0], { mode: 'teamBattle', difficulty: 'easy', rounds: 1, drawTime: 45 })).ok, 'team config');
  await waitFor(() => (cs[0].state?.room.config.mode === 'teamBattle' ? true : null), 3000, 'team synced');
  assert(!(await emitAck<OkAck>(cs[0].socket, 'game:start', {})).ok, 'teamBattle needs >=4 players');
  await joinRoom(cs[3], code, '红蓝丁');
  await waitFor(() => (cs[0].state?.room.players.length === 4 ? true : null), 3000, 'team lobby 4');

  await startAndWaitChoosing(cs);
  const players = cs[0].state!.room.players;
  assert(players.filter((p) => p.team === 'red').length === 2 && players.filter((p) => p.team === 'blue').length === 2, 'balanced teams');
  assert(cs[0].state?.room.teamScores?.red === 0 && cs[0].state?.room.teamScores?.blue === 0, 'initial team scores');
  assert(cs[0].state?.room.totalTurns === 4, '4 turns in team battle');

  // 轮流由不同队的人画：从状态里按回合检查当前画手队伍
  let prevTeam: string | null = null;
  for (let t = 0; t < 4; t++) {
    if (t > 0) {
      await waitFor(
        () => (cs.every((c) => c.state?.room.phase === 'choosing') ? true : null),
        10_000,
        `team turn ${t + 1} choosing`,
      );
    }
    const drawer = currentDrawer(cs);
    const team = drawer.state?.you?.team;
    assert(team, 'drawer has team');
    if (prevTeam) assert(prevTeam !== team, 'team drawers alternate each turn');
    prevTeam = team;
    const guesser = cs.find((c) => c !== drawer && c.state?.you?.team === team && c.state?.you?.isDrawer === false) ?? cs.find((c) => c !== drawer);
    assert(guesser, 'guesser exists');
    const word = await chooseFirst(drawer, cs);
    const beforeScores = { ...drawer.state!.room.teamScores! };
    await sleep(260);
    assert((await emitAck<GuessAck>(guesser.socket, 'guess', { text: word })).ok, `team guess turn ${t + 1}`);
    const scores = await waitFor(
      () => {
        const s = drawer.state?.room.teamScores;
        return s && (s.red !== beforeScores.red || s.blue !== beforeScores.blue) ? s : null;
      },
      3000,
      'team score updated',
    );
    assert(scores.red + scores.blue > beforeScores.red + beforeScores.blue, 'team total increased');
  }
  const end = await waitFor(
    () => (cs.every((c) => c.state?.room.phase === 'gameEnd' && c.state.room.result) ? cs[0].state : null),
    10_000,
    'team gameEnd',
  );
  const result = end!.room.result!;
  assert(result.teamScores && result.teamScores.red === end!.room.teamScores?.red, 'result teamScores matches live');
  const expectWinner = result.teamScores!.red === result.teamScores!.blue ? null : result.teamScores!.red > result.teamScores!.blue ? 'red' : 'blue';
  assert(result.winnerTeam === expectWinner, 'winnerTeam matches teamScores');
  for (const c of cs) c.socket.disconnect();
  console.log(`   ok (red ${result.teamScores!.red} : ${result.teamScores!.blue} blue)`);
}

async function main(): Promise<void> {
  await testCategoriesAndCustomWords();
  await testStrokeModes();
  await testUndercover();
  await testRelay();
  await testVotesAndTitles();
  await testTeamBattle();
  console.log('\n✅ ALL FEATURE CHECKS PASSED');
  process.exit(0);
}

main().catch((e) => {
  console.error('\n❌ FEATURE SIMULATION FAILED:', e);
  process.exit(1);
});
