// MCP の毎月のお金（固定費）を変えるツールの、DB に触れない部分（supabase/functions/mcp/fixed-cost-logic.ts。D48）。
// 行の決まりと「ある月から変える」は、アプリと同じ src/monthly.ts を通る。本番のデータは使わず、ここで作ったデータで確かめる。
// 実行: node --test "tests/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidMonth, toDbMonth, buildNewFixedCost, buildFixedCostUpdate, buildFixedCostSwitch, findOverlappingFixedCost, isEnded, describeFixedCost,
} from '../supabase/functions/mcp/fixed-cost-logic.ts';
import { formatFixedCost, cardBills, moneySchedule } from '../supabase/functions/mcp/money-view.ts';
import { checkDirectChanges, applyChanges } from '../src/data.ts';
import * as Money from '../src/money.ts';

const CARDS = [{ id: 'c-rakuten', name: '楽天カード' }, { id: 'c-smbc', name: '三井住友カード' }];
const ok = r => { assert.equal(r.ok, true, r.error); return r.value; };
const bad = (r, pattern) => { assert.equal(r.ok, false, '誤りになるはず'); assert.match(r.error, pattern); };
const fc = props => ({
  id: 'fc1', name: 'Claude', amount: 3306, day: 18, kind: 'expense', payment_method: 'card', card_id: 'c-rakuten',
  start_month: null, end_month: null, legacy_id: null, position: 0, updated_at: '2026-11-01T00:00:00+00:00', ...props,
});
const opts = { newId: () => 'fc-new', position: 9 };

test('月の形: YYYY-MM だけ。DB には月の1日で入れる', () => {
  assert.equal(isValidMonth('2026-12'), true);
  assert.equal(isValidMonth('2026-13'), false);
  assert.equal(isValidMonth('2026-1'), false);
  assert.equal(isValidMonth('2026-12-01'), false);
  assert.equal(toDbMonth('2026-12'), '2026-12-01');
  assert.equal(toDbMonth(null), null);
  assert.equal(toDbMonth(undefined), null);
});

// ---------------- add_fixed_cost ----------------

test('追加: カード払い（名前で選ぶ）・口座・現金・収入', () => {
  assert.deepStrictEqual(ok(buildNewFixedCost({ name: ' Claude ', kind: 'expense', amount: 3306, day: 18, payment: 'card', card: '楽天' }, CARDS, 5)), {
    name: 'Claude', amount: 3306, day: 18, kind: 'expense', payment_method: 'card', card_id: 'c-rakuten', start_month: null, end_month: null, position: 5,
  });
  assert.equal(ok(buildNewFixedCost({ name: 'Netflix', kind: 'expense', amount: 1490, day: 1, card: '三井住友カード' }, CARDS, 0)).card_id, 'c-smbc', 'カードの名前だけでもカード払い');
  const rent = ok(buildNewFixedCost({ name: '家賃', kind: 'expense', amount: 50000, day: 27, payment: 'bank', from_month: '2026-04', until_month: '2028-03' }, CARDS, 0));
  assert.deepStrictEqual([rent.payment_method, rent.card_id, rent.start_month, rent.end_month], ['bank', null, '2026-04-01', '2028-03-01']);
  const gift = ok(buildNewFixedCost({ name: '仕送り', kind: 'income', amount: 30000, day: 25 }, CARDS, 0));
  assert.deepStrictEqual([gift.kind, gift.payment_method, gift.card_id], ['income', null, null], '収入は口座に入るものとして、払い方なし（アプリと同じ）');
  assert.equal(ok(buildNewFixedCost({ name: '仕送り', kind: 'income', amount: 30000, day: 25, payment: 'bank' }, CARDS, 0)).payment_method, null);
});

test('追加の誤り: 何がだめで、どう直せばよいかを返す', () => {
  const base = { name: 'Claude', kind: 'expense', amount: 3306, day: 18 };
  bad(buildNewFixedCost(base, CARDS, 0), /払い方（payment）を指定してください/);
  bad(buildNewFixedCost({ ...base, payment: 'card' }, CARDS, 0), /どのカードか.*楽天カード/);
  bad(buildNewFixedCost({ ...base, card: 'イオンカード' }, CARDS, 0), /カード「イオンカード」が見つかりません。登録されているカード: 「楽天カード」、「三井住友カード」/);
  bad(buildNewFixedCost({ ...base, card: 'カード' }, CARDS, 0), /複数あります/);
  bad(buildNewFixedCost({ ...base, payment: 'bank', card: '楽天カード' }, CARDS, 0), /同時には指定できません/);
  bad(buildNewFixedCost({ ...base, kind: 'income', card: '楽天カード' }, CARDS, 0), /収入（入金）は、口座に入るもの/);
  bad(buildNewFixedCost({ ...base, payment: 'bank', from_month: '2026-12', until_month: '2026-11' }, CARDS, 0), /until_month（2026年11月）が from_month（2026年12月）より前/);
  bad(buildNewFixedCost({ ...base, payment: 'bank', from_month: '2026/12' }, CARDS, 0), /from_month が正しくありません.*YYYY-MM/);
  bad(buildNewFixedCost({ ...base, payment: 'bank', day: 32 }, CARDS, 0), /1〜31/);
  bad(buildNewFixedCost({ ...base, payment: 'bank', name: '  ' }, CARDS, 0), /名前が空/);
});

