import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { RoomManager } from './roomManager';
import { WORD_BANK_TOTAL } from './roomManager';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const WEB_DIST = path.resolve(ROOT, 'web/dist');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_URL = (process.env.PUBLIC_URL || '').trim() || null;

function scoreHost(ip: string): number {
  if (ip.startsWith('192.168.')) return 100;
  if (ip.startsWith('10.')) return 90;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return 80;
  return 10;
}

function getLanHosts(): string[] {
  const hosts = new Set<string>();
  const override = (process.env.LAN_HOST || '').trim();
  if (override) hosts.add(override);
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const ni of list ?? []) {
      const fam = String(ni.family);
      if (fam !== 'IPv4' && fam !== '4') continue;
      if (ni.internal) continue;
      if (ni.address.startsWith('169.254.')) continue;
      hosts.add(ni.address);
    }
  }
  return [...hosts].sort((a, b) => scoreHost(b) - scoreHost(a));
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// 允许跨域读取只读接口（GitHub Pages 前端 + 外部后端时可选使用）
app.use('/api', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: true, credentials: true },
  pingInterval: 10_000,
  pingTimeout: 8_000,
  maxHttpBufferSize: 256_000,
});

const manager = new RoomManager(io);

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    uptime: Math.round(process.uptime()),
    words: WORD_BANK_TOTAL,
    ...manager.stats(),
  });
});

app.get('/api/config', (_req, res) => {
  res.json({ publicUrl: PUBLIC_URL, lanHosts: getLanHosts(), port: PORT });
});

// 静态前端（生产 / 局域网离线：同一端口托管 H5）
if (fs.existsSync(WEB_DIST)) {
  app.use(
    express.static(WEB_DIST, {
      index: false,
      setHeaders(res, filePath) {
        if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
        else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    }),
  );
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) return next();
    if (!req.accepts('html')) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(WEB_DIST, 'index.html'));
  });
}

app.use('/api', (_req, res) => {
  res.status(404).json({ ok: false, error: '接口不存在' });
});

server.listen(PORT, HOST, () => {
  const hosts = getLanHosts();
  console.log(`\n  🎨 画猜局 server  http://localhost:${PORT}`);
  if (hosts.length) {
    for (const h of hosts) console.log(`  📱 局域网访问     http://${h}:${PORT}`);
  }
  console.log(`  📚 词库 ${WORD_BANK_TOTAL} 个 · 静态度量 ${fs.existsSync(WEB_DIST) ? '已托管 web/dist' : '未构建（dev 模式请访问 Vite 5173）'}\n`);
});

function shutdown(): void {
  io.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
