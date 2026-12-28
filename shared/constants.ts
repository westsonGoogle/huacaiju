import type { Difficulty, DrawTime, RoomConfig, Rounds } from './types';

export const AVATARS = [
  '🐶', '🐱', '🐼', '🦊', '🐸', '🐵', '🐯', '🐰', '🐨', '🐷', '🐙', '🦄',
  '🐧', '🐥', '🦁', '🐮', '🐳', '🦖', '🐹', '🐻', '🐝', '🦋', '🦉', '🐢',
];

export const COLORS = ['#211C17', '#FF5A3C', '#FFB400', '#2F9E44', '#2B7FFF', '#8B5CF6', '#E64980', '#8B5A2B'];
export const STROKE_SIZES = [6, 14, 26];
export const PAPER = '#FFFDF5';

export const CHOOSE_MS = 15_000;
export const REROLL_LIMIT = 1;
export const ROUND_END_MS = 5_000;
export const DRAWER_GRACE_MS = 20_000;

export const MAX_PLAYERS = 16;
export const MAX_SPECTATORS = 16;
export const NAME_MAX = 8;
export const GUESS_MAX = 20;
export const CODE_LEN = 4;

export const TIME_OPTIONS: DrawTime[] = [45, 60, 90];
export const ROUND_OPTIONS: Rounds[] = [1, 2, 3];
export const DIFFICULTY_OPTIONS: Difficulty[] = ['easy', 'normal', 'hard', 'mixed'];

export const DIFFICULTY_LABEL: Record<Difficulty, string> = {
  easy: '简单',
  normal: '普通',
  hard: '困难',
  mixed: '混合',
};

export const DIFFICULTY_HINT: Record<Difficulty, string> = {
  easy: '全是简单常见词，新手/小孩友好',
  normal: '简单 + 进阶混合，最推荐',
  hard: '全是烧脑难题，成语/故事/热梗/冷门词扎堆',
  mixed: '完全随机，全难度',
};

export const DEFAULT_CONFIG: RoomConfig = {
  drawTime: 60,
  rounds: 1,
  difficulty: 'normal',
};

/** 难度对应的词库难度过滤（困难只出 diff=3，避免“困难”里混入大量普通词） */
export const DIFFICULTY_FILTER: Record<Difficulty, Array<1 | 2 | 3>> = {
  easy: [1],
  normal: [1, 2],
  hard: [3],
  mixed: [1, 2, 3],
};

export const TITLE_EMOJI: Record<string, string> = {
  king: '👑',
  mind: '🔮',
  brush: '🖌️',
  soul: '🎨',
};

/** 客户端把房间阶段换算成总时长，用于倒计时环 */
export function phaseTotalMs(phase: string, drawTime: number): number {
  if (phase === 'choosing') return CHOOSE_MS;
  if (phase === 'drawing') return drawTime * 1000;
  if (phase === 'roundEnd') return ROUND_END_MS;
  return 0;
}
