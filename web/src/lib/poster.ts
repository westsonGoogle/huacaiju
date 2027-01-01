import QRCode from 'qrcode';
import { PAPER } from '../../../shared/constants';
import type { GameResult, HistoryItem } from '../../../shared/types';
import { formatDate } from './format';
import { LOGICAL_W, renderStrokes } from './render';

const W = 750;
const H = 1160;
const INK = '#211C17';
const INK_SOFT = '#6A6055';
const YELLOW = '#FFD23F';
const PAPER_2 = '#FFFDF6';
const DISPLAY = '"ZCOOL KuaiLe", "PingFang SC", sans-serif';
const BODY = '-apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image load failed'));
    img.src = src;
  });
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let chars = Array.from(text);
  while (chars.length > 1) {
    chars = chars.slice(0, -1);
    const candidate = `${chars.join('')}…`;
    if (ctx.measureText(candidate).width <= maxWidth) return candidate;
  }
  return '…';
}

function drawingCard(
  ctx: CanvasRenderingContext2D,
  item: HistoryItem,
  x: number,
  y: number,
  w: number,
  h: number,
  mirrored = false,
): void {
  ctx.save();
  // 卡片
  ctx.fillStyle = 'rgba(33,28,23,0.9)';
  rr(ctx, x + 5, y + 5, w, h, 18);
  ctx.fill();
  ctx.fillStyle = PAPER_2;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 3.5;
  rr(ctx, x, y, w, h, 18);
  ctx.fill();
  ctx.stroke();

  const pad = 10;
  const imgX = x + pad;
  const imgY = y + pad;
  const imgW = w - pad * 2;
  const imgH = Math.round((imgW * 3) / 4);

  // 用离屏 canvas 渲染画作
  const off = document.createElement('canvas');
  off.width = 640;
  off.height = 480;
  const octx = off.getContext('2d');
  if (octx) renderStrokes(octx, item.strokes, 640, 480, mirrored);

  ctx.save();
  rr(ctx, imgX, imgY, imgW, imgH, 10);
  ctx.clip();
  ctx.drawImage(off, imgX, imgY, imgW, imgH);
  ctx.restore();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.5;
  rr(ctx, imgX, imgY, imgW, imgH, 10);
  ctx.stroke();

  ctx.fillStyle = INK;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `800 15px ${BODY}`;
  const captionY = imgY + imgH + Math.round((h - pad - imgH) / 2) + 1;
  const word = fitText(ctx, `答案：${item.word}`, maxWidthWith(ctx, imgW, () => ` · 画手 ${item.drawerAvatar} ${item.drawerName}`));
  ctx.fillText(word, imgX + 4, captionY);
  const wordW = ctx.measureText(word).width;
  ctx.font = `700 14px ${BODY}`;
  ctx.fillStyle = INK_SOFT;
  ctx.fillText(
    fitText(ctx, ` · 画手 ${item.drawerAvatar} ${item.drawerName}`, Math.max(40, imgW - wordW - 8)),
    imgX + 4 + wordW,
    captionY,
  );
  ctx.restore();
}

function maxWidthWith(ctx: CanvasRenderingContext2D, total: number, suffixFn: () => string): number {
  const prev = ctx.font;
  ctx.font = `700 14px ${BODY}`;
  const suffix = Math.min(120, ctx.measureText(suffixFn()).width);
  ctx.font = prev;
  return Math.max(60, total - suffix - 8);
}

