// シフト・バイト先・給与の実績（src/shifts.ts。D47 の手順4）。実行: node --test "tests/*.test.mjs"
// 読む関数は、今の行（サーバーの写しに送信待ちを重ねたもの）を読むので、テストでは state にサーバーの写しを入れる
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { state } from '../src/state.ts';
import { checkDirectChanges } from '../src/data.ts';
import {
  allJobs, activeJobs, jobById, jobName, monthShifts, jobPayDay, payMonthOf, getActualSalary, calcShiftInc, totalShiftIncNoTransportForJob,
  insertShifts, shiftContent, addJobChange, updateJobChange, deleteJobChange, salaryChanges,
} from '../src/shifts.ts'; // Node が型を消して読む（D17）
const fixture = JSON.parse(readFileSync(new URL('./fixtures/compat-fixture.json', import.meta.url), 'utf8'));
const NOW = '2026-10-30T00:00:00+00:00';
let seq = 0;
const newId = () => `new-${seq++}`;

beforeEach(() => {
  state.server = { rows: structuredClone(fixture.rows), epoch: 1, loadedAt: NOW };
  state.outbox = [];
  seq = 0;
});

const cafe = () => allJobs().find(j => j.name === 'カフェ');
const juku = () => allJobs().find(j => j.name === '塾');
const input = (extra = {}) => ({ name: '本屋', wage: 1200, nightStart: '22:00', nightRate: 25, transport: 0, closeDay: 31, payDay: 25, color: 'green', ...extra });

test('バイト先は削除済みも含めて並び順。選べるのは削除していないものだけ', () => {
  assert.deepStrictEqual(allJobs().map(j => j.name), ['カフェ', '塾']);
  assert.deepStrictEqual(activeJobs().map(j => j.name), ['カフェ']);
  assert.equal(jobName(juku().id), '塾', '削除済みのバイト先の名前も引ける（シフトが参照している）');
  assert.equal(jobName('nothing'), '');
});

test('その月のシフトと、1回の給料（今のバイト先の時給で数える）', () => {
  const sep = monthShifts(2026, 8);
  assert.deepStrictEqual(sep.map(s => [s.date, jobName(s.job_id)]), [['2026-09-05', 'カフェ']]);
  const r = calcShiftInc(sep[0]); // 10:00〜15:00、時給1300、交通費 200 の往復
  assert.deepStrictEqual([r.wage, r.nightWage, r.transport, r.total], [6500, 0, 400, 6900]);
  assert.equal(totalShiftIncNoTransportForJob(cafe().id, 2026, 8), 6500);
});

test('給料日はバイト先にあればそれ、なければ設定の給料日。実績は勤務の翌月の pay_month で引く', () => {
  assert.equal(jobPayDay(cafe()), 10, 'カフェは給料日がないので、設定の10日');
  assert.equal(jobPayDay(juku()), 25);
  assert.equal(payMonthOf(2026, 11), '2027-01-01', '12月の勤務は、翌年1月払い');
  assert.equal(getActualSalary(cafe().id, 2026, 8).actual_amount, 79340, '9月の勤務 → 10月払いの実績');
  assert.equal(getActualSalary(cafe().id, 2026, 9), undefined);
});

test('選んだ日ごとにシフトを足す。時給は今のバイト先の時給を写し、並びは続きの番号', () => {
  const changes = insertShifts(cafe(), ['2026-11-01', '2026-11-02'], { start: '10:00', end: '15:30', rest: 30 }, newId);
  const max = Math.max(...fixture.rows.shifts.map(s => s.position));
  assert.deepStrictEqual(changes.map(c => [c.action, c.row.date, c.row.start_time, c.row.end_time, c.row.wage, c.row.rest_minutes, c.row.commute, c.row.position]),
    [['insert', '2026-11-01', '10:00:00', '15:30:00', 1300, 30, true, max + 1], ['insert', '2026-11-02', '10:00:00', '15:30:00', 1300, 30, true, max + 2]]);
  assert.doesNotThrow(() => checkDirectChanges(changes));
  const s = fixture.rows.shifts[0];
  assert.deepStrictEqual(Object.keys(shiftContent(s)).sort(), ['commute', 'date', 'end_time', 'job_id', 'position', 'rest_minutes', 'start_time', 'wage'], '元に戻すときに入れ直す中身');
});

