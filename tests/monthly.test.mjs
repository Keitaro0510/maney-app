// 毎月のお金の計算（src/monthly.ts）のテスト。実行: node --test "tests/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../src/monthly.ts'; // Node が型を消して読む（D17）

const TODAY = '2026-11-15';
const rule = props => ({
  id: 'r1', name: '家賃', amount: 50000, day: 27, kind: 'expense', payment_method: 'bank', card_id: null,
  start_month: null, end_month: null, legacy_id: null, position: 0, ...props,
});

test('状態: 今月も数える・これから始まる・終わった', () => {
  assert.equal(M.status(rule(), TODAY), 'active');
  assert.equal(M.status(rule({ start_month: '2026-11-01' }), TODAY), 'active', '今月から');
  assert.equal(M.status(rule({ end_month: '2026-11-01' }), TODAY), 'active', '今月まで（今月はまだ数える）');
  assert.equal(M.status(rule({ start_month: '2026-12-01' }), TODAY), 'future');
  assert.equal(M.status(rule({ end_month: '2026-10-01' }), TODAY), 'ended');
});

test('期間の文字', () => {
  assert.equal(M.periodLabel(rule()), '');
  assert.equal(M.periodLabel(rule({ start_month: '2026-11-01' })), '2026年11月から');
  assert.equal(M.periodLabel(rule({ end_month: '2027-01-01' })), '2027年1月まで');
  assert.equal(M.periodLabel(rule({ start_month: '2026-06-01', end_month: '2026-10-01' })), '2026年6月〜2026年10月');
  assert.equal(M.periodLabel(rule({ start_month: '2026-11-01', end_month: '2026-11-01' })), '2026年11月だけ');
});

test('やめる: 今月まで・先月まで。始まる月より前にはできない', () => {
  assert.equal(M.stopMonth(rule(), TODAY, 'this'), '2026-11-01');
  assert.equal(M.stopMonth(rule(), TODAY, 'last'), '2026-10-01');
  assert.equal(M.stopMonth(rule(), '2026-01-31', 'last'), '2025-12-01', '年をまたぐ');
  assert.equal(M.stopMonth(rule({ start_month: '2026-11-01' }), TODAY, 'this'), '2026-11-01');
  assert.equal(M.stopMonth(rule({ start_month: '2026-11-01' }), TODAY, 'last'), null, '今月から始めたものを先月までにはできない');
  assert.equal(M.stopMonth(rule({ start_month: '2026-12-01' }), TODAY, 'this'), null, 'まだ始まっていない');
});

test('来月から金額を変える: 今のルールを今月までにして、来月からのルールを作る（過去の金額は変わらない）', () => {
  const changes = M.changeAmountChanges(rule({ payment_method: 'card', card_id: 'c1', position: 3 }), TODAY, 55000,
    { newId: () => 'r2', position: 9 });
  assert.deepStrictEqual(changes, [
    { table: 'fixed_costs', action: 'update', id: 'r1', row: { end_month: '2026-11-01' } },
    { table: 'fixed_costs', action: 'insert', id: 'r2', row: {
      name: '家賃', amount: 55000, day: 27, kind: 'expense', payment_method: 'card', card_id: 'c1',
      start_month: '2026-12-01', end_month: null, position: 9,
    } },
  ]);
});

test('来月から金額を変える: 先にやめる月が決まっていれば、新しいルールもその月まで', () => {
  const [, insert] = M.changeAmountChanges(rule({ end_month: '2027-03-01' }), TODAY, 1, { newId: () => 'r2', position: 1 });
  assert.equal(insert.row.end_month, '2027-03-01');
});

test('来月から金額を変える: 来月より先から始まるものは、金額を直すだけ', () => {
  assert.deepStrictEqual(M.changeAmountChanges(rule({ start_month: '2026-12-01' }), TODAY, 60000, { newId: () => 'x', position: 1 }),
    [{ table: 'fixed_costs', action: 'update', id: 'r1', row: { amount: 60000 } }]);
});

test('来月から金額を変える: 今月で終わるもの・終わったものはできない', () => {
  assert.equal(M.canChangeAmount(rule({ end_month: '2026-11-01' }), TODAY), false);
  assert.equal(M.canChangeAmount(rule({ end_month: '2026-10-01' }), TODAY), false);
  assert.equal(M.canChangeAmount(rule({ end_month: '2026-12-01' }), TODAY), true);
  assert.throws(() => M.changeAmountChanges(rule({ end_month: '2026-11-01' }), TODAY, 1, { newId: () => 'x', position: 1 }), /終わっている/);
});