test('追加の前の重なり: 同じ名前（全角半角・大文字小文字は無視）で、期間が重なるものを見つける', () => {
  const rows = [fc({ name: 'ｃｌａｕｄｅ', end_month: '2026-11-01' }), fc({ id: 'fc2', name: '家賃' })];
  assert.equal(findOverlappingFixedCost(rows, 'Claude', '2026-12', null), null, '11月で終わったものとは重ならない');
  assert.equal(findOverlappingFixedCost(rows, 'Claude', '2026-11', null)?.id, 'fc1');
  assert.equal(findOverlappingFixedCost(rows, 'Claude', null, null)?.id, 'fc1', '「ずっと」は重なる');
  assert.equal(findOverlappingFixedCost(rows, 'Netflix', null, null), null);
});

// ---------------- update_fixed_cost ----------------

test('変える: 変えた列だけを返す。月は null で制限を消す', () => {
  const cur = fc({ start_month: '2026-01-01', end_month: '2027-12-01' });
  const r = ok(buildFixedCostUpdate(cur, { amount: 3500, from_month: null, until_month: '2027-03' }, CARDS));
  assert.deepStrictEqual(r.changes, { amount: 3500, start_month: null, end_month: '2027-03-01' });
  assert.equal(r.merged.amount, 3500);
  assert.deepStrictEqual(ok(buildFixedCostUpdate(cur, { amount: 3306 }, CARDS)).changes, {}, '同じ値なら変更なし');
  assert.deepStrictEqual(ok(buildFixedCostUpdate(cur, { card: '三井住友' }, CARDS)).changes, { card_id: 'c-smbc' });
  assert.deepStrictEqual(ok(buildFixedCostUpdate(cur, { payment: 'bank' }, CARDS)).changes, { payment_method: 'bank', card_id: null });
  bad(buildFixedCostUpdate(fc({ payment_method: 'bank', card_id: null }), { payment: 'card' }, CARDS), /どのカードか/);
});

test('変える: 種類を変えると、払い方を引き継がない（支出→収入は払い方を消す。収入→支出は払い方がいる）', () => {
  assert.deepStrictEqual(ok(buildFixedCostUpdate(fc(), { kind: 'income' }, CARDS)).changes, { kind: 'income', payment_method: null, card_id: null });
  const income = fc({ kind: 'income', payment_method: null, card_id: null });
  bad(buildFixedCostUpdate(income, { kind: 'expense' }, CARDS), /払い方（payment）を指定して/);
  assert.deepStrictEqual(ok(buildFixedCostUpdate(income, { kind: 'expense', payment: 'bank' }, CARDS)).changes, { kind: 'expense', payment_method: 'bank' });
  bad(buildFixedCostUpdate(fc({ start_month: '2026-06-01' }), { until_month: '2026-05' }, CARDS), /より前/);
});

// ---------------- switch_fixed_cost ----------------

test('ある月から変える: 元を前の月で終わらせ、その月から新しい内容を作る（2つの変更。いつまでは引き継ぐ）', () => {
  const cur = fc({ end_month: '2027-06-01' });
  const r = ok(buildFixedCostSwitch(cur, '2026-12', { name: 'Claude Max', amount: 16500, day: 6 }, CARDS, opts));
  assert.deepStrictEqual(r.changes, [
    { table: 'fixed_costs', action: 'update', id: 'fc1', row: { end_month: '2026-11-01' } },
    { table: 'fixed_costs', action: 'insert', id: 'fc-new', row: {
      name: 'Claude Max', amount: 16500, day: 6, kind: 'expense', payment_method: 'card', card_id: 'c-rakuten',
      start_month: '2026-12-01', end_month: '2027-06-01', position: 9,
    } },
  ]);
  assert.equal(r.ended.id, 'fc1');
  assert.equal(r.ended.end_month, '2026-11-01');
  assert.equal(r.created.id, 'fc-new');
  assert.doesNotThrow(() => checkDirectChanges(r.changes), 'アプリと同じ保存の入り口を通る形');
});

test('ある月から変える: 払い方も変えられる。誤りは直し方を返す', () => {
  const r = ok(buildFixedCostSwitch(fc(), '2027-01', { payment: 'bank' }, CARDS, opts));
  assert.deepStrictEqual([r.created.payment_method, r.created.card_id, r.created.amount], ['bank', null, 3306]);
  bad(buildFixedCostSwitch(fc({ start_month: '2026-12-01' }), '2026-12', { amount: 1 }, CARDS, opts), /同じか前です。.*update_fixed_cost を使ってください/);
  bad(buildFixedCostSwitch(fc({ start_month: '2026-12-01' }), '2026-10', { amount: 1 }, CARDS, opts), /update_fixed_cost/);
  bad(buildFixedCostSwitch(fc({ end_month: '2026-10-01' }), '2026-12', { amount: 1 }, CARDS, opts), /2026-10 で終わっている/);
  bad(buildFixedCostSwitch(fc(), '2026/12', {}, CARDS, opts), /YYYY-MM/);
  bad(buildFixedCostSwitch(fc(), '2026-12', { card: 'イオンカード' }, CARDS, opts), /見つかりません/);
});

