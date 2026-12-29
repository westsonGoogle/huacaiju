/**
 * 看广告换提示（H5 模拟广告）UI 走查：
 * - 猜词者看到「看广告解锁提示」入口，画手/旁观者没有
 * - 提前跳过广告不解锁提示，可重新发起
 * - 完整看完 5 秒模拟广告后，全房间解锁「拼音首字母」提示（不直接给答案）
 * - 猜错后提示仍在；猜中回合结束后提示消失
 * 用法：先启动服务（含构建好的 web/dist），再运行 npm run ui:hint
 */
import { chromium } from 'playwright-core';

const BASE = process.env.UI_URL || 'http://localhost:3010';
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
async function newPlayer() {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return { page, errors };
}

const host = await newPlayer();
const guest = await newPlayer();
const players = [host, guest];

try {
  await host.page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await host.page.locator('#home-name').waitFor();
  await host.page.fill('#home-name', '房主');
  await host.page.click('.create-btn');
  await host.page.waitForURL(/\/room\/\d{4}$/, { timeout: 8000 });
  const code = host.page.url().match(/\/room\/(\d{4})$/)[1];
  await host.page.locator('.invite-card').waitFor({ timeout: 8000 });

  await guest.page.goto(`${BASE}/r/${code}`, { waitUntil: 'domcontentloaded' });
  await guest.page.locator('#join-name').waitFor();
  await guest.page.fill('#join-name', '朋友');
  await guest.page.locator('.join-card .btn-primary').click();
  await guest.page.waitForURL(/\/room\/\d{4}$/, { timeout: 8000 });
  await guest.page.locator('.lobby').waitFor({ timeout: 8000 });
  await host.page.waitForFunction(() => document.querySelectorAll('.players-card .player-tile:not(.empty)').length === 2, null, { timeout: 8000 });
  await host.page.locator('.start-card .btn-primary').click();
  console.log(`1) 开局（房间 ${code}）`);

  let drawer = null;
  for (let i = 0; i < 120 && !drawer; i++) {
    for (const p of players) {
      if (await p.page.locator('.choose-overlay').isVisible().catch(() => false)) {
        drawer = p;
        break;
      }
    }
    if (!drawer) await sleep(100);
  }
  if (!drawer) throw new Error('drawer not found');
  const guesser = players.find((p) => p !== drawer);
  await drawer.page.locator('.choice-btn').first().click();
  await drawer.page.locator('.word-chip').waitFor({ timeout: 5000 });
  const word = (await drawer.page.locator('.word-chip b').innerText()).trim();
  console.log(`   word = ${word}`);

  await guesser.page.locator('.hint-btn').waitFor({ timeout: 5000 });
  if (await guesser.page.locator('.hint-bar').count()) throw new Error('hint should not exist before unlock');
  if (await drawer.page.locator('.hint-btn').count()) throw new Error('drawer should not see hint button');
  console.log('2) 猜词者看到「看广告解锁提示」按钮');
  const btnText = (await guesser.page.locator('.hint-btn').innerText()).replace(/\n/g, ' ');
  if (!/看广告解锁提示/.test(btnText) || !/不直接给答案/.test(btnText)) throw new Error(`hint button text unexpected: ${btnText}`);

  console.log('3) 提前跳过广告：不解锁提示，可重新点');
  await guesser.page.locator('.hint-btn').click();
  await guesser.page.locator('.ad-overlay').waitFor({ state: 'visible', timeout: 3000 });
  const adText = (await guesser.page.locator('.ad-card').innerText()).replace(/\n/g, ' ');
  if (!/模拟广告/.test(adText) || !/不会直接显示答案/.test(adText)) throw new Error(`ad modal text unexpected: ${adText}`);
  await sleep(1100);
  await guesser.page.locator('.ad-skip').click();
  await guesser.page.locator('.ad-overlay').waitFor({ state: 'hidden', timeout: 3000 });
  await sleep(300);
  if (await guesser.page.locator('.hint-bar').count()) throw new Error('skipped ad must not unlock hint');
  await guesser.page.locator('.hint-btn').waitFor({ state: 'visible', timeout: 3000 });

  console.log('4) 完整看完 5 秒模拟广告：解锁本回合拼音首字母提示');
  await guesser.page.locator('.hint-btn').click();
  await guesser.page.locator('.ad-overlay').waitFor({ state: 'visible', timeout: 3000 });
  await guesser.page.locator('.hint-bar').waitFor({ state: 'visible', timeout: 9000 });
  await guesser.page.locator('.ad-overlay').waitFor({ state: 'hidden', timeout: 3000 });
  const hintBar = (await guesser.page.locator('.hint-bar').innerText()).replace(/\n/g, ' ');
  const letters = (await guesser.page.locator('.hint-letters').innerText()).trim();
  console.log(`   ${hintBar}`);
  if (!/拼音首字母/.test(hintBar) || !/看广告解锁/.test(hintBar)) throw new Error('hint bar text unexpected');
  if (!/^[A-Z0-9 ]+$/.test(letters)) throw new Error(`hint letters unexpected: ${letters}`);
  if (letters === word.toUpperCase()) throw new Error('hint equals full answer');
  if (await guesser.page.locator('.word-chip').count()) throw new Error('guesser should not see word');
  if (await guesser.page.locator('.hint-btn').count()) throw new Error('hint button should disappear after unlock');
  if (await drawer.page.locator('.hint-bar').count()) throw new Error('drawer should not show hint bar');

  console.log('5) 猜错后提示仍在；猜中回合结束，提示消失');
  await sleep(300);
  await guesser.page.locator('.guess-input').fill('完全不对');
  await guesser.page.locator('.guess-btn').click();
  await guesser.page.locator('.feed-pill').first().waitFor({ timeout: 3000 });
  await sleep(200);
  if (!(await guesser.page.locator('.hint-bar').isVisible())) throw new Error('hint bar disappeared after wrong guess');
  await sleep(300);
  await guesser.page.locator('.guess-input').fill(word);
  await guesser.page.locator('.guess-btn').click();
  await guesser.page.locator('.roundend-overlay').waitFor({ state: 'visible', timeout: 5000 });
  if (await guesser.page.locator('.hint-bar').count()) throw new Error('hint bar should be hidden at roundEnd');

  if (host.errors.length || guest.errors.length) {
    throw new Error(`browser errors: ${[...host.errors, ...guest.errors].join(' | ')}`);
  }
  console.log('\n✅ UI HINT CHECK PASSED');
} finally {
  await browser.close();
}