test('交通費の出ない日（D51）: 選んだ日すべてに同じ値で入れ、その日は交通費を数えない。金額はシフトに写さない', () => {
  const changes = insertShifts(cafe(), ['2026-10-03', '2026-10-04'], { start: '10:00', end: '15:00', rest: 0, commute: false }, newId);
  assert.deepStrictEqual(changes.map(c => c.row.commute), [false, false]);
  assert.ok(changes.every(c => !('transport' in c.row)), '交通費の額はバイト先にだけ持つ');
  state.outbox = [{ id: 'op1', epoch: 1, changes }];
  const [r] = monthShifts(2026, 9).map(calcShiftInc); // 10:00〜15:00、時給1300、交通費の出ない日
  assert.deepStrictEqual([r.wage, r.transport, r.total], [6500, 0, 6500]);
  assert.equal(totalShiftIncNoTransportForJob(cafe().id, 2026, 9), 13000, '交通費を含めない合計は、今までと同じ');
  // 元に戻すときの中身にも、そのまま入る
  assert.equal(shiftContent(monthShifts(2026, 9)[0]).commute, false);
});

test('列を足す前の写しの行（commute がない）は、交通費が出る日として数え、送るときは true にする', () => {
  const s = fixture.rows.shifts[0];
  assert.ok(!('commute' in s), 'テストのデータは、列を足す前に作った行');
  assert.equal(calcShiftInc(s).transport, 400);
  assert.equal(shiftContent(s).commute, true);
  assert.equal(calcShiftInc({ ...s, commute: false }).transport, 0);
});

test('バイト先を足す。削除済みのバイト先と同じ名前なら、その行を戻す（新しい行を作らない）', () => {
  const fresh = addJobChange(input(), newId);
  assert.equal(fresh.action, 'insert');
  assert.equal(fresh.row.position, Math.max(...fixture.rows.jobs.map(j => j.position)) + 1);
  assert.equal(fresh.row.night_start, '22:00:00');
  assert.equal(fresh.row.deleted_at, null);
  const revived = addJobChange(input({ name: '塾', wage: 1600 }), newId);
  assert.deepStrictEqual([revived.action, revived.id, revived.row.deleted_at, revived.row.wage, revived.row.position], ['update', juku().id, null, 1600, juku().position]);
  assert.doesNotThrow(() => checkDirectChanges([fresh, revived]));
});

test('バイト先の名前を変えても、バイト先の行の更新だけ（シフト・給与の実績は ID で参照している）', () => {
  const c = updateJobChange(cafe(), input({ name: '喫茶店', wage: 1350 }));
  assert.deepStrictEqual([c.table, c.action, c.id, c.row.name, c.row.wage, c.row.deleted_at, c.row.position], ['jobs', 'update', cafe().id, '喫茶店', 1350, null, cafe().position]);
});

test('バイト先を消すと削除済みにする（行は消さない）。もう削除済みなら、その日時のまま', () => {
  const c = deleteJobChange(cafe(), NOW);
  assert.deepStrictEqual([c.action, c.row.deleted_at, c.row.name], ['update', NOW, 'カフェ']);
  assert.equal(deleteJobChange(juku(), NOW).row.deleted_at, juku().deleted_at);
});

test('給与の実績: 新しいものは2つの実績のテーブルを通した最後の並び。給料日と見込みも入れる', () => {
  const [c] = salaryChanges(cafe(), 2026, 11, 2026, 9, 50000, newId);
  const max = Math.max(...fixture.rows.card_bill_actuals.map(r => r.position), ...fixture.rows.salary_actuals.map(r => r.position));
  assert.deepStrictEqual([c.table, c.action, c.row.pay_month, c.row.paid_on, c.row.actual_amount, c.row.estimated_amount, c.row.position],
    ['salary_actuals', 'insert', '2026-11-01', '2026-11-10', 50000, 0, max + 1]);
  assert.doesNotThrow(() => checkDirectChanges([c]));
});

test('給与の実績: もうあれば同じ行の更新（並びはそのまま）。0 にすると消す。なければ何もしない', () => {
  const current = getActualSalary(cafe().id, 2026, 8);
  const [u] = salaryChanges(cafe(), 2026, 10, 2026, 8, 80000, newId);
  assert.deepStrictEqual([u.action, u.id, u.row.actual_amount, u.row.estimated_amount, u.row.position], ['update', current.id, 80000, 6500, current.position]);
  assert.deepStrictEqual(salaryChanges(cafe(), 2026, 10, 2026, 8, 0, newId), [{ table: 'salary_actuals', action: 'delete', id: current.id }]);
  assert.deepStrictEqual(salaryChanges(cafe(), 2026, 11, 2026, 9, 0, newId), []);
});

test('送信待ちを重ねた行を読む（保存したばかりのシフトも、すぐ数える）', () => {
  const changes = insertShifts(cafe(), ['2026-10-03'], { start: '10:00', end: '12:00', rest: 0 }, newId);
  state.outbox = [{ id: 'op1', epoch: 1, changes }];
  assert.equal(monthShifts(2026, 9).length, 1);
  assert.equal(jobById(changes[0].row.job_id).name, 'カフェ');
});
