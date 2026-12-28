import '@fontsource/zcool-kuaile/latin-400.css';
import '@fontsource/zcool-kuaile/chinese-simplified-400.css';
import './styles/main.css';

import { createApp } from 'vue';
import App from './App.vue';
import { router } from './router';
import { loadConfig } from './lib/publicOrigin';

void loadConfig();

createApp(App).use(router).mount('#app');
