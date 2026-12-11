// 画面の部品（src/ui.ts。D20 の 2 で js/ui.js から移した）のテスト。実行: node --test "tests/*.test.mjs"
// 画面（document）を使う部品は、手元のブラウザで確かめる。ここでは文字のエスケープと、id で要素を取る関数（小さな偽の document で）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, elementById, svgById, toast, toastStore } from '../src/ui.ts'; // Node が型を消して読む（D17）

test('HTML で意味を持つ文字を、そのまま表示される形にする', () => {
  assert.equal(escapeHtml('<b>レポート</b> & "課題" \'2\''), '&lt;b&gt;レポート&lt;/b&gt; &amp; &quot;課題&quot; &#39;2&#39;');
});

test('ボタンの onclick に入れても、文字が外に出ない', () => {
  const name = "');alert(1);('";
  assert.equal(escapeHtml(name).includes("'"), false);
});

test('空・null・数値も文字にする', () => {
  assert.equal(escapeHtml(''), '');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
  assert.equal(escapeHtml(1200), '1200');
});

test('すでにエスケープした文字も、もう一度エスケープする（表示は元の文字のまま）', () => {
  assert.equal(escapeHtml('&amp;'), '&amp;amp;');
});

// ---------- id で要素を取る（D16）----------
// Node には画面がないので、document と要素の種類を小さく作って試す

function withFakeDom(elements, fn) {
  const saved = {};
  const types = { HTMLElement: class {}, SVGElement: class {} };
  const fake = { document: { getElementById: id => (elements(types)[id] ?? null) }, ...types };
  for (const k of Object.keys(fake)) { saved[k] = globalThis[k]; globalThis[k] = fake[k]; }
  try { fn(types); } finally { for (const k of Object.keys(fake)) { if (saved[k] === undefined) delete globalThis[k]; else globalThis[k] = saved[k]; } }
}

test('id で取った要素の種類が合っていれば、その要素を返す', () => {
  const made = {};
  withFakeDom(t => (made.div ??= new t.HTMLElement(), made.svg ??= new t.SVGElement(), { a: made.div, b: made.svg }), () => {
    assert.equal(elementById('a'), made.div);
    assert.equal(svgById('b'), made.svg);
  });
});

test('要素がないときは、どの id かを書いて止める', () => {
  withFakeDom(() => ({}), () => {
    assert.throws(() => elementById('home-mascot'), /要素が見つかりません: #home-mascot/);
  });
});

test('種類が違う要素のときも止める（SVG の要素を elementById で取るなど）', () => {
  withFakeDom(t => ({ s: new t.SVGElement() }), () => {
    assert.throws(() => elementById('s'), /要素が見つかりません: #s/);
  });
});

// ---------- 短い知らせ（D50。画面は toastStore を読んで描く）----------

test('知らせを出すと入れ物に入り、新しい知らせを出すと前のものに替わる', () => {
  const closeFirst = toast('1つめ', { ms: 60000 });
  assert.equal(toastStore.get().show, true);
  assert.equal(toastStore.get().message, '1つめ');
  const action = () => {};
  const closeSecond = toast('2つめ', { actionLabel: '元に戻す', onAction: action, ms: 60000 });
  assert.equal(toastStore.get().message, '2つめ');
  assert.equal(toastStore.get().actionLabel, '元に戻す');
  closeFirst(); // 古い知らせの「消す」は、新しい知らせを消さない
  assert.equal(toastStore.get().show, true);
  closeSecond();
  assert.equal(toastStore.get().show, false);
});
