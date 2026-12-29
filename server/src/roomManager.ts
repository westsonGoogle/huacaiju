import { randomBytes, randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Server, Socket } from 'socket.io';
import {
  AVATARS,
  CHOOSE_MS,
  COLORS,
  DIFFICULTY_FILTER,
  DIFFICULTY_OPTIONS,
  DRAWER_GRACE_MS,
  GUESS_MAX,
  MAX_PLAYERS,
  MAX_SPECTATORS,
  NAME_MAX,
  REROLL_LIMIT,
  ROUND_END_MS,
  ROUND_OPTIONS,
  STROKE_SIZES,
  TIME_OPTIONS,
} from '../../shared/constants';
import { WORD_BANK, WORDS } from '../../shared/words';
import type {
  CreateAck,
  Difficulty,
  DrawOp,
  DrawTime,
  FeedItem,
  GameResult,
  GuessAck,
  HistoryItem,
  JoinAck,
  LastRound,
  OkAck,
  PlayerPublic,
  PlayerResult,
  RoomConfig,
  RoomState,
  Rounds,
  StatePayload,
  Stroke,
  TitleAward,
  Tool,
  TurnHint,
  WordEntry,
  YouState,
} from '../../shared/types';
import { HINT_LABEL, pinyinInitials } from './hint';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || path.resolve(__dirname, '../../data');

const MAX_STROKES = 500;
const MAX_PTS_PER_STROKE = 3000;
const MAX_PTS_PER_BATCH = 256;
const FEED_LIMIT = 20;
const MIN_PLAYERS = 2;
const GUESS_COOLDOWN_MS = 220;
const HINT_COOLDOWN_MS = 800;

const BAD_WORDS = [
  '操你', '草泥马', '傻逼', '傻b', '煞笔', '婊子', '贱人', '他妈的', '妈的', '去死',
  'fuck', 'shit', 'bitch', '约炮', '黄片', '赌博', '毒品', '自杀',
];

// ───────────────────────── 小工具 ─────────────────────────

function fail(message: string): never {
  const e = new Error(message);
  (e as Error & { expected?: boolean }).expected = true;
  throw e;
}

function rid(bytes = 6): string {
  return randomBytes(bytes).toString('hex');
}

function token(): string {
  return randomBytes(18).toString('base64url');
}

function shuffle<T>(arr: readonly T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function clamp01(n: number): number {
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
}

function round4(n: number): number {
  return Math.round(clamp01(n) * 10000) / 10000;
}

function opNumber(n: unknown): number {
  return typeof n === 'number' ? n : Number.NaN;
}

function chan(code: string): string {
  return `room:${code}`;
}

function watch(code: string): string {
  return `watch:${code}`;
}

function hasBadWord(s: string): boolean {
  const low = s.toLowerCase();
  return BAD_WORDS.some((b) => low.includes(b));
}

function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let s = raw
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  s = Array.from(s).slice(0, NAME_MAX).join('');
  return s;
}

function cleanGuessText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let s = raw
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  s = Array.from(s).slice(0, GUESS_MAX).join('');
  if (hasBadWord(s)) return '';
  return s;
}

