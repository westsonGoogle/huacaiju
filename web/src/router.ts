import { createRouter, createWebHashHistory, createWebHistory } from 'vue-router';

// 本地 / 自有服务器：history 路由；GitHub Pages 构建时 VITE_ROUTER_MODE=hash，避免刷新 404。
const useHash = String(import.meta.env.VITE_ROUTER_MODE || '').toLowerCase() === 'hash';

export const router = createRouter({
  history: useHash
    ? createWebHashHistory(import.meta.env.BASE_URL)
    : createWebHistory(import.meta.env.BASE_URL),
  routes: [
    { path: '/', name: 'home', component: () => import('./views/HomeView.vue') },
    { path: '/r/:code(\\d{4})', name: 'join', component: () => import('./views/JoinView.vue') },
    { path: '/room/:code(\\d{4})', name: 'room', component: () => import('./views/RoomView.vue') },
    { path: '/screen', name: 'screen', component: () => import('./views/ScreenView.vue') },
    { path: '/screen/:code(\\d{4})', name: 'screen-room', component: () => import('./views/ScreenView.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
  scrollBehavior: () => ({ top: 0 }),
});
