<script setup lang="ts">
import { RouterView } from 'vue-router';
import ToastHost from './components/ToastHost.vue';
import RewardAdHost from './components/RewardAdHost.vue';
</script>

<template>
  <!-- 按完整路径 key：同一路由组件切换到另一个房间/邀请码时重新挂载，避免沿用旧房间状态 -->
  <RouterView v-slot="{ Component, route }">
    <component :is="Component" :key="route.fullPath" />
  </RouterView>
  <ToastHost />
  <RewardAdHost />
</template>