test('来月から払い方を変える（カードを消したとき）: 金額はそのまま、払い方だけ来月から変える', () => {
  const [end, insert] = M.changeFromNextMonthChanges(rule({ payment_method: 'card', card_id: 'c1' }), TODAY,
    { payment_method: 'bank', card_id: null }, { newId: () => 'r2', position: 2 });
  assert.deepStrictEqual(end.row, { end_month: '2026-11-01' });
  assert.equal(insert.row.amount, 50000);
  assert.equal(insert.row.payment_method, 'bank');
  assert.equal(insert.row.card_id, null);
  assert.equal(insert.row.start_month, '2026-12-01');
});

test('毎月くり返す: その日を毎月の日にして、その月から数える', () => {
  assert.deepStrictEqual(
    M.newRule({ name: '動画', amount: 990, dateKey: '2026-11-05', kind: 'expense', payment_method: 'card', card_id: 'c1' }, 4),
    { name: '動画', amount: 990, day: 5, kind: 'expense', payment_method: 'card', card_id: 'c1', start_month: '2026-11-01', end_month: null, position: 4 });
  assert.deepStrictEqual(
    M.newRule({ name: '家賃', amount: 50000, dateKey: '2026-12-27', kind: 'expense', payment_method: 'bank', card_id: 'c1' }, 0),
    { name: '家賃', amount: 50000, day: 27, kind: 'expense', payment_method: 'bank', card_id: null, start_month: '2026-12-01', end_month: null, position: 0 },
    'カード払いでなければ、カードは空');
  assert.deepStrictEqual(
    M.newRule({ name: '仕送り', amount: 30000, dateKey: '2026-11-25', kind: 'income', payment_method: 'cash', card_id: null }, 1),
    { name: '仕送り', amount: 30000, day: 25, kind: 'income', payment_method: null, card_id: null, start_month: '2026-11-01', end_month: null, position: 1 },
    '収入の払い方は空（口座に入るものとして数える）');
});

test('消した行を戻す中身には、サーバーが決める列を入れない', () => {
  const row = { ...rule({ legacy_id: 123 }), user_id: 'u', created_at: 'c', updated_at: 'u' };
  const back = M.restoreRow(row);
  assert.deepStrictEqual(Object.keys(back).sort(),
    ['amount', 'card_id', 'day', 'end_month', 'kind', 'legacy_id', 'name', 'payment_method', 'position', 'start_month']);
  assert.equal(back.legacy_id, 123);
});

test('一覧の分け方と並び', () => {
  const rows = [
    rule({ id: 'a', day: 27 }),
    rule({ id: 'b', day: 3, position: 5 }),
    rule({ id: 'c', end_month: '2026-08-01' }),
    rule({ id: 'd', end_month: '2026-10-01' }),
    rule({ id: 'e', start_month: '2027-02-01' }),
    rule({ id: 'f', start_month: '2026-12-01', day: 30 }),
  ];
  const g = M.groups(rows, TODAY);
  assert.deepStrictEqual(g.active.map(r => r.id), ['b', 'a']);
  assert.deepStrictEqual(g.future.map(r => r.id), ['f', 'e']);
  assert.deepStrictEqual(g.ended.map(r => r.id), ['d', 'c'], '終わった月の新しい順');
});

test('月をずらす・並びの次の番号', () => {
  assert.equal(M.addMonths('2026-12-01', 1), '2027-01-01');
  assert.equal(M.addMonths('2026-01-01', -1), '2025-12-01');
  assert.equal(M.nextPosition([]), 0);
  assert.equal(M.nextPosition([{ position: 2 }, { position: 7 }]), 8);
});

// ---------- ある月から変える・中身の決まり・期間の重なり（MCP の毎月のお金のツールと共通。D48） ----------

