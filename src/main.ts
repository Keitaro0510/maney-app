// アプリの入口。依存する機能を準備して起動する。
import './fonts.ts'; // 書体（D45）。Vite が CSS と書体のファイルにする
import { ENV } from './env.ts';
import { initSync } from './sync.ts';
import { initAuth } from './auth.ts';
import { createSupa } from './supa.ts';
import { appUi } from './navigation.ts';
import { startBootstrap } from './bootstrap.ts';
import { mountLocalLogin } from './local-login.ts';

const supaClient = createSupa(ENV);
initSync({ supa: supaClient, storagePrefix: ENV.storagePrefix, ui: appUi });
initAuth({ supa: supaClient, storagePrefix: ENV.storagePrefix, ui: appUi });

if (__MANEY_TARGET__ === 'local') mountLocalLogin(ENV);
startBootstrap();
