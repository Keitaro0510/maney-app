// 週1回のふりかえり（D49 の 3）。画面を使わない計算だけ置く（Node でテストできるように）。
// 月〜日の1週間について、支出・気づいたこと・ジム・次の週を、決まった文にする。数字はすべてここで数える（AI には数えさせない）
import { DAYS, calcH } from './dates.ts';
import * as Money from './money.ts';
import { ledgerEntries } from './ledger.ts';
import { categoryNames } from './categories.ts';
import type { DbRows } from './rows.ts';

/** 日曜の何時から、その週のふりかえりを出すか（D49: 日曜の夜21時） */
export const REVIEW_HOUR = 21;
/** 支出を比べる前の週の数・気づいたことを数える週の数（ふりかえる週を含む） */
const COMPARE_WEEKS = 4, INSIGHT_WEEKS = 5;

export type ReviewLedger = { date: string; kind: string; amount: number; name: string; category: string };
export type ReviewPlan = { title: string; start_date: string; end_date: string; budget: number; done: boolean };
export type ReviewShift = { date: string; hours: number };
export type ReviewGymWorkout = { date: string; sets: { exercise: string; kg: number; reps: number }[] };
export type ReviewMoney = {
  /** 次の週の給料日（YYYY-MM-DD） */
  paydays: string[];
  /** 今日から先のカードの引き落とし（日ごとにまとめたもの。いちばん近い日だけ使う） */
  cardBills: { date: string; items: { name: string; amount: number }[] }[];
  /** 使えるお金（src/money.ts の spendable）。分からなければ null */
  spendable: { amount: number; minDate: string; days: number } | null;
};
export type ReviewInput = {
  ledger: ReviewLedger[];
  /** 使っているカテゴリの名前（支出・収入ごと）。名前とカテゴリが合っていない記録を探すのに使う */
  categoryNames: { expense: string[]; income: string[] };
  shifts: ReviewShift[];
  plans: ReviewPlan[];
  /** ジムの記録（ふりかえる週の終わりまでの全部）。読めなかったら null（ジムの節を出さない） */
  gym: ReviewGymWorkout[] | null;
  money: ReviewMoney;
};
export type ReviewSection = { key: 'spend' | 'notice' | 'gym' | 'next'; title: string; lines: string[] };
export type WeeklyReview = { weekStart: string; weekEnd: string; range: string; sections: ReviewSection[] };

// ---------- 日付（YYYY-MM-DD の文字で扱う） ----------
const parse = (key: string): Date => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };
const keyOf = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const addDays = (key: string, n: number): string => { const d = parse(key); d.setDate(d.getDate() + n); return keyOf(d); };
const dow = (key: string): number => parse(key).getDay();
/** 「12/6（日）」 */
export const mdw = (key: string): string => { const d = parse(key); return `${d.getMonth() + 1}/${d.getDate()}（${DAYS[d.getDay()]}）`; };
const md = (key: string): string => { const d = parse(key); return `${d.getMonth() + 1}/${d.getDate()}`; };
const yen = (v: number): string => '¥' + Math.round(v).toLocaleString();
const inRange = (key: string, from: string, to: string): boolean => key >= from && key <= to;

/**
 * いま出すふりかえりの週（月曜の日付）。日曜の REVIEW_HOUR 時を過ぎたら、その日曜で終わる週。
 * それより前は、ひとつ前の週（前の日曜の夜からずっと、その週のふりかえりが出せる）
 */
export function reviewWeekStart(now: Date): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const sinceMonday = (d.getDay() + 6) % 7; // 月曜なら 0、日曜なら 6
  const monday = new Date(d); monday.setDate(d.getDate() - sinceMonday);
  const sundayNight = new Date(monday); sundayNight.setDate(monday.getDate() + 6); sundayNight.setHours(REVIEW_HOUR, 0, 0, 0);
  if (now < sundayNight) monday.setDate(monday.getDate() - 7);
  return keyOf(monday);
}