function normalizeGuess(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[.,，。!！?？、~～…"'“”‘’()（）\[\]【】{}<>《》:：;；\-—_·]/g, '');
}

function diffOk(diff: 1 | 2 | 3, config: Difficulty): boolean {
  return DIFFICULTY_FILTER[config].includes(diff);
}

function avg(arr: number[]): number {
  if (!arr.length) return Number.POSITIVE_INFINITY;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function cloneStrokes(strokes: Stroke[]): Stroke[] {
  return strokes.map((s) => ({ ...s, pts: s.pts.map((p) => [p[0], p[1]] as [number, number]) }));
}

// ───────────────────────── 内部数据结构 ─────────────────────────

interface PlayerInternal extends PlayerPublic {
  token: string;
  socketId: string | null;
  joinedAt: number;
  disconnectedAt: number | null;
  correctMs: number[];
  drawGuessMs: number[];
  lastGuessAt: number;
  /** 上次申请解锁提示的时间（防刷） */
  lastHintAt: number;
}

interface TurnInternal {
  drawerId: string;
  choices: WordEntry[];
  rerollLeft: number;
  word: WordEntry | null;
  /** 看广告解锁的公开提示；新回合会重置为 null */
  hint: TurnHint | null;
  drawingMs: number;
  deadline: number | null;
  paused: { remainingMs: number; resumeAt: number } | null;
  strokes: Stroke[];
  feed: FeedItem[];
}

interface RoomInternal {
  code: string;
  createdAt: number;
  updatedAt: number;
  phase: RoomState['phase'];
  config: RoomConfig;
  players: PlayerInternal[];
  hostId: string | null;
  order: string[];
  turnQueue: string[];
  turnIndex: number;
  history: HistoryItem[];
  lastRound: LastRound | null;
  result: GameResult | null;
  usedWords: Set<string>;
  turn: TurnInternal | null;
  timer: NodeJS.Timeout | null;
}

interface SockData {
  code?: string;
  playerId?: string;
  screen?: boolean;
}

// ───────────────────────── 房间管理 ─────────────────────────

export class RoomManager {
  private rooms = new Map<string, RoomInternal>();
  private io: Server;
  private pruneTimer: NodeJS.Timeout;

  constructor(io: Server) {
    this.io = io;
    this.register();
    this.pruneTimer = setInterval(() => this.prune(), 30_000);
    if (typeof this.pruneTimer.unref === 'function') this.pruneTimer.unref();
  }

  stats(): { rooms: number; players: number; screens: number } {
    let players = 0;
    let screens = 0;
    for (const room of this.rooms.values()) {
      players += room.players.filter((p) => p.connected).length;
      screens += this.io.sockets.adapter.rooms.get(watch(room.code))?.size ?? 0;
    }
    return { rooms: this.rooms.size, players, screens };
  }

  // ───────────── socket 入口 ─────────────

  private register(): void {
    this.io.on('connection', (socket: Socket) => {
      socket.on('room:create', (payload: unknown, ack?: unknown) =>
        this.ack(ack, () => this.createRoom(socket, payload)),
      );
      socket.on('room:join', (payload: unknown, ack?: unknown) =>
        this.ack(ack, () => this.joinRoom(socket, payload)),
      );
      socket.on('room:rejoin', (payload: unknown, ack?: unknown) =>
        this.ack(ack, () => this.rejoinRoom(socket, payload)),
      );
      socket.on('screen:join', (payload: unknown, ack?: unknown) =>
        this.ack(ack, () => this.screenJoin(socket, payload)),
      );
      socket.on('room:leave', (_payload: unknown, ack?: unknown) =>
        this.ack(ack, () => this.leaveRoom(socket)),
      );
      socket.on('room:config', (payload: unknown, ack?: unknown) =>
        this.ack(ack, () => this.setConfig(socket, payload)),
      );
      socket.on('game:start', (_payload: unknown, ack?: unknown) =>
        this.ack(ack, () => this.startGame(socket)),
      );
      socket.on('game:choose', (payload: unknown, ack?: unknown) =>
        this.ack(ack, () => this.chooseWord(socket, payload)),
      );
      socket.on('game:reroll', (_payload: unknown, ack?: unknown) =>
        this.ack(ack, () => this.rerollWords(socket)),
      );
      // 用户在客户端看完激励广告后调用；服务端只负责发放「本回合提示」奖励
      socket.on('game:hint', (_payload: unknown, ack?: unknown) =>
        this.ack(ack, () => this.unlockHint(socket)),
      );
      socket.on('game:restart', (payload: unknown, ack?: unknown) =>
        this.ack(ack, () => this.restartGame(socket, payload)),
      );
      socket.on('guess', (payload: unknown, ack?: unknown) =>
        this.ack(ack, () => this.guess(socket, payload)),
      );
      socket.on('draw:op', (payload: unknown) => this.drawOp(socket, payload));
      socket.on('disconnect', () => this.onDisconnect(socket));
    });
  }

  private ack(ack: unknown, fn: () => unknown): void {
    try {
      const res = fn();
      if (typeof ack === 'function') ack(res);
    } catch (e) {
      const err = e as Error & { expected?: boolean };
      if (!err.expected) console.error('[room] unexpected error:', err);
      if (typeof ack === 'function') {
        // 预期内的业务错误原样提示；未预期异常不把内部堆栈/信息暴露给客户端
        ack({ ok: false, error: err.expected ? err.message || '操作失败' : '服务器开小差了，请重试' });
      }
    }
  }

  private sd(socket: Socket): SockData {
    return socket.data as SockData;
  }

  private requireActor(socket: Socket): { room: RoomInternal; player: PlayerInternal } {
    const { code, playerId } = this.sd(socket);
    if (!code || !playerId) fail('你还没有加入房间');
    const room = this.rooms.get(code);
    if (!room) fail('房间不存在或已解散');
    const player = room.players.find((p) => p.id === playerId);
    if (!player) fail('你已不在这个房间里');
    return { room, player };
  }

  private pickAvatar(raw: unknown): string {
    return typeof raw === 'string' && AVATARS.includes(raw) ? raw : AVATARS[randomInt(AVATARS.length)];
  }

  private validateName(raw: unknown): string {
    const name = cleanName(raw);
    if (!name) fail('先起个昵称吧');
    if (hasBadWord(name)) fail('这个昵称不太合适，换一个吧');
    return name;
  }

  private existingName(room: RoomInternal, name: string, exceptId?: string): boolean {
    const low = name.toLowerCase();
    return room.players.some((p) => p.id !== exceptId && p.name.toLowerCase() === low);
  }

  private newPlayer(name: string, avatar: string, opts: { host?: boolean; spectator?: boolean } = {}): PlayerInternal {
    const now = Date.now();
    return {
      id: rid(6),
      token: token(),
      name,
      avatar,
      score: 0,
      isHost: !!opts.host,
      connected: true,
      spectator: !!opts.spectator,
      correctCount: 0,
      drawTurns: 0,
      drawSuccess: 0,
      drawPoints: 0,
      socketId: null,
      joinedAt: now,
      disconnectedAt: null,
      correctMs: [],
      drawGuessMs: [],
      lastGuessAt: 0,
      lastHintAt: 0,
    };
  }

  private pub(p: PlayerInternal): PlayerPublic {
    return {
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      score: p.score,
      isHost: p.isHost,
      connected: p.connected,
      spectator: p.spectator,
      correctCount: p.correctCount,
      drawTurns: p.drawTurns,
      drawSuccess: p.drawSuccess,
      drawPoints: p.drawPoints,
    };
  }

  // ───────────── 建房 / 加入 / 重连 ─────────────

  private createRoom(socket: Socket, payload: unknown): CreateAck {
    const data = (payload ?? {}) as { name?: unknown; avatar?: unknown };
    // 先校验再离开旧房间：参数不合法时不应把玩家从原房间踢掉
    const name = this.validateName(data.name);
    const avatar = this.pickAvatar(data.avatar);
    this.detachSocket(socket, true);
    let code = '';
    for (let i = 0; i < 300; i++) {
      // 只用 1–9 生成房间号：好念、好打，也避开手写体数字 0 的歧义
      let c = '';
      for (let j = 0; j < 4; j++) c += String(1 + randomInt(9));
      if (!this.rooms.has(c)) {
        code = c;
        break;
      }
    }
    if (!code) fail('房间太多了，稍后再试');
    const now = Date.now();
    const host = this.newPlayer(name, avatar, { host: true });
    host.socketId = socket.id;
    const room: RoomInternal = {
      code,
      createdAt: now,
      updatedAt: now,
      phase: 'lobby',
      config: { drawTime: 60, rounds: 1, difficulty: 'normal' },
      players: [host],
      hostId: host.id,
      order: [],
      turnQueue: [],
      turnIndex: 0,
      history: [],
      lastRound: null,
      result: null,
      usedWords: new Set(),
      turn: null,
      timer: null,
    };
    this.rooms.set(code, room);
    socket.join(chan(code));
    socket.data = { code, playerId: host.id } satisfies SockData;
    // 先回 ack，客户端路由到房间页后会再 rejoin 拉一次 state
    setTimeout(() => this.broadcastState(room), 0);
    return { ok: true, code, playerId: host.id, token: host.token };
  }

  private joinRoom(socket: Socket, payload: unknown): JoinAck {
    const data = (payload ?? {}) as { code?: unknown; name?: unknown; avatar?: unknown };
    const code = String(data.code ?? '').replace(/\D/g, '').slice(0, 4);
    if (code.length !== 4) fail('房间号是 4 位数字');
    const room = this.rooms.get(code);
    if (!room) fail('房间不存在，检查一下房间号');
    const name = this.validateName(data.name);
    const avatar = this.pickAvatar(data.avatar);
    if (this.existingName(room, name)) fail('这个昵称已经有人用了，换一个吧');

    const inLobby = room.phase === 'lobby';
    if (inLobby) {
      if (room.players.length >= MAX_PLAYERS) fail(`房间满员了（最多 ${MAX_PLAYERS} 人）`);
    } else {
      const watchers = room.players.filter((p) => p.spectator && p.connected).length;
      if (watchers >= MAX_SPECTATORS) fail('旁观席满了，等下一局再来吧');
    }

    this.detachSocket(socket, false);
    const p = this.newPlayer(name, avatar, { spectator: !inLobby });
    p.socketId = socket.id;
    room.players.push(p);

    const hasConnectedHost = room.players.some((x) => x.isHost && x.connected);
    if (!hasConnectedHost && !p.spectator) {
      for (const x of room.players) x.isHost = false;
      p.isHost = true;
      room.hostId = p.id;
    }

    socket.join(chan(code));
    socket.data = { code, playerId: p.id } satisfies SockData;
    room.updatedAt = Date.now();
    this.broadcastState(room);
    return { ok: true, code, playerId: p.id, token: p.token, spectator: p.spectator };
  }

  private rejoinRoom(socket: Socket, payload: unknown): OkAck {
    const data = (payload ?? {}) as { code?: unknown; playerId?: unknown; token?: unknown };
    const code = String(data.code ?? '').replace(/\D/g, '').slice(0, 4);
    const room = this.rooms.get(code);
    if (!room) fail('房间不存在或已解散');
    const p = room.players.find((x) => x.id === data.playerId);
    if (!p) fail('你已不在这个房间里');
    if (p.token !== data.token) fail('身份验证失败，请重新加入');

    const oldSocketId = p.socketId;
    p.socketId = socket.id;
    p.connected = true;
    p.disconnectedAt = null;
    socket.join(chan(code));
    socket.data = { code, playerId: p.id } satisfies SockData;

    if (oldSocketId && oldSocketId !== socket.id) {
      const old = this.io.sockets.sockets.get(oldSocketId);
      if (old) {
        old.data = {};
        old.disconnect(true);
      }
    }

    if (!room.players.some((x) => x.isHost && x.connected) && !p.spectator) {
      for (const x of room.players) x.isHost = false;
      p.isHost = true;
      room.hostId = p.id;
    }

    this.resumeIfDrawerBack(room, p);
    room.updatedAt = Date.now();
    this.broadcastState(room);
    return { ok: true };
  }

  private screenJoin(socket: Socket, payload: unknown): OkAck {
    const data = (payload ?? {}) as { code?: unknown };
    const code = String(data.code ?? '').replace(/\D/g, '').slice(0, 4);
    if (code.length !== 4) fail('房间号是 4 位数字');
    const room = this.rooms.get(code);
    if (!room) fail('房间不存在或已解散');

    const prev = this.sd(socket);
    if (prev.code && !prev.screen) {
      // 同一连接从玩家身份切到大屏：先按离房处理，避免继续以玩家身份留在旧房间
      this.detachSocket(socket, true);
    } else if (prev.code && prev.screen && prev.code !== code) {
      // 大屏切换房间：必须退出上一个房间的 watch 频道，否则会收到旧房间的弹幕/笔画
      socket.leave(watch(prev.code));
    }

    socket.join(watch(code));
    socket.data = { code, screen: true } satisfies SockData;
    socket.emit('room:state', this.buildState(room, null));
    return { ok: true };
  }

  /** 离开当前所在的房间（用于 leave 以及切换房间前清理） */
  private detachSocket(socket: Socket, immediate: boolean): void {
    const { code, playerId, screen } = this.sd(socket);
    if (code) {
      socket.leave(chan(code));
      if (screen) socket.leave(watch(code));
    }
    socket.data = {};
    if (!code || !playerId) return;
    const room = this.rooms.get(code);
    if (!room) return;
    const p = room.players.find((x) => x.id === playerId);
    if (!p) return;

    if (room.phase === 'lobby') {
      this.removeFromLobby(room, p);
      if (room.players.length === 0) {
        this.closeRoom(room, '房间已解散');
      } else {
        this.migrateHost(room);
        this.broadcastState(room);
      }
      return;
    }

    // 游戏中：标记离线 / 旁观者直接移除
    if (p.spectator) {
      room.players = room.players.filter((x) => x.id !== p.id);
    } else {
      p.connected = false;
      p.socketId = null;
      p.disconnectedAt = Date.now();
    }
    if (p.isHost) this.migrateHost(room);
    const isActiveDrawer =
      (room.phase === 'choosing' || room.phase === 'drawing') && room.turn?.drawerId === p.id;
    if (isActiveDrawer) this.abortTurnForGoneDrawer(room, immediate);
    else this.broadcastState(room);
  }

  private leaveRoom(socket: Socket): OkAck {
    this.detachSocket(socket, true);
    return { ok: true };
  }

  private removeFromLobby(room: RoomInternal, p: PlayerInternal): void {
    room.players = room.players.filter((x) => x.id !== p.id);
  }

  private onDisconnect(socket: Socket): void {
    const { code, playerId, screen } = this.sd(socket);
    if (!code || screen) return;
    const room = this.rooms.get(code);
    if (!room) return;
    if (!playerId) return;
    const p = room.players.find((x) => x.id === playerId);
    if (!p || p.socketId !== socket.id) return;

    if (room.phase === 'lobby') {
      p.connected = false;
      p.socketId = null;
      p.disconnectedAt = Date.now();
      if (p.isHost) this.migrateHost(room);
      this.broadcastState(room);
      return;
    }

    p.connected = false;
    p.socketId = null;
    p.disconnectedAt = Date.now();
    if (p.isHost) this.migrateHost(room);
    const isActiveDrawer =
      (room.phase === 'choosing' || room.phase === 'drawing') && room.turn?.drawerId === p.id;
    if (isActiveDrawer) this.pauseForDrawer(room);
    else this.broadcastState(room);
  }

  private migrateHost(room: RoomInternal): void {
    const current = room.players.find((p) => p.isHost);
    if (current && current.connected) return;
    for (const p of room.players) p.isHost = false;
    room.hostId = null;
    const byJoin = [...room.players].sort((a, b) => a.joinedAt - b.joinedAt);
    const next = byJoin.find((p) => p.connected && !p.spectator) ?? byJoin.find((p) => p.connected);
    if (next) {
      next.isHost = true;
      room.hostId = next.id;
    }
  }

  // ───────────── 大厅配置 / 开局 ─────────────

  private setConfig(socket: Socket, payload: unknown): OkAck {
    const { room, player } = this.requireActor(socket);
    if (room.phase !== 'lobby') fail('游戏已经开始了');
    if (!player.isHost) fail('只有房主可以改设置');
    const raw = ((payload ?? {}) as { config?: Record<string, unknown> }).config ?? {};
    const next: RoomConfig = { ...room.config };
    if (raw.drawTime !== undefined) {
      const v = Number(raw.drawTime);
      if (!TIME_OPTIONS.includes(v as DrawTime)) fail('不支持的作画时长');
      next.drawTime = v as DrawTime;
    }
    if (raw.rounds !== undefined) {
      const v = Number(raw.rounds);
      if (!ROUND_OPTIONS.includes(v as Rounds)) fail('不支持的游戏轮数');
      next.rounds = v as Rounds;
    }
    if (raw.difficulty !== undefined) {
      if (!DIFFICULTY_OPTIONS.includes(raw.difficulty as Difficulty)) fail('不支持的难度');
      next.difficulty = raw.difficulty as Difficulty;
    }
    room.config = next;
    this.broadcastState(room);
    return { ok: true };
  }

  private startGame(socket: Socket): OkAck {
    const { room, player } = this.requireActor(socket);
    if (room.phase !== 'lobby') fail('游戏已经在进行中');
    if (!player.isHost) fail('只有房主可以开始游戏');
    this.startGameInternal(room);
    return { ok: true };
  }

  private resetStats(p: PlayerInternal): void {
    p.score = 0;
    p.correctCount = 0;
    p.drawTurns = 0;
    p.drawSuccess = 0;
    p.drawPoints = 0;
    p.correctMs = [];
    p.drawGuessMs = [];
    p.lastGuessAt = 0;
    p.lastHintAt = 0;
  }

  private startGameInternal(room: RoomInternal): void {
    this.clearTimer(room);
    // 大厅里掉线的玩家直接清掉
    room.players = room.players.filter((p) => p.connected);
    for (const p of room.players) {
      // 新一局重新计算是否旁观：上一局中途进来的旁观者，如果是观战后留下的，保持旁观直到回到大厅/再来一局？「再来一局」的语义：所有在房间里的人一起玩。
      p.spectator = false;
    }
    const active = room.players;
    if (active.length < MIN_PLAYERS) fail('至少需要 2 名玩家才能开局');
    if (active.length > MAX_PLAYERS) fail(`最多 ${MAX_PLAYERS} 人`);
    for (const p of active) this.resetStats(p);
    if (!active.some((p) => p.isHost)) {
      active[0].isHost = true;
      room.hostId = active[0].id;
    }
    const order = shuffle(active.map((p) => p.id));
    const queue: string[] = [];
    for (let r = 0; r < room.config.rounds; r++) queue.push(...order);
    room.order = order;
    room.turnQueue = queue;
    room.turnIndex = 0;
    room.history = [];
    room.lastRound = null;
    room.result = null;
    room.turn = null;
    room.usedWords.clear();
    this.startTurnAt(room, 0);
  }

  // ───────────── 回合流转 ─────────────

  private clearTimer(room: RoomInternal): void {
    if (room.timer) {
      clearTimeout(room.timer);
      room.timer = null;
    }
  }

  private pickChoices(room: RoomInternal, n: number, exclude: string[] = []): WordEntry[] {
    const banned = new Set(exclude);
    const pool = WORD_BANK.filter((x) => diffOk(x.diff, room.config.difficulty));
    const pick = (): WordEntry[] => {
      const out: WordEntry[] = [];
      const seen = new Set<string>();
      for (const x of shuffle(pool)) {
        if (seen.has(x.w) || banned.has(x.w) || room.usedWords.has(x.w)) continue;
        seen.add(x.w);
        out.push(x);
        if (out.length >= n) break;
      }
      return out;
    };
    let picked = pick();
    if (picked.length < n) {
      // 词库用完了：重置已用词，再来一轮
      room.usedWords.clear();
      picked = pick();
    }
    if (picked.length < n) {
      // 仍然不够（例如换一批时排除了当前词）：放宽排除条件补足
      const have = new Set(picked.map((x) => x.w));
      for (const x of shuffle(pool)) {
        if (have.has(x.w) || banned.has(x.w)) continue;
        picked.push(x);
        have.add(x.w);
        if (picked.length >= n) break;
      }
    }
    if (picked.length < n) {
      const have = new Set(picked.map((x) => x.w));
      for (const x of shuffle(WORDS)) {
        if (have.has(x.w)) continue;
        picked.push(x);
        have.add(x.w);
        if (picked.length >= n) break;
      }
    }
    return picked;
  }

  private startTurnAt(room: RoomInternal, startIdx: number): void {
    this.clearTimer(room);
    room.lastRound = null;
    room.turn = null;

    let idx = startIdx;
    while (idx < room.turnQueue.length) {
      const p = room.players.find((x) => x.id === room.turnQueue[idx]);
      if (p && p.connected && !p.spectator) {
        room.turnIndex = idx;
        this.beginTurn(room, p);
        return;
      }
      idx++;
    }
    room.turnIndex = room.turnQueue.length;
    this.finishGame(room);
  }

  private beginTurn(room: RoomInternal, drawer: PlayerInternal): void {
    const now = Date.now();
    const choices = this.pickChoices(room, 3);
    room.phase = 'choosing';
    room.turn = {
      drawerId: drawer.id,
      choices,
      rerollLeft: REROLL_LIMIT,
      word: null,
      hint: null,
      drawingMs: room.config.drawTime * 1000,
      deadline: now + CHOOSE_MS,
      paused: null,
      strokes: [],
      feed: [],
    };
    this.clearTimer(room);
    room.timer = setTimeout(() => {
      room.timer = null;
      this.autoChoose(room);
    }, CHOOSE_MS);
    this.broadcastState(room);
  }

  private autoChoose(room: RoomInternal): void {
    const turn = room.turn;
    if (room.phase !== 'choosing' || !turn || turn.word) return;
    const word = turn.choices[0];
    if (!word) {
      this.advanceWithoutTurn(room);
      return;
    }
    this.beginDrawing(room, word);
  }

  private advanceWithoutTurn(room: RoomInternal): void {
    this.clearTimer(room);
    room.turn = null;
    room.lastRound = null;
    room.turnIndex += 1;
    this.startTurnAt(room, room.turnIndex);
  }

  private beginDrawing(room: RoomInternal, word: WordEntry): void {
    const turn = room.turn;
    if (!turn || room.phase !== 'choosing') return;
    this.clearTimer(room);
    const now = Date.now();
    turn.word = word;
    room.usedWords.add(word.w);
    turn.deadline = now + turn.drawingMs;
    turn.paused = null;
    turn.strokes = [];
    turn.feed = [];
    room.phase = 'drawing';
    const drawer = room.players.find((p) => p.id === turn.drawerId);
    if (drawer) drawer.drawTurns += 1;
    room.timer = setTimeout(() => {
      room.timer = null;
      this.finishTurn(room, 'timeout');
    }, turn.drawingMs);
    this.broadcastState(room);
  }

  private chooseWord(socket: Socket, payload: unknown): OkAck {
    const { room, player } = this.requireActor(socket);
    if (room.phase !== 'choosing' || !room.turn) fail('现在不是选词阶段');
    if (room.turn.drawerId !== player.id) fail('还没轮到你选词');
    if (room.turn.paused) fail('等你重新连上再选词');
    const index = Number(((payload ?? {}) as { index?: unknown }).index);
    if (!Number.isInteger(index) || index < 0 || index >= room.turn.choices.length) fail('选词失败');
    const word = room.turn.choices[index];
    if (!word) fail('选词失败');
    this.clearTimer(room);
    this.beginDrawing(room, word);
    return { ok: true };
  }

  private rerollWords(socket: Socket): OkAck {
    const { room, player } = this.requireActor(socket);
    if (room.phase !== 'choosing' || !room.turn) fail('现在不能换词');
    if (room.turn.drawerId !== player.id) fail('还没轮到你选词');
    if (room.turn.paused) fail('等你重新连上再换词');
    if (room.turn.rerollLeft <= 0) fail('换词机会用完了');
    const old = room.turn.choices.map((c) => c.w);
    room.turn.choices = this.pickChoices(room, 3, old);
    room.turn.rerollLeft -= 1;
    this.broadcastState(room);
    return { ok: true };
  }

  private finishTurn(
    room: RoomInternal,
    reason: 'guessed' | 'timeout' | 'drawerLeft',
    winner?: PlayerInternal,
  ): void {
    if (room.phase !== 'drawing' || !room.turn || !room.turn.word) return;
    this.clearTimer(room);

    const turn = room.turn;
    const word = turn.word;
    if (!word) return;
    const now = Date.now();
    const remainingMs = Math.max(0, (turn.deadline ?? now) - now);
    const elapsedMs = Math.max(0, turn.drawingMs - remainingMs);
    const drawer = room.players.find((p) => p.id === turn.drawerId) ?? null;

    let points: { guesser: number; drawer: number } | null = null;
    let winnerPlayer: PlayerInternal | null = null;

    if (reason === 'guessed' && winner && drawer) {
      winnerPlayer = winner;
      const remSec = Math.max(0, Math.ceil(remainingMs / 1000));
      const gp = 100 + remSec * 2;
      const dp = 60 + remSec;
      winner.score += gp;
      winner.correctCount += 1;
      winner.correctMs.push(elapsedMs);
      drawer.score += dp;
      drawer.drawPoints += dp;
      drawer.drawSuccess += 1;
      drawer.drawGuessMs.push(elapsedMs);
      points = { guesser: gp, drawer: dp };
    }

    const last: LastRound = {
      turnIndex: room.turnIndex,
      word: word.w,
      wordCat: word.cat,
      drawerId: drawer?.id ?? turn.drawerId,
      drawerName: drawer?.name ?? '???',
      drawerAvatar: drawer?.avatar ?? '👻',
      winnerId: winnerPlayer?.id ?? null,
      winnerName: winnerPlayer?.name ?? null,
      winnerAvatar: winnerPlayer?.avatar ?? null,
      points,
      reason,
      elapsedMs,
    };
    room.lastRound = last;
    room.history.push({
      turnIndex: room.turnIndex,
      word: word.w,
      drawerId: last.drawerId,
      drawerName: last.drawerName,
      drawerAvatar: last.drawerAvatar,
      winnerId: last.winnerId,
      winnerName: last.winnerName,
      reason,
      points: points ? { ...points } : null,
      elapsedMs,
      strokes: cloneStrokes(turn.strokes),
    });

    room.phase = 'roundEnd';
    turn.deadline = now + ROUND_END_MS;
    turn.paused = null;
    room.timer = setTimeout(() => {
      room.timer = null;
      if (room.phase !== 'roundEnd') return;
      room.turnIndex += 1;
      this.startTurnAt(room, room.turnIndex);
    }, ROUND_END_MS);

    this.broadcastState(room);
  }

  // ───────────── 画手掉线暂停 ─────────────

  private pauseForDrawer(room: RoomInternal): void {
    const turn = room.turn;
    if (!turn || turn.paused) return;
    const now = Date.now();
    const remaining = Math.max(0, (turn.deadline ?? now) - now);
    this.clearTimer(room);
    turn.paused = { remainingMs: remaining, resumeAt: now + DRAWER_GRACE_MS };
    turn.deadline = null;
    room.timer = setTimeout(() => {
      room.timer = null;
      if (!room.turn || !room.turn.paused) return;
      const drawer = room.players.find((p) => p.id === room.turn!.drawerId);
      if (drawer?.connected) return;
      this.abortTurnForGoneDrawer(room, false);
    }, DRAWER_GRACE_MS);
    this.broadcastState(room);
  }

  private resumeIfDrawerBack(room: RoomInternal, p: PlayerInternal): void {
    const turn = room.turn;
    if (!turn || !turn.paused || turn.drawerId !== p.id) return;
    if (room.phase !== 'choosing' && room.phase !== 'drawing') {
      turn.paused = null;
      return;
    }
    this.clearTimer(room);
    const remaining = Math.max(400, turn.paused.remainingMs);
    turn.paused = null;
    turn.deadline = Date.now() + remaining;
    if (room.phase === 'choosing') {
      room.timer = setTimeout(() => {
        room.timer = null;
        this.autoChoose(room);
      }, remaining);
    } else {
      room.timer = setTimeout(() => {
        room.timer = null;
        this.finishTurn(room, 'timeout');
      }, remaining);
    }
  }

  private abortTurnForGoneDrawer(room: RoomInternal, _immediate: boolean): void {
    if (room.phase !== 'choosing' && room.phase !== 'drawing') return;
    const turn = room.turn;
    if (!turn) return;
    if (room.phase === 'drawing' && turn.word) {
      // 词已经选好了：当作本回合超时结束，亮出答案
      if (turn.paused) {
        turn.paused = null;
        turn.deadline = Date.now();
      }
      this.finishTurn(room, 'drawerLeft');
      return;
    }
    // 还在选词阶段：直接跳到下一位
    this.advanceWithoutTurn(room);
  }

  // ───────────── 看广告解锁提示 ─────────────

  /**
   * 发放「本回合提示」奖励：
   * - 由客户端在激励视频完整播放完成后调用（H5 现为模拟广告，小游戏接 wx.createRewardedVideoAd 后同一个入口）
   * - 每回合只有 1 次公开提示，全房间可见；画手 / 旁观者不能解锁
   * - 服务端严格校验阶段、身份、是否已解锁和冷却，重复请求不会重复发奖
   */
  private unlockHint(socket: Socket): OkAck {
    const { room, player } = this.requireActor(socket);
    if (room.phase !== 'drawing' || !room.turn || !room.turn.word) fail('现在不能解锁提示');
    if (room.turn.paused) fail('画手掉线了，等 TA 回来');
    if (room.turn.drawerId === player.id) fail('画手已经知道答案啦');
    if (player.spectator) fail('旁观中，下一局再一起玩');
    if (room.turn.hint) fail('本回合提示已经解锁啦');
    const now = Date.now();
    if (now - player.lastHintAt < HINT_COOLDOWN_MS) fail('慢一点～');
    player.lastHintAt = now;

    const text = pinyinInitials(room.turn.word.w);
    if (!text) fail('这个词暂时没有提示');
    room.turn.hint = {
      level: 1,
      label: HINT_LABEL,
      text,
      unlockedBy: { id: player.id, name: player.name, avatar: player.avatar },
    };
    this.broadcastState(room);
    return { ok: true };
  }

  // ───────────── 猜词 ─────────────

  private guess(socket: Socket, payload: unknown): GuessAck {
    const { room, player } = this.requireActor(socket);
    if (room.phase !== 'drawing' || !room.turn || !room.turn.word) fail('现在不能猜词');
    if (room.turn.paused) fail('画手掉线了，等 TA 回来');
    if (room.turn.drawerId === player.id) fail('画手不能猜自己的词');
    if (player.spectator) fail('旁观中，下一局再一起玩');
    const now = Date.now();
    if (now - player.lastGuessAt < GUESS_COOLDOWN_MS) fail('慢一点～');
    player.lastGuessAt = now;

    const text = cleanGuessText(((payload ?? {}) as { text?: unknown }).text);
    if (!text) fail('猜一个词吧');
    const norm = normalizeGuess(text);
    if (!norm) fail('猜一个词吧');

    const word = room.turn.word;
    const targets = [word.w, ...(word.alias ?? [])].map(normalizeGuess);
    const correct = targets.includes(norm);

    const item: FeedItem = {
      id: rid(4),
      playerId: player.id,
      name: player.name,
      avatar: player.avatar,
      text,
      correct,
      ts: now,
    };
    const turn = room.turn;
    turn.feed.push(item);
    if (turn.feed.length > FEED_LIMIT) turn.feed.splice(0, turn.feed.length - FEED_LIMIT);
    this.emitFeed(room, item);

    if (correct) {
      this.finishTurn(room, 'guessed', player);
      const points = this.rooms.get(room.code)?.lastRound?.points?.guesser;
      return { ok: true, correct: true, points };
    }
    return { ok: true, correct: false };
  }

  // ───────────── 画板操作 ─────────────

  private drawOp(socket: Socket, payload: unknown): void {
    const { code, playerId } = this.sd(socket);
    if (!code || !playerId) return;
    const room = this.rooms.get(code);
    if (!room || room.phase !== 'drawing' || !room.turn || room.turn.paused) return;
    if (room.turn.drawerId !== playerId) return;
    const turn = room.turn;
    const op = payload as Partial<DrawOp> & { id?: unknown; color?: unknown; size?: unknown; tool?: unknown; pt?: unknown; pts?: unknown };
    if (!op || typeof op !== 'object') return;

    let clean: DrawOp | null = null;

    if (op.op === 'start') {
      if (turn.strokes.length >= MAX_STROKES) return;
      if (typeof op.id !== 'string' || !op.id) return;
      const color = COLORS.includes(op.color as string) ? (op.color as string) : null;
      const size = STROKE_SIZES.includes(op.size as number) ? (op.size as number) : null;
      const tool: Tool | null = op.tool === 'eraser' ? 'eraser' : op.tool === 'pen' ? 'pen' : null;
      const pt = op.pt as unknown;
      if (!color || !size || !tool || !Array.isArray(pt) || pt.length < 2) return;
      const x = opNumber(pt[0]);
      const y = opNumber(pt[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      const px = round4(x);
      const py = round4(y);
      const id = op.id.slice(0, 40);
      turn.strokes.push({ id, color, size, tool, pts: [[px, py]] });
      clean = { op: 'start', id, color, size, tool, pt: [px, py] };
    } else if (op.op === 'points') {
      if (typeof op.id !== 'string') return;
      const last = turn.strokes[turn.strokes.length - 1];
      if (!last || last.id !== op.id) return;
      const rawPts = op.pts;
      if (!Array.isArray(rawPts) || rawPts.length === 0) return;
      const pts: [number, number][] = [];
      for (const p of rawPts.slice(0, MAX_PTS_PER_BATCH)) {
        if (!Array.isArray(p) || p.length < 2) continue;
        const x = opNumber(p[0]);
        const y = opNumber(p[1]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        pts.push([round4(x), round4(y)]);
      }
      if (!pts.length) return;
      const roomLeft = MAX_PTS_PER_STROKE - last.pts.length;
      if (roomLeft <= 0) return;
      const add = pts.slice(0, roomLeft);
      last.pts.push(...add);
      clean = { op: 'points', id: last.id, pts: add };
    } else if (op.op === 'undo') {
      if (!turn.strokes.length) return;
      turn.strokes.pop();
      clean = { op: 'undo' };
    } else if (op.op === 'clear') {
      if (!turn.strokes.length) return;
      turn.strokes = [];
      clean = { op: 'clear' };
    } else {
      return;
    }

    if (!clean) return;
    room.updatedAt = Date.now();
    socket.to(chan(room.code)).emit('draw:op', clean);
    this.io.to(watch(room.code)).emit('draw:op', clean);
  }

  // ───────────── 结束 / 再来一局 ─────────────

  private finishGame(room: RoomInternal): void {
    this.clearTimer(room);
    const active = room.players.filter((p) => room.order.includes(p.id));
    const sorted = [...active].sort(
      (a, b) =>
        b.score - a.score ||
        b.correctCount - a.correctCount ||
        b.drawPoints - a.drawPoints ||
        a.joinedAt - b.joinedAt,
    );
    const players: PlayerResult[] = sorted.map((p, i) => ({ ...this.pub(p), rank: i + 1 }));
    const titles = this.buildTitles(sorted);
    room.result = {
      finishedAt: Date.now(),
      players,
      titles,
      history: room.history,
      totalTurns: room.turnQueue.length,
    };
    room.phase = 'gameEnd';
    room.turn = null;
    room.lastRound = null;
    room.turnIndex = room.turnQueue.length;
    this.logResult(room);
    this.broadcastState(room);
  }

  private buildTitles(sorted: PlayerInternal[]): TitleAward[] {
    if (!sorted.length) return [];
    const used = new Set<string>();
    const pick = (cmp: (a: PlayerInternal, b: PlayerInternal) => number): PlayerInternal => {
      const pool = [...sorted].sort(cmp);
      const chosen = pool.find((p) => !used.has(p.id)) ?? pool[0];
      used.add(chosen.id);
      return chosen;
    };
    const award = (key: string, title: string, emoji: string, desc: string, p: PlayerInternal): TitleAward => ({
      key,
      title,
      emoji,
      desc,
      playerId: p.id,
      name: p.name,
      avatar: p.avatar,
    });

    const king = pick(
      (a, b) => b.score - a.score || b.correctCount - a.correctCount || b.drawPoints - a.drawPoints,
    );
    const mind = pick(
      (a, b) => b.correctCount - a.correctCount || avg(a.correctMs) - avg(b.correctMs) || b.score - a.score,
    );
    const brush = pick(
      (a, b) => b.drawPoints - a.drawPoints || b.drawSuccess - a.drawSuccess || b.score - a.score,
    );
    const soulScore = (p: PlayerInternal): number => {
      if (p.drawTurns === 0) return -1;
      const unsolved = p.drawTurns - p.drawSuccess;
      const avgMs = p.drawGuessMs.length ? avg(p.drawGuessMs) : 1_000_000;
      return unsolved * 10_000_000 + avgMs;
    };
    const soul = pick((a, b) => soulScore(b) - soulScore(a) || a.score - b.score);

    const titles: TitleAward[] = [
      award('king', '画猜之王', '👑', '总分第一，今晚的局王', king),
      award(
        'mind',
        '读心术大师',
        '🔮',
        mind.correctCount > 0 ? `猜中 ${mind.correctCount} 次，读心术满级` : '差一点点就读懂了',
        mind,
      ),
      award(
        'brush',
        '神笔马良',
        '🖌️',
        brush.drawSuccess > 0 ? `画作被猜中 ${brush.drawSuccess} 次，笔下有神` : '下次一定被猜中',
        brush,
      ),
      award(
        'soul',
        '灵魂画手',
        '🎨',
        soul.drawTurns > 0 ? '抽象派大师，全场最难懂' : '气氛组担当，下一局来画',
        soul,
      ),
    ];
    return titles;
  }

  private restartGame(socket: Socket, payload: unknown): OkAck {
    const { room, player } = this.requireActor(socket);
    if (room.phase !== 'gameEnd') fail('等这一局结束再开新局');
    if (!player.isHost) fail('只有房主可以开下一局');
    const toLobby = !!(payload as { toLobby?: unknown } | null)?.toLobby;
    const remainingPlayers = room.players.filter((p) => p.connected);
    if (!toLobby && remainingPlayers.length < MIN_PLAYERS) {
      fail('至少需要 2 名玩家才能开局');
    }

    this.clearTimer(room);
    room.turn = null;
    room.lastRound = null;
    room.result = null;
    room.history = [];
    room.order = [];
    room.turnQueue = [];
    room.turnIndex = 0;
    room.usedWords.clear();
    room.players = remainingPlayers;

    if (toLobby) {
      for (const p of room.players) {
        p.spectator = false;
        this.resetStats(p);
      }
      if (!room.players.some((p) => p.isHost)) this.migrateHost(room);
      room.phase = 'lobby';
      this.broadcastState(room);
      return { ok: true };
    }

    // 再来一局：所有在场的人（包括中途进来的旁观者）一起玩
    for (const p of room.players) {
      p.spectator = false;
      this.resetStats(p);
    }
    room.phase = 'lobby';
    this.startGameInternal(room);
    return { ok: true };
  }

  private closeRoom(room: RoomInternal, notice = '房间已解散'): void {
    this.clearTimer(room);
    this.rooms.delete(room.code);
    this.io.to(chan(room.code)).emit('room:closed', { message: notice });
    this.io.to(watch(room.code)).emit('room:closed', { message: notice });
    this.io.in(chan(room.code)).socketsLeave(chan(room.code));
    this.io.in(watch(room.code)).socketsLeave(watch(room.code));
  }

  private prune(): void {
    const now = Date.now();
    for (const room of [...this.rooms.values()]) {
      if (room.phase === 'lobby') {
        let changed = false;
        for (const p of [...room.players]) {
          if (!p.connected && p.disconnectedAt && now - p.disconnectedAt > 45_000) {
            room.players = room.players.filter((x) => x.id !== p.id);
            changed = true;
          }
        }
        if (room.players.length === 0) {
          this.closeRoom(room);
          continue;
        }
        if (changed) {
          this.migrateHost(room);
          this.broadcastState(room);
        }
        continue;
      }
      const anyConnected = room.players.some((p) => p.connected);
      if ((!anyConnected && now - room.updatedAt > 120_000) || now - room.createdAt > 6 * 3600_000) {
        this.closeRoom(room, '房间已超时关闭');
      }
    }
  }

  // ───────────── 状态构建与广播 ─────────────

  private emitFeed(room: RoomInternal, item: FeedItem): void {
    this.io.to(chan(room.code)).emit('feed:new', item);
    this.io.to(watch(room.code)).emit('feed:new', item);
    room.updatedAt = Date.now();
  }

  private broadcastState(room: RoomInternal): void {
    room.updatedAt = Date.now();
    for (const p of room.players) {
      if (p.connected && p.socketId) {
        const socket = this.io.sockets.sockets.get(p.socketId);
        if (socket) socket.emit('room:state', this.buildState(room, p.id));
      }
    }
    this.io.to(watch(room.code)).emit('room:state', this.buildState(room, null));
  }

  private buildState(room: RoomInternal, viewerId: string | null): StatePayload {
    const phase = room.phase;
    const turn = room.turn;
    const n = room.order.length;
    const totalTurns = room.turnQueue.length;

    let round = 1;
    let turnInRound = 1;
    let turnIndex = 0;
    if (totalTurns > 0) {
      if (phase === 'gameEnd') {
        round = room.config.rounds;
        turnInRound = n || 1;
        turnIndex = totalTurns;
      } else {
        const idx = Math.min(room.turnIndex, totalTurns - 1);
        round = Math.floor(idx / Math.max(1, n)) + 1;
        turnInRound = (idx % Math.max(1, n)) + 1;
        turnIndex = idx;
      }
    }

    const viewer = viewerId ? room.players.find((p) => p.id === viewerId) ?? null : null;
    const isDrawer = !!turn && !!viewer && viewer.id === turn.drawerId;
    const inTurn = phase === 'choosing' || phase === 'drawing' || phase === 'roundEnd';

    let word: string | null = null;
    if (turn?.word) {
      if (phase === 'drawing' && isDrawer) word = turn.word.w;
      else if (phase === 'roundEnd') word = turn.word.w;
    }

    let wordHint: { len: number; cat: string } | null = null;
    if ((phase === 'drawing' || phase === 'roundEnd') && turn?.word) {
      wordHint = { len: Array.from(turn.word.w).length, cat: turn.word.cat };
    }

    let drawer: { id: string; name: string; avatar: string } | null = null;
    if (inTurn && turn) {
      const d = room.players.find((p) => p.id === turn.drawerId);
      if (d) drawer = { id: d.id, name: d.name, avatar: d.avatar };
    }

    const you: YouState | null = viewer
      ? { id: viewer.id, isHost: viewer.isHost, isDrawer, spectator: viewer.spectator }
      : null;

    const state: RoomState = {
      code: room.code,
      phase,
      config: { ...room.config },
      hostId: room.hostId,
      players: room.players.map((p) => this.pub(p)),
      round,
      totalRounds: room.config.rounds,
      turnInRound,
      turnsPerRound: n || room.players.filter((p) => !p.spectator).length,
      turnIndex,
      totalTurns,
      drawer,
      wordHint,
      // 提示只在作画阶段、解锁后对所有人（玩家/大屏）公开；新回合自然清空
      hint: phase === 'drawing' && turn?.hint ? turn.hint : null,
      word,
      choices: phase === 'choosing' && isDrawer && turn ? turn.choices : null,
      rerollLeft: phase === 'choosing' && isDrawer && turn ? turn.rerollLeft : null,
      deadline: inTurn && turn && !turn.paused ? turn.deadline : null,
      paused:
        (phase === 'choosing' || phase === 'drawing') && turn?.paused
          ? { remainingMs: turn.paused.remainingMs, resumeAt: turn.paused.resumeAt }
          : null,
      strokes: inTurn && turn ? turn.strokes : [],
      feed: inTurn && turn ? turn.feed : [],
      lastRound: phase === 'roundEnd' ? room.lastRound : null,
      result: phase === 'gameEnd' ? room.result : null,
      serverTime: Date.now(),
    };
    return { room: state, you };
  }

  // ───────────── 结果落盘（可选，失败忽略） ─────────────

  private logResult(room: RoomInternal): void {
    try {
      const result = room.result;
      if (!result) return;
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const line = {
        ts: new Date().toISOString(),
        code: room.code,
        config: room.config,
        totalTurns: result.totalTurns,
        players: result.players.map((p) => ({
          name: p.name,
          score: p.score,
          correct: p.correctCount,
          draws: p.drawTurns,
          drawSuccess: p.drawSuccess,
        })),
        titles: result.titles.map((t) => ({ key: t.key, name: t.name })),
      };
      fs.appendFileSync(path.join(DATA_DIR, 'games.jsonl'), `${JSON.stringify(line)}\n`, 'utf8');
    } catch {
      // 忽略落盘失败（例如只读容器）
    }
  }
}

export const WORD_BANK_TOTAL = WORD_BANK.length;