export async function buildPoster(
  result: GameResult,
  code: string,
  homeUrlStr: string,
  mirrored = false,
): Promise<Blob> {
  try {
    await Promise.all([
      document.fonts.load(`64px ${DISPLAY}`),
      document.fonts.load(`700 16px ${BODY}`),
      document.fonts.load(`800 16px ${BODY}`),
    ]);
  } catch {
    /* 字体没加载好也能画 */
  }

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas not supported');

  // 底色 + 波点
  ctx.fillStyle = '#FFF4DC';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(33,28,23,0.08)';
  for (let y = 14; y < H; y += 26) {
    for (let x = 14; x < W; x += 26) {
      ctx.beginPath();
      ctx.arc(x, y, 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ── 头部卡片 ──
  ctx.fillStyle = 'rgba(33,28,23,0.9)';
  rr(ctx, 42, 42, 678, 148, 28);
  ctx.fill();
  ctx.fillStyle = YELLOW;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 4;
  rr(ctx, 36, 36, 678, 148, 28);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = INK;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `64px ${DISPLAY}`;
  ctx.fillText('画猜局', 64, 106);
  ctx.font = `800 17px ${BODY}`;
  ctx.fillText('面对面你画我猜 · 本局战报', 66, 154);

  ctx.textAlign = 'right';
  ctx.font = `800 18px ${BODY}`;
  ctx.fillText(`房间号 ${code}`, 686, 78);
  ctx.font = `900 25px ${BODY}`;
  ctx.fillText(formatDate(result.finishedAt), 686, 124);
  // 小涂鸦
  ctx.strokeStyle = '#FF5A3C';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(586, 154);
  ctx.quadraticCurveTo(608, 140, 622, 156);
  ctx.quadraticCurveTo(636, 170, 652, 152);
  ctx.stroke();

  // ── 领奖台 ──
  const top3 = result.players.slice(0, 3);
  const bottom = 470;
  const pods = [
    { x: 36, w: 208, h: 170, rank: 2, medal: '🥈', fill: PAPER_2 },
    { x: 260, w: 230, h: 234, rank: 1, medal: '👑', fill: '#FFF3C4' },
    { x: 506, w: 208, h: 156, rank: 3, medal: '🥉', fill: PAPER_2 },
  ];
  for (const pod of pods) {
    const p = top3[pod.rank - 1];
    const y = bottom - pod.h;
    ctx.fillStyle = 'rgba(33,28,23,0.9)';
    rr(ctx, pod.x + 5, y + 5, pod.w, pod.h, 22);
    ctx.fill();
    ctx.fillStyle = pod.fill;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 4;
    rr(ctx, pod.x, y, pod.w, pod.h, 22);
    ctx.fill();
    ctx.stroke();
    if (!p) continue;
    const cx = pod.x + pod.w / 2;
    const isFirst = pod.rank === 1;
    ctx.textAlign = 'center';
    ctx.fillStyle = INK;
    ctx.font = `${isFirst ? 32 : 24}px ${BODY}`;
    ctx.fillText(pod.medal, cx, y + (isFirst ? 30 : 20));
    ctx.font = `${isFirst ? 60 : 46}px ${BODY}`;
    ctx.fillText(p.avatar, cx, y + (isFirst ? 94 : 56));
    ctx.font = `800 ${isFirst ? 24 : 20}px ${BODY}`;
    ctx.fillText(fitText(ctx, p.name, pod.w - 30), cx, y + (isFirst ? 142 : 92));

    // 分数 + "分" 整体居中，避免互相压住
    const scoreSize = isFirst ? 46 : 34;
    const fenSize = isFirst ? 17 : 15;
    const scoreStr = String(p.score);
    ctx.font = `900 ${scoreSize}px ${BODY}`;
    const sw = ctx.measureText(scoreStr).width;
    ctx.font = `800 ${fenSize}px ${BODY}`;
    const fw = ctx.measureText('分').width;
    const gap = 4;
    const sx = cx - (sw + gap + fw) / 2;
    const sy = y + (isFirst ? 196 : 130);
    ctx.textAlign = 'left';
    ctx.font = `900 ${scoreSize}px ${BODY}`;
    ctx.fillText(scoreStr, sx, sy);
    ctx.font = `800 ${fenSize}px ${BODY}`;
    ctx.fillText('分', sx + sw + gap, sy + (isFirst ? 8 : 6));
    ctx.textAlign = 'center';
  }

  // ── 称号（2×2） ──
  const titleX = [36, 386];
  const titles = result.titles.slice(0, 4);
  ctx.textAlign = 'left';
  titles.forEach((t, i) => {
    const x = titleX[i % 2];
    const y = 492 + Math.floor(i / 2) * 70;
    const w = 328;
    const h = 60;
    ctx.fillStyle = PAPER_2;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.5;
    rr(ctx, x, y, w, h, 16);
    ctx.fill();
    ctx.stroke();
    ctx.font = `24px ${BODY}`;
    ctx.fillText(t.emoji, x + 12, y + 30);
    ctx.fillStyle = INK;
    ctx.font = `800 18px ${BODY}`;
    const head = fitText(ctx, `${t.title} · ${t.name}`, w - 64);
    ctx.fillText(head, x + 46, y + 21);
    ctx.fillStyle = INK_SOFT;
    ctx.font = `600 13px ${BODY}`;
    ctx.fillText(fitText(ctx, t.desc, w - 62), x + 46, y + 43);
  });

  // ── 画廊 ──
  const gallery = [...result.history]
    .filter((h) => h.strokes.length > 0)
    .sort((a, b) => b.strokes.length - a.strokes.length)
    .slice(0, 2);
  ctx.fillStyle = INK;
  ctx.textAlign = 'left';
  ctx.font = `24px ${DISPLAY}`;
  ctx.fillText('灵魂画作回放', 38, 668);
  ctx.font = `700 13px ${BODY}`;
  ctx.fillStyle = INK_SOFT;
  ctx.fillText('每幅都是现场真迹', 198, 671);

  if (gallery.length === 2) {
    drawingCard(ctx, gallery[0], 36, 690, 328, 280, mirrored);
    drawingCard(ctx, gallery[1], 386, 690, 328, 280, mirrored);
  } else if (gallery.length === 1) {
    drawingCard(ctx, gallery[0], 211, 690, 328, 280, mirrored);
  }

  // ── 页脚 ──
  ctx.strokeStyle = 'rgba(33,28,23,0.18)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(36, 994);
  ctx.lineTo(714, 994);
  ctx.stroke();

  ctx.fillStyle = INK;
  ctx.textAlign = 'left';
  ctx.font = `34px ${DISPLAY}`;
  ctx.fillText('今晚开个画猜局', 40, 1034);
  ctx.font = `800 17px ${BODY}`;
  ctx.fillStyle = INK_SOFT;
  ctx.fillText('面对面你画我猜 · 不用下载 · 扫码即玩', 40, 1074);
  ctx.font = `700 15px ${BODY}`;
  ctx.fillText('微信 / 抖音 / 小红书：画猜局', 40, 1104);

  // 二维码
  try {
    const qrUrl = await QRCode.toDataURL(homeUrlStr, {
      errorCorrectionLevel: 'M',
      margin: 0,
      width: 220,
      color: { dark: INK, light: PAPER_2 },
    });
    const img = await loadImage(qrUrl);
    ctx.fillStyle = PAPER_2;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    rr(ctx, 592, 996, 122, 122, 14);
    ctx.fill();
    ctx.stroke();
    ctx.drawImage(img, 601, 1005, 104, 104);
    ctx.fillStyle = INK_SOFT;
    ctx.font = `700 13px ${BODY}`;
    ctx.textAlign = 'center';
    ctx.fillText('扫码开一局', 653, 1136);
  } catch {
    /* 二维码失败忽略 */
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('poster blob failed'));
    }, 'image/png');
  });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}