const expenseSum = (ledger: ReviewLedger[], from: string, to: string): number =>
  ledger.reduce((a, l) => a + (l.kind === 'expense' && inRange(l.date, from, to) ? Number(l.amount) || 0 : 0), 0);
const dayTotals = (ledger: ReviewLedger[], from: string, to: string): Map<string, number> => {
  const map = new Map<string, number>();
  for (const l of ledger) if (l.kind === 'expense' && inRange(l.date, from, to)) map.set(l.date, (map.get(l.date) || 0) + (Number(l.amount) || 0));
  return map;
};
const plansOn = (plans: ReviewPlan[], day: string): ReviewPlan[] => plans.filter(p => p.start_date <= day && day <= (p.end_date || p.start_date));
const quoteTitles = (plans: ReviewPlan[]): string => plans.map(p => `「${p.title}」`).join('');

/** weekStart（月曜）から7日のふりかえり。データがまったくない週でも、言えることだけ出す */
export function weeklyReview(input: ReviewInput, weekStart: string): WeeklyReview {
  const weekEnd = addDays(weekStart, 6);
  const sections: ReviewSection[] = [];
  const { ledger } = input;

  // ---- 支出 ----
  const spend: string[] = [];
  const total = expenseSum(ledger, weekStart, weekEnd);
  // 比べる前の週は、家計簿の記録（支出か収入）が1件でもある週だけ数える（使い始める前の週を 0 と数えないため）
  const prevWeeks: number[] = [];
  for (let i = 1; i <= COMPARE_WEEKS; i++) {
    const from = addDays(weekStart, -7 * i), to = addDays(from, 6);
    if (ledger.some(l => inRange(l.date, from, to))) prevWeeks.push(expenseSum(ledger, from, to));
  }
  const avg = prevWeeks.length ? prevWeeks.reduce((a, v) => a + v, 0) / prevWeeks.length : 0;
  if (!total) spend.push('支出はありませんでした');
  else if (avg > 0) {
    const pct = Math.round((total / avg - 1) * 100);
    spend.push(`支出は ${yen(total)}（ここ${prevWeeks.length}週の平均 ${yen(avg)} より ${pct >= 0 ? '+' : '−'}${Math.abs(pct)}%）`);
  } else spend.push(`支出は ${yen(total)}`);
  if (total) {
    const days = [...dayTotals(ledger, weekStart, weekEnd)].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    const [topDay, topAmount] = days[0];
    const onTop = plansOn(input.plans, topDay);
    spend.push(`いちばん使った日は ${mdw(topDay)}の ${yen(topAmount)}${onTop.length ? `（予定${quoteTitles(onTop)}）` : ''}`);
    const big = ledger.filter(l => l.kind === 'expense' && inRange(l.date, weekStart, weekEnd))
      .sort((a, b) => b.amount - a.amount || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))[0];
    spend.push(`いちばん大きい記録は ${mdw(big.date)}の「${big.name || big.category}」${yen(big.amount)}`);
  }
  const weekShifts = input.shifts.filter(s => inRange(s.date, weekStart, weekEnd));
  if (weekShifts.length) {
    const shiftDays = [...new Set(weekShifts.map(s => s.date))];
    const hours = Math.round(weekShifts.reduce((a, s) => a + s.hours, 0) * 10) / 10;
    const perDay = Math.round(shiftDays.reduce((a, d) => a + expenseSum(ledger, d, d), 0) / shiftDays.length);
    spend.push(`バイトは${shiftDays.length}日（実働${hours}時間）で、その日の支出は1日 ${yen(perDay)}`);
  }
  sections.push({ key: 'spend', title: '支出', lines: spend });

  // ---- 気づいたこと（この5週間） ----
  const notice: string[] = [];
  const from5 = addDays(weekStart, -7 * (INSIGHT_WEEKS - 1));
  if (ledger.some(l => l.date < weekStart)) {
    const shiftSet = new Set(input.shifts.filter(s => inRange(s.date, from5, weekEnd)).map(s => s.date));
    let workSum = 0, workN = 0, offSum = 0, offN = 0;
    for (let d = from5; d <= weekEnd; d = addDays(d, 1)) {
      const spent = expenseSum(ledger, d, d);
      if (shiftSet.has(d)) { workSum += spent; workN++; } else if (dow(d) >= 1 && dow(d) <= 5) { offSum += spent; offN++; }
    }
    if (workN && offN) {
      notice.push(`この${INSIGHT_WEEKS}週間、バイトの日は1日 ${yen(workSum / workN)}、バイトのない平日は1日 ${yen(offSum / offN)} でした`);
    }
  }
  // 名前がほかのカテゴリの名前なのに、別のカテゴリに入っている記録（例: 名前「交通費」・カテゴリ「食費」）
  const mismatched = ledger.filter(l => inRange(l.date, from5, weekEnd) && l.name && l.name !== l.category
    && (l.kind === 'income' ? input.categoryNames.income : input.categoryNames.expense).includes(l.name))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  if (mismatched.length) {
    const shown = mismatched.slice(0, 3).map(l => `${md(l.date)}「${l.name}」が${l.category || 'カテゴリなし'}に`).join('、');
    notice.push(`名前とカテゴリが合っていない記録が${mismatched.length}件あります（${shown}${mismatched.length > 3 ? ' ほか' : ''}）`);
  }
  if (notice.length) sections.push({ key: 'notice', title: '気づいたこと', lines: notice });

  // ---- ジム ----
  if (input.gym && input.gym.some(w => w.date <= weekEnd)) {
    const gym: string[] = [];
    const week = input.gym.filter(w => inRange(w.date, weekStart, weekEnd)).sort((a, b) => (a.date < b.date ? -1 : 1));
    gym.push(week.length ? `今週は${week.length}回（${week.map(w => md(w.date)).join('・')}）` : '今週は行きませんでした');
    // 種目ごとに、今週のいちばん重いセットが、前の週までの最高より重ければ書く（前に記録のない種目は書かない）
    const before = new Map<string, number>();
    for (const w of input.gym) if (w.date < weekStart) for (const s of w.sets) before.set(s.exercise, Math.max(before.get(s.exercise) ?? 0, Number(s.kg) || 0));
    const best = new Map<string, { kg: number; reps: number }>();
    for (const w of week) for (const s of w.sets) {
      const kg = Number(s.kg) || 0, cur = best.get(s.exercise);
      if (!cur || kg > cur.kg || (kg === cur.kg && s.reps > cur.reps)) best.set(s.exercise, { kg, reps: s.reps });
    }
    const records = [...best].filter(([name, b]) => before.has(name) && b.kg > 0 && b.kg > (before.get(name) ?? 0));
    for (const [name, b] of records.slice(0, 3)) gym.push(`${name} ${b.kg}kg×${b.reps} は、今までの記録でいちばん重い（前は ${before.get(name)}kg）`);
    sections.push({ key: 'gym', title: 'ジム', lines: gym });
  }

  // ---- 次の週 ----
  const next: string[] = [];
  const nextFrom = addDays(weekEnd, 1), nextTo = addDays(weekEnd, 7);
  const nextPlans = input.plans.filter(p => !p.done && p.start_date <= nextTo && (p.end_date || p.start_date) >= nextFrom)
    .sort((a, b) => (a.start_date < b.start_date ? -1 : a.start_date > b.start_date ? 1 : 0));
  const items: { date: string; text: string }[] = nextPlans.map(p => {
    const start = p.start_date < nextFrom ? nextFrom : p.start_date;
    return { date: start, text: `${mdw(start)}${p.title}${p.budget > 0 ? `（予算 ${yen(p.budget)}）` : ''}` };
  });
  for (const d of input.money.paydays) if (inRange(d, nextFrom, nextTo)) items.push({ date: d, text: `${mdw(d)}給料日` });
  items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const MAX = 6;
  if (items.length) next.push(items.slice(0, MAX).map(i => i.text).join('、') + (items.length > MAX ? ` ほか${items.length - MAX}件` : ''));
  const bill = input.money.cardBills.find(b => b.items.some(i => i.amount > 0));
  if (bill) {
    const list = bill.items.filter(i => i.amount > 0);
    const sum = list.reduce((a, i) => a + i.amount, 0);
    next.push(`${mdw(bill.date)}にカードの引き落としが${list.length > 1 ? '合わせて ' : ' '}${yen(sum)}${list.length > 1 ? `（${list.map(i => `${i.name} ${yen(i.amount)}`).join('・')}）` : `（${list[0].name}）`}`);
  }
  const sp = input.money.spendable;
  if (sp) next.push(`この先${sp.days}日で残高がいちばん少ないのは ${mdw(sp.minDate)}。${sp.amount >= 0 ? `それまでに使えるお金は ${yen(sp.amount)}` : `${yen(-sp.amount)} 足りなくなりそう`}`);
  if (next.length) sections.push({ key: 'next', title: `次の週（${md(nextFrom)}〜${md(nextTo)}）`, lines: next });

  return { weekStart, weekEnd, range: `${mdw(weekStart)}〜${mdw(weekEnd)}`, sections };
}

