// 設定とカテゴリ（src/settings.ts・src/categories.ts。D47 の手順6）。実行: node --test "tests/*.test.mjs"
// 決まりは、前の互換層（src/compat.ts。D47 でなくした）と同じことを確かめる
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { defaultSettings, settingsOf, settingsChange, firstSaveChanges } from '../src/settings.ts'; // Node が型を消して読む（D17）
import { categoryNames, categoryListChanges, categoryIdFor } from '../src/categories.ts';
import { DEF_EXP, DEF_INC } from '../src/default-categories.ts';
import { checkDirectChanges, applyChanges } from '../src/data.ts';
const fixture = JSON.parse(readFileSync(new URL('./fixtures/compat-fixture.json', import.meta.url), 'utf8'));
const TODAY = '2026-12-07', NOW = '2026-12-07T00:00:00+00:00';
const opts = () => { let n = 0; return { newId: () => `new-${n++}`, now: NOW }; };
const ids = () => { let n = 0; return () => `id-${n++}`; };

// ---------------- 設定 ----------------

test('設定: 行があればその値、なければ新しいユーザーの既定値', () => {
  assert.deepStrictEqual(settingsOf(fixture.rows, TODAY), {
    acct_base: 2022, base_date: '2026-08-28', budget: 80000, other_income: 0, shift_close_day: 31, shift_pay_day: 10, fuyou_limit: '1300000',
  });
  assert.deepStrictEqual(settingsOf({}, TODAY), defaultSettings(TODAY));
  assert.deepStrictEqual(defaultSettings(TODAY), { acct_base: 0, base_date: TODAY, budget: 0, other_income: 0, shift_close_day: 31, shift_pay_day: 10, fuyou_limit: '1300000' });
});

test('設定を変える: 行の中身をすべて送る更新。同じ値なら変更なし。行がなければ既定値に重ねて入れる', () => {
  const row = fixture.rows.settings[0];
  const c = settingsChange(fixture.rows, { budget: 90000 }, TODAY, ids());
  assert.deepStrictEqual([c.table, c.action, c.id, c.row.budget, c.row.acct_base], ['settings', 'update', row.id, 90000, 2022]);
  assert.equal(settingsChange(fixture.rows, { budget: 80000 }, TODAY, ids()), null);
  const fresh = settingsChange({}, { budget: 30000 }, TODAY, ids());
  assert.deepStrictEqual([fresh.action, fresh.id, fresh.row.budget, fresh.row.base_date], ['insert', 'id-0', 30000, TODAY]);
  assert.doesNotThrow(() => checkDirectChanges([c, fresh]));
});

test('最初の保存: 設定の行がなければ、設定の行を足す（今まで互換の st の最初の保存で作っていたもの）。あれば何もしない', () => {
  assert.deepStrictEqual(firstSaveChanges({ settings: [] }, TODAY, ids()), [{ table: 'settings', action: 'insert', id: 'id-0', row: defaultSettings(TODAY) }]);
  assert.deepStrictEqual(firstSaveChanges(fixture.rows, TODAY, ids()), []);
});

// ---------------- カテゴリ ----------------

test('カテゴリの一覧: 使っているものを並び順に（削除済みは出さない）。1つもなければ最初のカテゴリ', () => {
  assert.deepStrictEqual(categoryNames(fixture.rows, 'expense'), ['食費', '交通費', 'その他'], '娯楽は削除済み');
  assert.deepStrictEqual(categoryNames(fixture.rows, 'income'), ['給与', 'その他']);
  assert.deepStrictEqual(categoryNames({}, 'expense'), DEF_EXP);
  assert.deepStrictEqual(categoryNames({ categories: [] }, 'income'), DEF_INC);
});

test('一覧から消すと削除済みにし（行は残す）、また足すと同じ行を戻して最後に並べる', () => {
  const food = fixture.rows.categories.find(c => c.kind === 'expense' && c.name === '食費');
  const removed = categoryListChanges(fixture.rows, 'expense', ['交通費', 'その他'], opts());
  assert.deepStrictEqual(removed.map(c => [c.action, c.id, c.row.deleted_at]), [['update', food.id, NOW]]);
  const after = applyChanges(fixture.rows, removed, NOW);
  assert.deepStrictEqual(categoryNames(after, 'expense'), ['交通費', 'その他']);
  const back = categoryListChanges(after, 'expense', ['交通費', 'その他', '食費'], opts());
  assert.deepStrictEqual(back.map(c => [c.action, c.id, c.row.deleted_at, c.row.position]), [['update', food.id, null, 4]], '削除済みの「娯楽」（並び3）も数えるので、次は4');
  const goraku = fixture.rows.categories.find(c => c.name === '娯楽');
  const revived = categoryListChanges(fixture.rows, 'expense', ['食費', '交通費', 'その他', '娯楽'], opts());
  assert.deepStrictEqual(revived.map(c => [c.action, c.id, c.row.deleted_at]), [['update', goraku.id, null]], '削除済みと同じ名前は、その行を戻す');
});

test('新しい名前は、新しい行を最後に作る。同じ一覧なら変更なし。支出と収入は別', () => {
  const added = categoryListChanges(fixture.rows, 'expense', ['食費', '交通費', 'その他', '日用品'], opts());
  assert.deepStrictEqual(added, [{ table: 'categories', action: 'insert', id: 'new-0', row: { kind: 'expense', name: '日用品', position: 4, deleted_at: null } }]);
  assert.deepStrictEqual(categoryListChanges(fixture.rows, 'expense', ['食費', '交通費', 'その他'], opts()), []);
  assert.deepStrictEqual(categoryListChanges(fixture.rows, 'income', ['給与', 'その他'], opts()), []);
  assert.doesNotThrow(() => checkDirectChanges(added));
});

test('新しいユーザー: 最初のカテゴリを見せているだけのときに一覧を変えると、見せていた一覧の行もまとめて作る', () => {
  const changes = categoryListChanges({}, 'expense', [...DEF_EXP, '推し活'], opts());
  assert.deepStrictEqual(changes.map(c => [c.action, c.row.name, c.row.position]), [...DEF_EXP, '推し活'].map((n, i) => ['insert', n, i]));
});

test('家計簿のカテゴリ: 名前から行の id。使っているものを先に、なければ削除済み。行が1つもなければ、見せていた一覧の行を作る変更も返す', () => {
  const food = fixture.rows.categories.find(c => c.kind === 'expense' && c.name === '食費');
  assert.deepStrictEqual(categoryIdFor(fixture.rows, 'expense', '食費', opts()), { id: food.id, changes: [] });
  const goraku = fixture.rows.categories.find(c => c.name === '娯楽');
  assert.deepStrictEqual(categoryIdFor(fixture.rows, 'expense', '娯楽', opts()), { id: goraku.id, changes: [] }, '削除済みでも、その行を使う（編集で今のカテゴリのまま保存するとき）');
  assert.equal(categoryIdFor(fixture.rows, 'expense', 'ない名前', opts()), null);
  const fresh = categoryIdFor({}, 'income', 'バイト', opts());
  assert.equal(fresh.changes.length, DEF_INC.length);
  assert.equal(fresh.changes.find(c => c.id === fresh.id).row.name, 'バイト');
});
