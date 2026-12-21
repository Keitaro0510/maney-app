// Vite の設定（D4 の手順2〜6）。src/ の .ts（ES モジュール）と見た目（src/styles/。Tailwind。D51）は Vite がまとめる。
// - src/main.ts（入口）と分割したモジュールには指紋付きの名前を付ける。公開する一覧はビルド後に作る（D4 の手順6）
// - index.html の manifest・アイコンには vite-ignore を付け、Vite に触らせない。ビルドのあとで、そのまま出力にコピーする
// - React（D27・D50）: @vitejs/plugin-react で .tsx を変換する。画面はすべて React（src/app.tsx から描く）
// - JavaScript は、公開する本番（prod）だけ縮めてソースマップを付ける。local は縮めない（画面比較の差分を追いやすくする）。CSS は縮めない（Tailwind は @tailwindcss/vite。D51）
// - 公開するときは scripts/build-pages.sh がこのビルドを使い、sw.js の CACHE_NAME を中身の指紋にする（D15）
// - 接続先（D19）: 環境変数 MANEY_TARGET が prod（本番）か local（ローカルの Supabase）。ビルドは、指定しないと止める（つなぎ間違えて公開しないように）。
//   npm run dev は、指定しなければ今までどおり本番につなぐ。local のときは MANEY_LOCAL_API_URL・MANEY_LOCAL_PUBLISHABLE_KEY が要る（scripts/local-supabase.mjs が入れる）
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { cpSync } from 'node:fs';
import { resolve } from 'node:path';

// 本番の Supabase。sb_publishable_… はブラウザ用の公開キーで、秘密ではない（D19）
const PROD_SUPA = { url: 'https://sgvyjolyfuqchugltvls.supabase.co', key: 'sb_publishable_xQszLlsL0IVxrnxsHK0ZtA_AHqsaDMu' };

// 接続先を決める。ビルドで指定がない・知らない値・ローカルの値が足りないときは止める
function supaTarget(command) {
  const target = process.env.MANEY_TARGET || (command === 'serve' ? 'prod' : '');
  if (target === 'prod') return { target, ...PROD_SUPA };
  if (target === 'local') {
    const url = process.env.MANEY_LOCAL_API_URL, key = process.env.MANEY_LOCAL_PUBLISHABLE_KEY;
    if (!url || !key) throw new Error('MANEY_TARGET=local には MANEY_LOCAL_API_URL と MANEY_LOCAL_PUBLISHABLE_KEY が要る（node scripts/local-supabase.mjs から動かす。D19）');
    return { target, url, key };
  }
  throw new Error(`接続先を MANEY_TARGET=prod か MANEY_TARGET=local で指定する（今は「${target}」。D19）`);
}

// まだ Vite を通さないファイル（そのまま公開する）
// oauth-code.html: MCP の OAuth で、自分で戻り先を持たないクライアント（Muse）のための、コードを表示するページ（D46）。Vite を通さず、そのまま出す
const STATIC_FILES = ['sw.js', 'manifest.json', 'icon-192.png', 'icon-512.png', 'oauth-code.html'];

function copyStaticFiles() {
  let outDir;
  return {
    name: 'copy-static-files',
    apply: 'build',
    configResolved(config) { outDir = resolve(config.root, config.build.outDir); },
    closeBundle() {
      for (const f of STATIC_FILES) cpSync(f, resolve(outDir, f), { recursive: true });
    },
  };
}

// 会社の PC のページ（paste.html。D55 の2つ目）だけに、CSP を入れる。読めるのは自分のファイル、送れる先は maney のサーバーだけ。
// 開発中は Vite が自分のスクリプトを差し込むので、ビルドのときだけ
function pastePageCsp(supaUrl) {
  const content = `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src ${new URL(supaUrl).origin}; base-uri 'none'; form-action 'none'`;
  return {
    name: 'paste-page-csp',
    apply: 'build',
    transformIndexHtml: (html, { path }) => (path === '/paste.html' ? html.replace('<meta charset="utf-8">', `$&\n<meta http-equiv="Content-Security-Policy" content="${content}">`) : html),
  };
}

export default defineConfig(({ command }) => {
  const supa = supaTarget(command);
  return {
  // src/env.ts の __MANEY_*__ を置き換える（D19）
  define: {
    __MANEY_TARGET__: JSON.stringify(supa.target),
    __MANEY_SUPA_URL__: JSON.stringify(supa.url),
    __MANEY_SUPA_KEY__: JSON.stringify(supa.key),
  },
  base: './', // GitHub Pages の /maney-app/ の下でも動くように、相対のパスにする
  appType: 'mpa', // 知らない場所には index.html ではなく 404 を返す（GitHub Pages と同じ）
  publicDir: false,
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // 公開する本番（prod）だけ縮める。ローカル（local）は公開しないので縮めない。ソースマップも本番だけ（エラーの場所を元のコードに戻せる）。画面比較は local のビルドなので影響しない
    minify: supa.target === 'prod',
    sourcemap: supa.target === 'prod',
    cssMinify: false,
    // トップレベルの await（ES2022）を使えない対象にしている（D17）。
    // 始めの理由（待っている間に js/ の <script> が先に動く）は、js/ を消したので今はない。
    // ただ es2022 に上げても得るものがほとんどないので、そのままにしている（2026-12-05）。使いたくなったら、下の onLog の止める処理と一緒に外す
    target: 'es2021',
    modulePreload: false, // Service Worker がビルドした全ファイルを先読みする
    rolldownOptions: {
      // 入口は2つ。アプリと、会社の PC で開く予定を貼るだけのページ（D55 の2つ目）
      input: { index: resolve(import.meta.dirname, 'index.html'), paste: resolve(import.meta.dirname, 'paste.html') },
      onLog(level, log, handler) {
        // Vite は「対象では使えない」と警告するだけでビルドを続けるので、ここで止める
        if (/Top-level await/.test(log.message)) throw new Error(`src/ でトップレベルの await は使わない（D17）: ${log.message}`);
        handler(level, log);
      },
      output: {
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
  // 手元で開く場所。祝日を読む Google のキーは 127.0.0.1:8765 だけを許しているので、それに合わせる
  server: { host: '127.0.0.1', port: 8765, strictPort: true },
  preview: { host: '127.0.0.1', port: 8765, strictPort: true },
  plugins: [tailwindcss(), react(), pastePageCsp(supa.url), copyStaticFiles()],
  };
});
