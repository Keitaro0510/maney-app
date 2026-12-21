// MCP の読むツール（家計簿・お金の予定・カード・給料・ジム・1日の予定。Issue #238・D46）の、DB や MCP に触れない部分。
// 数え方は、アプリと同じ src/money.ts を使う（使えるお金・引き落とし額・給料の見込みが、アプリの画面と同じになる）。
// npm:・jsr: の import を持たない（Node のテストが、そのまま読めるように）。tests/mcp-money-view.test.mjs。
// 日付は 'YYYY-MM-DD'（日本時間の今日を、呼ぶ側が渡す）。月（m）は 0 が1月（src/money.ts と同じ）。
import * as Money from '../../../src/money.ts';
import * as Clock from '../../../src/clock.ts';
import type { Rows } from '../../../src/money.ts';
import { dayBlocks, titleOf, whatOf, type CopyEvent } from '../../../src/overlap.ts';

export type Row = Record<string, unknown>;
export type { Rows };

const DAYS = ['日', '月', '火', '水', '木', '金', '土'];
const parse = (key: string): Date => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };
const keyOf = (d: Date): string => Clock.dayKey(d);
export const addDays = (key: string, n: number): string => { const d = parse(key); d.setDate(d.getDate() + n); return keyOf(d); };
export const weekday = (key: string): string => DAYS[parse(key).getDay()];
const ymLabel = (y: number, m: number): string => `${y}-${String(m + 1).padStart(2, '0')}`;
const addMonth = (y: number, m: number, n: number): { y: number; m: number } => { const d = new Date(y, m + n, 1); return { y: d.getFullYear(), m: d.getMonth() }; };
const dateOf = (y: number, m: number, day: number): string => keyOf(new Date(y, m, Clock.monthDay(y, m, day)));
const hm = (t: unknown): string | null => (typeof t === 'string' && t ? t.slice(0, 5) : null);
const toMin = (t: string): number => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const fromMin = (n: number): string => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
const nameOf = (list: Row[] | undefined, id: unknown): string | null => (id ? String((list || []).find(r => r.id === id)?.name ?? '') || null : null);

/** お金の動きの種類（src/money.ts の kind）を、読める言葉に */
export const KIND_LABEL: Record<string, string> = {
  salary: '給料', card_bill: 'カードの引き落とし', fixed_income: '毎月のお金（入金）', fixed_cost: '毎月のお金（口座払い）',
  withdrawal: 'ATM の引き出し', ledger_income: '家計簿の入金（口座）', ledger_expense: '家計簿の支出（口座払い）', plan: '予定の予算（現金・口座）',
};
const PAY_LABEL: Record<string, string> = { cash: '現金', bank: '口座', card: 'カード' };

// ---------------- 全体の様子 ----------------

/** 口座の残高（推定）・使えるお金・次の給料日・今月の支出と収入・予算・次の引き落とし */
export function moneySummary(rows: Rows & { settings?: Row[] }, today: string): Row {
  const t = parse(today), y = t.getFullYear(), m = t.getMonth();
  const month = ymLabel(y, m);
  const settings = (rows.settings || [])[0] as Row | undefined;
  const ledger = (rows.ledger_entries || []).filter(l => l.date.startsWith(month));
  const expense = ledger.filter(l => l.kind === 'expense').reduce((a, l) => a + l.amount, 0);
  const income = ledger.filter(l => l.kind === 'income').reduce((a, l) => a + l.amount, 0);
  const budget = Number(settings?.budget) || 0;
  const sp = Money.spendable(rows, today);
  const pay = Money.nextPayday(rows, today);
  const nextBills = (rows.cards || []).filter(c => !(c as Row).deleted_at).map(c => {
    const { confirmed } = Money.cardCycleMonths(c, today);
    const bill = Money.cardBill(rows, c, confirmed.y, confirmed.m);
    return { card: c.name, date: dateOf(confirmed.y, confirmed.m, c.bill_day), amount: bill.amount, confirmed_by_user: bill.actual };
  });
  return {
    today, balance_estimate: Money.balanceAt(rows, today),
    balance_base: { amount: Number(settings?.acct_base) || 0, date: settings?.base_date ?? null },
    spendable: { amount: sp.amount, lowest_date: sp.minDate, days_ahead: sp.days },
    next_payday: { date: pay.date, days: pay.days },
    this_month: { month, expense, income, budget: budget || null, budget_left: budget ? budget - expense : null },
    next_card_bills: nextBills,
    notes: [
      'balance_estimate は、設定の残高（balance_base）に、その日からのお金の動きを足した推定。実際の口座と違うことがある',
      'spendable（使えるお金）は、この先 days_ahead 日の残高の見込みのいちばん低い額（予定の予算も引く）。マイナスなら足りない',
      'next_card_bills の confirmed_by_user が true なら、ユーザーが実額を入れたもの。false なら、家計簿・毎月のお金・予定から数えた見込み',
    ],
  };
}

// ---------------- お金の予定 ----------------

