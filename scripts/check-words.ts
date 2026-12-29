/**
 * 词库校验：分类、难度、重词、别名冲突、各难度/分类数量。
 * 用法：npm run check:words
 */
import { DIFFICULTY_FILTER } from '../shared/constants';
import type { Difficulty } from '../shared/types';
import { WORDS, WORD_BANK, WORD_CATEGORIES } from '../shared/words';
import { pinyinInitials } from '../server/src/hint';

function normalize(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[.,，。!！?？、~～…"'“”‘’()（）\[\]【】{}<>《》:：;；\-—_·]/g, '');
}

const errors: string[] = [];
const warnings: string[] = [];
const cats = new Set<string>(WORD_CATEGORIES);
const byWord = new Map<string, string>();
const byAlias = new Map<string, string>();

const diffCount: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
const catCount = new Map<string, number>();
const catDiff = new Map<string, Record<number, number>>();

for (const e of WORDS) {
  if (!cats.has(e.cat)) errors.push(`未知分类「${e.cat}」：${e.w}`);
  if (![1, 2, 3].includes(e.diff)) errors.push(`难度非法：${e.w}`);
  if (!e.w || e.w !== e.w.trim()) errors.push(`词为空或首尾有空格：「${e.w}」`);
  if (Array.from(e.w).length > 8) warnings.push(`词偏长（${Array.from(e.w).length} 字）：${e.w}`);

  const mainKey = normalize(e.w);
  if (byWord.has(mainKey)) errors.push(`重词：「${e.w}」与「${byWord.get(mainKey)}」`);
  else byWord.set(mainKey, e.w);

  diffCount[e.diff] += 1;
  catCount.set(e.cat, (catCount.get(e.cat) ?? 0) + 1);
  const cd = catDiff.get(e.cat) ?? { 1: 0, 2: 0, 3: 0 };
  cd[e.diff] += 1;
  catDiff.set(e.cat, cd);

  for (const a of e.alias ?? []) {
    const key = normalize(a);
    if (!key) errors.push(`空别名：${e.w}`);
    if (key === mainKey) {
      warnings.push(`别名与词条重复（可删）：${e.w} → ${a}`);
      continue;
    }
    if (byAlias.has(key)) errors.push(`别名冲突：「${a}」同时属于「${byAlias.get(key)}」和「${e.w}」`);
    else byAlias.set(key, e.w);
  }
}

// 别名不能同时是另一个词条的主词
for (const [key, owner] of byAlias) {
  const main = byWord.get(key);
  if (main && main !== owner) errors.push(`别名撞主词：「${key}」是「${main}」的主词，同时是「${owner}」的别名`);
}

const expectedTotal = WORDS.length;
if (WORD_BANK.length !== expectedTotal) {
  errors.push(`WORD_BANK 去重后数量 ${WORD_BANK.length} ≠ WORDS ${expectedTotal}（有重复词）`);
}

// 看广告提示校验：每个词都能生成拼音首字母，且提示不能直接等于完整答案
const hintSamples: Array<[string, string]> = [
  ['坐井观天', 'Z J G T'],
  ['哪吒', 'N Z'],
  ['曹操', 'C C'],
  ['哆啦A梦', 'D L A M'],
  ['T恤', 'T X'],
  ['卡拉OK', 'K L O K'],
];
for (const [word, expected] of hintSamples) {
  const got = pinyinInitials(word);
  if (got !== expected) errors.push(`拼音首字母异常：${word} 期望「${expected}」实际「${got}」`);
}
for (const e of WORD_BANK) {
  const hint = pinyinInitials(e.w);
  if (!hint) errors.push(`无法生成拼音提示：${e.w}`);
  else if (hint.replace(/\s+/g, '').toLowerCase() === normalize(e.w)) {
    errors.push(`提示直接暴露完整答案：${e.w} → ${hint}`);
  }
}

// 各难度池必须足够大（选词一次要 3 个不重复词）；池子大小必须与真实选词规则一致
const pools = Object.keys(DIFFICULTY_FILTER) as Difficulty[];
const poolSizes = Object.fromEntries(
  pools.map((d) => {
    const allowed = new Set<number>(DIFFICULTY_FILTER[d]);
    return [d, WORDS.filter((x) => allowed.has(x.diff)).length];
  }),
) as Record<Difficulty, number>;
for (const [k, n] of Object.entries(poolSizes)) {
  if (n < 24) errors.push(`难度池 ${k} 仅 ${n} 个，太少`);
}

// 分类数量检查（每个分类至少 8 个，避免过于细碎）
for (const c of WORD_CATEGORIES) {
  const n = catCount.get(c) ?? 0;
  if (n < 8) errors.push(`分类「${c}」只有 ${n} 个词`);
}
for (const c of catCount.keys()) {
  if (!cats.has(c)) errors.push(`分类「${c}」未在 WORD_CATEGORIES 中声明`);
}

console.log(`词库总数：${expectedTotal} 个（去重后 ${WORD_BANK.length}）`);
console.log(`难度分布：简单 ${diffCount[1]} / 普通 ${diffCount[2]} / 困难 ${diffCount[3]}`);
console.log(`选词池：简单 ${poolSizes.easy} · 普通 ${poolSizes.normal} · 困难 ${poolSizes.hard} · 混合 ${poolSizes.mixed}`);
console.log(`看广告提示（拼音首字母）示例：坐井观天 → ${pinyinInitials('坐井观天')}；哆啦A梦 → ${pinyinInitials('哆啦A梦')}；卡拉OK → ${pinyinInitials('卡拉OK')}`);
console.log('\n分类分布（简单/普通/困难）：');
for (const c of WORD_CATEGORIES) {
  const cd = catDiff.get(c) ?? { 1: 0, 2: 0, 3: 0 };
  console.log(`  ${c.padEnd(5, '　')} ${String(catCount.get(c) ?? 0).padStart(3)}  (${cd[1]}/${cd[2]}/${cd[3]})`);
}

if (warnings.length) {
  console.log(`\n提醒（${warnings.length}）：`);
  for (const w of warnings) console.log(`  - ${w}`);
}
if (errors.length) {
  console.error(`\n❌ 词库校验失败（${errors.length} 项）：`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log('\n✅ 词库校验通过');
