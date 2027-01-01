/**
 * 新功能 UI 走查（标准模式，2 个手机页）：
 * 首页档案空状态 → 大厅玩法模式/分类/自定义词 → 自定义词优先出题 → 快捷表情 →
 * 猜中投票 → 结算画作称号 → 大图重放笔迹 → 回首页档案已记录。
 * 用法：先启动服务（含构建好的 web/dist），再运行 npm run ui:features
 */
import { chromium } from 'playwright-core';
const BASE = process.env.UI_URL || 'http://localhost:3010';
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await chromium.launch({ executablePath: CHROME, headless: true });
const mk = async () => {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage(); page.setDefaultTimeout(15000);
  const errs = []; page.on('console', m => { if (m.type()==='error') errs.push(m.text()); }); page.on('pageerror', e => errs.push(e.message));
  return { page, errs };
};
const host = await mk(); const guest = await mk();
try {
  console.log('1) 首页档案空状态');
  await host.page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await host.page.locator('#home-name').waitFor();
  if (!(await host.page.locator('.archive-empty').isVisible())) throw new Error('archive empty state missing');
  await host.page.fill('#home-name', '档案房主');
  await host.page.click('.create-btn');
  await host.page.waitForURL(/\/room\/\d{4}$/, { timeout: 10000 });
  const code = host.page.url().match(/\/room\/(\d{4})$/)[1];
  await host.page.locator('.invite-card').waitFor();
  console.log('   room', code);

  await guest.page.goto(`${BASE}/r/${code}`, { waitUntil: 'domcontentloaded' });
  await guest.page.locator('#join-name').waitFor();
  await guest.page.fill('#join-name', '档案朋友');
  await guest.page.locator('.join-card .btn-primary').click();
  await guest.page.waitForURL(/\/room\/\d{4}$/, { timeout: 10000 });
  await guest.page.locator('.lobby').waitFor();
  await host.page.waitForFunction(() => document.querySelectorAll('.players-card .player-tile:not(.empty)').length === 2, null, { timeout: 8000 });

  console.log('2) 大厅：玩法模式 / 分类 / 自定义词');
  if (await host.page.locator('.mode-btn').count() < 9) throw new Error('mode buttons missing');
  if (await host.page.locator('.cat-chip').count() < 20) throw new Error('category chips missing');
  // 切到盲画再切回标准，验证配置生效
  await host.page.locator('.mode-btn', { hasText: '盲画' }).click();
  await host.page.waitForFunction(() => document.body.textContent.includes('画手前段看不到自己的画布'), null, { timeout: 4000 });
  await host.page.locator('.mode-btn', { hasText: '标准' }).click();
  await sleep(200);
  // 选分类「食物」
  await host.page.locator('.cat-chip', { hasText: /^食物$/ }).click();
  await sleep(250);
  await guest.page.waitForFunction(() => document.body.textContent.includes('已选 1 类'), null, { timeout: 4000 });
  // 自定义词：朋友添加，房主看到；房主添加重复词报错
  await guest.page.locator('.custom-input').fill('小明的猫');
  await guest.page.locator('.custom-add-btn').click();
  await host.page.waitForFunction(() => document.querySelector('.custom-chip')?.textContent?.includes('小明的猫'), null, { timeout: 4000 });
  await host.page.locator('.custom-input').fill('小明的猫');
  await host.page.locator('.custom-add-btn').click();
  await host.page.waitForFunction(() => document.body.textContent.includes('已经在自定义词库里了'), null, { timeout: 4000 });
  console.log('   lobby controls ok');

  console.log('3) 开局：自定义词优先 + 表情互动');
  await host.page.locator('.start-card .btn-primary').click();
  let drawer = null;
  for (let i = 0; i < 150 && !drawer; i++) {
    for (const p of [host, guest]) if (await p.page.locator('.choose-overlay').isVisible().catch(() => false)) { drawer = p; break; }
    if (!drawer) await sleep(100);
  }
  if (!drawer) throw new Error('drawer not found');
  const guesser = drawer === host ? guest : host;
  const firstChoice = (await drawer.page.locator('.choice-word').first().innerText()).trim();
  console.log('   first choice =', firstChoice);
  if (!(await drawer.page.locator('.choice-btn').first().innerText()).includes('自定义')) throw new Error('custom word not prioritized');
  await drawer.page.locator('.choice-btn').first().click();
  await drawer.page.locator('.word-chip').waitFor();
  const word = (await drawer.page.locator('.word-chip b').innerText()).trim();
  if (word !== firstChoice) throw new Error('word mismatch');
  await guesser.page.locator('.guess-input').waitFor();
  // 画一笔，供后面画廊回放用
  {
    const box = await drawer.page.locator('.drawing-canvas canvas').boundingBox();
    await drawer.page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
    await drawer.page.mouse.down();
    await drawer.page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.6, { steps: 6 });
    await drawer.page.mouse.up();
    await sleep(250);
  }
  // 表情互动
  await guesser.page.locator('.reaction-btn').first().click();
  await guesser.page.locator('.reaction-bubble').first().waitFor({ timeout: 3000 });
  await drawer.page.locator('.reaction-bubble').first().waitFor({ timeout: 3000 });
  console.log('   reaction bubble ok');

  console.log('4) 猜中 → 投票 → 结算 → 回放 → 档案');
  await sleep(300);
  await guesser.page.locator('.guess-input').fill(word);
  await guesser.page.locator('.guess-btn').click();
  await guesser.page.locator('.roundend-overlay').waitFor({ state: 'visible', timeout: 5000 });
  await guesser.page.locator('.vote-box').waitFor({ timeout: 3000 });
  // 双方投「最搞笑」
  await guesser.page.locator('.vote-btn').first().click();
  await drawer.page.locator('.vote-btn').first().click();
  await guesser.page.waitForFunction(() => document.querySelector('.vote-btn.active') && document.querySelector('.vote-btn em')?.textContent?.trim() === '2', null, { timeout: 4000 });
  // 等第 2 回合：选词 → 猜中 → 投票 → 结算
  let drawer2 = null;
  for (let i = 0; i < 120 && !drawer2; i++) {
    for (const p of [host, guest]) if (await p.page.locator('.choose-overlay').isVisible().catch(() => false)) { drawer2 = p; break; }
    if (!drawer2) await sleep(100);
  }
  if (!drawer2) throw new Error('turn2 drawer not found');
  const guesser2 = drawer2 === host ? guest : host;
  await drawer2.page.locator('.choice-btn').first().click();
  await drawer2.page.locator('.word-chip').waitFor({ timeout: 6000 });
  const word2 = (await drawer2.page.locator('.word-chip b').innerText()).trim();
  await guesser2.page.locator('.guess-input:not([disabled])').waitFor({ timeout: 6000 });
  await sleep(300);
  await guesser2.page.locator('.guess-input').fill(word2);
  await guesser2.page.locator('.guess-btn').click();
  await guesser2.page.locator('.vote-box').waitFor({ timeout: 6000 });
  await guesser2.page.locator('.vote-btn').nth(2).click();
  await drawer2.page.locator('.vote-btn').nth(2).click();
  await guesser2.page.locator('.results').waitFor({ timeout: 10000 });
  console.log('   results reached');
  // 称号应包含 最搞笑画作（因为 2 票）
  if (!(await guesser.page.locator('.titles').innerText()).includes('最搞笑画作')) throw new Error('vote title missing in results');
  // 打开画廊并重放
  await guesser.page.locator('.art-card').first().click();
  await guesser.page.locator('.lightbox').waitFor();
  if (!(await guesser.page.locator('.replay-btn').isVisible())) throw new Error('replay button missing');
  await guesser.page.locator('.replay-btn').click();
  await guesser.page.waitForFunction(() => document.querySelector('.replay-btn')?.textContent?.includes('重放中'), null, { timeout: 1500 }).catch(() => {});
  await guesser.page.waitForFunction(() => document.querySelector('.replay-btn')?.textContent?.includes('重放笔迹'), null, { timeout: 8000 });
  await guesser.page.locator('.lightbox-close').click();
  // 保存战报图按钮存在
  if (!(await guesser.page.locator('.actions .btn', { hasText: '保存战报图' }).isVisible())) throw new Error('poster button missing');
  // 房主离开回首页看档案
  host.page.once('dialog', (d) => d.accept());
  await host.page.locator('.topbar .btn-ghost').click();
  await host.page.waitForURL(`${BASE}/`, { timeout: 8000 });
  await host.page.locator('.archive-stats').waitFor({ timeout: 4000 });
  const archiveText = (await host.page.locator('.archive').innerText()).replace(/\n/g, ' ');
  console.log('   archive:', archiveText.slice(0, 160));
  if (!/对局/.test(archiveText) || !(await host.page.locator('.archive-title.owned').count())) throw new Error('archive not updated');
  if (host.errs.length || guest.errs.length) throw new Error('browser errors: ' + [...host.errs, ...guest.errs].join(' | '));
  console.log('\n✅ UI FEATURES CHECK PASSED');
} catch (e) {
  console.log('ERR host:', host.errs, 'guest:', guest.errs);
  console.log('urls:', host.page.url(), guest.page.url());
  console.log('host text:', (await host.page.locator('body').innerText().catch(() => '')).slice(0, 300).replace(/\n/g, ' | '));
  throw e;
} finally {
  await b.close();
}
