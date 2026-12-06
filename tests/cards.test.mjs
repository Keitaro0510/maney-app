// カードとカードの実績（src/cards.ts。D47 の手順5）。実行: node --test "tests/*.test.mjs"
// 読む関数は、今の行（サーバーの写しに送信待ちを重ねたもの）を読むので、テストでは state にサーバーの写しを入れる
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { state } from '../src/state.ts';
import { rowsToSt } from '../src/compat.ts';
import { checkDirectChanges } from '../src/data.ts';
import {
  allCards, activeCards, cardById, billMonthOf, getActualCard, cardCloseDay, cardCycleForBillMonth, cycle, cardBillAmount,
  cardNameTaken, addCardChange, updateCardChange, deleteCardChange, cardBillChanges,
} from '../src/cards.ts'; // Node が型を消して読む（D17）
const fixture = JSON.parse(readFileSync(new URL('./fixtures/compat-fixture.json', import.meta.url), 'utf8'));
const NOW = '2026-10-30T00:00:00+00:00';
let seq = 0;
const newId = () => `new-${seq++}`;

beforeEach(() => {
  state.server = { rows: structuredClone(fixture.rows), epoch: 1, loadedAt: NOW };
  state.outbox = [];
  state.st = rowsToSt(fixture.rows);
  seq = 0;
});

const byName = name => allCards().find(c => c.name === name);
const A = () => byName('Aカード'), B = () => byName('Bカード'), C = () => byName('Cカード');

test('カードは削除済みも含めて並び順。使っているのは削除していないものだけ', () => {
  assert.deepStrictEqual(allCards().map(c => c.name), ['Aカード', 'Bカード', 'Cカード']);
  assert.deepStrictEqual(activeCards().map(c => c.name), ['Aカード', 'Bカード']);
  assert.equal(cardById(C().id).name, 'Cカード', '削除済みのカードも引ける（記録・予定が参照している）');
  assert.equal(cardById('nothing'), undefined);
});

test('締め日（28以上は月末）と、引き落としの月の実績', () => {
  assert.equal(cardCloseDay(A(), 2026, 1), 28, 'Aカードは月末締め。2月は28日');
  assert.equal(cardCloseDay(B(), 2026, 1), 15);
  assert.equal(billMonthOf(2026, 8), '2026-09-01');
  assert.equal(getActualCard(B().id, 2026, 8).actual_amount, 51165);
  assert.equal(getActualCard(B().id, 2026, 9), undefined);
});

test('引き落とし額: 実績があれば実績、なければ記録から数えた額', () => {
  assert.equal(cardBillAmount(B(), 2026, 8), 51165, '実績');
  // Bカード（15日締め・10日引き落とし）の 2026年10月の分 = 8/16〜9/15 の利用: 9/1 のランチ 1200 ＋ 毎月5日の「新しい固定費」1200
  assert.equal(cardCycleForBillMonth(B(), 2026, 9).amount, 2400);
  assert.equal(cardBillAmount(B(), 2026, 9), 2400, '実績がないので集計');
  const cyc = cardCycleForBillMonth(B(), 2026, 9);
  assert.deepStrictEqual([cyc.cs.getMonth(), cyc.cs.getDate(), cyc.ce.getMonth(), cyc.ce.getDate(), cyc.billD], [7, 16, 8, 15, 10]);
});

test('確定と集計中の見本: 追加する前のカード（締め日・引き落とし日だけ）でも数えられる', () => {
  const f = cycle({ close_day: 20, bill_day: 5 }, 0), c = cycle({ close_day: 20, bill_day: 5 }, 1);
  assert.equal(f.label, '確定');
  assert.equal(c.label, '集計中');
  assert.equal(f.amount, 0);
  assert.ok(new Date(c.billY, c.billM) > new Date(f.billY, f.billM), '集計中は確定の次の引き落とし');
});

test('カードを足す。削除済みのカードと同じ名前なら、その行を戻す（新しい行を作らない）', () => {
  const fresh = addCardChange({ name: 'Dカード', closeDay: 20, billDay: 5 }, newId);
  assert.deepStrictEqual(fresh, { table: 'cards', action: 'insert', id: 'new-0', row: { name: 'Dカード', close_day: 20, bill_day: 5, deleted_at: null, position: 3 } });
  const revived = addCardChange({ name: 'Cカード', closeDay: 25, billDay: 10 }, newId);
  assert.deepStrictEqual([revived.action, revived.id, revived.row.deleted_at, revived.row.close_day, revived.row.position], ['update', C().id, null, 25, C().position]);
  assert.doesNotThrow(() => checkDirectChanges([fresh, revived]));
});

test('使っているカードと同じ名前は、保存する前に見つける（DB は受け付けない）', () => {
  assert.equal(cardNameTaken('Aカード', null), true);
  assert.equal(cardNameTaken('Aカード', A().id), false, '自分自身は数えない');
  assert.equal(cardNameTaken('Cカード', null), false, '削除済みとは重ならない');
});

test('カードの名前を変えても、カードの行の更新だけ（記録・予定・実績は ID で参照している）。消すと削除済みにする', () => {
  const u = updateCardChange(A(), { name: 'Aカード（新）', closeDay: 31, billDay: 26 });
  assert.deepStrictEqual([u.table, u.action, u.id, u.row.name, u.row.bill_day, u.row.deleted_at, u.row.position], ['cards', 'update', A().id, 'Aカード（新）', 26, null, A().position]);
  const d = deleteCardChange(A(), NOW);
  assert.deepStrictEqual([d.action, d.row.deleted_at, d.row.name], ['update', NOW, 'Aカード']);
  assert.equal(deleteCardChange(C(), NOW).row.deleted_at, C().deleted_at, 'もう削除済みなら、その日時のまま');
});

test('引き落としの実績: 新しいものは2つの実績のテーブルを通した最後の並び。あれば同じ行の更新。0 で消す', () => {
  const max = Math.max(...fixture.rows.card_bill_actuals.map(r => r.position), ...fixture.rows.salary_actuals.map(r => r.position));
  const [ins] = cardBillChanges(A(), 2026, 11, 3000, 2900, newId);
  assert.deepStrictEqual(ins, { table: 'card_bill_actuals', action: 'insert', id: 'new-0', row: { card_id: A().id, bill_month: '2026-12-01', actual_amount: 3000, estimated_amount: 2900, position: max + 1 } });
  const current = getActualCard(B().id, 2026, 8);
  const [upd] = cardBillChanges(B(), 2026, 8, 52000, 51000, newId);
  assert.deepStrictEqual([upd.action, upd.id, upd.row.actual_amount, upd.row.position], ['update', current.id, 52000, current.position]);
  assert.deepStrictEqual(cardBillChanges(B(), 2026, 8, 0, 0, newId), [{ table: 'card_bill_actuals', action: 'delete', id: current.id }]);
  assert.deepStrictEqual(cardBillChanges(A(), 2026, 11, 0, 0, newId), []);
  assert.doesNotThrow(() => checkDirectChanges([ins, upd]));
});
