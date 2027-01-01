import type { Difficulty, DrawTime, GameMode, RoomConfig, Rounds, VoteTag } from './types';

export const AVATARS = [
  '🐶', '🐱', '🐼', '🦊', '🐸', '🐵', '🐯', '🐰', '🐨', '🐷', '🐙', '🦄',
  '🐧', '🐥', '🦁', '🐮', '🐳', '🦖', '🐹', '🐻', '🐝', '🦋', '🦉', '🐢',
];

export const COLORS = ['#211C17', '#FF5A3C', '#FFB400', '#2F9E44', '#2B7FFF', '#8B5CF6', '#E64980', '#8B5A2B'];
/** 限色模式只开放 3 种颜色：黑 / 珊瑚红 / 蓝 */
export const LIMITED_COLORS = [COLORS[0], COLORS[1], COLORS[4]];
export const STROKE_SIZES = [6, 14, 26];
export const PAPER = '#FFFDF5';

export const CHOOSE_MS = 15_000;
export const REROLL_LIMIT = 1;
/** 结算 + 投票时间（比原来的 5 秒略长，保证来得及投票） */
export const ROUND_END_MS = 6_000;
export const DRAWER_GRACE_MS = 20_000;
/** 接力画每一棒的固定时长 */
export const RELAY_SEGMENT_MS = 10_000;
/** 卧底成功带偏全场的奖励分 */
export const UNDERCOVER_BONUS = 80;

export const MAX_PLAYERS = 16;
export const MAX_SPECTATORS = 16;
export const NAME_MAX = 8;
export const GUESS_MAX = 20;
export const CODE_LEN = 4;
export const MAX_CUSTOM_WORDS = 10;
export const CUSTOM_WORD_MAX = 6;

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
  mode: 'standard',
  categories: [],
};

export const GAME_MODES: GameMode[] = [
  'standard',
  'oneStroke',
  'threeStrokes',
  'limitedColors',
  'mirror',
  'blind',
  'relay',
  'undercover',
  'teamBattle',
];

export const MODE_LABEL: Record<GameMode, string> = {
  standard: '标准',
  oneStroke: '一笔画',
  threeStrokes: '三笔画',
  limitedColors: '限色',
  mirror: '镜像画',
  blind: '盲画',
  relay: '接力画',
  undercover: '卧底',
  teamBattle: '红蓝对抗',
};

export const MODE_HINT: Record<GameMode, string> = {
  standard: '经典你画我猜，轮流作画抢答',
  oneStroke: '整张画只能一笔画完，不能抬笔；猜中双方额外 +20',
  threeStrokes: '最多只能画 3 笔；猜中双方额外 +10',
  limitedColors: '只有黑 / 红 / 蓝 3 种颜色可用；猜中双方额外 +5',
  mirror: '画布左右镜像，画手要反着画；猜中双方额外 +10',
  blind: '画手前段看不到自己的画布，最后 10 秒才揭晓；猜中双方额外 +15',
  relay: '2–3 人接力作画，每人 10 秒，全队一起抢答（至少 3 人）',
  undercover: '每回合随机一名猜词者当卧底：他知道答案但不能直接猜中，没人猜中他拿 80 分（至少 3 人）',
  teamBattle: '随机分红蓝两队，轮流派画手，所有人可猜，按队伍总分决胜（至少 4 人）',
};

export const MODE_MIN_PLAYERS: Record<GameMode, number> = {
  standard: 2,
  oneStroke: 2,
  threeStrokes: 2,
  limitedColors: 2,
  mirror: 2,
  blind: 2,
  relay: 3,
  undercover: 3,
  teamBattle: 4,
};

/** 变体模式猜中/画中的额外奖励分（双方都加） */
export const MODE_BONUS: Record<GameMode, number> = {
  standard: 0,
  oneStroke: 20,
  threeStrokes: 10,
  limitedColors: 5,
  mirror: 10,
  blind: 15,
  relay: 0,
  undercover: 0,
  teamBattle: 0,
};

/** 结算页画作投票选项 */
export const VOTE_OPTIONS: { tag: VoteTag; label: string; emoji: string }[] = [
  { tag: 'funny', label: '最搞笑', emoji: '😂' },
  { tag: 'abstract', label: '最抽象', emoji: '😵' },
  { tag: 'favorite', label: '最想收藏', emoji: '⭐' },
];

export const VOTE_LABEL: Record<VoteTag, string> = {
  funny: '最搞笑',
  abstract: '最抽象',
  favorite: '最想收藏',
};

/** 画布快捷表情 */
export const REACTION_OPTIONS: { emoji: string; label: string }[] = [
  { emoji: '😂', label: '笑死' },
  { emoji: '👏', label: '鼓掌' },
  { emoji: '❓', label: '问号' },
  { emoji: '🔥', label: '太强' },
  { emoji: '😵', label: '抽象' },
  { emoji: '💩', label: '画的啥' },
];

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
  spy: '🕵️',
  funny: '😂',
  abstract: '😵',
  favorite: '⭐',
};

/** 我的画猜档案里展示的称号清单 */
export const TITLE_INFO: { key: string; emoji: string; label: string }[] = [
  { key: 'king', emoji: '👑', label: '画猜之王' },
  { key: 'mind', emoji: '🔮', label: '读心术大师' },
  { key: 'brush', emoji: '🖌️', label: '神笔马良' },
  { key: 'soul', emoji: '🎨', label: '灵魂画手' },
  { key: 'spy', emoji: '🕵️', label: '潜伏大师' },
  { key: 'funny', emoji: '😂', label: '最搞笑画作' },
  { key: 'abstract', emoji: '😵', label: '最抽象画作' },
  { key: 'favorite', emoji: '⭐', label: '最想收藏' },
];

/** 词库分类（与 shared/words.ts 的 WORD_CATEGORIES 保持一致；放这里避免前端打包整个词库） */
export const WORD_CATEGORY_OPTIONS = [
  '动物',
  '植物',
  '食物',
  '生活用品',
  '服饰',
  '家居',
  '数码家电',
  '学习用品',
  '乐器',
  '玩具',
  '运动',
  '交通',
  '自然',
  '动作',
  '活动',
  '职业',
  '动漫',
  '人物',
  '成语',
  '故事',
  '网络热梗',
  '地点',
  '地标',
  '游乐',
  '医疗用品',
] as const;

/** 客户端把房间阶段换算成总时长，用于倒计时环 */
export function phaseTotalMs(phase: string, drawTime: number): number {
  if (phase === 'choosing') return CHOOSE_MS;
  if (phase === 'drawing') return drawTime * 1000;
  if (phase === 'roundEnd') return ROUND_END_MS;
  return 0;
}
