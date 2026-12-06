// 週1回のふりかえり（src/weekly-review.ts。D49 の 3）。実行: node --test "tests/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weeklyReview, reviewWeekStart, reviewInputFromRows, gymFromRows } from '../src/weekly-review.ts'; // Node が型を消して読む（D17）

const exp = (date, amount, name, category = name) => ({ date, kind: 'expense', amount, name, category });
const plan = (title, start_date, end_date = start_date, budget = 0, done = false) => ({ title, start_date, end_date, budget, done });

const input = () => ({
  ledger: [
    exp('2026-11-18', 20000, '食費'), // 3週前（バイトの日）
    { date: '2026-11-10', kind: 'income', amount: 5000, name: '給与', category: '給与' }, // 2週前は支出0の週として数える
    exp('2026-11-24', 10000, '食費'), // 前の週（バイトのない平日）
    // 11/2〜11/8 は記録がないので、比べる週に数えない
    exp('2026-12-01', 1000, '食費'),
    exp('2026-12-05', 3000, '交通費', '食費'), // 名前とカテゴリが合っていない
    exp('2026-12-06', 8000, 'ピザ', 'その他'),
    exp('2026-12-06', 2000, '食費'),
  ],
  categoryNames: { expense: ['食費', '交通費', 'その他'], income: ['給与'] },
  shifts: [{ date: '2026-11-18', hours: 8 }, { date: '2026-12-01', hours: 8 }, { date: '2026-12-02', hours: 8 }],
  plans: [plan('さえ', '2026-12-05', '2026-12-06'), plan('研究室', '2026-12-08'), plan('済んだ', '2026-12-09', '2026-12-09', 0, true),
    plan('三茶', '2026-12-12', '2026-12-12', 10000), plan('さえ', '2026-12-13'), plan('先の予定', '2026-12-20')],
  gym: [
    { date: '2026-11-28', sets: [{ exercise: 'ベンチプレス', kg: 90, reps: 1 }, { exercise: 'ベンチプレス', kg: 80, reps: 6 }] },
    { date: '2026-12-05', sets: [{ exercise: 'ベンチプレス', kg: 95, reps: 1 }, { exercise: 'ベンチプレス', kg: 80, reps: 5 }, { exercise: 'ダンベルカール', kg: 12, reps: 10 }] },
  ],
  money: {
    paydays: ['2026-12-10'],
    cardBills: [{ date: '2026-12-27', items: [{ name: '楽天カード', amount: 131259 }, { name: 'paypayカード', amount: 67148 }] }],
    spendable: { amount: 13788, minDate: '2026-12-27', days: 90 },
  },
});

test('ふりかえりの週: 日曜の21時を過ぎたら、その日曜で終わる週。それまでは、ひとつ前の週', () => {
  assert.equal(reviewWeekStart(new Date(2026, 11, 6, 20, 59)), '2026-11-23');
  assert.equal(reviewWeekStart(new Date(2026, 11, 6, 21, 0)), '2026-11-30');
  assert.equal(reviewWeekStart(new Date(2026, 11, 7, 10, 0)), '2026-11-30');
  assert.equal(reviewWeekStart(new Date(2026, 11, 13, 21, 30)), '2026-12-07');
});

test('例のとおりの中身: 支出・気づいたこと・ジム・次の週', () => {
  const r = weeklyReview(input(), '2026-11-30');
  assert.equal(r.range, '11/30（月）〜12/6（日）');
  assert.deepEqual(r.sections.map(s => [s.key, s.title, s.lines]), [
    ['spend', '支出', [
      '支出は ¥14,000（ここ3週の平均 ¥10,000 より +40%）',
      'いちばん使った日は 12/6（日）の ¥10,000（予定「さえ」）',
      'いちばん大きい記録は 12/6（日）の「ピザ」¥8,000',
      'バイトは2日（実働16時間）で、その日の支出は1日 ¥500',
    ]],
    ['notice', '気づいたこと', [
      'この5週間、バイトの日は1日 ¥7,000、バイトのない平日は1日 ¥455 でした',
      '名前とカテゴリが合っていない記録が1件あります（12/5「交通費」が食費に）',
    ]],
    ['gym', 'ジム', ['今週は1回（12/5）', 'ベンチプレス 95kg×1 は、今までの記録でいちばん重い（前は 90kg）']],
    ['next', '次の週（12/7〜12/13）', [
      '12/8（火）研究室、12/10（木）給料日、12/12（土）三茶（予算 ¥10,000）、12/13（日）さえ',
      '12/27（日）にカードの引き落としが合わせて ¥198,407（楽天カード ¥131,259・paypayカード ¥67,148）',
      'この先90日で残高がいちばん少ないのは 12/27（日）。それまでに使えるお金は ¥13,788',
    ]],
  ]);
});

