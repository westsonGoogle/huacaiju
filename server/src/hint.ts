import { pinyin } from 'pinyin-pro';

/** 观看激励广告后解锁的提示类型名（当前只有一级：拼音首字母） */
export const HINT_LABEL = '拼音首字母';

/**
 * 把词语转成「拼音首字母」提示，例如：
 *   坐井观天 → "Z J G T"
 *   哆啦A梦  → "D L A M"
 *   卡拉OK   → "K L O K"
 * 非中文字符（英文字母/数字）原样按字符转大写；标点/空格忽略。
 * 提示只给首字母，不包含完整答案。
 */
export function pinyinInitials(word: string): string {
  const items = pinyin(word, {
    pattern: 'first',
    toneType: 'none',
    type: 'array',
    nonZh: 'consecutive',
  });
  const letters: string[] = [];
  for (const item of items) {
    for (const ch of Array.from(String(item))) {
      if (/[a-zA-Z0-9]/.test(ch)) letters.push(ch.toUpperCase());
    }
  }
  return letters.join(' ');
}
