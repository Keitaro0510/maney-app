// React の外から id で取る要素（棒人間の動きなど）が、画面（src/ の .tsx）に本当にあるか（D16・D50）。実行: node --test "tests/*.test.mjs"
// 取り出す関数（elementById・svgById）は、ないと止めるので、id を書き違えると、その画面がまるごと動かなくなる。それを公開する前に見つける
// 画面の部品は ref で要素を持つので、id で取るのは React の外で要素を動かす所だけ（D50）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const srcFiles = readdirSync(new URL('../src/', import.meta.url), { recursive: true }).map(f => String(f).split('\\').join('/'))
  .filter(f => (f.endsWith('.ts') || f.endsWith('.tsx')) && f !== 'ui.ts').map(f => `src/${f}`);
// 画面は .tsx の JSX に書く（<tag ... id="x">）
// タブの枠（<div id="sec-home"> など）は、src/app.tsx が src/navigation.ts の TABS から作る
const tabs = [...read('src/navigation.ts').match(/TABS = \[([^\]]+)\]/)[1].matchAll(/'(\w+)'/g)].map(m => m[1]);
const jsx = [...srcFiles.filter(f => f.endsWith('.tsx')).map(read), ...tabs.map(t => `<div id="sec-${t}">`)].join('\n');
const SVG_TAGS = new Set(['svg', 'g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon']);

// id ごとの要素の種類
const tagsOf = id => new Set([...jsx.matchAll(/<(\w+)\b[^<>]*?\bid=["']([^"'$]+)["']/g)].filter(m => m[2] === id).map(m => m[1].toLowerCase()));

// src/ で、id を文字そのままで渡している所（`mf-${name}` のように組み立てる id は、ここでは確かめられない）
const calls = srcFiles.flatMap(f => [...read(f).matchAll(/(?<![\w.])(?:ui\.)?(elementById|svgById)\('([^']+)'\)/g)]
  .map(m => ({ file: f, fn: m[1], id: m[2] })));

test('id で取る要素を使っている（棒人間の動き）', () => {
  assert.ok(calls.length >= 5);
});

test('id で取る要素が、画面にその種類で1つだけある', () => {
  for (const { file, fn, id } of calls) {
    const tags = [...tagsOf(id)];
    assert.equal(tags.length, 1, `${file} の ${fn}('${id}'): 画面では ${tags.length ? tags.join('・') : '見つからない'}`);
    assert.equal(SVG_TAGS.has(tags[0]), fn === 'svgById', `${file} の ${fn}('${id}'): 画面では <${tags[0]}>`);
  }
});
