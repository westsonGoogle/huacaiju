import { randomBytes, randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Server, Socket } from 'socket.io';
import {
  AVATARS,
  CHOOSE_MS,
  COLORS,
  CUSTOM_WORD_MAX,
  DEFAULT_CONFIG,
  DIFFICULTY_FILTER,
  DIFFICULTY_OPTIONS,
  DRAWER_GRACE_MS,
  GAME_MODES,
  GUESS_MAX,
  LIMITED_COLORS,
  MAX_CUSTOM_WORDS,
  MAX_PLAYERS,
  MAX_SPECTATORS,
  MODE_MIN_PLAYERS,
  MODE_BONUS,
  NAME_MAX,
  REACTION_OPTIONS,
  RELAY_SEGMENT_MS,
  REROLL_LIMIT,
  ROUND_END_MS,
  ROUND_OPTIONS,
  STROKE_SIZES,
  TIME_OPTIONS,
  UNDERCOVER_BONUS,
  VOTE_OPTIONS,
  WORD_CATEGORY_OPTIONS,
} from '../../shared/constants';
import { WORD_BANK, WORDS } from '../../shared/words';
import type {
  CreateAck,
  Difficulty,
  DrawOp,
  DrawTime,
  FeedItem,
  GameMode,
  GameResult,
  GuessAck,
  HistoryItem,
  JoinAck,
  LastRound,
  OkAck,
  PlayerPublic,
  PlayerResult,
  ReactionItem,
  RelayInfo,
  RoomConfig,
  RoomState,
  Rounds,
  StatePayload,
  Stroke,
  Team,
  TitleAward,
  Tool,
  TurnHint,
  UndercoverReveal,
  VoteCounts,
  VoteTag,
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
const REACTION_COOLDOWN_MS = 450;
const VOTE_TAGS: VoteTag[] = ['funny', 'abstract', 'favorite'];
const REACTION_MAP = new Map(REACTION_OPTIONS.map((r) => [r.emoji, r.label]));
const CATEGORY_SET = new Set<string>(WORD_CATEGORY_OPTIONS);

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

function cleanCustomWord(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e]/g, '')
    .replace(/[\s\u3000]+/g, '')
    .trim();
}

function emptyVotes(): VoteCounts {
  return { funny: 0, abstract: 0, favorite: 0 };
}

function isGameMode(v: unknown): v is GameMode {
  return typeof v === 'string' && (GAME_MODES as string[]).includes(v);
}

function isVoteTag(v: unknown): v is VoteTag {
  return typeof v === 'string' && (VOTE_TAGS as string[]).includes(v);
}

function modeStrokeLimit(mode: GameMode): number {
  if (mode === 'oneStroke') return 1;
  if (mode === 'threeStrokes') return 3;
  return MAX_STROKES;
}

function modeColors(mode: GameMode): readonly string[] {
  return mode === 'limitedColors' ? LIMITED_COLORS : COLORS;
}

/**
 * 把玩家列表切成接力画小组：尽量 2~3 人一组（4 人拆 2+2，7 人拆 3+2+2…）。
 * 3 人时拆成 2+1，避免一组 3 人全是画手、没人猜词。
 */
function makeRelayGroups(ids: string[]): string[][] {
  if (ids.length === 3) return [[ids[0], ids[1]], [ids[2]]];
  const rest = [...ids];
  const groups: string[][] = [];
  while (rest.length) {
    let take: number;
    if (rest.length === 4) take = 2;
    else if (rest.length === 1) take = 1;
    else take = Math.min(3, rest.length);
    groups.push(rest.splice(0, take));
  }
  return groups;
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
  /** 上次发送快捷表情的时间（防刷） */
  lastReactionAt: number;
  /** 卧底模式统计 */
  undercoverTurns: number;
  undercoverSuccess: number;
}

