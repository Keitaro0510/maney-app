// MCP の読むツール（家計簿・お金の予定・カード・給料・ジム・1日の予定）の、DB に触れない部分（supabase/functions/mcp/money-view.ts）。Issue #238・D46。
// 数え方はアプリの src/money.ts と同じになることも確かめる。実行: node --test "tests/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Money from '../src/money.ts';
import {
  moneySummary, moneySchedule, cardBills, salaries, formatLedger, formatFixedCost, gymView, daySchedule, addDays, weekday,
} from '../supabase/functions/mcp/money-view.ts';

const TODAY = '2026-12-04';
const ROWS = {
  settings: [{ acct_base: 200000, base_date: '2026-12-01', budget: 40000, shift_pay_day: 25, shift_close_day: 31 }],
  cards: [
    { id: 'c1', name: '楽天カード', close_day: 31, bill_day: 27, position: 0 },
    { id: 'c9', name: '昔のカード', close_day: 15, bill_day: 10, position: 1, deleted_at: '2026-01-01T00:00:00Z' },
  ],
  jobs: [{ id: 'j1', name: 'カフェ', wage: 1200, night_start: '22:00', night_rate: 25, transport: 200, pay_day: 25, close_day: 31, position: 0 }],
  categories: [{ id: 'k1', name: '食費' }],
  ledger_entries: [
    { id: 'l1', date: '2026-12-02', kind: 'expense', amount: 800, name: 'コンビニ', payment_method: 'card', card_id: 'c1', category_id: 'k1', memo: '' },
    { id: 'l2', date: '2026-12-03', kind: 'expense', amount: 1500, name: 'ランチ', payment_method: 'cash', category_id: 'k1', memo: 'メモ' },
    { id: 'l3', date: '2026-12-03', kind: 'income', amount: 3000, name: 'お小遣い', payment_method: 'bank' },
    { id: 'l4', date: '2026-11-20', kind: 'expense', amount: 5000, name: '先月', payment_method: 'card', card_id: 'c1' },
  ],
  shifts: [
    { date: '2026-11-10', job_id: 'j1', start_time: '17:00:00', end_time: '21:00:00', rest_minutes: 0 },
    { date: '2026-12-05', job_id: 'j1', start_time: '10:00:00', end_time: '15:00:00', rest_minutes: 60 },
  ],
  plans: [
    { id: 'p1', title: '飲み会', start_date: '2026-12-05', end_date: '2026-12-05', start_time: '19:00:00', end_time: null, budget: 4000, done: false, card_id: null },
    { id: 'p2', title: '旅行', start_date: '2026-12-06', end_date: '2026-12-07', start_time: null, end_time: null, budget: 0, done: false },
  ],
  fixed_costs: [{ id: 'f1', name: '家賃', amount: 50000, day: 27, kind: 'expense', payment_method: 'bank', start_month: null, end_month: null, position: 0 }],
  withdrawals: [],
  salary_actuals: [{ job_id: 'j1', pay_month: '2026-11-01', actual_amount: 4900 }],
  card_bill_actuals: [{ card_id: 'c1', bill_month: '2026-11-01', actual_amount: 12345 }],
};

test('moneySummary: 残高・使えるお金・次の給料日は、アプリ（src/money.ts）と同じ。今月の支出と収入・予算の残り', () => {
  const s = moneySummary(ROWS, TODAY);
  assert.equal(s.balance_estimate, Money.balanceAt(ROWS, TODAY));
  assert.equal(s.balance_estimate, 203000); // 基準 200,000 + 口座への入金 3,000（現金・カードの支出は口座から引かない）
  assert.equal(s.spendable.amount, Money.spendable(ROWS, TODAY).amount);
  assert.deepEqual(s.next_payday, { date: '2026-12-25', days: 21 });
  assert.deepEqual(s.this_month, { month: '2026-12', expense: 2300, income: 3000, budget: 40000, budget_left: 37700 });
  assert.equal(s.next_card_bills.length, 1, '消したカードは出さない');
  assert.equal(s.next_card_bills[0].card, '楽天カード');
  assert.equal(s.next_card_bills[0].date, '2026-12-27');
  assert.equal(s.next_card_bills[0].amount, 5000); // 11月の利用分（11/1〜11/30）
  assert.equal(s.next_card_bills[0].confirmed_by_user, false);
});

