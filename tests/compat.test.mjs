// 互換層（src/compat.ts）のテスト。実行: node --test "tests/*.test.mjs"
// tests/fixtures/compat-fixture.json は、ローカルの Supabase で作った「テーブルの行」と「DB の逆の変換の結果」
// （作り方は tests/fixtures/compat_fixture.sql の先頭）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rowsToSt, stripMeta } from '../src/compat.ts'; // Node が型を消して読む（D17）
const fixture = JSON.parse(readFileSync(new URL('./fixtures/compat-fixture.json', import.meta.url), 'utf8'));
// st に残っているのは、設定とカテゴリの一覧だけ（固定費・固定収入は D14、家計簿・予定・ATM の引き出し・バイト先・シフト・
// 給与の実績・カード・カードの実績は D47 の手順1〜5 で外した。画面が行を直接読み書きする）。それを DB の逆の変換と比べる
const { fixedCosts, fixedIncs, wds, plans, ledger, jobs, shifts, cards, actualInputs, ...expected } = fixture.export;

test('同じ行から、DB の逆の変換（private.export_to_user_data）と同じ st を作る（st から外したもののほか）', () => {
  assert.deepStrictEqual(stripMeta(rowsToSt(fixture.rows)), expected);
});

test('固定費・固定収入は st に入れない（D14）', () => {
  const st = rowsToSt(fixture.rows);
  assert.ok(!('fixedCosts' in st));
  assert.ok(!('fixedIncs' in st));
});

test('設定とカテゴリのほかは st に入れない（D47 の手順1〜5）', () => {
  for (const t of ['withdrawals', 'plans', 'ledger_entries', 'jobs', 'shifts', 'salary_actuals', 'cards', 'card_bill_actuals']) assert.ok(fixture.rows[t].length > 0, `${t} の行はある`);
  const st = rowsToSt(fixture.rows);
  assert.deepStrictEqual(Object.keys(st).sort(), ['acctBase', 'baseDate', 'budget', 'catExp', 'catInc', 'fuyouLimit', 'otherIncome', 'shiftCloseDay', 'shiftPayDay']);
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
