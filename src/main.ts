// アプリの入口。依存する機能を準備し、画面（React。src/app.tsx）を描いてから起動する（D50）。
import './styles/app.css'; // 見た目（D51）。Vite と Tailwind が CSS のファイルにする
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ENV } from './env.ts';
import { initSync } from './sync.ts';
import { initAuth } from './auth.ts';
import { initCalendars } from './calendars.ts';
import { createSupa } from './supa.ts';
import { appUi } from './navigation.ts';
import { startBootstrap } from './bootstrap.ts';
import { App } from './app.tsx';

const supaClient = createSupa(ENV);
initSync({ supa: supaClient, storagePrefix: ENV.storagePrefix, ui: appUi });
initCalendars(supaClient);
initAuth({ supa: supaClient, storagePrefix: ENV.storagePrefix, ui: appUi });

// 起動の処理（ログインの確かめ・読み込み）が画面の部品に頼る前に、画面を描き終えておく
const root = createRoot(document.getElementById('root')!);
flushSync(() => root.render(createElement(App)));
startBootstrap();
