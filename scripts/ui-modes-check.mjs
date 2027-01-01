/**
 * 新玩法 UI 走查（一笔画 / 限色 / 镜像画 / 盲画 / 接力画 / 卧底 / 红蓝对抗 + 大屏表情）：
 * 每个模式建房 → 选词 → 验证对应界面元素（不跑完整局，逻辑由 simulate-features 覆盖）。
 * 用法：先启动服务（含构建好的 web/dist），再运行 npm run ui:modes（浏览器较慢时约 2–4 分钟）
 */
import { chromium } from 'playwright-core';
const BASE = process.env.UI_URL || 'http://localhost:3010';
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await chromium.launch({ executablePath: CHROME, headless: true });
let allErrs = [];
async function newPlayer(name, { desktop = false } = {}) {
  const ctx = await b.newContext({ viewport: desktop ? { width: 1280, height: 800 } : { width: 390, height: 844 } });
  const page = await ctx.newPage(); page.setDefaultTimeout(15000);
  page.on('console', m => { if (m.type() === 'error') allErrs.push(`${name}:${m.text()}`); });
  page.on('pageerror', e => allErrs.push(`${name}:pageerror:${e.message}`));
  return { name, ctx, page };
}
async function createRoom(host, modeLabel, guestsNames) {
  await host.page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await host.page.locator('#home-name').waitFor();
  await host.page.fill('#home-name', host.name);
  await host.page.click('.create-btn');
  await host.page.waitForURL(/\/room\/\d{4}$/, { timeout: 12000 });
  const code = host.page.url().match(/\/room\/(\d{4})$/)[1];
  await host.page.locator('.invite-card').waitFor();
  if (modeLabel !== '标准') {
    await host.page.locator('.mode-btn').filter({ hasText: new RegExp(`^${modeLabel}$`) }).click();
    await host.page.waitForFunction((label) => [...document.querySelectorAll('.mode-btn.active')].some((el) => el.textContent.trim() === label), modeLabel, { timeout: 4000 });
    await sleep(150);
  }
  const players = [host];
  for (const gname of guestsNames) {
    const g = await newPlayer(gname);
    await g.page.goto(`${BASE}/r/${code}`, { waitUntil: 'domcontentloaded' });
    await g.page.locator('#join-name').waitFor();
    await g.page.fill('#join-name', gname);
    await g.page.locator('.join-card .btn-primary').click();
    await g.page.waitForURL(/\/room\/\d{4}$/, { timeout: 12000 });
    await g.page.locator('.lobby').waitFor();
    players.push(g);
  }
  await host.page.waitForFunction((n) => document.querySelectorAll('.players-card .player-tile:not(.empty)').length === n, players.length, { timeout: 10000 });
  return { code, players };
}
async function startGame(players) {
  await players[0].page.locator('.start-card .btn-primary').click();
  let drawer = null;
  for (let i = 0; i < 160 && !drawer; i++) {
    for (const p of players) if (await p.page.locator('.choose-overlay').isVisible().catch(() => false)) { drawer = p; break; }
    if (!drawer) await sleep(100);
  }
  if (!drawer) throw new Error('drawer not found');
  await drawer.page.locator('.choose-overlay').waitFor();
  return drawer;
}
async function closeAll(ctxs) { for (const c of ctxs) await c.close().catch(() => {}); }