// ---------- DB の行から、ふりかえりに渡すデータを作る（アプリのポップアップと MCP の get_weekly_review が同じものを使う） ----------

/** ジムの3つのテーブルの行（読むだけ） */
export type GymRows = {
  workouts: { id: string; date: string }[];
  sets: { workout_id: string; exercise_id: string; kg: number | string; reps: number }[];
  exercises: { id: string; name: string }[];
};

/** ジムの行を、トレーニングごとのセットにまとめる（種目は名前にする） */
export function gymFromRows({ workouts, sets, exercises }: GymRows): ReviewGymWorkout[] {
  const names = new Map(exercises.map(e => [e.id, e.name]));
  const byWorkout = new Map<string, ReviewGymWorkout['sets']>();
  for (const s of sets) {
    const list = byWorkout.get(s.workout_id) || [];
    list.push({ exercise: names.get(s.exercise_id) || '', kg: Number(s.kg) || 0, reps: Number(s.reps) || 0 });
    byWorkout.set(s.workout_id, list);
  }
  return workouts.map(w => ({ date: w.date, sets: byWorkout.get(w.id) || [] }));
}

/**
 * 今の行（currentRows() と同じ形）から、ふりかえりに渡すデータを作る。お金の見込みは src/money.ts（アプリの数え方）で、today から数える。
 * ジムは別に読んで渡す（読めなければ null）
 */
