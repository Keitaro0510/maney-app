// 週1回のふりかえりのポップアップ（D49 の 3）。計算と文は ../weekly-review.ts。
// - 日曜の21時を過ぎてアプリを開くと、その週（月〜日）のふりかえりを、真ん中にふわっと出す。×で閉じたら、その週はもう出さない（端末に覚える）
// - 開いたときの「今日のタスク」が出ているときは、それを閉じてから出す
// - 通知は送らない。決まった場所にも置かない（D49）
// - ジムの記録は、アプリの読み込み（currentRows）に入っていないので、出すときだけ DB から読む（D43 の例外。読めなければジムの節を出さない）
import { state } from '../state.ts';
import { currentRows, rowsOf, userKey } from '../sync.ts';
import { getToday, calcH } from '../dates.ts';
import { getSupa } from '../supa.ts';
import * as MoneyCalc from '../money.ts';
import * as MoneyUI from '../ui.ts';
import { el } from '../ui.ts';
import { ledgerEntries } from '../ledger.ts';
import { categoryNames } from '../categories.ts';
import { weeklyReview, reviewWeekStart, addDays, type ReviewGymWorkout, type ReviewInput } from '../weekly-review.ts';

// 端末に覚えること: 閉じた週（月曜の日付）。これと同じか後の週は、もう出さない
const SEEN = 'weeklyReviewSeen';
function readSeen(): string | null { try { return localStorage.getItem(userKey(SEEN)); } catch { return null; } }
function writeSeen(week: string): void { try { localStorage.setItem(userKey(SEEN), week); } catch { /* 覚えられなくても続ける */ } }

let loading = false;
/** いま出しているふりかえりの週（閉じたら覚える） */
let shownWeek: string | null = null;
function markSeen(): void { if (shownWeek) writeSeen(shownWeek); }

/** ジムの記録（weekEnd までの全部）。読めなければ null */
async function loadGym(weekEnd: string): Promise<ReviewGymWorkout[] | null> {
  try {
    const supa = getSupa();
    const PAGE = 1000;
    const pages = async <T>(make: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> => {
      const out: T[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await make(from, from + PAGE - 1);
        if (error) throw error;
        out.push(...(data || []));
        if (!data || data.length < PAGE) return out;
      }
    };
    type W = { id: string; date: string }; type S = { workout_id: string; exercise_id: string; kg: number; reps: number }; type E = { id: string; name: string };
    const workouts = await pages<W>((a, b) => supa.from('gym_workouts').select('id, date').lte('date', weekEnd).order('id').range(a, b));
    if (!workouts.length) return [];
    const sets: S[] = [];
    const ids = workouts.map(w => w.id);
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100);
      sets.push(...await pages<S>((a, b) => supa.from('gym_sets').select('workout_id, exercise_id, kg, reps').in('workout_id', chunk).order('id').range(a, b)));
    }
    const names = new Map((await pages<E>((a, b) => supa.from('gym_exercises').select('id, name').order('id').range(a, b))).map(e => [e.id, e.name]));
    const byWorkout = new Map<string, ReviewGymWorkout['sets']>();
    for (const s of sets) {
      const list = byWorkout.get(s.workout_id) || [];
      list.push({ exercise: names.get(s.exercise_id) || '', kg: Number(s.kg) || 0, reps: Number(s.reps) || 0 });
      byWorkout.set(s.workout_id, list);
    }
    return workouts.map(w => ({ date: w.date, sets: byWorkout.get(w.id) || [] }));
  } catch { return null; }
}

