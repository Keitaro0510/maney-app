// 予定の行を読む補助と、保存する変更（src/plans.ts。D47 の手順2）。実行: node --test "tests/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sortPlans, plansOnDay, hhmm, toDbTime, planTimeOnDay, planFields, nextPlanPosition, insertPlan, updatePlan, deletePlanChange,
} from '../src/plans.ts'; // Node が型を消して読む（D17）
import { checkDirectChanges } from '../src/data.ts';

const row = (id, position, start_date, end_date = start_date, extra = {}) => ({
  id, position, title: id, start_date, end_date, start_time: null, end_time: null,
  budget: 0, done: false, memo: '', color: 'pink', card_id: null, legacy_id: null, ...extra,
});

test('並び順は position、同じなら id（DB から読むときと同じ）', () => {
  const rows = [row('b', 1, '2026-12-01'), row('a', 1, '2026-12-01'), row('c', 0, '2026-12-01')];
  assert.deepStrictEqual(sortPlans(rows).map(p => p.id), ['c', 'a', 'b']);
});

test('その日にかかる予定（期間予定は初日から最終日まで）', () => {
  const rows = [row('trip', 1, '2026-12-01', '2026-12-03'), row('dentist', 0, '2026-12-02'), row('other', 2, '2026-12-05')];
  assert.deepStrictEqual(plansOnDay(rows, '2026-12-02').map(p => p.id), ['dentist', 'trip']);
  assert.deepStrictEqual(plansOnDay(rows, '2026-12-03').map(p => p.id), ['trip']);
  assert.deepStrictEqual(plansOnDay(rows, '2026-12-04'), []);
});

test('時刻の形: DB の時刻 ↔ 画面の HH:MM', () => {
  assert.equal(hhmm('10:00:00'), '10:00');
  assert.equal(hhmm(null), '');
  assert.equal(toDbTime('10:00'), '10:00:00');
  assert.equal(toDbTime('10:00:00'), '10:00:00');
  assert.equal(toDbTime(''), null);
});

test('その日の時刻: 1日の予定・期間予定の初日・中日・最終日・終日', () => {
  const one = row('a', 0, '2026-12-01', '2026-12-01', { start_time: '19:00:00', end_time: '21:30:00' });
  assert.deepStrictEqual(planTimeOnDay(one, '2026-12-01'), { start: '19:00', end: '21:30', min: 1140 });
  const trip = row('t', 0, '2026-12-01', '2026-12-03', { start_time: '08:00:00', end_time: '20:00:00' });
  assert.deepStrictEqual(planTimeOnDay(trip, '2026-12-01'), { start: '08:00', end: '', min: 480 });
  assert.deepStrictEqual(planTimeOnDay(trip, '2026-12-02'), { start: '', end: '', min: -1 });
  assert.deepStrictEqual(planTimeOnDay(trip, '2026-12-03'), { start: '', end: '20:00', min: 1200 });
  assert.deepStrictEqual(planTimeOnDay(row('x', 0, '2026-12-01'), '2026-12-01'), { start: '', end: '', min: -1 });
});

test('入力画面の値から保存する列を作る。開始の時刻がなければ終了も入れない', () => {
  const base = { title: '映画', start: '2026-11-20', end: '', timeStart: '18:00', timeEnd: '20:00', budget: 2000, memo: '', color: 'pink', cardId: 'card-1' };
  assert.deepStrictEqual(planFields(base), {
    title: '映画', start_date: '2026-11-20', end_date: '2026-11-20', start_time: '18:00:00', end_time: '20:00:00',
    budget: 2000, memo: '', color: 'pink', card_id: 'card-1',
  });
  const allDay = planFields({ ...base, timeStart: '', budget: NaN, cardId: null });
  assert.equal(allDay.start_time, null);
  assert.equal(allDay.end_time, null);
  assert.equal(allDay.budget, 0);
  assert.equal(allDay.card_id, null);
});

test('足す・変える・消す変更は、直接保存の入り口を通る形。変えるときは行の中身をすべて送る（作り直せるように）', () => {
  const rows = [row('a', 0, '2026-12-01'), row('b', 4, '2026-12-02')];
  assert.equal(nextPlanPosition(rows), 5);
  assert.equal(nextPlanPosition([]), 0);
  const fields = planFields({ title: '映画', start: '2026-11-20', end: '', timeStart: '', timeEnd: '', budget: 0, memo: '', color: 'pink', cardId: null });
  const ins = insertPlan('new', fields, 5);
  assert.deepStrictEqual(ins, { table: 'plans', action: 'insert', id: 'new', row: { ...fields, done: false, position: 5 } });
  assert.ok(!('legacy_id' in ins.row), '新しい予定は legacy_id を持たない');
  const upd = updatePlan({ ...rows[1], legacy_id: 123, user_id: 'u', updated_at: 'x' }, { done: true });
  assert.equal(upd.row.done, true);
  assert.equal(upd.row.title, 'b');
  assert.equal(upd.row.position, 4);
  assert.ok(!('legacy_id' in upd.row) && !('user_id' in upd.row) && !('updated_at' in upd.row), 'サーバーが決める列と legacy_id は送らない');
  assert.doesNotThrow(() => checkDirectChanges([ins, upd, deletePlanChange('a')]));
});