// ---------------- list_fixed_costs ----------------

test('一覧: id を足し、今までの項目はそのまま。終わったものを見分ける', () => {
  assert.deepStrictEqual(formatFixedCost(fc({ start_month: '2026-01-01' }), CARDS), {
    id: 'fc1', name: 'Claude', kind: '支出', amount: 3306, day: 18, payment: 'カード', card: '楽天カード', from_month: '2026-01', until_month: null,
  });
  assert.equal(isEnded(fc({ end_month: '2026-11-01' }), '2026-12-06'), true);
  assert.equal(isEnded(fc({ end_month: '2026-12-01' }), '2026-12-06'), false, '今月まで数えるものは、まだ終わっていない');
  assert.equal(isEnded(fc(), '2026-12-06'), false);
  assert.equal(describeFixedCost(formatFixedCost(fc({ until_month: null }), CARDS)), '「Claude」毎月18日 支出 ¥3,306・楽天カード（ずっと）');
});

// ---------------- 受け入れの確かめ（依頼のシナリオ） ----------------
// 今日は 2026-12-06。Claude を Pro から Max 5x に変えた。毎月6日に 16,500 円になる。楽天カードは月末締め・翌月27日引き落とし

test('受け入れ: switch_fixed_cost(Claude, 2026-12, Claude Max・16,500円・6日) のあと、楽天カードの引き落としの見込みが正しく変わる', () => {
  const TODAY = '2026-12-06';
  const before = {
    settings: [{ id: 's1', acct_base: 100000, base_date: '2026-11-01', shift_pay_day: 10 }],
    cards: [{ id: 'c-rakuten', name: '楽天カード', close_day: 31, bill_day: 27, position: 0, deleted_at: null }],
    fixed_costs: [fc()], ledger_entries: [], plans: [], shifts: [], jobs: [], withdrawals: [], salary_actuals: [], card_bill_actuals: [],
  };
  // 1. list_fixed_costs で「Claude」の id を取る
  const listed = before.fixed_costs.filter(r => !isEnded(r, TODAY)).map(r => formatFixedCost(r, before.cards));
  const claude = listed.find(r => r.name === 'Claude');
  assert.deepStrictEqual([claude.amount, claude.day, claude.card], [3306, 18, '楽天カード']);
  // 2. switch_fixed_cost（変更を、アプリと同じ形で行に重ねる）
  const current = before.fixed_costs.find(r => r.id === claude.id);
  const r = ok(buildFixedCostSwitch(current, '2026-12', { name: 'Claude Max', amount: 16500, day: 6 }, CARDS, opts));
  const after = applyChanges(before, checkDirectChanges(r.changes), '2026-12-06T03:00:00+00:00');
  // 3. 元の「Claude」は 2026-11 まで。「Claude Max」は 2026-12 から、16,500 円・6日・楽天カード
  const view = after.fixed_costs.map(x => formatFixedCost(x, after.cards));
  assert.deepStrictEqual(view.find(x => x.name === 'Claude'), { ...claude, until_month: '2026-11' });
  assert.deepStrictEqual(view.find(x => x.name === 'Claude Max'), {
    id: 'fc-new', name: 'Claude Max', kind: '支出', amount: 16500, day: 6, payment: 'カード', card: '楽天カード', from_month: '2026-12', until_month: null,
  });
  // list_card_bills: 2026-12-27 の分（11月の利用）は 3,306 円のまま。2027-01-27 の分（12月の利用）は 13,194 円増える
  const [b0] = cardBills(before, TODAY), [b1] = cardBills(after, TODAY);
  assert.deepStrictEqual([b0.next_bill.bill_date, b0.next_bill.amount, b1.next_bill.amount], ['2026-12-27', 3306, 3306]);
  assert.deepStrictEqual([b0.following_bill.bill_date, b0.following_bill.amount, b1.following_bill.amount], ['2027-01-27', 3306, 16500]);
  assert.equal(b1.following_bill.amount - b0.following_bill.amount, 16500 - 3306);
  // 2027-02-27 以降の分にも 16,500 円（元の 3,306 円は入らない）
  for (const [y, m] of [[2027, 1], [2027, 2], [2027, 5]]) {
    assert.equal(Money.cardCycle(after, after.cards[0], y, m).amount, 16500, `${y}年${m + 1}月の引き落とし`);
  }
  // list_money_schedule にも、同じ引き落とし額が出る
  const sched = moneySchedule(after, TODAY, TODAY, '2027-02-28').money_moves.filter(i => i.kind === 'カードの引き落とし');
  assert.deepStrictEqual(sched.map(i => [i.date, i.amount]), [['2026-12-27', -3306], ['2027-01-27', -16500], ['2027-02-27', -16500]]);
});