export function reviewInputFromRows(rows: DbRows, today: string, gym: ReviewGymWorkout[] | null): ReviewInput {
  const money = rows as Money.Rows;
  const events = Money.accountEvents(money, today, addDays(today, 62));
  const billsByDate = new Map<string, { name: string; amount: number }[]>();
  for (const e of events) if (e.kind === 'card_bill') billsByDate.set(e.date, [...(billsByDate.get(e.date) || []), { name: e.label, amount: -e.amount }]);
  const sp = Money.spendable(money, today);
  const cats = { categories: rows.categories || [] };
  return {
    ledger: ledgerEntries(rows).map(l => ({ date: l.date, kind: l.kind, amount: Number(l.amount) || 0, name: l.name, category: l.category })),
    categoryNames: { expense: categoryNames(cats, 'expense'), income: categoryNames(cats, 'income') },
    shifts: (rows.shifts || []).map(s => ({ date: s.date, hours: calcH(s.start_time, s.end_time, s.rest_minutes) })),
    plans: (rows.plans || []).map(p => ({ title: p.title, start_date: p.start_date, end_date: p.end_date, budget: Number(p.budget) || 0, done: !!p.done })),
    gym,
    money: {
      paydays: events.filter(e => e.kind === 'salary').map(e => e.date),
      cardBills: [...billsByDate].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([date, items]) => ({ date, items })),
      spendable: { amount: sp.amount, minDate: sp.minDate, days: sp.days },
    },
  };
}
