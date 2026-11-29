import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import router from './router.js';
// tokens.css 必须**第一个**引入：皮肤（themes.css）只给值，语义 token 在这里定义。
// 顺序有意义 —— 先 tokens 再基础样式再皮肤，后者才能覆盖前者的同名变量。
import './assets/tokens.css';
import './style.css';
import './chat.css';       // 批 2 的聊天样式（旧 .soc-chat 那套）
import './debate.css';     // 批 2 的辩论样式（对局舞台 / 选座位 / 复盘）
import './community.css';  // 批 3 的社区样式（整段从旧 app.css 搬过来）
import './video.css';      // 批 3 的视频样式（竖滑信息流 / 抽屉）
import './themes.css';     // 皮肤（设置 → 皮肤，默认不生效）
import { applySavedSkin } from './skins.js';

// 皮肤要在挂载前上屏，避免首屏闪一下默认色
applySavedSkin();

const app = createApp(App);

// pinia 必须早于 router 安装：路由守卫里要用 authStore 判断登录态
app.use(createPinia());
app.use(router);
app.mount('#app');