test('moneySchedule: 給料・引き落とし・毎月のお金・予定の予算と、その日の終わりの残高。締め日も出す', () => {
  const s = moneySchedule(ROWS, TODAY, '2026-12-05', '2026-12-31');
  const kinds = s.money_moves.map(e => `${e.date} ${e.kind} ${e.name} ${e.amount}`);
  assert.ok(kinds.includes('2026-12-05 予定の予算（現金・口座） 飲み会 -4000'));
  assert.ok(kinds.some(k => k.startsWith('2026-12-25 給料 カフェ')));
  assert.ok(kinds.includes('2026-12-27 毎月のお金（口座払い） 家賃 -50000'));
  assert.ok(kinds.includes('2026-12-27 カードの引き落とし 楽天カード -5000'));
  const last27 = s.money_moves.filter(e => e.date === '2026-12-27').at(-1);
  const series = new Map(Money.balanceSeries(ROWS, TODAY).map(p => [p.date, p.balance]));
  assert.equal(last27.balance_end_of_day, series.get('2026-12-27'));
  assert.ok(s.money_moves.filter(e => e.date === '2026-12-27').slice(0, -1).every(e => e.balance_end_of_day === null), '残高はその日の最後の動きだけ');
  assert.deepEqual(s.close_days.map(c => `${c.date} ${c.kind} ${c.name}`), ['2026-12-31 カードの締め日 楽天カード', '2026-12-31 バイトの締め日 カフェ']);
});

test('cardBills: 確定と集計中の引き落とし。ユーザーが入れた実額と、記録から数えた額を見分ける。過去の実額', () => {
  const [c] = cardBills(ROWS, TODAY);
  assert.equal(c.card, '楽天カード');
  assert.equal(c.close_day, '月末');
  assert.deepEqual(c.next_bill, { bill_date: '2026-12-27', period: '2026-11-01〜2026-11-30', amount: 5000, confirmed_by_user: false, counted_from_records: 5000 });
  assert.equal(c.following_bill.bill_date, '2027-01-27');
  assert.equal(c.following_bill.amount, 800); // 12月のカード払い（コンビニ）
  assert.deepEqual(c.past_actuals, [{ month: '2026-11', amount: 12345 }]);
});

test('salaries: 実額を入れた月は実額、ほかはシフトからの見込み（前の月の分）', () => {
  const [j] = salaries(ROWS, TODAY, 1, 1);
  assert.equal(j.job, 'カフェ');
  assert.deepEqual(j.months.map(m => [m.pay_date, m.actual]), [['2026-11-25', true], ['2026-12-25', false], ['2027-01-25', false]]);
  assert.equal(j.months[0].amount, 4900);
  assert.equal(j.months[1].amount, Money.salary(ROWS, ROWS.jobs[0], 2026, 11).amount); // 11月のシフト 4時間 × 1,200 ＋ 交通費 400
  assert.equal(j.months[1].amount, 5200);
});

test('salaries: 交通費の出ない日（commute が false）の分は、見込みに交通費を入れない。アプリと同じ（D51）', () => {
  const rows = { ...ROWS, shifts: ROWS.shifts.map(s => (s.date === '2026-11-10' ? { ...s, commute: false } : s)) };
  const [j] = salaries(rows, TODAY, 1, 1);
  assert.equal(j.months[1].amount, Money.salary(rows, rows.jobs[0], 2026, 11).amount);
  assert.equal(j.months[1].amount, 4800); // 4時間 × 1,200。交通費 400 は入れない
});

test('formatLedger・formatFixedCost: カテゴリ・カードは名前、払い方は言葉で', () => {
  assert.deepEqual(formatLedger(ROWS.ledger_entries[0], ROWS.categories, ROWS.cards),
    { date: '2026-12-02', weekday: '水', kind: '支出', amount: 800, name: 'コンビニ', category: '食費', payment: 'カード', card: '楽天カード', memo: '' });
  assert.equal(formatLedger(ROWS.ledger_entries[2], ROWS.categories, ROWS.cards).kind, '収入');
  assert.deepEqual(formatFixedCost(ROWS.fixed_costs[0], ROWS.cards),
    { id: 'f1', name: '家賃', kind: '支出', amount: 50000, day: 27, payment: '口座', card: null, from_month: null, until_month: null }); // id は D48 で足した（変えるツールで使う）
});