/** from〜to の、口座に入る・出るお金と、その日の終わりの残高（今日から90日まで）。カードとバイトの締め日も出す */
export function moneySchedule(rows: Rows & { jobs?: (Row & { close_day?: number | null })[] }, today: string, from: string, to: string): Row {
  const series = new Map(Money.balanceSeries(rows, today, Money.SPENDABLE_DAYS).map(p => [p.date, p.balance]));
  const events = Money.accountEvents(rows, from, to, { plans: true });
  const items = events.map((e, i) => {
    const last = i === events.length - 1 || events[i + 1].date !== e.date;
    return {
      date: e.date, weekday: weekday(e.date), kind: KIND_LABEL[e.kind] ?? e.kind, name: e.label, amount: e.amount,
      balance_end_of_day: last && e.date > today ? series.get(e.date) ?? null : null,
    };
  });
  const closes: Row[] = [];
  const f = parse(from), tt = parse(to);
  for (let { y, m } = { y: f.getFullYear(), m: f.getMonth() }; y < tt.getFullYear() || (y === tt.getFullYear() && m <= tt.getMonth()); ({ y, m } = addMonth(y, m, 1))) {
    for (const c of rows.cards || []) {
      if ((c as Row).deleted_at) continue;
      const d = keyOf(new Date(y, m, Money.cardCloseDay(c, y, m)));
      if (d >= from && d <= to) closes.push({ date: d, weekday: weekday(d), kind: 'カードの締め日', name: c.name });
    }
    for (const j of rows.jobs || []) {
      if (j.deleted_at) continue;
      const cl = Number(j.close_day) || Number(((rows as Row).settings as Row[] | undefined)?.[0]?.shift_close_day) || 31;
      const d = keyOf(new Date(y, m, cl >= 28 ? Clock.daysInMonth(y, m) : cl));
      if (d >= from && d <= to) closes.push({ date: d, weekday: weekday(d), kind: 'バイトの締め日', name: j.name });
    }
  }
  closes.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return {
    from, to, money_moves: items, close_days: closes,
    notes: ['amount はプラスが口座に入る、マイナスが口座から出る。現金払い・カード払いの支出は、カードの引き落とし（card_bill）にまとまって出る',
      'balance_end_of_day は、その日の最後の動きのあとの残高の見込み（今日から90日まで）'],
  };
}

// ---------------- カード ----------------

/** カードごとの締め日・引き落とし日・確定と集計中の額・過去の実額 */
export function cardBills(rows: Rows, today: string, historyMonths = 6): Row[] {
  const t = parse(today);
  return (rows.cards || []).filter(c => !(c as Row).deleted_at).map(c => {
    const { confirmed, pending } = Money.cardCycleMonths(c, today);
    const view = (ym: { y: number; m: number }): Row => {
      const cyc = Money.cardCycle(rows, c, ym.y, ym.m), bill = Money.cardBill(rows, c, ym.y, ym.m);
      return { bill_date: dateOf(ym.y, ym.m, c.bill_day), period: `${cyc.cs}〜${cyc.ce}`, amount: bill.amount, confirmed_by_user: bill.actual, counted_from_records: cyc.amount };
    };
    const history = (rows.card_bill_actuals || [])
      .filter(a => a.card_id === c.id && a.bill_month < `${ymLabel(t.getFullYear(), t.getMonth())}-01`)
      .sort((a, b) => b.bill_month.localeCompare(a.bill_month)).slice(0, historyMonths)
      .map(a => ({ month: a.bill_month.slice(0, 7), amount: a.actual_amount }));
    return {
      card: c.name, close_day: c.close_day >= 28 ? '月末' : c.close_day, bill_day: c.bill_day,
      next_bill: view(confirmed), following_bill: view(pending), past_actuals: history,
    };
  });
}

// ---------------- 給料 ----------------

/** バイト先ごとの給料日と額（過去 back か月〜先 ahead か月）。実額を入れた月は実額、ほかはシフトからの見込み */
export function salaries(rows: Rows, today: string, back = 3, ahead = 2): Row[] {
  const t = parse(today);
  return (rows.jobs || []).filter(j => !j.deleted_at).map(j => {
    const pay = Money.payDayOf(rows, j);
    const months: Row[] = [];
    for (let i = -back; i <= ahead; i++) {
      const ym = addMonth(t.getFullYear(), t.getMonth(), i), s = Money.salary(rows, j, ym.y, ym.m);
      months.push({ pay_date: dateOf(ym.y, ym.m, pay), amount: s.amount, actual: s.actual });
    }
    return { job: j.name, pay_day: pay, months };
  });
}

// ---------------- 家計簿・毎月のお金 ----------------

export function formatLedger(l: Row, categories: Row[], cards: Row[]): Row {
  return {
    date: l.date, weekday: weekday(String(l.date)), kind: l.kind === 'income' ? '収入' : '支出', amount: l.amount, name: l.name,
    category: nameOf(categories, l.category_id), payment: PAY_LABEL[String(l.payment_method)] ?? l.payment_method,
    card: nameOf(cards, l.card_id), memo: l.memo || '',
  };
}