/** ふりかえりに渡すデータを、今の行から集める（ジムだけは DB から） */
async function reviewInput(weekEnd: string): Promise<ReviewInput> {
  const rows = currentRows(), today = getToday();
  const cats = { categories: rowsOf('categories') };
  const events = MoneyCalc.accountEvents(rows, today, addDays(today, 62));
  const billsByDate = new Map<string, { name: string; amount: number }[]>();
  for (const e of events) if (e.kind === 'card_bill') billsByDate.set(e.date, [...(billsByDate.get(e.date) || []), { name: e.label, amount: -e.amount }]);
  const sp = MoneyCalc.spendable(rows, today);
  return {
    ledger: ledgerEntries(rows).map(l => ({ date: l.date, kind: l.kind, amount: l.amount, name: l.name, category: l.category })),
    categoryNames: { expense: categoryNames(cats, 'expense'), income: categoryNames(cats, 'income') },
    shifts: rowsOf('shifts').map(s => ({ date: s.date, hours: calcH(s.start_time, s.end_time, s.rest_minutes) })),
    plans: rowsOf('plans').map(p => ({ title: p.title, start_date: p.start_date, end_date: p.end_date, budget: p.budget || 0, done: !!p.done })),
    gym: await loadGym(weekEnd),
    money: {
      paydays: events.filter(e => e.kind === 'salary').map(e => e.date),
      cardBills: [...billsByDate].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([date, items]) => ({ date, items })),
      spendable: { amount: sp.amount, minDate: sp.minDate, days: sp.days },
    },
  };
}

function render(review: ReturnType<typeof weeklyReview>): void {
  // 日曜の夜（ふりかえる週のうち）に開けば「今週」、次の週に入ってから開けば「先週」
  MoneyUI.elementById('weekly-review-title').textContent = getToday() <= review.weekEnd ? '今週のふりかえり' : '先週のふりかえり';
  MoneyUI.elementById('weekly-review-range').textContent = review.range;
  MoneyUI.elementById('weekly-review-body').replaceChildren(...review.sections.map(s =>
    el('section', { className: `weekly-review-sec weekly-review-${s.key}` }, [
      el('h3', { className: 'weekly-review-sec-title', textContent: s.title }),
      el('ul', {}, s.lines.map(line => el('li', { textContent: line }))),
    ])));
}

/**
 * 出すふりかえりがあれば出す。起動したとき・日付が変わったとき・ほかのアプリから戻ってきたときに呼ぶ（「今日のタスク」のあと）。
 * まだ閉じていない週で、その週の終わりまでに家計簿の記録が1件でもあれば出す
 */
export async function maybeShowWeeklyReview(): Promise<void> {
  if (!state.currentUser || !state.server || loading) return;
  const week = reviewWeekStart(new Date()), weekEnd = addDays(week, 6);
  const seen = readSeen();
  if (seen && seen >= week) return;
  if (!ledgerEntries(currentRows()).some(l => l.date <= weekEnd)) return; // 使い始めたばかり
  const open = document.querySelector('dialog[open]');
  if (open) {
    // 「今日のタスク」が出ていたら、閉じたあとに出す。ほかの画面が開いていれば、今回は出さない
    if (open.id === 'task-startup') open.addEventListener('close', () => void maybeShowWeeklyReview(), { once: true });
    return;
  }
  if (document.querySelector('.mbg.open')) return;
  loading = true;
  try {
    const review = weeklyReview(await reviewInput(weekEnd), week);
    if (document.querySelector('.mbg.open, dialog[open]')) return; // 読んでいるあいだに、ほかの画面が開いた
    render(review);
    const dialog = MoneyUI.dialogById('weekly-review');
    shownWeek = week;
    // ×で閉じたときはすぐ覚える（close の合図は少し遅れて届くことがある）。Esc などで閉じたときは close で覚える
    dialog.addEventListener('close', markSeen, { once: true });
    MoneyUI.openSheet(dialog, null);
  } finally { loading = false; }
}

/** 閉じるボタン（起動時に1回だけ登録する） */
export function bindWeeklyReview(): void {
  MoneyUI.elementById('weekly-review-close').addEventListener('click', () => { markSeen(); MoneyUI.dialogById('weekly-review').close(); });
}
