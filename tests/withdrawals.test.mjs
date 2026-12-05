// ATM の引き出し（src/withdrawals.ts。D47 の手順1）。実行: node --test "tests/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sortWithdrawals, recentWithdrawals, withdrawalsOn, nextPosition, insertWithdrawal, deleteWithdrawal,
} from '../src/withdrawals.ts'; // Node が型を消して読む（D17）
import { checkDirectChanges } from '../src/data.ts';

const row = (id, position, date, amount) => ({ id, position, date, amount });
const rows = [row('b', 1, '2026-10-02', 2000), row('a', 0, '2026-10-01', 1000), row('c', 1, '2026-10-02', 3000)];

test('並び順は position、同じなら id（DB から読むときと同じ）', () => {
  assert.deepStrictEqual(sortWithdrawals(rows).map(w => w.id), ['a', 'b', 'c']);
  assert.deepStrictEqual(rows.map(w => w.id), ['b', 'a', 'c'], '元の配列は変えない');
});

test('引き出し履歴は、新しく足した順に多くて limit 件', () => {
  assert.deepStrictEqual(recentWithdrawals(rows).map(w => w.id), ['c', 'b', 'a']);
  assert.deepStrictEqual(recentWithdrawals(rows, 2).map(w => w.id), ['c', 'b']);
  const many = Array.from({ length: 12 }, (_, i) => row(`w${String(i).padStart(2, '0')}`, i, '2026-10-01', 100));
  assert.equal(recentWithdrawals(many).length, 10);
  assert.deepStrictEqual(recentWithdrawals([]), []);
});

test('その日の引き出し', () => {
  assert.deepStrictEqual(withdrawalsOn(rows, '2026-10-02').map(w => w.amount), [2000, 3000]);
  assert.deepStrictEqual(withdrawalsOn(rows, '2026-10-03'), []);
});

test('新しい行は、今の最大の position の次', () => {
  assert.equal(nextPosition(rows), 2);
  assert.equal(nextPosition([]), 0);
});

test('足す・消す変更は、直接保存の入り口を通る形', () => {
  const insert = insertWithdrawal(rows, { id: 'new', date: '2026-10-05', amount: 5000 });
  assert.deepStrictEqual(insert, { table: 'withdrawals', action: 'insert', id: 'new', row: { date: '2026-10-05', amount: 5000, position: 2 } });
  assert.deepStrictEqual(deleteWithdrawal('a'), { table: 'withdrawals', action: 'delete', id: 'a' });
  assert.doesNotThrow(() => checkDirectChanges([insert, deleteWithdrawal('a')]));
});
