import { io } from 'socket.io-client';

/**
 * 构建期指定后端地址（GitHub Pages 等跨域部署用）：
 *   VITE_SERVER_URL=https://xxxx.goho.co
 * 不设置时连接同源（本地开发代理 / 自有服务器同端口托管）。
 */
const rawServerUrl = (import.meta.env.VITE_SERVER_URL as string | undefined)?.trim() || '';

/** 只保留 scheme + host（+ 端口）：误填了路径/结尾斜杠也能正常工作 */
function normalizeOrigin(raw: string): string {
  if (!raw) return '';
  try {
    return new URL(raw).origin;
  } catch {
    return raw.replace(/\/+$/, '');
  }
}

export const SERVER_URL = normalizeOrigin(rawServerUrl);
export const HAS_EXTERNAL_SERVER = SERVER_URL.length > 0;

/**
 * ngrok 免费隧道会给“浏览器特征”的 HTTP 请求返回一个警告页（ERR_NGROK_6024），
 * 而不是后端响应。WebSocket 不受影响；但降级到 polling 时必须在握手请求里带跳过头。
 */
function isNgrokHost(raw: string): boolean {
  try {
    const host = new URL(raw).hostname.toLowerCase();
    return host.endsWith('.ngrok-free.dev') || host.endsWith('.ngrok-free.app') || host.endsWith('.ngrok.app') || host.endsWith('.ngrok.dev') || host.endsWith('.ngrok.io');
  } catch {
    return false;
  }
}

const skipNgrokWarning =
  SERVER_URL && isNgrokHost(SERVER_URL) ? { 'ngrok-skip-browser-warning': 'true' } : undefined;

/** 全局唯一 socket */
export const socket = io(SERVER_URL || undefined, {
  autoConnect: true,
  // 先直连 WebSocket（ngrok 下也最稳）；失败时再用带跳过头的 polling 兜底
  transports: ['websocket', 'polling'],
  tryAllTransports: true,
  ...(skipNgrokWarning ? { transportOptions: { polling: { extraHeaders: skipNgrokWarning } } } : {}),
  reconnection: true,
  reconnectionDelay: 400,
  reconnectionDelayMax: 3000,
  timeout: 8000,
});
