import { PAPER } from '../../../shared/constants';
import type { Stroke } from '../../../shared/types';

export const LOGICAL_W = 800;

/** 把一笔按“顺滑曲线”整笔重绘（用于静态回放 / 缩略图 / 重连恢复） */
export function renderStrokeSmooth(ctx: CanvasRenderingContext2D, s: Stroke, w: number, h: number): void {
  const pts = s.pts;
  if (!pts.length) return;
  const scale = w / LOGICAL_W;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = s.tool === 'eraser' ? PAPER : s.color;
  ctx.fillStyle = ctx.strokeStyle;
  ctx.lineWidth = Math.max(0.6, s.size * scale);

  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(pts[0][0] * w, pts[0][1] * h, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(pts[0][0] * w, pts[0][1] * h);
  for (let i = 1; i < pts.length - 1; i++) {
    const x1 = pts[i][0] * w;
    const y1 = pts[i][1] * h;
    const x2 = pts[i + 1][0] * w;
    const y2 = pts[i + 1][1] * h;
    ctx.quadraticCurveTo(x1, y1, (x1 + x2) / 2, (y1 + y2) / 2);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last[0] * w, last[1] * h);
  ctx.stroke();
}

/** 白纸底 + 全部笔画；mirror=true 用于「镜像画」模式的回放/缩略图/战报 */
export function renderStrokes(
  ctx: CanvasRenderingContext2D,
  strokes: readonly Stroke[],
  w: number,
  h: number,
  mirror = false,
): void {
  ctx.save();
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, w, h);
  if (mirror) {
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
  }
  for (const s of strokes) renderStrokeSmooth(ctx, s, w, h);
  ctx.restore();
}
