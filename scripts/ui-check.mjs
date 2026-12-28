/**
 * 端到端 UI 走查：用系统 Chrome 开 3 个手机页 + 1 个大屏页，真实跑完一局并截图。
 * 用法：先启动服务（含构建好的 web/dist），再运行 npm run ui:check
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const ORIGIN = (process.env.UI_URL || 'http://localhost:3010').replace(/\/+$/, '');
/** 站点子路径，例如 GitHub Pages 预览时传 UI_BASE=/huacaiju/ */
const BASE_PATH = process.env.UI_BASE || '/';
/** hash 路由预览时传 UI_HASH=1 */
const HASH_MODE = process.env.UI_HASH === '1';
const homeUrl = `${ORIGIN}${BASE_PATH}`;
const routeUrl = (p) => (HASH_MODE ? `${ORIGIN}${BASE_PATH}#${p}` : `${ORIGIN}${BASE_PATH.replace(/\/$/, '')}${p}`);
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const OUT = path.resolve('docs/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const notes = [];

function watch(page, label) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`[${label}] console: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`[${label}] pageerror: ${err.message}`));
}

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

try {
  const mobile = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, acceptDownloads: true };
  const ctxHost = await browser.newContext(mobile);
  const ctxP2 = await browser.newContext(mobile);
  const ctxP3 = await browser.newContext(mobile);
  const ctxDesk = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });

  const host = await ctxHost.newPage();
  const p2 = await ctxP2.newPage();
  const p3 = await ctxP3.newPage();
  const desk = await ctxDesk.newPage();
  for (const [pg, label] of [[host, 'host'], [p2, 'p2'], [p3, 'p3'], [desk, 'desk']]) watch(pg, label);

  const shot = async (page, name, fullPage = false, settle = 180) => {
    if (typeof fullPage === 'number') {
      settle = fullPage;
      fullPage = false;
    }
    await page.waitForTimeout(settle);
    await page.screenshot({ path: path.join(OUT, name), fullPage });
    console.log('  📸', name);
  };
  const fontsReady = async (page) => page.evaluate(() => document.fonts.ready.then(() => true));

  // ───── 1. 首页 & 建房 ─────
  console.log('1) 首页 / 建房');
  await host.goto(homeUrl, { waitUntil: 'networkidle' });
  await fontsReady(host);
  await shot(host, '01-home-mobile.png', true);

  await desk.goto(homeUrl, { waitUntil: 'networkidle' });
  await fontsReady(desk);
  await shot(desk, '00-home-desktop.png');

  await host.fill('#home-name', '小周');
  await host.click('.create-btn');
  await host.waitForURL(/\/room\/\d{4}/, { timeout: 8000 });
  const code = host.url().split('/room/')[1];
  await host.locator('.invite-card').waitFor({ timeout: 8000 });
  await host.locator('.qr-box img').waitFor({ timeout: 5000 });
  const qrOk = await host.evaluate(() => {
    const img = document.querySelector('.qr-box img');
    return !!img && img.naturalWidth > 50;
  });
  if (!qrOk) throw new Error('QR image not rendered');
  notes.push(`room code = ${code}, QR rendered`);
  await shot(host, '02-lobby-host-mobile.png', true);

  // 大屏大厅
  await desk.goto(routeUrl(`/screen/${code}`), { waitUntil: 'networkidle' });
  await desk.locator('.s-lobby').waitFor({ timeout: 8000 });
  await desk.locator('.xl .qr-box img').waitFor({ timeout: 5000 });
  await shot(desk, '03-screen-lobby.png');

  // ───── 2. 扫码页加入 ─────
  console.log('2) 扫码加入页 & 玩家进房');
  await p2.goto(routeUrl(`/r/${code}`), { waitUntil: 'networkidle' });
  await fontsReady(p2);
  await shot(p2, '04-join-mobile.png', true);
  await p2.fill('#join-name', '阿明');
  await p2.locator('.join-card .btn-primary').click();
  await p2.waitForURL(/\/room\//, { timeout: 8000 });
  await p2.locator('.lobby').waitFor({ timeout: 8000 });

  await p3.goto(routeUrl(`/r/${code}`), { waitUntil: 'networkidle' });
  await p3.fill('#join-name', '小红');
  await p3.locator('.join-card .btn-primary').click();
  await p3.waitForURL(/\/room\//, { timeout: 8000 });
  await p3.locator('.lobby').waitFor({ timeout: 8000 });

  await host.waitForFunction(() => document.querySelectorAll('.players-card .player-tile:not(.empty)').length === 3, null, { timeout: 8000 });
  await desk.waitForFunction(() => document.querySelectorAll('.s-player:not(.ghost)').length === 3, null, { timeout: 8000 });
  await shot(host, '05-lobby-3players.png', true);
  await shot(desk, '05b-screen-lobby-3players.png');

  // ───── 3. 开局 ─────
  console.log('3) 开局 & 第一回合（选词 / 画 / 猜）');
  const players = [host, p2, p3];

  async function findDrawer(timeout = 10_000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      for (const pg of players) {
        try {
          if (await pg.locator('.choose-overlay').isVisible()) return pg;
        } catch {
          /* page busy */
        }
      }
      await sleep(100);
    }
    throw new Error('timeout finding drawer page with choose overlay');
  }

  async function canvasInk(page) {
    return page.evaluate(() => {
      const c = document.querySelector('.drawing-canvas canvas');
      if (!c) return -1;
      const ctx = c.getContext('2d');
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      let ink = 0;
      for (let i = 0; i < data.length; i += 16) {
        // 背景是 #FFFDF5；统计明显偏离纸色的像素
        if (data[i] < 235 || data[i + 1] < 230 || data[i + 2] < 215) ink++;
      }
      return ink;
    });
  }

  async function drawCat(page, variant = 0) {
    const box = await page.locator('.drawing-canvas canvas').boundingBox();
    if (!box) throw new Error('no canvas box');
    const X = (nx) => box.x + nx * box.width;
    const Y = (ny) => box.y + ny * box.height;
    const stroke = async (pts, steps = 5) => {
      await page.mouse.move(X(pts[0][0]), Y(pts[0][1]));
      await page.mouse.down();
      for (let i = 1; i < pts.length; i++) {
        await page.mouse.move(X(pts[i][0]), Y(pts[i][1]), { steps });
        await sleep(12);
      }
      await page.mouse.up();
      await sleep(35);
    };
    // 白纸：先确认画布在视口内
    if (variant === 0) {
      // 猫脸
      const head = [];
      for (let i = 0; i <= 22; i++) {
        const a = (i / 22) * Math.PI * 2;
        head.push([0.5 + Math.cos(a) * 0.19, 0.56 + Math.sin(a) * 0.23]);
      }
      await stroke(head, 2);
      await stroke([[0.34, 0.4], [0.31, 0.24], [0.44, 0.35]], 4);
      await stroke([[0.66, 0.4], [0.69, 0.24], [0.56, 0.35]], 4);
      // 眼睛 + 鼻子 + 嘴
      await stroke([[0.425, 0.5], [0.435, 0.51], [0.445, 0.5]], 2);
      await stroke([[0.555, 0.5], [0.565, 0.51], [0.575, 0.5]], 2);
      await stroke([[0.5, 0.57], [0.475, 0.61], [0.5, 0.6], [0.525, 0.61], [0.5, 0.57]], 3);
      // 胡须
      await stroke([[0.42, 0.58], [0.28, 0.55]], 3);
      await stroke([[0.42, 0.62], [0.29, 0.65]], 3);
      await stroke([[0.58, 0.58], [0.72, 0.55]], 3);
      await stroke([[0.58, 0.62], [0.71, 0.65]], 3);
      // 换珊瑚色画一个蝴蝶结
      await page.locator('.tools .swatch').nth(1).click();
      await stroke([[0.5, 0.8], [0.39, 0.74], [0.39, 0.86], [0.5, 0.8], [0.61, 0.74], [0.61, 0.86], [0.5, 0.8]], 3);
    } else {
      // 之后几回合画简单一点：小房子 / 太阳
      await stroke([[0.28, 0.62], [0.28, 0.36], [0.5, 0.2], [0.72, 0.36], [0.72, 0.62], [0.28, 0.62]], 4);
      await stroke([[0.43, 0.62], [0.43, 0.48], [0.57, 0.48], [0.57, 0.62]], 3);
      await page.locator('.tools .swatch').nth(2).click();
      const sun = [];
      for (let i = 0; i <= 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        sun.push([0.82 + Math.cos(a) * 0.06, 0.22 + Math.sin(a) * 0.06]);
      }
      await stroke(sun, 3);
      await stroke([[0.2, 0.8], [0.8, 0.8]], 6);
    }
  }

  await host.locator('.start-card .btn-primary').click();

  const totalTurns = 3;
  for (let turn = 0; turn < totalTurns; turn++) {
    const drawer = await findDrawer(12_000);
    const others = players.filter((p) => p !== drawer);
    console.log(`   turn ${turn + 1}: drawer = ${drawer === host ? 'host' : drawer === p2 ? 'p2' : 'p3'}`);

    await drawer.locator('.choose-overlay').waitFor({ state: 'visible' });
    if (turn === 0) {
      await shot(drawer, '06-choosing-drawer.png', false, 0);
      await others[0].locator('.wait-overlay').waitFor({ state: 'visible', timeout: 5000 });
      await shot(others[0], '07-choosing-wait.png', false, 0);
      await desk.locator('.s-overlay').waitFor({ state: 'visible', timeout: 5000 });
      await shot(desk, '08-screen-choosing.png', 0);
    }

    try {
      await drawer.locator('.choice-btn').first().click({ timeout: 2500 });
    } catch (e) {
      // 15 秒选词超时后系统会自动选第一个，允许继续
      if (!(await drawer.locator('.word-chip').isVisible().catch(() => false))) throw e;
    }
    await drawer.locator('.word-chip').waitFor({ state: 'visible', timeout: 5000 });
    const word = (await drawer.locator('.word-chip b').innerText()).trim();
    notes.push(`turn ${turn + 1} word = ${word}`);
    console.log(`   word = ${word}`);

    for (const pg of others) {
      await pg.locator('.guess-form .guess-input:not([disabled])').waitFor({ timeout: 5000 });
    }
    await desk.waitForFunction(
      () => {
        const el = document.querySelector('.s-hint-sub');
        return el && el.textContent && el.textContent.includes('猜一猜');
      },
      null,
      { timeout: 5000 },
    );

    if (turn === 0) {
      await shot(drawer, '09-drawing-drawer.png', true);
      await shot(others[0], '10-drawing-guesser.png', true);
      await shot(desk, '11-screen-drawing-empty.png', 80);
    }

    await drawCat(drawer, turn);
    await sleep(550);
    const inkDrawer = await canvasInk(drawer);
    const inkGuesser = await canvasInk(others[0]);
    const inkScreen = await canvasInk(desk);
    if (inkDrawer < 200) throw new Error(`drawer canvas ink too low: ${inkDrawer}`);
    if (inkGuesser < 200) throw new Error(`guesser canvas did not sync: ${inkGuesser}`);
    if (inkScreen < 200) throw new Error(`screen canvas did not sync: ${inkScreen}`);
    notes.push(`turn ${turn + 1} ink: drawer=${inkDrawer} guesser=${inkGuesser} screen=${inkScreen}`);

    if (turn === 0) {
      await shot(drawer, '09b-drawing-drawer-drawn.png', true);
      await shot(others[0], '10b-drawing-guesser-synced.png', true);
      await shot(desk, '11b-screen-drawing.png', 80);
    }

    // 错误猜测 → feed
    await others[0].fill('.guess-input', '肯定不是土豆');
    await others[0].locator('.guess-btn').click();
    await others[0].locator('.feed-pill').first().waitFor({ state: 'visible', timeout: 3000 });
    if (turn === 0) await shot(others[0], '12-drawing-guesser-wrong-guess.png', true);

    // 正确猜测 → roundEnd
    await sleep(120);
    await others[1].fill('.guess-input', word);
    await others[1].locator('.guess-btn').click();
    await others[1].locator('.roundend-overlay').waitFor({ state: 'visible', timeout: 3000 });

    if (turn === 0) {
      const t = await others[1].locator('.roundend-overlay').innerText();
      if (!t.includes('猜中了') || !t.includes(word)) throw new Error(`roundEnd overlay text unexpected: ${t}`);
      await shot(others[1], '13-roundEnd-guesser.png', false, 60);
      await shot(desk, '14-screen-roundEnd.png', false, 40);
      await shot(drawer, '15-roundEnd-drawer.png', false, 40);
    }

    if (turn === totalTurns - 1) {
      // 等自动进入结算
      await others[1].locator('.res-main').waitFor({ state: 'visible', timeout: 10_000 });
    } else {
      // 等下一回合选词（5 秒 roundEnd 后）
      await sleep(300);
    }
  }

  // ───── 4. 结算 ─────
  console.log('4) 结算页 / 战报图');
  await host.locator('.res-main').waitFor({ state: 'visible', timeout: 10_000 });
  await desk.locator('.s-results').waitFor({ state: 'visible', timeout: 8000 });
  await sleep(700);
  await shot(host, '16-results-host.png', true);
  await shot(p2, '17-results-player.png', true);
  await shot(desk, '18-screen-results.png');
  await shot(desk, '18b-screen-results-full.png', true);

  // 点开画廊大图
  await host.locator('.art-card').first().click();
  await host.locator('.lightbox').waitFor({ state: 'visible', timeout: 3000 });
  await shot(host, '16b-lightbox.png');
  await host.locator('.lightbox-close').click();

  // 保存战报图
  const posterPath = path.join(OUT, '19-poster.png');
  const [download] = await Promise.all([
    host.waitForEvent('download', { timeout: 20_000 }),
    host.getByRole('button', { name: /保存战报图/ }).click(),
  ]);
  await download.saveAs(posterPath);
  const stat = fs.statSync(posterPath);
  if (stat.size < 30_000) throw new Error(`poster too small: ${stat.size}`);
  notes.push(`poster saved ${(stat.size / 1024).toFixed(0)} KB`);

  // 回到房间 → 大厅
  await host.getByRole('button', { name: '回到房间' }).click();
  await host.locator('.lobby').waitFor({ state: 'visible', timeout: 5000 });
  await p2.locator('.lobby').waitFor({ state: 'visible', timeout: 5000 });
  await shot(host, '20-back-to-lobby.png', true);

  console.log('\nNotes:');
  for (const n of notes) console.log(' •', n);
  if (errors.length) {
    console.log('\nBrowser errors:');
    for (const e of errors) console.log(' ✖', e);
    throw new Error(`${errors.length} browser error(s)`);
  }
  console.log('\n✅ UI CHECK PASSED');
} catch (e) {
  console.error('\n❌ UI CHECK FAILED:', e);
  if (errors.length) for (const er of errors) console.error('  ✖', er);
  process.exitCode = 1;
} finally {
  await browser.close();
}
