// 予定（plans の行）を読む補助と、保存する変更（D20 の 6・D47 の手順2）。ホーム・カレンダー・入力画面が使う。
// 互換の st を通さず、DB の行を直接読み書きする。画面を使わないので、Node でテストできる
import type { PlanRow } from './rows.ts';

/** 日付と時刻の列（共有の予定 SharedPlan もこの形） */
export type PlanTimes = Pick<PlanRow, 'start_date' | 'end_date' | 'start_time' | 'end_time'>;

/** 並び順（position、同じなら id）。DB から読むときと同じ順 */
export const sortPlans = <T extends { position?: number; id: string }>(rows: readonly T[]): T[] =>
  [...rows].sort((a, b) => ((a.position ?? 0) - (b.position ?? 0)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** その日（'YYYY-MM-DD'）にかかる予定。期間予定は、初日から最終日まで。並び順のまま */
export function plansOnDay<T extends PlanTimes & { position?: number; id: string }>(rows: readonly T[], ds: string): T[] {
  return sortPlans(rows).filter(p => ds >= p.start_date && ds <= p.end_date);
}

/** '10:00:00' → '10:00'（時刻なしは ''） */
export const hhmm = (t: string | null | undefined): string => (t ? t.slice(0, 5) : '');
/** 'HH:MM' → DB の時刻（'HH:MM:00'）。空なら null */
export const toDbTime = (t: string | null | undefined): string | null => (t ? (t.length === 5 ? `${t}:00` : t) : null);

// 'HH:MM' → 分（時刻なしは -1）
export const hm2min = (t: string): number => { if (!t) return -1; const [h, m] = t.split(':').map(Number); return h * 60 + m; };

// 期間予定は初日が開始時刻、最終日が終了時刻、中日は終日。
export function planTimeOnDay(p: PlanTimes, ds: string): { start: string; end: string; min: number } {
  const s = p.start_date, e = p.end_date, ts = hhmm(p.start_time), te = hhmm(p.end_time);
  if (!ts) return { start: '', end: '', min: -1 };
  if (s === e) return { start: ts, end: te, min: hm2min(ts) };
  if (ds === s) return { start: ts, end: '', min: hm2min(ts) };
  if (ds === e) return { start: '', end: te, min: te ? hm2min(te) : -1 };
  return { start: '', end: '', min: -1 };
}

/** 入力画面で決める列（済み・並び順のほか） */
export type PlanFields = Pick<PlanRow, 'title' | 'start_date' | 'end_date' | 'start_time' | 'end_time' | 'budget' | 'memo' | 'color' | 'card_id'>;

/** 入力画面の値から、保存する列を作る。時刻は 'HH:MM'。開始の時刻がなければ終了の時刻も入れない（終日） */
export function planFields(i: { title: string; start: string; end: string; timeStart: string; timeEnd: string; budget: number; memo: string; color: string; cardId: string | null }): PlanFields {
  return {
    title: i.title, start_date: i.start, end_date: i.end || i.start,
    start_time: toDbTime(i.timeStart), end_time: i.timeStart ? toDbTime(i.timeEnd) : null,
    budget: i.budget || 0, memo: i.memo, color: i.color, card_id: i.cardId,
  };
}

/** 新しい行の position（今の最大の次） */
export const nextPlanPosition = (rows: readonly { position?: number }[]): number => rows.reduce((max, r) => Math.max(max, r.position || 0), -1) + 1;

/** 予定を足す変更（saveRows に渡す形） */
export function insertPlan(id: string, fields: PlanFields, position: number) {
  return { table: 'plans', action: 'insert' as const, id, row: { ...fields, done: false, position } };
}

/** 予定を変える変更。別の端末で消されていても作り直せるように、行の中身をすべて送る（legacy_id は送らない） */
export function updatePlan(p: PlanRow, patch: Partial<PlanFields & Pick<PlanRow, 'done'>>) {
  const { title, start_date, end_date, start_time, end_time, budget, done, memo, color, card_id, position } = p;
  return { table: 'plans', action: 'update' as const, id: p.id, row: { title, start_date, end_date, start_time, end_time, budget, done, memo, color, card_id, position, ...patch } };
}

/** 予定を消す変更 */
export function deletePlanChange(id: string) {
  return { table: 'plans', action: 'delete' as const, id };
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
