import { defineConfig, loadEnv } from 'vite';
import vue from '@vitejs/plugin-vue';

// 默认本地/自有服务器：base '/'、history 路由、同源后端。
// GitHub Pages 构建时通过环境变量覆盖：
//   VITE_BASE=/huacaiju/  VITE_ROUTER_MODE=hash  VITE_SERVER_URL=https://你的后端域名
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const base = process.env.VITE_BASE || env.VITE_BASE || '/';
  return {
    base,
    plugins: [vue()],
    server: {
      host: '0.0.0.0',
      port: 5173,
      proxy: {
        '/api': { target: 'http://localhost:3001', changeOrigin: true },
        '/socket.io': { target: 'http://localhost:3001', ws: true, changeOrigin: true },
      },
    },
    build: {
      outDir: 'dist',
      chunkSizeWarningLimit: 1200,
    },
  };
});
