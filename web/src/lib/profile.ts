import { AVATARS, NAME_MAX } from '../../../shared/constants';
import type { GameResult } from '../../../shared/types';

const PROFILE_KEY = 'hcj_profile_v1';
const STATS_KEY = 'hcj_stats_v1';
const CRED_PREFIX = 'hcj_room_';

export interface Profile {
  name: string;
  avatar: string;
}

export interface RoomCred {
  playerId: string;
  token: string;
}

function storageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* 隐私模式忽略 */
  }
}

function storageRemove(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export function randomAvatar(): string {
  return AVATARS[Math.floor(Math.random() * AVATARS.length)];
}

export function loadProfile(): Profile {
  const raw = storageGet(PROFILE_KEY);
  if (raw) {
    try {
      const p = JSON.parse(raw) as Partial<Profile>;
      return {
        name: typeof p.name === 'string' ? Array.from(p.name).slice(0, NAME_MAX).join('') : '',
        avatar: typeof p.avatar === 'string' && AVATARS.includes(p.avatar) ? p.avatar : randomAvatar(),
      };
    } catch {
      /* ignore */
    }
  }
  return { name: '', avatar: randomAvatar() };
}

export function saveProfile(p: Profile): void {
  storageSet(PROFILE_KEY, JSON.stringify(p));
}

export function getCred(code: string): RoomCred | null {
  const raw = storageGet(CRED_PREFIX + code);
  if (!raw) return null;
  try {
    const c = JSON.parse(raw) as Partial<RoomCred>;
    if (typeof c.playerId === 'string' && typeof c.token === 'string') {
      return { playerId: c.playerId, token: c.token };
    }
  } catch {
    /* ignore */
  }
  return null;
}

export function setCred(code: string, cred: RoomCred): void {
  storageSet(CRED_PREFIX + code, JSON.stringify(cred));
}

export function clearCred(code: string): void {
  storageRemove(CRED_PREFIX + code);
}

/** 本机「我的画猜档案」：对局数 / 胜场 / 分数 / 猜中画中 / 称号收集 */
export interface PlayerStats {
  gamesPlayed: number;
  wins: number;
  totalScore: number;
  bestScore: number;
  totalCorrect: number;
  totalDrawSuccess: number;
  totalDrawTurns: number;
  titles: Record<string, number>;
  /** 已计入的对局 key（code:finishedAt），避免重连/刷新重复计数 */
  recorded: string[];
  lastPlayedAt: number | null;
}

function emptyStats(): PlayerStats {
  return {
    gamesPlayed: 0,
    wins: 0,
    totalScore: 0,
    bestScore: 0,
    totalCorrect: 0,
    totalDrawSuccess: 0,
    totalDrawTurns: 0,
    titles: {},
    recorded: [],
    lastPlayedAt: null,
  };
}

export function loadStats(): PlayerStats {
  const base = emptyStats();
  const raw = storageGet(STATS_KEY);
  if (!raw) return base;
  try {
    const p = JSON.parse(raw) as Partial<PlayerStats>;
    const num = (v: unknown): number =>
      typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;
    const titles: Record<string, number> = {};
    if (p.titles && typeof p.titles === 'object') {
      for (const [k, v] of Object.entries(p.titles)) {
        if (typeof v === 'number' && v > 0) titles[k] = Math.floor(v);
      }
    }
    return {
      gamesPlayed: num(p.gamesPlayed),
      wins: num(p.wins),
      totalScore: num(p.totalScore),
      bestScore: num(p.bestScore),
      totalCorrect: num(p.totalCorrect),
      totalDrawSuccess: num(p.totalDrawSuccess),
      totalDrawTurns: num(p.totalDrawTurns),
      titles,
      recorded: Array.isArray(p.recorded) ? p.recorded.filter((x): x is string => typeof x === 'string').slice(-30) : [],
      lastPlayedAt: typeof p.lastPlayedAt === 'number' ? p.lastPlayedAt : null,
    };
  } catch {
    return base;
  }
}

function saveStats(s: PlayerStats): void {
  storageSet(STATS_KEY, JSON.stringify(s));
}

/** 对局结算时调用：把本机玩家这一局的成绩写入档案（同一局只计一次） */
export function recordGameResult(code: string, result: GameResult, playerId: string): void {
  const key = `${code}:${result.finishedAt}`;
  const stats = loadStats();
  if (stats.recorded.includes(key)) return;
  const me = result.players.find((p) => p.id === playerId);
  if (!me) return;
  stats.gamesPlayed += 1;
  if (me.rank === 1) stats.wins += 1;
  stats.totalScore += me.score;
  stats.bestScore = Math.max(stats.bestScore, me.score);
  stats.totalCorrect += me.correctCount;
  stats.totalDrawSuccess += me.drawSuccess;
  stats.totalDrawTurns += me.drawTurns;
  for (const t of result.titles) {
    if (t.playerId === playerId) stats.titles[t.key] = (stats.titles[t.key] ?? 0) + 1;
  }
  stats.recorded = [...stats.recorded, key].slice(-30);
  stats.lastPlayedAt = result.finishedAt;
  saveStats(stats);
}

export function clearStats(): void {
  storageRemove(STATS_KEY);
}