test('gymView: 種目ごとのセット・行った日数・週ごとの回数', () => {
  const v = gymView(
    [
      { id: 'w1', date: '2026-12-01', performed_at: '2026-12-01T10:00:00Z', duration_sec: 3600, note: '' },
      { id: 'w2', date: '2026-12-03', performed_at: '2026-12-03T10:00:00Z', duration_sec: null, note: '脚' },
      { id: 'w3', date: '2026-12-08', performed_at: '2026-12-08T10:00:00Z', duration_sec: 1800, note: '' },
    ],
    [
      { workout_id: 'w1', exercise_id: 'e1', kg: '60', reps: 8, rpe: '8', position: 0 },
      { workout_id: 'w1', exercise_id: 'e1', kg: '62.5', reps: 6, rpe: null, position: 1 },
      { workout_id: 'w2', exercise_id: 'e2', kg: '80', reps: 5, rpe: null, position: 0 },
    ],
    [{ id: 'e1', name: 'ベンチプレス' }, { id: 'e2', name: 'スクワット' }],
  );
  assert.equal(v.days_went, 3);
  assert.equal(v.total_sets, 3);
  assert.deepEqual(v.workouts[0].exercises, [{ exercise: 'ベンチプレス', sets: [{ kg: 60, reps: 8, rpe: 8 }, { kg: 62.5, reps: 6, rpe: null }] }]);
  assert.equal(v.workouts[0].minutes, 60);
  assert.equal(v.workouts[1].minutes, null);
  assert.deepEqual(v.weeks, [{ week_from: '2026-11-30', days_went: 2 }, { week_from: '2026-12-07', days_went: 1 }]);
});

test('daySchedule: 時刻のある予定とシフトが埋まり、空きはその間。終わりのない予定は1時間とみなす。終日は別に', () => {
  const [d5, d6] = daySchedule(ROWS.plans, ROWS.shifts, ROWS.jobs, '2026-12-05', '2026-12-06');
  assert.deepEqual(d5.busy, [
    { from: '10:00', to: '15:00', what: 'バイト（カフェ）', end_known: true },
    { from: '19:00', to: '20:00', what: '予定「飲み会」', end_known: false },
  ]);
  assert.deepEqual(d5.free, [{ from: '07:00', to: '10:00' }, { from: '15:00', to: '19:00' }, { from: '20:00', to: '23:00' }]);
  assert.deepEqual(d6.all_day, [{ title: '旅行' }]);
  assert.deepEqual(d6.free, [{ from: '07:00', to: '23:00' }]);
  const [narrow] = daySchedule(ROWS.plans, ROWS.shifts, ROWS.jobs, '2026-12-05', '2026-12-05', { dayStart: '09:00', dayEnd: '18:00' });
  assert.deepEqual(narrow.free, [{ from: '09:00', to: '10:00' }, { from: '15:00', to: '18:00' }]);
});

test('addDays・weekday: 月をまたぐ', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(weekday('2026-12-04'), '金');
});

// 会社の予定の写し（D55）。JARVIS が読む形なので、写しがないときは1文字も変えない
const COPIES = [
  { date: '2026-12-22', start_time: '13:00:00', end_time: '14:00:00', title: null, calendar: '仕事B', job_id: null },
  { date: '2026-12-22', start_time: '10:00:00', end_time: '11:00:00', title: '定例', calendar: '仕事A', job_id: 'j1' },
  { date: '2026-12-22', start_time: null, end_time: null, title: '出張', calendar: '仕事A', job_id: 'j1' },
  { date: '2026-12-23', start_time: '23:00:00', end_time: '24:00:00', title: '夜間', calendar: '仕事A', job_id: 'j1' },
];
test('daySchedule: 写しが空なら、写しを渡さないときと同じ', () => {
  const args = [ROWS.plans, ROWS.shifts, ROWS.jobs, '2026-12-05', '2026-12-07'];
  assert.equal(JSON.stringify(daySchedule(...args, { copies: [] })), JSON.stringify(daySchedule(...args)));
});
test('daySchedule: 写しは what の「」の中にカレンダーの名前が付き、列は増えない', () => {
  const [d] = daySchedule([], [], [], '2026-12-22', '2026-12-22', { copies: COPIES });
  assert.deepEqual(d.busy, [
    { from: '10:00', to: '11:00', what: '予定「定例（仕事A）」', end_known: true },
    { from: '13:00', to: '14:00', what: '予定「予定あり（仕事B）」', end_known: true },
  ]);
  assert.deepEqual(d.all_day, [{ title: '出張（仕事A）' }]);
  assert.deepEqual(d.free, [{ from: '07:00', to: '10:00' }, { from: '11:00', to: '13:00' }, { from: '14:00', to: '23:00' }]);
  assert.deepEqual(Object.keys(d), ['date', 'weekday', 'all_day', 'busy', 'free']);
});
test('daySchedule: 24時に終わる写しは 24:00 と返る。ほかの日の写しは混ざらない', () => {
  const [d] = daySchedule([], [], [], '2026-12-23', '2026-12-23', { copies: COPIES });
  assert.deepEqual(d.busy, [{ from: '23:00', to: '24:00', what: '予定「夜間（仕事A）」', end_known: true }]);
});
