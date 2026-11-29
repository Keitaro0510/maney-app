// 予定を日ごとに読む補助（D20 の 6）。ホームとカレンダーも使う。
import { state } from './state.ts';
import type { StPlan } from './compat.ts';

export function getPlansForDay(ds: string): StPlan[] {
  return state.st.plans.filter(p => { const s = p.dateStart || p.date, e = p.dateEnd || p.date; return ds >= s && ds <= e; });
}

// 'HH:MM' → 分（時刻なしは -1）
export const hm2min = (t: string): number => { if (!t) return -1; const [h, m] = t.split(':').map(Number); return h * 60 + m; };

// 期間予定は初日が開始時刻、最終日が終了時刻、中日は終日。
export function planTimeOnDay(p: Pick<StPlan, 'date' | 'dateStart' | 'dateEnd' | 'timeStart' | 'timeEnd'>, ds: string): { start: string; end: string; min: number } {
  const s = p.dateStart || p.date, e = p.dateEnd || p.date;
  if (!p.timeStart) return { start: '', end: '', min: -1 };
  if (s === e) return { start: p.timeStart, end: p.timeEnd || '', min: hm2min(p.timeStart) };
  if (ds === s) return { start: p.timeStart, end: '', min: hm2min(p.timeStart) };
  if (ds === e) return { start: '', end: p.timeEnd || '', min: p.timeEnd ? hm2min(p.timeEnd) : -1 };
  return { start: '', end: '', min: -1 };
}

/** 選んだ日それぞれの「1日の予定」にするときの、日ごとの予算。日付の順に並べ、重なりは1つにする。
 *  予算は最初の日だけに入れる（ほかの日は0。合計は入れた額のまま。D40） */
export function budgetsForDays(days: Iterable<string>, budget: number): { date: string; budget: number }[] {
  return [...new Set(days)].sort().map((date, i) => ({ date, budget: i === 0 ? budget : 0 }));
}

// ---------- 準備のタスクと、何日もある予定のまとまり（D44） ----------
// 新しい予定は、日ごとの予定に分かれる（D40。3日の旅行 = 3件）。準備のタスクは、その初日の予定にひもづける。
// 同じ判定を MCP（supabase/functions/mcp/logic.ts の planGroupOf）も持つ。tests/plan-group.test.mjs が、両方が同じ答えになるかを確かめる

/** まとまりを見分けるのに使う、予定の行の列（plans の行。docs/db/SCHEMA.md） */
export interface PlanLike { id: string; title: string; start_date: string; end_date: string; position?: number }

/** 'YYYY-MM-DD' に n 日足す（時差・夏時間に左右されないように UTC で数える） */
function shiftDay(ds: string, n: number): string {
  const [y, m, d] = ds.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
const byPosition = (a: PlanLike, b: PlanLike): number => ((a.position ?? 0) - (b.position ?? 0)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * その予定を含む「何日もある予定」のまとまりを、日付の順に返す。ない予定なら空。
 * - 同じタイトル（前後の空白は無視）で、日付が続いている1日の予定を、1つのまとまりと見なす（12/1・12/2・12/3 の「旅行」）
 * - とびとびの日（12/1 と 12/5 の「休み」）は別々。前からある連続の予定（開始日〜終了日の1行）は、その行だけ
 * - 同じ日に同じタイトルの予定が2つあれば、並び（position, id）が先のものだけを、つなぐ相手にする
 */
export function planGroup<T extends PlanLike>(plans: T[], id: string): T[] {
  const target = plans.find(p => p.id === id);
  if (!target) return [];
  if (target.start_date !== target.end_date) return [target];
  const title = target.title.trim();
  const byDate = new Map<string, T>();
  for (const p of [...plans].sort(byPosition)) {
    if (p.start_date === p.end_date && p.title.trim() === title && !byDate.has(p.start_date)) byDate.set(p.start_date, p);
  }
  const out = [target];
  for (let d = shiftDay(target.start_date, -1); byDate.has(d); d = shiftDay(d, -1)) out.unshift(byDate.get(d)!);
  for (let d = shiftDay(target.start_date, 1); byDate.has(d); d = shiftDay(d, 1)) out.push(byDate.get(d)!);
  return out;
}

/** 準備のタスクをひもづける予定（まとまりの初日）の id。ない予定なら null */
export const planAnchorId = (plans: PlanLike[], id: string): string | null => planGroup(plans, id)[0]?.id ?? null;

/** タスクの編集で選べる予定の一覧: まとまりの初日だけ。終わった予定は出さない（keepId は、今ひもづいているので出す）。日付の順 */
export function planChoices<T extends PlanLike>(plans: T[], today: string, keepId: string | null = null): { plan: T; start: string; end: string }[] {
  const seen = new Set<string>();
  const out: { plan: T; start: string; end: string }[] = [];
  for (const p of [...plans].sort((a, b) => a.start_date.localeCompare(b.start_date) || byPosition(a, b))) {
    if (seen.has(p.id)) continue;
    const group = planGroup(plans, p.id);
    group.forEach(g => seen.add(g.id));
    const anchor = group[0], end = group[group.length - 1].end_date;
    if (out.some(c => c.plan.id === anchor.id)) continue; // 同じ日に同じタイトルが2つあるときの2つ目
    if (end < today && anchor.id !== keepId) continue;
    out.push({ plan: anchor, start: anchor.start_date, end });
  }
  return out;
}

export const LEGACY_PLANS ={ getPlansForDay, planTimeOnDay, hm2min };
