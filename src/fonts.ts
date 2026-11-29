// 書体（D45 の案 A「文房具ノート」）。@fontsource の小分けの書体を、必要な太さだけ入れる。
// - Klee One 600: 手で書いた字（金額・日付・名前・吹き出し。CSS の --hand）
// - Zen Kaku Gothic New 500・700・900: 印刷したラベルの字（ふつうの字・見出し・ボタン・ナビ。CSS の --print）
// 字の範囲（unicode-range）ごとに小分けのファイルになっていて、ブラウザは画面に出た字の分だけ読む。
// Service Worker は、書体を先読みせず、読んだときに貯める（sw.js の FONT_CACHE。scripts/finalize-sw.mjs は先読みの一覧に入れない）。
// まだ貯まっていない字をオフラインで出すときは、CSS の後ろのふつうの書体で出る（font-display: swap）。
// 古い形式（.woff）は vite.config.mjs の woff2Only で外し、woff2 だけを出す。
// Node のテストは src/*.ts をそのまま読むので、CSS の import はこのファイルにだけ置き、src/main.ts から読む
import '@fontsource/klee-one/600.css';
import '@fontsource/zen-kaku-gothic-new/500.css';
import '@fontsource/zen-kaku-gothic-new/700.css';
import '@fontsource/zen-kaku-gothic-new/900.css';
