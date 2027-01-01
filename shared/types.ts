// 共享类型：服务端与前端（手机端 / 大屏端）共用

export type Difficulty = 'easy' | 'normal' | 'hard' | 'mixed';
export type Phase = 'lobby' | 'choosing' | 'drawing' | 'roundEnd' | 'gameEnd';
export type Tool = 'pen' | 'eraser';
export type DrawTime = 45 | 60 | 90;
export type Rounds = 1 | 2 | 3;
export type GameMode =
  | 'standard'
  | 'oneStroke'
  | 'threeStrokes'
  | 'limitedColors'
  | 'mirror'
  | 'blind'
  | 'relay'
  | 'undercover'
  | 'teamBattle';
export type Team = 'red' | 'blue';
export type VoteTag = 'funny' | 'abstract' | 'favorite';
export type VoteCounts = Record<VoteTag, number>;

export interface WordEntry {
  /** 词 */
  w: string;
  /** 分类，例如 动物 / 食物 */
  cat: string;
  /** 难度 1 简单 2 普通 3 困难 */
  diff: 1 | 2 | 3;
  /** 也算猜中的别名 */
  alias?: string[];
}

export interface RoomConfig {
  drawTime: DrawTime;
  rounds: Rounds;
  difficulty: Difficulty;
  /** 玩法模式（单选） */
  mode: GameMode;
  /** 本局限定词库分类；空数组 = 全部 */
  categories: string[];
}

/** 归一化坐标（0~1），[x, y] */
export type Pt = [number, number];

export interface Stroke {
  id: string;
  color: string;
  /** 逻辑画布宽度 800 下的笔粗 */
  size: number;
  tool: Tool;
  pts: Pt[];
}

export type DrawOp =
  | { op: 'start'; id: string; color: string; size: number; tool: Tool; pt: Pt }
  | { op: 'points'; id: string; pts: Pt[] }
  | { op: 'end'; id: string }
  | { op: 'undo' }
  | { op: 'clear' };

export interface FeedItem {
  id: string;
  playerId: string;
  name: string;
  avatar: string;
  text: string;
  correct: boolean;
  ts: number;
}

export interface PlayerPublic {
  id: string;
  name: string;
  avatar: string;
  score: number;
  isHost: boolean;
  connected: boolean;
  spectator: boolean;
  correctCount: number;
  drawTurns: number;
  drawSuccess: number;
  drawPoints: number;
  /** 红蓝对抗模式下的队伍 */
  team: Team | null;
}

/** 卧底模式结算时揭晓的卧底信息 */
export interface UndercoverReveal {
  id: string;
  name: string;
  avatar: string;
  /** 是否成功带偏（没人猜中，卧底拿到奖励） */
  success: boolean;
  points: number;
}

export interface RelayInfo {
  /** 当前第几棒（0 起） */
  index: number;
  count: number;
  /** 本回合接力总时长（毫秒） */
  totalMs: number;
  /** 当前这一棒的截止时间（服务端毫秒时间戳）；暂停时为 null */
  segmentEndsAt: number | null;
  drawers: { id: string; name: string; avatar: string }[];
}

export interface LastRound {
  turnIndex: number;
  word: string;
  wordCat: string;
  drawerId: string;
  drawerName: string;
  drawerAvatar: string;
  winnerId: string | null;
  winnerName: string | null;
  winnerAvatar: string | null;
  points: { guesser: number; drawer: number } | null;
  reason: 'guessed' | 'timeout' | 'drawerLeft';
  elapsedMs: number | null;
  /** 仅卧底模式非空 */
  undercover: UndercoverReveal | null;
  /** 本回合结算时的画作投票统计 */
  votes: VoteCounts;
}

export interface HistoryItem {
  turnIndex: number;
  word: string;
  drawerId: string;
  drawerName: string;
  drawerAvatar: string;
  winnerId: string | null;
  winnerName: string | null;
  reason: 'guessed' | 'timeout' | 'drawerLeft';
  points: { guesser: number; drawer: number } | null;
  elapsedMs: number | null;
  strokes: Stroke[];
  votes: VoteCounts;
  undercover: UndercoverReveal | null;
}