test('記録の少ない週: 支出なし・比べる週なし・ジムが読めない・お金の予定なし', () => {
  const r = weeklyReview({
    ledger: [], categoryNames: { expense: [], income: [] }, shifts: [], plans: [], gym: null,
    money: { paydays: [], cardBills: [], spendable: { amount: -5000, minDate: '2026-12-27', days: 90 } },
  }, '2026-11-30');
  assert.deepEqual(r.sections.map(s => [s.key, s.lines]), [
    ['spend', ['支出はありませんでした']],
    ['next', ['この先90日で残高がいちばん少ないのは 12/27（日）。¥5,000 足りなくなりそう']],
  ]);
});

test('前の週がないときは比べない。今週ジムに行かなければ、そう書く', () => {
  const data = input();
  data.ledger = data.ledger.filter(l => l.date >= '2026-11-30');
  data.gym = [data.gym[0]];
  const r = weeklyReview(data, '2026-11-30');
  assert.equal(r.sections[0].lines[0], '支出は ¥14,000');
  assert.ok(!r.sections.find(s => s.key === 'notice').lines.some(l => l.startsWith('この5週間')), '前の週の記録がなければ、5週間の比べは出さない');
  assert.deepEqual(r.sections.find(s => s.key === 'gym').lines, ['今週は行きませんでした']);
});

test('DB の行から: ジムはトレーニングごとに種目の名前でまとめる。kg は数にする', () => {
  assert.deepEqual(gymFromRows({
    workouts: [{ id: 'w1', date: '2026-12-05' }, { id: 'w2', date: '2026-12-06' }],
    sets: [{ workout_id: 'w1', exercise_id: 'e1', kg: '95.00', reps: 1 }, { workout_id: 'w1', exercise_id: 'x', kg: 10, reps: 5 }],
    exercises: [{ id: 'e1', name: 'ベンチプレス' }],
  }), [
    { date: '2026-12-05', sets: [{ exercise: 'ベンチプレス', kg: 95, reps: 1 }, { exercise: '', kg: 10, reps: 5 }] },
    { date: '2026-12-06', sets: [] },
  ]);
});

test('DB の行から: 家計簿にカテゴリの名前を添え、シフトは実働時間、お金の見込みはアプリの計算（src/money.ts）', () => {
  const rows = {
    settings: [{ id: 's', acct_base: 100000, base_date: '2026-12-01', budget: 0, other_income: 0, shift_close_day: 31, shift_pay_day: 10, fuyou_limit: '1300000' }],
    categories: [{ id: 'c1', kind: 'expense', name: '食費', position: 0, deleted_at: null }],
    ledger_entries: [{ id: 'l1', date: '2026-12-01', kind: 'expense', amount: 1200, name: 'ランチ', memo: '', category_id: 'c1', payment_method: 'cash', card_id: null, position: 0 }],
    shifts: [{ id: 'h1', date: '2026-12-02', job_id: 'j', start_time: '10:00', end_time: '19:00', wage: 1200, rest_minutes: 60, position: 0 }],
    plans: [{ id: 'p1', title: '三茶', start_date: '2026-12-12', end_date: '2026-12-12', start_time: null, end_time: null, budget: 10000, done: false, memo: '', color: '', card_id: null, legacy_id: null, position: 0 }],
    cards: [], jobs: [], fixed_costs: [], withdrawals: [], salary_actuals: [], card_bill_actuals: [],
  };
  const input = reviewInputFromRows(rows, '2026-12-07', null);
  assert.deepEqual(input.ledger, [{ date: '2026-12-01', kind: 'expense', amount: 1200, name: 'ランチ', category: '食費' }]);
  assert.deepEqual(input.categoryNames.expense, ['食費']);
  assert.deepEqual(input.shifts, [{ date: '2026-12-02', hours: 8 }]);
  assert.deepEqual(input.plans, [{ title: '三茶', start_date: '2026-12-12', end_date: '2026-12-12', budget: 10000, done: false }]);
  assert.equal(input.gym, null);
  assert.deepEqual(input.money.cardBills, []);
  assert.equal(input.money.spendable.days, 90);
  assert.equal(input.money.spendable.amount, 90000, '口座 ¥100,000 から、現金でない予定の予算 ¥10,000 を引いた見込み');
});
