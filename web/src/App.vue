<script setup>
import { computed, onMounted, onBeforeUnmount } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import AppShell from './components/AppShell.vue';
import ToastHost from './components/ToastHost.vue';
import { useAuthStore } from './stores/auth.js';
import { useUnreadStore } from './stores/unread.js';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const unread = useUnreadStore();

/**
 * 管理后台是独立 app（自己的令牌、自己的布局、没有侧栏），所以走「裸布局」：
 * 路由 meta.bare = true 时直接渲染 RouterView，不套 AppShell。
 */
const bare = computed(() => !!route.meta.bare);

/** 任何请求拿到 401，都回到登录页（等价旧版「401 只提示登录，不自动重试」）。 */
function onUnauthorized() {
  auth.user = null;
  unread.reset();
  if (router.currentRoute.value.name !== 'login') {
    router.push({ name: 'login', query: { next: router.currentRoute.value.fullPath } });
  }
}

/**
 * 同一浏览器多个标签页共用 localStorage['sy_jwt']。
 * 在另一个标签页登录/退出/换账号时，本页的 auth.user 仍是旧账号，而请求已经带新 token，
 * 会出现「页面显示 A、操作却是 B」的串号（房间房主/席位对不上就是这个）。
 * 发现 token 变化就整页重载，让身份和页面状态重新对齐。
 */
function onStorage(e) {
  if (e.key === 'sy_jwt' && e.newValue !== e.oldValue) {
    location.reload();
  }
}

onMounted(async () => {
  window.addEventListener('sy:unauthorized', onUnauthorized);
  window.addEventListener('storage', onStorage);
  // 刷新页面后凭 localStorage 里的 token 恢复身份；有登录态就顺手启动角标轮询
  await auth.restore();
  if (auth.user) unread.start();
});

onBeforeUnmount(() => {
  window.removeEventListener('sy:unauthorized', onUnauthorized);
  window.removeEventListener('storage', onStorage);
  unread.stop();
});
</script>

<template>
  <RouterView v-if="bare" />
  <AppShell v-else>
    <RouterView />
  </AppShell>
  <ToastHost />
</template>