export function formatFixedCost(fc: Row, cards: Row[]): Row {
  return {
    id: fc.id, name: fc.name, kind: fc.kind === 'income' ? '入金' : '支出', amount: fc.amount, day: fc.day,
    payment: fc.kind === 'income' ? null : PAY_LABEL[String(fc.payment_method)] ?? fc.payment_method, card: nameOf(cards, fc.card_id),
    from_month: fc.start_month ? String(fc.start_month).slice(0, 7) : null, until_month: fc.end_month ? String(fc.end_month).slice(0, 7) : null,
  };
}

// ---------------- ジム ----------------

/** ジムの記録。sets は、その日の種目ごとにまとめる。回数（何日行ったか）と、週ごとの回数も付ける */
export function gymView(workouts: Row[], sets: Row[], exercises: Row[]): Row {
  const list = [...workouts].sort((a, b) => String(a.performed_at).localeCompare(String(b.performed_at))).map(w => {
    const mine = sets.filter(s => s.workout_id === w.id).sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0));
    const byEx = new Map<string, Row[]>();
    for (const s of mine) {
      const name = nameOf(exercises, s.exercise_id) ?? '（種目なし）';
      byEx.set(name, [...(byEx.get(name) || []), { kg: Number(s.kg), reps: s.reps, rpe: s.rpe === null ? null : Number(s.rpe) }]);
    }
    return {
      date: w.date, weekday: weekday(String(w.date)), started_at: w.performed_at, minutes: w.duration_sec ? Math.round(Number(w.duration_sec) / 60) : null,
      note: w.note || '', exercises: [...byEx].map(([exercise, s]) => ({ exercise, sets: s })), set_count: mine.length,
    };
  });
  const days = new Set(list.map(w => String(w.date)));
  // 週（月曜はじまり）ごとの、行った日数
  const weeks = new Map<string, number>();
  for (const d of days) { const dt = parse(d); const mon = addDays(d, -((dt.getDay() + 6) % 7)); weeks.set(mon, (weeks.get(mon) || 0) + 1); }
  return {
    workouts: list, days_went: days.size, total_sets: list.reduce((a, w) => a + Number(w.set_count), 0),
    weeks: [...weeks].sort().map(([week_from, days_went]) => ({ week_from, days_went })),
  };
}

// ---------------- 1日の予定と空いている時間 ----------------

/** copies: 会社の予定の写し（D55）。予定と同じように混ぜる（出力の列は増やさない） */
export type DayOptions = { dayStart?: string; dayEnd?: string; assumeMinutes?: number; copies?: CopyEvent[] };

/** 日ごとの、埋まっている時間（時刻のある予定・シフト）と、空いている時間（dayStart〜dayEnd の中）。
 *  終わりの時刻がない予定は assumeMinutes 分（既定 60）とみなし、end_known: false を付ける。終日の予定は all_day に出し、空きの計算には入れない */
export function daySchedule(plans: Row[], shifts: Row[], jobs: Row[], from: string, to: string, opts: DayOptions = {}): Row[] {
  const dayStart = toMin(opts.dayStart ?? '07:00'), dayEnd = toMin(opts.dayEnd ?? '23:00'), assume = opts.assumeMinutes ?? 60;
  const out: Row[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const todays = plans.filter(p => !p.done && String(p.start_date) <= d && d <= String(p.end_date));
    const allDay: Row[] = todays.filter(p => !p.start_time).map(p => ({ title: p.title }));
    const busy: { start: number; end: number; what: string; end_known: boolean }[] = [];
    for (const p of todays) {
      const st = hm(p.start_time); if (!st) continue;
      const et = hm(p.end_time), s = toMin(st);
      busy.push({ start: s, end: et && toMin(et) > s ? toMin(et) : Math.min(s + assume, 24 * 60), what: `予定「${p.title}」`, end_known: !!et });
    }
    for (const s of shifts.filter(x => x.date === d)) {
      const st = hm(s.start_time), et = hm(s.end_time); if (!st || !et) continue;
      busy.push({ start: toMin(st), end: toMin(et) > toMin(st) ? toMin(et) : 24 * 60, what: `バイト（${nameOf(jobs, s.job_id) ?? 'バイト先不明'}）`, end_known: true });
    }
    const copies = dayBlocks({ plans: [], shifts: [], jobs: [], copies: opts.copies ?? [] }, d);
    allDay.push(...copies.allDay.map(b => ({ title: titleOf(b) })));
    busy.push(...copies.timed.map(b => ({ start: b.from, end: b.to, what: whatOf(b), end_known: b.endKnown })));
    busy.sort((a, b) => a.start - b.start);
    const free: { from: string; to: string }[] = [];
    let cur = dayStart;
    for (const b of busy) {
      if (b.start > cur && cur < dayEnd) free.push({ from: fromMin(cur), to: fromMin(Math.min(b.start, dayEnd)) });
      cur = Math.max(cur, b.end);
    }
    if (cur < dayEnd) free.push({ from: fromMin(cur), to: fromMin(dayEnd) });
    out.push({
      date: d, weekday: weekday(d), all_day: allDay,
      busy: busy.map(b => ({ from: fromMin(b.start), to: fromMin(b.end), what: b.what, end_known: b.end_known })),
      free: free.filter(f => f.from < f.to),
    });
  }
  return out;
}
