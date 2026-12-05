// 互換層（src/compat.ts）のテスト。実行: node --test "tests/*.test.mjs"
// tests/fixtures/compat-fixture.json は、ローカルの Supabase で作った「テーブルの行」と「DB の逆の変換の結果」
// （作り方は tests/fixtures/compat_fixture.sql の先頭）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rowsToSt, stripMeta, createdMs } from '../src/compat.ts'; // Node が型を消して読む（D17）
const fixture = JSON.parse(readFileSync(new URL('./fixtures/compat-fixture.json', import.meta.url), 'utf8'));
// 固定費・固定収入（D14）と ATM の引き出し（D47 の手順1）は st に入れなくなった（画面が行を直接読み書きする）。それ以外を DB の逆の変換と比べる
const { fixedCosts, fixedIncs, wds, ...expected } = fixture.export;

test('同じ行から、DB の逆の変換（private.export_to_user_data）と同じ st を作る（固定費・固定収入・引き出しのほか）', () => {
  assert.deepStrictEqual(stripMeta(rowsToSt(fixture.rows)), expected);
});

test('固定費・固定収入は st に入れない（D14）', () => {
  const st = rowsToSt(fixture.rows);
  assert.ok(!('fixedCosts' in st));
  assert.ok(!('fixedIncs' in st));
});

test('ATM の引き出しは st に入れない（D47 の手順1）', () => {
  assert.ok(fixture.rows.withdrawals.length > 0, '行はある');
  assert.ok(!('wds' in rowsToSt(fixture.rows)));
});

test('口座から直接払う支出は「口座」、カードはカードの名前、現金は「現金」（D11）', () => {
  const bank = { ...fixture.rows.ledger_entries.find(l => l.kind === 'expense' && l.payment_method === 'cash'), id: 'bank-1', payment_method: 'bank' };
  const st = rowsToSt({ ...fixture.rows, ledger_entries: [...fixture.rows.ledger_entries, bank] });
  assert.equal(st.ledger.find(l => l._id === 'bank-1').pay, '口座');
  assert.ok(st.ledger.filter(l => l.type === 'income').every(l => l.pay === '現金'), '収入は今までどおり（受け取り方は receive）');
});

test('st の各記録は、元の行の id を _id として持つ', () => {
  const st = rowsToSt(fixture.rows);
  assert.deepStrictEqual(st.ledger.map(l => l._id), fixture.rows.ledger_entries.map(r => r.id));
  assert.deepStrictEqual(st.cards.map(c => c._id), fixture.rows.cards.map(r => r.id));
  for (const key of ['jobs', 'shifts', 'plans', 'actualInputs']) {
    assert.ok(st[key].every(x => typeof x._id === 'string'), `${key} に _id がない記録がある`);
  }
});

test('削除済みのカード・バイト先も st に残し、_deleted を付ける（記録の参照と計算に使い続ける）', () => {
  const st = rowsToSt(fixture.rows);
  const card = st.cards.find(c => c.name === 'Cカード');
  const job = st.jobs.find(j => j.name === '塾');
  assert.equal(card._deleted, true);
  assert.equal(job._deleted, true);
  assert.equal(st.plans[0].planCardIdx, st.cards.indexOf(card), '削除済みのカードを参照する予定');
  assert.ok(st.shifts.some(s => s.job === '塾'), '削除済みのバイト先のシフト');
  assert.ok(st.cards.filter(c => !c._deleted).every(c => !('_deleted' in c)));
});

test('削除済みのカテゴリは一覧（catExp）に出さないが、記録には名前が残る', () => {
  const st = rowsToSt(fixture.rows);
  assert.ok(!st.catExp.includes('娯楽'));
  assert.ok(st.ledger.some(l => l.cat === '娯楽'));
});

test('行の並び順に関係なく、position, id の順で組み立てる', () => {
  const shuffled = Object.fromEntries(Object.entries(fixture.rows).map(([t, rows]) => [t, [...rows].reverse()]));
  assert.deepStrictEqual(stripMeta(rowsToSt(shuffled)), expected);
});

test('設定の行がなければ null（まだ移行していない）', () => {
  assert.equal(rowsToSt({ ...fixture.rows, settings: [] }), null);
});

test('新しい予定の id は、登録日時をミリ秒にした数値（DB と同じく四捨五入）', () => {
  assert.equal(createdMs('2026-10-29T08:57:56.3021+00:00'), Date.parse('2026-10-29T08:57:56.302Z'));
  assert.equal(createdMs('2026-10-29T08:57:56.1235+00:00'), Date.parse('2026-10-29T08:57:56.124Z'));
  assert.equal(createdMs('2026-10-29T08:57:56+00:00'), Date.parse('2026-10-29T08:57:56.000Z'));
});
