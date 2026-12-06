// 互換層（src/compat.ts）のテスト。実行: node --test "tests/*.test.mjs"
// tests/fixtures/compat-fixture.json は、ローカルの Supabase で作った「テーブルの行」と「DB の逆の変換の結果」
// （作り方は tests/fixtures/compat_fixture.sql の先頭）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rowsToSt, stripMeta } from '../src/compat.ts'; // Node が型を消して読む（D17）
const fixture = JSON.parse(readFileSync(new URL('./fixtures/compat-fixture.json', import.meta.url), 'utf8'));
// 固定費・固定収入（D14）と家計簿・予定・ATM の引き出し・バイト先・シフト・給与の実績（D47 の手順1〜4）は st に入れなくなった
// （画面が行を直接読み書きする）。それ以外を DB の逆の変換と比べる（家計簿の表示は tests/ledger.test.mjs で比べる）
const { fixedCosts, fixedIncs, wds, plans, ledger, jobs, shifts, ...rest } = fixture.export;
const expected = { ...rest, actualInputs: rest.actualInputs.filter(a => a.type === 'card') };

test('同じ行から、DB の逆の変換（private.export_to_user_data）と同じ st を作る（st から外したもののほか）', () => {
  assert.deepStrictEqual(stripMeta(rowsToSt(fixture.rows)), expected);
});

test('固定費・固定収入は st に入れない（D14）', () => {
  const st = rowsToSt(fixture.rows);
  assert.ok(!('fixedCosts' in st));
  assert.ok(!('fixedIncs' in st));
});

test('家計簿・ATM の引き出し・予定・バイト先・シフト・給与の実績は st に入れない（D47 の手順1〜4）', () => {
  for (const t of ['withdrawals', 'plans', 'ledger_entries', 'jobs', 'shifts', 'salary_actuals']) assert.ok(fixture.rows[t].length > 0, `${t} の行はある`);
  const st = rowsToSt(fixture.rows);
  for (const key of ['wds', 'plans', 'ledger', 'jobs', 'shifts']) assert.ok(!(key in st), key);
  assert.ok(st.actualInputs.every(a => a.type === 'card'), '実績はカードだけ');
});

test('st の各記録は、元の行の id を _id として持つ', () => {
  const st = rowsToSt(fixture.rows);
  assert.deepStrictEqual(st.cards.map(c => c._id), fixture.rows.cards.map(r => r.id));
  for (const key of ['actualInputs']) {
    assert.ok(st[key].every(x => typeof x._id === 'string'), `${key} に _id がない記録がある`);
  }
});

test('削除済みのカードも st に残し、_deleted を付ける（記録の参照と計算に使い続ける）', () => {
  const st = rowsToSt(fixture.rows);
  const card = st.cards.find(c => c.name === 'Cカード');
  assert.equal(card._deleted, true);
  assert.ok(st.cards.filter(c => !c._deleted).every(c => !('_deleted' in c)));
});

test('削除済みのカテゴリは一覧（catExp）に出さない（記録に名前が残ることは tests/ledger.test.mjs）', () => {
  const st = rowsToSt(fixture.rows);
  assert.ok(!st.catExp.includes('娯楽'));
});

test('行の並び順に関係なく、position, id の順で組み立てる', () => {
  const shuffled = Object.fromEntries(Object.entries(fixture.rows).map(([t, rows]) => [t, [...rows].reverse()]));
  assert.deepStrictEqual(stripMeta(rowsToSt(shuffled)), expected);
});

test('設定の行がなければ null（まだ移行していない）', () => {
  assert.equal(rowsToSt({ ...fixture.rows, settings: [] }), null);
});
