// 会社の PC のページ（paste.html。D55 の2つ目）に、アプリの中身が混ざっていないかを、ビルドした結果で確かめる。
//   node scripts/check-paste-page.mjs 出した場所      （scripts/build-pages.sh が呼ぶ）
// ページが読むモジュールを import の順にたどり、ログイン・端末への保存・supabase-js につながる言葉があれば止める。
// アプリの画面や同期を1つでも import すると、ここで見つかる
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const FORBIDDEN = ['signInWithOAuth', 'serviceWorker', 'localStorage', 'sessionStorage', 'indexedDB', 'document.cookie', 'cdn.jsdelivr.net'];
// import … from "./x.js"・export … from "./x.js"・import "./x.js"・import("./x.js")
const IMPORTS = /(?:\bfrom|\bimport)\s*\(?\s*["'`](\.{1,2}\/[^"'`]+\.js)["'`]/g;

export function checkPastePage(outDir) {
  const root = resolve(outDir), read = path => readFileSync(join(root, path), 'utf8');
  if (!existsSync(join(root, 'paste.html'))) throw new Error('公開する paste.html がありません');
  const html = read('paste.html');
  if (!/<meta http-equiv="Content-Security-Policy" content="default-src 'none'; [^"]*connect-src https?:\/\/[^\s;"]+;/.test(html)) throw new Error('paste.html に CSP がありません（vite.config.mjs の pastePageCsp を確かめる）');
  const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map(m => /src="([^"]+)"/.exec(m[0])?.[1]);
  if (scripts.length !== 1 || !scripts[0]?.startsWith('./assets/')) throw new Error(`paste.html が読むスクリプトは、自分のモジュール1つだけにする: ${scripts.join(', ')}`);

  const seen = new Set(), queue = [normalize(scripts[0])];
  while (queue.length) {
    const path = queue.pop();
    if (seen.has(path)) continue;
    seen.add(path);
    const code = read(path), found = FORBIDDEN.filter(word => code.includes(word));
    if (found.length) throw new Error(`paste.html が読む ${path} に、アプリの中身が混ざっています（${found.join('・')}）。src/paste-main.tsx の import を確かめる`);
    for (const [, next] of code.matchAll(IMPORTS)) queue.push(normalize(join(dirname(path), next)));
  }
  if (![...seen].some(path => read(path).includes('paste_calendar_events'))) throw new Error('paste.html のモジュールをたどれていません（scripts/check-paste-page.mjs を確かめる）');
  return [...seen];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try { checkPastePage(process.argv[2] || '_site'); } catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }
}