try {
  console.log('1) 一笔画 UI');
  {
    const host = await newPlayer('一笔画UI甲');
    const { players } = await createRoom(host, '一笔画', ['一笔画UI乙']);
    const drawer = await startGame(players);
    await drawer.page.locator('.choice-btn').first().click();
    await drawer.page.locator('.word-chip').waitFor();
    const swatches = await drawer.page.locator('.tools .swatch').count();
    const toolTexts = (await drawer.page.locator('.tools .tool-btn').allInnerTexts()).join('|');
    const left1 = (await drawer.page.locator('.stroke-left').innerText()).trim();
    console.log('   swatches=', swatches, 'tools=', toolTexts, 'left=', left1);
    if (swatches !== 8) throw new Error('oneStroke palette should be 8 colors');
    if (/橡皮|撤销|清空/.test(toolTexts)) throw new Error('oneStroke should hide eraser/undo/clear');
    if (!/还能画 1 笔/.test(left1)) throw new Error('stroke-left text wrong: ' + left1);
    const box = await drawer.page.locator('.drawing-canvas canvas').boundingBox();
    await drawer.page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.3);
    await drawer.page.mouse.down(); await drawer.page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.6, { steps: 5 }); await drawer.page.mouse.up();
    await drawer.page.waitForFunction(() => document.querySelector('.stroke-left')?.textContent?.includes('笔数用完了'), null, { timeout: 3000 });
    await closeAll(players.map(p => p.ctx));
  }
  console.log('2) 限色 / 镜像 / 盲画 UI');
  {
    const host = await newPlayer('限色UI甲');
    const { players } = await createRoom(host, '限色', ['限色UI乙']);
    const drawer = await startGame(players);
    await drawer.page.locator('.choice-btn').first().click();
    await drawer.page.locator('.word-chip').waitFor();
    const swatches = await drawer.page.locator('.tools .swatch').count();
    if (swatches !== 3) throw new Error(`limitedColors swatches=${swatches}`);
    await closeAll(players.map(p => p.ctx));
  }
  {
    const host = await newPlayer('镜像UI甲');
    const { players } = await createRoom(host, '镜像画', ['镜像UI乙']);
    const drawer = await startGame(players);
    await drawer.page.locator('.choice-btn').first().click();
    await drawer.page.locator('.word-chip').waitFor();
    const guesser = players.find(p => p !== drawer);
    if (!(await drawer.page.locator('.drawing-canvas.mirrored').count())) throw new Error('drawer canvas not mirrored');
    if (!(await guesser.page.locator('.drawing-canvas.mirrored').count())) throw new Error('guesser canvas not mirrored');
    await closeAll(players.map(p => p.ctx));
  }
  {
    const host = await newPlayer('盲画UI甲');
    const { players } = await createRoom(host, '盲画', ['盲画UI乙']);
    const drawer = await startGame(players);
    await drawer.page.locator('.choice-btn').first().click();
    await drawer.page.locator('.word-chip').waitFor();
    const guesser = players.find(p => p !== drawer);
    await drawer.page.locator('.blind-cover').waitFor({ state: 'visible', timeout: 3000 });
    if (await guesser.page.locator('.blind-cover').count()) throw new Error('guesser should not see blind cover');
    console.log('   mirror/limited/blind ok');
    await closeAll(players.map(p => p.ctx));
  }
  console.log('3) 接力画 / 卧底 UI');
  {
    const host = await newPlayer('接力UI甲');
    const { players } = await createRoom(host, '接力画', ['接力UI乙', '接力UI丙']);
    const drawer = await startGame(players);
    await drawer.page.locator('.choice-btn').first().click();
    const word = (await drawer.page.locator('.word-chip b').innerText()).trim();
    await drawer.page.locator('.relay-banner').waitFor({ timeout: 5000 });
    for (const p of players) await p.page.locator('.relay-banner').waitFor({ timeout: 5000 }).catch(() => {});
    const waiters = [];
    const guessers = [];
    for (const p of players) {
      if (await p.page.locator('.relay-wait-bar').isVisible().catch(() => false)) waiters.push(p);
      else if (await p.page.locator('.guess-form').isVisible().catch(() => false)) guessers.push(p);
    }
    console.log('   word=', word, 'waiters=', waiters.map(p => p.name), 'guessers=', guessers.map(p => p.name));
    if (waiters.length !== 1 || guessers.length !== 1) throw new Error('relay UI roles wrong');
    if (!(await waiters[0].page.locator('.relay-wait-bar').innerText()).includes(word)) throw new Error('relay waiter should see word');
    await closeAll(players.map(p => p.ctx));
  }
  {
    const host = await newPlayer('卧底UI甲');
    const { players } = await createRoom(host, '卧底', ['卧底UI乙', '卧底UI丙']);
    const drawer = await startGame(players);
    await drawer.page.locator('.choice-btn').first().click();
    const word = (await drawer.page.locator('.word-chip b').innerText()).trim();
    await sleep(350);
    const others = players.filter(p => p !== drawer);
    const spies = [];
    for (const p of others) if (await p.page.locator('.undercover-bar').isVisible().catch(() => false)) spies.push(p);
    console.log('   word=', word, 'undercover=', spies.map(p => p.name));
    if (spies.length !== 1) throw new Error('exactly one undercover bar expected');
    if (!(await spies[0].page.locator('.undercover-bar').innerText()).includes(word)) throw new Error('undercover bar missing word');
    if (await drawer.page.locator('.undercover-bar').count()) throw new Error('drawer should not see undercover bar');
    await closeAll(players.map(p => p.ctx));
  }
  console.log('4) 红蓝对抗 UI + 大屏表情');
  {
    const host = await newPlayer('红蓝UI房主');
    const { code, players } = await createRoom(host, '红蓝对抗', ['红蓝UI乙', '红蓝UI丙', '红蓝UI丁']);
    const screen = await newPlayer('大屏UI', { desktop: true });
    await screen.page.goto(`${BASE}/screen/${code}`, { waitUntil: 'domcontentloaded' });
    await screen.page.locator('.s-lobby').waitFor({ timeout: 10000 });
    await startGame(players);
    await sleep(300);
    for (const p of players) await p.page.locator('.team-score-bar').waitFor({ timeout: 5000 });
    const redCount = await host.page.locator('.score-chip.team-red').count();
    const blueCount = await host.page.locator('.score-chip.team-blue').count();
    if (redCount !== 2 || blueCount !== 2) throw new Error(`team distribution red=${redCount} blue=${blueCount}`);
    await screen.page.locator('.side-team-score').waitFor({ timeout: 5000 });
    // 所有玩家都在选词/等待界面，点快捷表情，验证大屏飘字
    await host.page.locator('.reaction-btn').nth(1).click();
    await screen.page.locator('.s-reaction').first().waitFor({ timeout: 4000 });
    const reactText = await screen.page.locator('.s-reaction').first().innerText();
    console.log('   team chips red/blue=', redCount, blueCount, '| screen reaction=', reactText.replace(/\n/g, ' '));
    await closeAll([...players.map(p => p.ctx), screen.ctx]);
  }
  if (allErrs.length) throw new Error('browser errors: ' + allErrs.join(' | '));
  console.log('\n✅ UI MODES CHECK PASSED');
} catch (e) {
  console.log('ERROR:', e.message.split('\n')[0]);
  console.log('browser errors:', allErrs);
  throw e;
} finally {
  await b.close();
}