interface TurnInternal {
  drawerId: string;
  choices: WordEntry[];
  rerollLeft: number;
  word: WordEntry | null;
  /** 看广告解锁的公开提示；新回合会重置为 null */
  hint: TurnHint | null;
  /** 本回合接力画手 ID 列表（标准模式只有当前画手 1 个） */
  relayIds: string[];
  relayIndex: number;
  relayDrawn: string[];
  /** 当前接力棒次的截止时间；标准模式为 null */
  segmentDeadline: number | null;
  /** 卧底模式下本回合的卧底玩家 ID */
  undercoverId: string | null;
  /** roundEnd 期间每个玩家投的画作票 */
  voters: Record<string, VoteTag>;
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
  /** 每个元素是一回合的接力画手组（标准模式长度为 1） */
  turnQueue: string[][];
  turnIndex: number;
  history: HistoryItem[];
  lastRound: LastRound | null;
  result: GameResult | null;
  usedWords: Set<string>;
  /** 房间自定义词库（只在本房间生效） */
  customWords: string[];
  turn: TurnInternal | null;
  timer: NodeJS.Timeout | null;
  relayTimer: NodeJS.Timeout | null;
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
      socket.on('room:custom-add', (payload: unknown, ack?: unknown) =>
        this.ack(ack, () => this.addCustomWord(socket, payload)),
      );
      socket.on('room:custom-remove', (payload: unknown, ack?: unknown) =>
        this.ack(ack, () => this.removeCustomWord(socket, payload)),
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
      socket.on('game:vote', (payload: unknown, ack?: unknown) =>
        this.ack(ack, () => this.voteArtwork(socket, payload)),
      );
      socket.on('reaction:send', (payload: unknown, ack?: unknown) =>
        this.ack(ack, () => this.sendReaction(socket, payload)),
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
      team: null,
      socketId: null,
      joinedAt: now,
      disconnectedAt: null,
      correctMs: [],
      drawGuessMs: [],
      lastGuessAt: 0,
      lastHintAt: 0,
      lastReactionAt: 0,
      undercoverTurns: 0,
      undercoverSuccess: 0,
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
      team: p.team,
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
      config: { ...DEFAULT_CONFIG, categories: [] },
      players: [host],
      hostId: host.id,
      order: [],
      turnQueue: [],
      turnIndex: 0,
      history: [],
      lastRound: null,
      result: null,
      usedWords: new Set(),
      customWords: [],
      turn: null,
      timer: null,
      relayTimer: null,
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
    if (raw.mode !== undefined) {
      if (!isGameMode(raw.mode)) fail('不支持的玩法模式');
      next.mode = raw.mode;
    }
    if (raw.categories !== undefined) {
      if (!Array.isArray(raw.categories)) fail('词库分类格式错误');
      const picked = new Set<string>();
      for (const v of raw.categories) {
        if (typeof v !== 'string' || !CATEGORY_SET.has(v)) fail('不支持的词库分类');
        picked.add(v);
      }
      // 固定按词库分类顺序保存，方便前端回显
      next.categories = WORD_CATEGORY_OPTIONS.filter((c) => picked.has(c));
    }
    room.config = next;
    this.broadcastState(room);
    return { ok: true };
  }

  private addCustomWord(socket: Socket, payload: unknown): OkAck {
    const { room } = this.requireActor(socket);
    if (room.phase !== 'lobby') fail('游戏开始后不能改自定义词库');
    const word = cleanCustomWord(((payload ?? {}) as { word?: unknown }).word);
    if (!word) fail('请输入要添加的词');
    if (Array.from(word).length > CUSTOM_WORD_MAX) fail(`自定义词最多 ${CUSTOM_WORD_MAX} 个字`);
    if (!/^[\u4e00-\u9fffA-Za-z0-9]+$/.test(word)) fail('自定义词只能包含中文、字母或数字');
    if (hasBadWord(word)) fail('这个词不太合适，换一个吧');
    if (room.customWords.length >= MAX_CUSTOM_WORDS) fail(`最多添加 ${MAX_CUSTOM_WORDS} 个自定义词`);
    const norm = normalizeGuess(word);
    if (room.customWords.some((w) => normalizeGuess(w) === norm)) fail('这个词已经在自定义词库里了');
    if (WORD_BANK.some((e) => [e.w, ...(e.alias ?? [])].some((t) => normalizeGuess(t) === norm))) {
      fail('公共词库里已经有这个词了，不用重复添加');
    }
    room.customWords.push(word);
    this.broadcastState(room);
    return { ok: true };
  }

  private removeCustomWord(socket: Socket, payload: unknown): OkAck {
    const { room, player } = this.requireActor(socket);
    if (room.phase !== 'lobby') fail('游戏开始后不能改自定义词库');
    if (!player.isHost) fail('只有房主可以删除自定义词');
    const word = cleanCustomWord(((payload ?? {}) as { word?: unknown }).word);
    const norm = normalizeGuess(word);
    const idx = room.customWords.findIndex((w) => normalizeGuess(w) === norm);
    if (idx < 0) fail('自定义词不存在');
    room.customWords.splice(idx, 1);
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
    p.team = null;
    p.correctMs = [];
    p.drawGuessMs = [];
    p.lastGuessAt = 0;
    p.lastHintAt = 0;
    p.lastReactionAt = 0;
    p.undercoverTurns = 0;
    p.undercoverSuccess = 0;
  }

  private baseWordPool(room: RoomInternal): WordEntry[] {
    const cats = room.config.categories;
    return WORD_BANK.filter(
      (x) => diffOk(x.diff, room.config.difficulty) && (cats.length === 0 || cats.includes(x.cat)),
    );
  }

  private startGameInternal(room: RoomInternal): void {
    this.clearTimer(room);
    // 大厅里掉线的玩家直接清掉
    room.players = room.players.filter((p) => p.connected);
    for (const p of room.players) {
      // 新一局重新计算是否旁观：「再来一局」时所有在场的人一起玩
      p.spectator = false;
    }
    const active = room.players;
    if (active.length < MIN_PLAYERS) fail('至少需要 2 名玩家才能开局');
    const mode = room.config.mode;
    const minForMode = MODE_MIN_PLAYERS[mode] ?? MIN_PLAYERS;
    if (active.length < minForMode) fail(`当前玩法至少需要 ${minForMode} 名玩家才能开局`);
    if (active.length > MAX_PLAYERS) fail(`最多 ${MAX_PLAYERS} 人`);
    // 词池校验：当前分类 + 难度（再加上自定义词）至少能凑出 3 个候选词
    const basePool = this.baseWordPool(room);
    if (basePool.length + room.customWords.length < 3) {
      fail('当前分类与难度组合下可用词太少，请调整词库设置');
    }
    for (const p of active) this.resetStats(p);
    if (!active.some((p) => p.isHost)) {
      active[0].isHost = true;
      room.hostId = active[0].id;
    }

    // 红蓝对抗：洗牌后交替分队
    if (mode === 'teamBattle') {
      const shuffled = shuffle(active);
      shuffled.forEach((p, i) => {
        p.team = i % 2 === 0 ? 'red' : 'blue';
      });
    } else {
      for (const p of active) p.team = null;
    }

    // 每轮出场顺序：红蓝模式按队伍交替出场；其余模式随机
    let order: string[];
    if (mode === 'teamBattle') {
      const reds = shuffle(active.filter((p) => p.team === 'red')).map((p) => p.id);
      const blues = shuffle(active.filter((p) => p.team === 'blue')).map((p) => p.id);
      order = [];
      const maxLen = Math.max(reds.length, blues.length);
      for (let i = 0; i < maxLen; i++) {
        if (reds[i]) order.push(reds[i]);
        if (blues[i]) order.push(blues[i]);
      }
    } else {
      order = shuffle(active.map((p) => p.id));
    }

    // 接力画：每轮按 2~3 人一组切分；其它模式一人一回合
    const roundGroups: string[][] = mode === 'relay' ? makeRelayGroups(order) : order.map((id) => [id]);
    const queue: string[][] = [];
    for (let r = 0; r < room.config.rounds; r++) queue.push(...roundGroups.map((g) => [...g]));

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
    if (room.relayTimer) {
      clearTimeout(room.relayTimer);
      room.relayTimer = null;
    }
  }

  private pickChoices(room: RoomInternal, n: number, exclude: string[] = []): WordEntry[] {
    const banned = new Set(exclude);
    const customPool: WordEntry[] = room.customWords.map((w) => ({ w, cat: '自定义', diff: 2 }));
    const basePool = this.baseWordPool(room);
    const pick = (): WordEntry[] => {
      const out: WordEntry[] = [];
      const have = new Set<string>();
      const add = (x: WordEntry): boolean => {
        if (out.length >= n) return true;
        if (have.has(x.w) || banned.has(x.w) || room.usedWords.has(x.w)) return false;
        have.add(x.w);
        out.push(x);
        return out.length >= n;
      };
      // 自定义词优先：每次先抽 1 个（若还有可用的）
      const customAvail = shuffle(customPool).filter((x) => !banned.has(x.w) && !room.usedWords.has(x.w));
      if (customAvail.length) add(customAvail[0]);
      for (const x of shuffle(basePool)) {
        if (add(x)) break;
      }
      // 公共池不够时再用剩余自定义词补
      for (const x of customAvail) {
        if (add(x)) break;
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
      const fill = (pool: WordEntry[]): void => {
        for (const x of shuffle(pool)) {
          if (picked.length >= n) return;
          if (have.has(x.w) || banned.has(x.w)) continue;
          have.add(x.w);
          picked.push(x);
        }
      };
      fill([...customPool, ...basePool]);
      // 最极端情况兜底：避免选词界面不足 3 个（例如分类+难度池过小）
      if (picked.length < n) fill(WORDS);
    }
    return picked;
  }

  private startTurnAt(room: RoomInternal, startIdx: number): void {
    this.clearTimer(room);
    room.lastRound = null;
    room.turn = null;

    let idx = startIdx;
    while (idx < room.turnQueue.length) {
      const group = room.turnQueue[idx];
      const drawers = group
        .map((id) => room.players.find((x) => x.id === id))
        .filter((p): p is PlayerInternal => !!p && p.connected && !p.spectator);
      if (drawers.length) {
        room.turnIndex = idx;
        this.beginTurn(room, drawers);
        return;
      }
      idx++;
    }
    room.turnIndex = room.turnQueue.length;
    this.finishGame(room);
  }

  private beginTurn(room: RoomInternal, drawers: PlayerInternal[]): void {
    const now = Date.now();
    const choices = this.pickChoices(room, 3);
    const first = drawers[0];
    room.phase = 'choosing';
    room.turn = {
      drawerId: first.id,
      choices,
      rerollLeft: REROLL_LIMIT,
      word: null,
      hint: null,
      relayIds: drawers.map((p) => p.id),
      relayIndex: 0,
      relayDrawn: [],
      segmentDeadline: null,
      undercoverId: null,
      voters: {},
      drawingMs: 0,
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

  private nextRelayAfter(
    room: RoomInternal,
    turn: TurnInternal,
  ): { player: PlayerInternal; index: number } | null {
    for (let i = turn.relayIndex + 1; i < turn.relayIds.length; i++) {
      const p = room.players.find((x) => x.id === turn.relayIds[i]);
      if (p && p.connected && !p.spectator) return { player: p, index: i };
    }
    return null;
  }

  /**
   * 接力画换棒 / 跳过：
   * - 选词阶段第一棒掉线：交给下一位接力画手选词（候选词不变，重置 15 秒）；没人则跳过本回合
   * - 作画阶段每一棒 10 秒结束，或当前画手掉线/离开：交给下一位；没人则结束本回合
   */
  private relayAdvance(room: RoomInternal): void {
    const turn = room.turn;
    if (!turn || (room.phase !== 'choosing' && room.phase !== 'drawing')) return;
    const next = this.nextRelayAfter(room, turn);
    if (room.phase === 'choosing') {
      if (!next) {
        this.advanceWithoutTurn(room);
        return;
      }
      this.clearTimer(room);
      turn.relayIndex = next.index;
      turn.drawerId = next.player.id;
      turn.deadline = Date.now() + CHOOSE_MS;
      room.timer = setTimeout(() => {
        room.timer = null;
        this.autoChoose(room);
      }, CHOOSE_MS);
      this.broadcastState(room);
      return;
    }

    // drawing
    if (room.relayTimer) {
      clearTimeout(room.relayTimer);
      room.relayTimer = null;
    }
    if (!next) {
      this.finishTurn(room, 'drawerLeft');
      return;
    }
    const now = Date.now();
    turn.relayIndex = next.index;
    turn.drawerId = next.player.id;
    if (!turn.relayDrawn.includes(next.player.id)) turn.relayDrawn.push(next.player.id);
    const remainingTotal = Math.max(0, (turn.deadline ?? now) - now);
    const seg = Math.min(RELAY_SEGMENT_MS, remainingTotal);
    turn.segmentDeadline = now + seg;
    const after = this.nextRelayAfter(room, turn);
    if (after && seg < remainingTotal) {
      room.relayTimer = setTimeout(() => {
        room.relayTimer = null;
        if (room.phase === 'drawing' && room.turn && !room.turn.paused) this.relayAdvance(room);
      }, seg);
    }
    this.broadcastState(room);
  }

  private beginDrawing(room: RoomInternal, word: WordEntry): void {
    const turn = room.turn;
    if (!turn || room.phase !== 'choosing') return;
    this.clearTimer(room);
    const now = Date.now();
    const mode = room.config.mode;
    turn.word = word;
    room.usedWords.add(word.w);
    turn.voters = {};
    if (mode === 'relay') {
      turn.drawingMs = Math.max(1, turn.relayIds.length) * RELAY_SEGMENT_MS;
    } else {
      turn.drawingMs = room.config.drawTime * 1000;
    }
    turn.deadline = now + turn.drawingMs;
    turn.paused = null;
    turn.segmentDeadline = null;
    turn.strokes = [];
    turn.feed = [];

    // 卧底模式：从猜词者中随机选一名卧底（画手 / 旁观者不参与）
    turn.undercoverId = null;
    if (mode === 'undercover') {
      const candidates = room.players.filter(
        (p) => p.connected && !p.spectator && p.id !== turn.drawerId,
      );
      if (candidates.length) {
        const spy = candidates[randomInt(candidates.length)];
        turn.undercoverId = spy.id;
        spy.undercoverTurns += 1;
      }
    }

    room.phase = 'drawing';
    if (mode === 'relay') {
      for (const id of turn.relayIds) {
        const p = room.players.find((x) => x.id === id);
        if (p) p.drawTurns += 1;
      }
      turn.relayDrawn = [turn.drawerId];
      turn.segmentDeadline = now + Math.min(RELAY_SEGMENT_MS, turn.drawingMs);
      const next = this.nextRelayAfter(room, turn);
      if (next && turn.drawingMs > RELAY_SEGMENT_MS) {
        room.relayTimer = setTimeout(() => {
          room.relayTimer = null;
          if (room.phase === 'drawing' && room.turn && !room.turn.paused) this.relayAdvance(room);
        }, RELAY_SEGMENT_MS);
      }
    } else {
      const drawer = room.players.find((p) => p.id === turn.drawerId);
      if (drawer) drawer.drawTurns += 1;
      turn.relayDrawn = [turn.drawerId];
    }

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
    const mode = room.config.mode;
    const remainingMs = Math.max(0, (turn.deadline ?? now) - now);
    const elapsedMs = Math.max(0, turn.drawingMs - remainingMs);

    // 本回合实际参与作画的画手（接力画可能多人，标准模式 1 人）
    const drawnIds = mode === 'relay' ? turn.relayDrawn : [turn.drawerId];
    const drawers = drawnIds
      .map((id) => room.players.find((p) => p.id === id))
      .filter((p): p is PlayerInternal => !!p);
    const primaryDrawer =
      drawers[0] ??
      room.players.find((p) => p.id === turn.drawerId) ??
      null;

    let points: { guesser: number; drawer: number } | null = null;
    let winnerPlayer: PlayerInternal | null = null;
    let undercover: UndercoverReveal | null = null;
    const bonus = MODE_BONUS[mode] ?? 0;

    if (reason === 'guessed' && winner && drawers.length) {
      winnerPlayer = winner;
      const remSec = Math.max(0, Math.ceil(remainingMs / 1000));
      const gp = 100 + remSec * 2 + bonus;
      const dpTotal = 60 + remSec + bonus;
      winner.score += gp;
      winner.correctCount += 1;
      winner.correctMs.push(elapsedMs);
      // 画手分：单人全拿；接力画按参与棒次均分（余数给最后一位）
      const k = drawers.length;
      let distributed = 0;
      drawers.forEach((d, i) => {
        const share = i === k - 1 ? dpTotal - distributed : Math.floor(dpTotal / k);
        distributed += share;
        d.score += share;
        d.drawPoints += share;
        d.drawSuccess += 1;
        d.drawGuessMs.push(elapsedMs);
      });
      points = { guesser: gp, drawer: dpTotal };
    } else if (reason === 'timeout' && mode === 'undercover' && turn.undercoverId) {
      // 卧底模式：没人猜中 → 卧底成功带偏全场
      const spy = room.players.find((p) => p.id === turn.undercoverId);
      if (spy) {
        spy.score += UNDERCOVER_BONUS;
        spy.undercoverSuccess += 1;
        undercover = {
          id: spy.id,
          name: spy.name,
          avatar: spy.avatar,
          success: true,
          points: UNDERCOVER_BONUS,
        };
      }
    }
    if (mode === 'undercover' && turn.undercoverId && !undercover) {
      const spy = room.players.find((p) => p.id === turn.undercoverId);
      if (spy) {
        undercover = { id: spy.id, name: spy.name, avatar: spy.avatar, success: false, points: 0 };
      }
    }

    const drawerName = drawers.length
      ? drawers.map((d) => d.name).join('、')
      : (primaryDrawer?.name ?? '???');
    const last: LastRound = {
      turnIndex: room.turnIndex,
      word: word.w,
      wordCat: word.cat,
      drawerId: drawers[0]?.id ?? turn.drawerId,
      drawerName,
      drawerAvatar: drawers[0]?.avatar ?? primaryDrawer?.avatar ?? '👻',
      winnerId: winnerPlayer?.id ?? null,
      winnerName: winnerPlayer?.name ?? null,
      winnerAvatar: winnerPlayer?.avatar ?? null,
      points,
      reason,
      elapsedMs,
      undercover,
      votes: emptyVotes(),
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
      votes: { ...last.votes },
      undercover,
    });

    room.phase = 'roundEnd';
    turn.voters = {};
    turn.deadline = now + ROUND_END_MS;
    turn.paused = null;
    turn.segmentDeadline = null;
    room.timer = setTimeout(() => {
      room.timer = null;
      if (room.phase !== 'roundEnd') return;
      room.turnIndex += 1;
      this.startTurnAt(room, room.turnIndex);
    }, ROUND_END_MS);

    this.broadcastState(room);
  }

  /** 回合作画结束后的画作投票（每回合每人 1 票） */
  private voteArtwork(socket: Socket, payload: unknown): OkAck {
    const { room, player } = this.requireActor(socket);
    if (room.phase !== 'roundEnd' || !room.turn || !room.lastRound) fail('现在不能投票');
    if (player.spectator) fail('旁观中不能投票');
    const tag = ((payload ?? {}) as { tag?: unknown }).tag;
    if (!isVoteTag(tag)) fail('投票选项无效');
    if (room.turn.voters[player.id]) fail('本回合你已经投过票了');
    room.turn.voters[player.id] = tag;
    const last = room.lastRound;
    last.votes[tag] = (last.votes[tag] ?? 0) + 1;
    const h = room.history[room.history.length - 1];
    if (h && h.turnIndex === last.turnIndex) h.votes[tag] = (h.votes[tag] ?? 0) + 1;
    this.broadcastState(room);
    return { ok: true };
  }

  /** 画布快捷表情（玩家与大屏实时飘字） */
  private sendReaction(socket: Socket, payload: unknown): OkAck {
    const { room, player } = this.requireActor(socket);
    if (room.phase !== 'choosing' && room.phase !== 'drawing' && room.phase !== 'roundEnd') {
      fail('现在不能发送表情');
    }
    const emoji = String(((payload ?? {}) as { emoji?: unknown }).emoji ?? '');
    const label = REACTION_MAP.get(emoji);
    if (!label) fail('不支持的表情');
    const now = Date.now();
    if (now - player.lastReactionAt < REACTION_COOLDOWN_MS) fail('慢一点～');
    player.lastReactionAt = now;
    const item: ReactionItem = {
      id: rid(4),
      playerId: player.id,
      name: player.name,
      avatar: player.avatar,
      emoji,
      label,
      ts: now,
    };
    this.io.to(chan(room.code)).emit('reaction:new', item);
    this.io.to(watch(room.code)).emit('reaction:new', item);
    return { ok: true };
  }

  // ───────────── 画手掉线暂停 ─────────────

  private pauseForDrawer(room: RoomInternal): void {
    const turn = room.turn;
    if (!turn) return;
    if (room.config.mode === 'relay') {
      // 接力画不暂停：当前这一棒掉线直接交给下一位，没人可接时结束本回合
      this.relayAdvance(room);
      return;
    }
    if (turn.paused) return;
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
    if (room.config.mode === 'relay') return;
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
    if (room.config.mode === 'relay') {
      this.relayAdvance(room);
      return;
    }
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
    if (room.turn.relayIds.includes(player.id)) fail('画手已经知道答案啦');
    if (room.turn.undercoverId === player.id) fail('卧底已经知道答案啦');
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
    if (room.turn.relayIds.includes(player.id)) fail('画手不能猜自己的词');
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
    // 卧底知道答案，但不能直接猜中；可以故意发错误猜测带偏大家
    if (correct && room.turn.undercoverId === player.id) fail('你是卧底，不能直接猜中答案');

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
    const mode = room.config.mode;
    const strokeLimit = modeStrokeLimit(mode);
    const allowedColors = modeColors(mode);

    let clean: DrawOp | null = null;

    if (op.op === 'start') {
      if (turn.strokes.length >= strokeLimit) return;
      if (typeof op.id !== 'string' || !op.id) return;
      const color = allowedColors.includes(op.color as string) ? (op.color as string) : null;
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
      // 一笔画不允许撤销（否则可以无限重画）；三笔画允许撤销重画，但始终保持最多 3 笔
      if (mode === 'oneStroke') return;
      if (!turn.strokes.length) return;
      turn.strokes.pop();
      clean = { op: 'undo' };
    } else if (op.op === 'clear') {
      // 一笔画 / 三笔画不能清空重来（否则等于没有笔数限制）
      if (mode === 'oneStroke' || mode === 'threeStrokes') return;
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
    const titles = this.buildTitles(sorted, room);
    let teamScores: Record<Team, number> | null = null;
    let winnerTeam: Team | null = null;
    if (room.config.mode === 'teamBattle') {
      const red = active.filter((p) => p.team === 'red').reduce((s, p) => s + p.score, 0);
      const blue = active.filter((p) => p.team === 'blue').reduce((s, p) => s + p.score, 0);
      teamScores = { red, blue };
      winnerTeam = red === blue ? null : red > blue ? 'red' : 'blue';
    }
    room.result = {
      finishedAt: Date.now(),
      mode: room.config.mode,
      players,
      titles,
      history: room.history,
      totalTurns: room.turnQueue.length,
      teamScores,
      winnerTeam,
    };
    room.phase = 'gameEnd';
    room.turn = null;
    room.lastRound = null;
    room.turnIndex = room.turnQueue.length;
    this.logResult(room);
    this.broadcastState(room);
  }

  private buildTitles(sorted: PlayerInternal[], room: RoomInternal): TitleAward[] {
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

    // 卧底模式：有卧底成功带偏全场时，颁发「潜伏大师」
    const spies = sorted.filter((p) => p.undercoverSuccess > 0);
    if (spies.length) {
      const spy = [...spies].sort(
        (a, b) => b.undercoverSuccess - a.undercoverSuccess || b.score - a.score,
      )[0];
      titles.push(
        award('spy', '潜伏大师', '🕵️', `当卧底成功带偏全场 ${spy.undercoverSuccess} 次`, spy),
      );
    }

    // 画作投票称号：每回合结算时大家投出的最搞笑 / 最抽象 / 最想收藏
    for (const opt of VOTE_OPTIONS) {
      let best: HistoryItem | null = null;
      let max = 0;
      for (const h of room.history) {
        const count = h.votes?.[opt.tag] ?? 0;
        if (count > max) {
          max = count;
          best = h;
        }
      }
      if (best && max > 0) {
        titles.push({
          key: opt.tag,
          title: `${opt.label}画作`,
          emoji: opt.emoji,
          desc: `《${best.word}》拿下 ${max} 票`,
          playerId: best.drawerId,
          name: best.drawerName,
          avatar: best.drawerAvatar,
        });
      }
    }
    return titles;
  }

  private restartGame(socket: Socket, payload: unknown): OkAck {
    const { room, player } = this.requireActor(socket);
    if (room.phase !== 'gameEnd') fail('等这一局结束再开新局');
    if (!player.isHost) fail('只有房主可以开下一局');
    const toLobby = !!(payload as { toLobby?: unknown } | null)?.toLobby;
    const remainingPlayers = room.players.filter((p) => p.connected);
    const minForMode = MODE_MIN_PLAYERS[room.config.mode] ?? MIN_PLAYERS;
    if (!toLobby && remainingPlayers.length < minForMode) {
      fail(`当前玩法至少需要 ${minForMode} 名玩家才能开局`);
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
    const totalTurns = room.turnQueue.length;
    const groupsPerRound = Math.max(
      1,
      room.config.rounds > 0 ? Math.floor(totalTurns / room.config.rounds) : totalTurns,
    );

    let round = 1;
    let turnInRound = 1;
    let turnIndex = 0;
    if (totalTurns > 0) {
      if (phase === 'gameEnd') {
        round = room.config.rounds;
        turnInRound = groupsPerRound;
        turnIndex = totalTurns;
      } else {
        const idx = Math.min(room.turnIndex, totalTurns - 1);
        round = Math.floor(idx / groupsPerRound) + 1;
        turnInRound = (idx % groupsPerRound) + 1;
        turnIndex = idx;
      }
    }

    const viewer = viewerId ? room.players.find((p) => p.id === viewerId) ?? null : null;
    const inTurn = phase === 'choosing' || phase === 'drawing' || phase === 'roundEnd';
    const isDrawer = !!turn && !!viewer && viewer.id === turn.drawerId;
    const isRelayDrawer = !!turn && !!viewer && turn.relayIds.includes(viewer.id);
    const isUndercover =
      phase === 'drawing' && !!turn && !!viewer && turn.undercoverId === viewer.id;

    let word: string | null = null;
    if (turn?.word) {
      if (
        phase === 'drawing' &&
        (isDrawer || isRelayDrawer || (room.config.mode === 'undercover' && isUndercover))
      ) {
        word = turn.word.w;
      } else if (phase === 'roundEnd') {
        word = turn.word.w;
      }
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

    let relay: RelayInfo | null = null;
    if (room.config.mode === 'relay' && inTurn && turn) {
      const drawers = turn.relayIds
        .map((id) => room.players.find((p) => p.id === id))
        .filter((p): p is PlayerInternal => !!p)
        .map((p) => ({ id: p.id, name: p.name, avatar: p.avatar }));
      if (drawers.length) {
        relay = {
          index: turn.relayIndex,
          count: drawers.length,
          totalMs: phase === 'drawing' ? turn.drawingMs : drawers.length * RELAY_SEGMENT_MS,
          segmentEndsAt:
            phase === 'drawing' && !turn.paused ? turn.segmentDeadline : null,
          drawers,
        };
      }
    }

    let teamScores: Record<Team, number> | null = null;
    if (room.config.mode === 'teamBattle') {
      const active = room.players.filter((p) => room.order.includes(p.id));
      const red = active.filter((p) => p.team === 'red').reduce((s, p) => s + p.score, 0);
      const blue = active.filter((p) => p.team === 'blue').reduce((s, p) => s + p.score, 0);
      teamScores = { red, blue };
    }

    const you: YouState | null = viewer
      ? {
          id: viewer.id,
          isHost: viewer.isHost,
          isDrawer,
          isRelayDrawer,
          isUndercover,
          spectator: viewer.spectator,
          team: viewer.team,
          vote: phase === 'roundEnd' && turn ? (turn.voters[viewer.id] ?? null) : null,
        }
      : null;

    const state: RoomState = {
      code: room.code,
      phase,
      config: { ...room.config, categories: [...room.config.categories] },
      hostId: room.hostId,
      players: room.players.map((p) => this.pub(p)),
      round,
      totalRounds: room.config.rounds,
      turnInRound,
      turnsPerRound: groupsPerRound,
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
      relay,
      teamScores,
      customWords: [...room.customWords],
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
