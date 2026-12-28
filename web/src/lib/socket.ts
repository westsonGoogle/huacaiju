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

/** 全局唯一 socket */
export const socket = io(SERVER_URL || undefined, {
  autoConnect: true,
  transports: ['websocket', 'polling'],
  reconnection: true,
  reconnectionDelay: 400,
  reconnectionDelayMax: 3000,
  timeout: 8000,
});
