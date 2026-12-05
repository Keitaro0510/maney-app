// 家計簿の行を読む補助と、保存する変更（src/ledger.ts。D47 の手順3）。実行: node --test "tests/*.test.mjs"
// tests/fixtures/compat-fixture.json は、ローカルの Supabase で作った「テーブルの行」と「DB の逆の変換の結果」（作り方は compat_fixture.sql の先頭）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ledgerEntries, inMonth, onDay, payLabel, ledgerFields, nextLedgerPosition, insertLedger, updateLedger, deleteLedgerChange, categoryIdByName,
} from '../src/ledger.ts'; // Node が型を消して読む（D17）
import { checkDirectChanges } from '../src/data.ts';
const fixture = JSON.parse(readFileSync(new URL('./fixtures/compat-fixture.json', import.meta.url), 'utf8'));

test('並び順・カテゴリの名前・支払い方法の見出しが、DB の逆の変換（private.export_to_user_data）と同じ', () => {
  const entries = ledgerEntries(fixture.rows);
  const shuffled = ledgerEntries({ ...fixture.rows, ledger_entries: [...fixture.rows.ledger_entries].reverse() });
  assert.deepStrictEqual(shuffled.map(l => l.id), entries.map(l => l.id), '行の並び順に関係なく、position, id の順');
  assert.equal(entries.length, fixture.export.ledger.length);
  entries.forEach((l, i) => {
    const old = fixture.export.ledger[i];
    assert.deepStrictEqual(
      [l.date, l.amount, l.name, l.memo, l.kind, l.category, payLabel(l, fixture.rows.cards)],
      [old.date, old.amount, old.name, old.memo, old.type, old.cat, old.type === 'income' ? old.receive : old.pay],
    );
  });
});

test('削除済みのカテゴリの記録にも、カテゴリの名前が残る', () => {
  assert.ok(ledgerEntries(fixture.rows).some(l => l.category === '娯楽'));
});

test('支払い方法の見出し: 支出はカード・口座・現金、収入は口座振込・現金（D11）', () => {
  const cards = [{ id: 'c1', name: 'Aカード' }];
  assert.equal(payLabel({ kind: 'expense', payment_method: 'card', card_id: 'c1' }, cards), 'Aカード');
  assert.equal(payLabel({ kind: 'expense', payment_method: 'bank', card_id: null }, cards), '口座');
  assert.equal(payLabel({ kind: 'expense', payment_method: 'cash', card_id: null }, cards), '現金');
  assert.equal(payLabel({ kind: 'income', payment_method: 'bank', card_id: null }, cards), '口座振込');
  assert.equal(payLabel({ kind: 'income', payment_method: 'cash', card_id: null }, cards), '現金');
});

test('その月・その日の記録', () => {
  const entries = ledgerEntries(fixture.rows);
  assert.deepStrictEqual(inMonth(entries, 2026, 8).map(l => l.date), ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-25']);
  assert.deepStrictEqual(inMonth(entries, 2026, 9).map(l => l.date), ['2026-10-01', '2026-10-02']);
  assert.deepStrictEqual(onDay(entries, '2026-09-02').map(l => l.name), ['電車']);
});

test('入力の値から保存する列を作る: 支出のカード・口座・現金と、収入の受け取り方', () => {
  const base = { date: '2026-11-01', amount: 800, name: 'ランチ', memo: '', categoryId: 'cat-1', cardId: 'c1', receive: 'cash' };
  assert.deepStrictEqual(ledgerFields({ ...base, kind: 'expense', pay: 'card' }), {
    date: '2026-11-01', kind: 'expense', amount: 800, name: 'ランチ', memo: '', category_id: 'cat-1', payment_method: 'card', card_id: 'c1',
  });
  assert.deepStrictEqual([ledgerFields({ ...base, kind: 'expense', pay: 'bank' })].map(f => [f.payment_method, f.card_id]), [['bank', null]]);
  assert.deepStrictEqual([ledgerFields({ ...base, kind: 'expense', pay: 'card', cardId: null })].map(f => [f.payment_method, f.card_id]), [['cash', null]], 'カードがなければ現金');
  assert.deepStrictEqual([ledgerFields({ ...base, kind: 'income', pay: 'card', receive: 'bank' })].map(f => [f.payment_method, f.card_id]), [['bank', null]], '収入はカードを使わない');
  assert.deepStrictEqual([ledgerFields({ ...base, kind: 'income', pay: 'cash', receive: 'cash' })].map(f => [f.payment_method, f.card_id]), [['cash', null]]);
});

test('カテゴリの名前から id: 使っているものを先に、なければ削除済み、なければ null', () => {
  const cats = [
    { id: 'old', kind: 'expense', name: '食費', position: 0, deleted_at: '2026-01-01' },
    { id: 'now', kind: 'expense', name: '食費', position: 1, deleted_at: null },
    { id: 'gone', kind: 'expense', name: '娯楽', position: 2, deleted_at: '2026-01-01' },
    { id: 'inc', kind: 'income', name: '食費', position: 0, deleted_at: null },
  ];
  assert.equal(categoryIdByName(cats, 'expense', '食費'), 'now');
  assert.equal(categoryIdByName(cats, 'income', '食費'), 'inc', '支出と収入は別');
  assert.equal(categoryIdByName(cats, 'expense', '娯楽'), 'gone');
  assert.equal(categoryIdByName(cats, 'expense', 'ない'), null);
});

test('足す・変える・消す変更は、直接保存の入り口を通る形。変えるときは行の中身をすべて送る', () => {
  const rows = fixture.rows.ledger_entries;
  assert.equal(nextLedgerPosition(rows), 6);
  const fields = ledgerFields({ date: '2026-11-01', kind: 'expense', amount: 800, name: 'ランチ', memo: '', categoryId: 'cat-1', pay: 'cash', cardId: null, receive: 'cash' });
  const ins = insertLedger('new', fields, 6);
  assert.deepStrictEqual(ins, { table: 'ledger_entries', action: 'insert', id: 'new', row: { ...fields, position: 6 } });
  const upd = updateLedger(rows[0], fields);
  assert.deepStrictEqual(upd, { table: 'ledger_entries', action: 'update', id: rows[0].id, row: { ...fields, position: rows[0].position } });
  assert.doesNotThrow(() => checkDirectChanges([ins, upd, deleteLedgerChange(rows[1].id)]));
});
