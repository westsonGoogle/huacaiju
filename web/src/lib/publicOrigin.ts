import { ref } from 'vue';
import type { PublicConfig } from '../../../shared/types';

export const appConfig = ref<PublicConfig>({ publicUrl: null, lanHosts: [], port: 3000 });

const envServerUrl = (import.meta.env.VITE_SERVER_URL as string | undefined)?.trim() || '';
const envPublicUrl = (import.meta.env.VITE_PUBLIC_URL as string | undefined)?.trim() || '';
const hashMode = String(import.meta.env.VITE_ROUTER_MODE || '').toLowerCase() === 'hash';
/** 构建后的站点根路径，例如 '/' 或 '/huacaiju/' */
const baseUrl = import.meta.env.BASE_URL || '/';

let loaded = false;
let loading: Promise<void> | null = null;

export async function loadConfig(): Promise<void> {
  if (loaded) return;
  // 跨域部署（GitHub Pages + 外部后端）不需要 /api/config：站点域名直接取 location.origin
  if (envServerUrl) {
    loaded = true;
    return;
  }
  if (!loading) {
    loading = fetch('/api/config')
      .then((r) => r.json() as Promise<PublicConfig>)
      .then((cfg) => {
        appConfig.value = {
          publicUrl: cfg.publicUrl ?? null,
          lanHosts: Array.isArray(cfg.lanHosts) ? cfg.lanHosts : [],
          port: cfg.port ?? 3000,
        };
        loaded = true;
      })
      .catch(() => {
        /* 拿不到配置就用当前地址 */
      })
      .finally(() => {
        loading = null;
      });
  }
  await loading;
}

/**
 * 生成给手机扫码用的 origin（不含站点子路径）：
 * 1. VITE_PUBLIC_URL / PUBLIC_URL 优先（只填 scheme+host，不要带 /huacaiju/ 之类路径）
 * 2. 在 localhost 打开且是自有后端时，自动换成局域网 IP（手机扫码才能打开）
 * 3. 否则用当前地址（线上域名 / GitHub Pages / 局域网 IP 直连）
 */
function normalizeOrigin(raw: string): string {
  try {
    return new URL(raw).origin;
  } catch {
    return raw.replace(/\/+$/, '');
  }
}

export function getPublicOrigin(): string {
  if (envPublicUrl) return normalizeOrigin(envPublicUrl);
  const cfg = appConfig.value;
  if (cfg.publicUrl) return normalizeOrigin(cfg.publicUrl);
  const { protocol, hostname, port } = window.location;
  const isLocal = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';
  if (isLocal && cfg.lanHosts.length) {
    return `${protocol}//${cfg.lanHosts[0]}${port ? `:${port}` : ''}`;
  }
  return window.location.origin;
}

/** 首页地址（带 base 与 hash 路由适配） */
export function homeUrl(): string {
  const origin = getPublicOrigin();
  if (hashMode) return `${origin}${baseUrl}#/`;
  return `${origin}${baseUrl}`;
}

/** 邀请链接：history 模式为 /r/CODE；hash 模式为 /#/r/CODE（GitHub Pages） */
export function joinUrl(code: string): string {
  const origin = getPublicOrigin();
  if (hashMode) return `${origin}${baseUrl}#/r/${code}`;
  const pathBase = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  return `${origin}${pathBase}/r/${code}`;
}