export interface TitleAward {
  key: string;
  title: string;
  emoji: string;
  desc: string;
  playerId: string;
  name: string;
  avatar: string;
}

export interface PlayerResult extends PlayerPublic {
  rank: number;
}

export interface GameResult {
  finishedAt: number;
  mode: GameMode;
  players: PlayerResult[];
  titles: TitleAward[];
  history: HistoryItem[];
  totalTurns: number;
  /** 仅红蓝对抗模式非空 */
  teamScores: Record<Team, number> | null;
  winnerTeam: Team | null;
}

/** 画布快捷表情（现场互动） */
export interface ReactionItem {
  id: string;
  playerId: string;
  name: string;
  avatar: string;
  emoji: string;
  label: string;
  ts: number;
}

/** 看广告解锁的本回合公开提示（不直接给答案） */
export interface TurnHint {
  /** 提示等级（从 1 开始） */
  level: number;
  /** 提示类型名，例如「拼音首字母」 */
  label: string;
  /** 提示内容，例如「Z J G T」 */
  text: string;
  /** 解锁提示的玩家（观看广告的人） */
  unlockedBy: { id: string; name: string; avatar: string } | null;
}

export interface RoomState {
  code: string;
  phase: Phase;
  config: RoomConfig;
  hostId: string | null;
  players: PlayerPublic[];
  /** 当前轮次（1 起） */
  round: number;
  totalRounds: number;
  /** 本轮第几个画手（1 起） */
  turnInRound: number;
  turnsPerRound: number;
  /** 全局第几回合（0 起，用于 key） */
  turnIndex: number;
  totalTurns: number;
  drawer: { id: string; name: string; avatar: string } | null;
  /** 猜的人能看到的提示：字数 + 分类（选词阶段为空） */
  wordHint: { len: number; cat: string } | null;
  /** 本回合看广告解锁的公开提示（只有 drawing 阶段解锁后非空） */
  hint: TurnHint | null;
  /** 只有画手在作画阶段能看到；roundEnd 时所有人可见 */
  word: string | null;
  /** 只有画手在选词阶段能看到 */
  choices: WordEntry[] | null;
  rerollLeft: number | null;
  /** 当前阶段截止时间（服务端毫秒时间戳）；暂停时为 null */
  deadline: number | null;
  paused: { remainingMs: number; resumeAt: number } | null;
  /** 当前回合的笔画（用于重连/新加入） */
  strokes: Stroke[];
  feed: FeedItem[];
  /** 接力画当前棒次信息（仅 relay 模式的 choosing/drawing/roundEnd 非空） */
  relay: RelayInfo | null;
  /** 红蓝对抗当前队伍总分（仅 teamBattle 模式非空） */
  teamScores: Record<Team, number> | null;
  /** 房间自定义词库（只在本房间生效，lobby 可增删） */
  customWords: string[];
  /** 仅在 roundEnd 阶段下发 */
  lastRound: LastRound | null;
  /** 仅在 gameEnd 阶段下发 */
  result: GameResult | null;
  serverTime: number;
}

export interface YouState {
  id: string;
  isHost: boolean;
  /** 当前是否轮到「你」执笔（接力画只有当前一棒为 true） */
  isDrawer: boolean;
  /** 是否为本回合接力画手之一（包括当前棒与等待接棒的画手） */
  isRelayDrawer: boolean;
  /** 卧底模式下本回合你是否是卧底 */
  isUndercover: boolean;
  spectator: boolean;
  /** 红蓝对抗模式下的队伍 */
  team: Team | null;
  /** 本回合画作投票你投了什么（roundEnd 有效） */
  vote: VoteTag | null;
}

export interface StatePayload {
  room: RoomState;
  you: YouState | null;
}

export interface CreateAck {
  ok: boolean;
  error?: string;
  code?: string;
  playerId?: string;
  token?: string;
}

export interface JoinAck {
  ok: boolean;
  error?: string;
  code?: string;
  playerId?: string;
  token?: string;
  spectator?: boolean;
}

export interface OkAck {
  ok: boolean;
  error?: string;
}

export interface GuessAck {
  ok: boolean;
  correct?: boolean;
  points?: number;
  error?: string;
}

export interface PublicConfig {
  publicUrl: string | null;
  lanHosts: string[];
  port: number;
}