test('ある月から変える: 元のルールをその前の月で終わらせ、その月からのルールを作る。いつまでは引き継ぐ', () => {
  const [end, insert] = M.switchFromMonthChanges(rule({ start_month: '2026-01-01', end_month: '2027-06-01' }), '2026-12-01',
    { name: '家賃（更新後）', amount: 52000, day: 25 }, { newId: () => 'r2', position: 4 });
  assert.deepStrictEqual(end, { table: 'fixed_costs', action: 'update', id: 'r1', row: { end_month: '2026-11-01' } });
  assert.deepStrictEqual(insert, { table: 'fixed_costs', action: 'insert', id: 'r2', row: {
    name: '家賃（更新後）', amount: 52000, day: 25, kind: 'expense', payment_method: 'bank', card_id: null,
    start_month: '2026-12-01', end_month: '2027-06-01', position: 4,
  } });
});

test('ある月から変える: 始まりの月と同じか前・もう終わっている月からはできない。過去の月からはできる', () => {
  const opts = { newId: () => 'x', position: 1 };
  assert.throws(() => M.switchFromMonthChanges(rule({ start_month: '2026-12-01' }), '2026-12-01', {}, opts), /同じか前/);
  assert.throws(() => M.switchFromMonthChanges(rule({ start_month: '2026-12-01' }), '2026-11-01', {}, opts), /同じか前/);
  assert.throws(() => M.switchFromMonthChanges(rule({ end_month: '2026-10-01' }), '2026-11-01', {}, opts), /終わっている/);
  assert.equal(M.switchFromMonthChanges(rule({ end_month: '2026-11-01' }), '2026-11-01', {}, opts)[0].row.end_month, '2026-10-01', '最後の月からは変えられる');
  assert.equal(M.switchFromMonthChanges(rule(), '2026-03-01', {}, opts)[0].row.end_month, '2026-02-01', '前から続いているものは、過去の月からも分けられる');
});

test('来月から変えるは、ある月から変えると同じ変更になる（画面と MCP が同じ処理を通る）', () => {
  const r = rule({ start_month: '2026-01-01' }), opts = { newId: () => 'r2', position: 3 };
  assert.deepStrictEqual(M.changeAmountChanges(r, TODAY, 55000, opts), M.switchFromMonthChanges(r, '2026-12-01', { amount: 55000 }, opts));
});

test('中身の決まり: DB の決まりに合わないものに、直し方の分かる文を返す', () => {
  const ok = { name: 'Claude', amount: 3306, day: 18, kind: 'expense', payment_method: 'card', card_id: 'c1', start_month: null, end_month: null };
  assert.equal(M.ruleProblem(ok), null);
  assert.equal(M.ruleProblem({ ...ok, kind: 'income', payment_method: null, card_id: null }), null);
  assert.match(M.ruleProblem({ ...ok, name: ' ' }), /名前/);
  assert.match(M.ruleProblem({ ...ok, amount: -1 }), /金額/);
  assert.match(M.ruleProblem({ ...ok, amount: 1.5 }), /整数/);
  assert.match(M.ruleProblem({ ...ok, day: 0 }), /1〜31/);
  assert.match(M.ruleProblem({ ...ok, day: 32 }), /1〜31/);
  assert.match(M.ruleProblem({ ...ok, kind: 'income' }), /払い方は持ちません/);
  assert.match(M.ruleProblem({ ...ok, payment_method: null, card_id: null }), /払い方/);
  assert.match(M.ruleProblem({ ...ok, card_id: null }), /カードがいります/);
  assert.match(M.ruleProblem({ ...ok, payment_method: 'bank' }), /カード払いのときだけ/);
  assert.match(M.ruleProblem({ ...ok, start_month: '2026-12-01', end_month: '2026-11-01' }), /より前/);
});

test('期間の重なり: 空の「いつから」は前から、空の「いつまで」はずっと', () => {
  const p = (start_month, end_month) => ({ start_month, end_month });
  assert.equal(M.periodsOverlap(p(null, null), p('2026-12-01', null)), true);
  assert.equal(M.periodsOverlap(p(null, '2026-11-01'), p('2026-12-01', null)), false);
  assert.equal(M.periodsOverlap(p(null, '2026-12-01'), p('2026-12-01', null)), true, '同じ月で接している');
  assert.equal(M.periodsOverlap(p('2027-01-01', null), p(null, '2026-12-01')), false);
  assert.equal(M.periodsOverlap(p('2026-01-01', '2026-03-01'), p('2026-02-01', '2026-02-01')), true);
});
