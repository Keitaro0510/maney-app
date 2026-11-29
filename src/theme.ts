// 色のトークン（css/base.css。D45）を、canvas（Chart.js）や SVG で描くときに読む。
// CSS の中なら var(--ink) と書けばよいが、canvas には色の文字列を渡すので、描く前にここで読む。
// 夜のノート（暗い表示）に切り替わると色が変わるので、onThemeChange で描き直す。使い方は docs/DESIGN.md の「グラフ」

/** トークンの今の値（例: token('--ink') → '#2045A8'）。無ければ空の文字列 */
export function token(name: `--${string}`, el: Element = document.documentElement): string {
  return getComputedStyle(el).getPropertyValue(name).trim();
}

/** 明るい表示と夜のノートが切り替わったら cb を呼ぶ。返す関数で止める */
export function onThemeChange(cb: () => void): () => void {
  const mq = matchMedia('(prefers-color-scheme: dark)');
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
}
