// 重なりと空きの計算（D55）。予定・シフト・会社の予定の写しから、1日の埋まっている時間を作る。
// アプリ（予定のシート）と MCP（supabase/functions/mcp）が同じものを使う。画面も DB も使わず、npm: の import も持たない。
import { planTimeOnDay, hm2min, type PlanTimes } from './plans.ts';

export type OverlapPlan = PlanTimes & { id: string; title: string; done: boolean };
export interface OverlapShift { date: string; job_id: string; start_time: string; end_time: string }
/** 会社の予定の写し。title が空なら「予定あり」。job_id は、カレンダーに結び付けたバイト先 */
export interface CopyEvent { date: string; start_time: string | null; end_time: string | null; title: string | null; calendar: string; job_id: string | null }
export interface OverlapSource { plans: OverlapPlan[]; shifts: OverlapShift[]; jobs: { id: string; name: string }[]; copies: CopyEvent[] }

/** 1日の中の埋まり。from・to は0時からの分。title は、写しで名前がなければ空 */
export interface Block { from: number; to: number; kind: 'plan' | 'shift' | 'copy'; title: string; calendar: string | null; jobId: string | null; endKnown: boolean }
/** timed は早い順。allDay は終日（重なりにも空きにも数えない） */
export interface DayBlocks { timed: Block[]; allDay: Block[] }
/** 'HH:MM'（24:00 まで） */
export interface Span { from: string; to: string }

const DAY = 24 * 60;
/** 終わりの時刻がない予定は、1時間とみなす */
const ASSUME = 60;

/** 分 → 'HH:MM' */
export const hmOf = (min: number): string => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** 予定1件の、その日の埋まり。終日なら 'allDay'、その日に時間を使わなければ null */
function planRange(p: PlanTimes, ds: string): { from: number; to: number; endKnown: boolean } | 'allDay' | null {
  const { start, end } = planTimeOnDay(p, ds);
  if (!start && !end) return 'allDay';
  if (!start) return hm2min(end) > 0 ? { from: 0, to: hm2min(end), endKnown: true } : null; // 何日もある予定の最終日
  const from = hm2min(start), to = hm2min(end);
  if (p.start_date !== p.end_date) return { from, to: DAY, endKnown: true }; // 初日
  if (!end || to === from) return { from, to: Math.min(from + ASSUME, DAY), endKnown: false };
  return { from, to: to > from ? to : DAY, endKnown: true }; // 終わりが前なら日をまたぐとみなし、その日の24時まで
}

/** その日の埋まり。済みの予定と excludePlanId の予定は数えない */
export function dayBlocks(src: OverlapSource, ds: string, excludePlanId?: string): DayBlocks {
  const timed: Block[] = [], allDay: Block[] = [];
  const add = (range: { from: number; to: number; endKnown: boolean } | 'allDay' | null, b: Pick<Block, 'kind' | 'title' | 'calendar' | 'jobId'>): void => {
    if (range === 'allDay') allDay.push({ ...b, from: 0, to: DAY, endKnown: true });
    else if (range) timed.push({ ...b, ...range });
  };
  for (const p of src.plans) {
    if (p.done || p.id === excludePlanId || ds < p.start_date || ds > p.end_date) continue;
    add(planRange(p, ds), { kind: 'plan', title: p.title, calendar: null, jobId: null });
  }
  for (const s of src.shifts) {
    if (s.date !== ds) continue;
    const from = hm2min(s.start_time), to = hm2min(s.end_time);
    const title = src.jobs.find(j => j.id === s.job_id)?.name || 'バイト先不明';
    add({ from, to: to > from ? to : DAY, endKnown: true }, { kind: 'shift', title, calendar: null, jobId: s.job_id });
  }
  for (const c of src.copies) {
    if (c.date !== ds) continue;
    const range = c.start_time && c.end_time ? { from: hm2min(c.start_time), to: hm2min(c.end_time), endKnown: true } : 'allDay' as const;
    add(range, { kind: 'copy', title: c.title ?? '', calendar: c.calendar, jobId: c.job_id });
  }
  timed.sort((a, b) => a.from - b.from || a.to - b.to);
  return { timed, allDay };
}

/** 結び付けたバイト先のシフトと、その会議か（勤務中の会議は、重なりに数えない） */
const isLinked = (a: Block, b: Block): boolean => a.kind === 'shift' && b.kind === 'copy' && !!b.jobId && a.jobId === b.jobId;

/** 時間が重なるか。端が接するだけなら重ならない */
export function overlaps(a: Block, b: Block): boolean {
  return a.from < b.to && b.from < a.to && !isLinked(a, b) && !isLinked(b, a);
}

/** この予定を入れると重なるもの（日付・早い順）。自分自身と excludePlanId は数えない。
 *  何日もある予定は、初日と最終日だけを見る（間の日は終日の扱い） */
export function planOverlaps(src: OverlapSource, plan: OverlapPlan, excludePlanId?: string): { date: string; block: Block }[] {
  const others: OverlapSource = { ...src, plans: src.plans.filter(p => p.id !== plan.id) };
  return [...new Set([plan.start_date, plan.end_date])].flatMap(date => {
    const [mine] = dayBlocks({ plans: [{ ...plan, done: false }], shifts: [], jobs: [], copies: [] }, date).timed;
    if (!mine) return [];
    return dayBlocks(others, date, excludePlanId).timed.filter(b => overlaps(mine, b)).map(block => ({ date, block }));
  });
}

/** このシフトを入れると重なるもの（早い順）。excludeShiftId のシフト（動かす前の自分）は数えない。
 *  結び付けたバイト先のシフトの中の会議は数えない（overlaps）。時間の枠で動かしたあとの知らせに使う（D55 の3つ目） */
export function shiftOverlaps(src: OverlapSource, shift: OverlapShift, excludeShiftId?: string): Block[] {
  const [mine] = dayBlocks({ plans: [], shifts: [shift], jobs: src.jobs, copies: [] }, shift.date).timed;
  if (!mine) return [];
  const others: OverlapSource = { ...src, shifts: src.shifts.filter(s => !excludeShiftId || (s as { id?: string }).id !== excludeShiftId) };
  return dayBlocks(others, shift.date).timed.filter(b => overlaps(mine, b));
}

/** from〜to から blocks を引いた残り */
function subtract(from: number, to: number, blocks: readonly Block[]): Span[] {
  const out: Span[] = [];
  let cur = from;
  for (const b of [...blocks].sort((x, y) => x.from - y.from)) {
    const end = Math.min(b.from, to);
    if (end > cur) out.push({ from: hmOf(cur), to: hmOf(end) });
    cur = Math.max(cur, b.to);
  }
  if (cur < to) out.push({ from: hmOf(cur), to: hmOf(to) });
  return out;
}

/** 空き（free）と、勤務中で会議のない時間（workFree）。dayStart〜dayEnd（分）の中だけ。
 *  workFree に出すのは、カレンダーと結び付けたバイト先（linkedJobIds）のシフトだけ */
export function freeTimes(day: DayBlocks, dayStart: number, dayEnd: number, linkedJobIds: readonly string[]): { free: Span[]; workFree: (Span & { job: string })[] } {
  const work = day.timed.filter(b => b.kind === 'shift' && !!b.jobId && linkedJobIds.includes(b.jobId));
  return {
    free: subtract(dayStart, dayEnd, day.timed),
    workFree: work.flatMap(shift =>
      subtract(Math.max(shift.from, dayStart), Math.min(shift.to, dayEnd), day.timed.filter(b => b !== shift)).map(s => ({ ...s, job: shift.title }))),
  };
}

/** 題名。写しには、どのカレンダーの予定か分かるように名前を付ける */
export const titleOf = (b: Block): string => (b.kind === 'copy' ? `${b.title || '予定あり'}（${b.calendar}）` : b.title);

/** MCP の what。カレンダーの名前は「」の中に書く（JARVIS は「」の中を題名として読む） */
export const whatOf = (b: Block): string => (b.kind === 'shift' ? `バイト（${b.title}）` : `予定「${titleOf(b)}」`);

/** アプリの知らせに出す呼び名 */
export function labelOf(b: Block): string {
  if (b.kind === 'shift') return `${b.title} のシフト`;
  return b.kind === 'copy' ? `${b.calendar} の${b.title || '予定'}` : `「${b.title}」`;
}

/** 予定のシートに出す知らせ。date は、日付が1日だけなら null */
export interface OverlapNotice {
  rows: { date: string | null; label: string; span: string; block: Block }[];
  /** 出しきれない重なりの数 */
  more: number;
  /** 終日の予定がある日（重なりには数えない） */
  allDay: { date: string | null; labels: string[] }[];
}
const NOTICE_MAX = 3;
/** これから入れる予定（選んだ日ごとに1件）の、重なりと終日の予定。どちらも、日付の順に3つまで */
export function overlapNotice(src: OverlapSource, drafts: readonly OverlapPlan[], excludePlanId?: string): OverlapNotice {
  const timed = drafts.filter(d => d.start_time || d.end_time).sort((a, b) => a.start_date.localeCompare(b.start_date));
  const days = [...new Set(timed.flatMap(d => [d.start_date, d.end_date]))].sort();
  const shown = (date: string): string | null => (days.length > 1 ? date : null);
  const rows = timed.flatMap(d => planOverlaps(src, d, excludePlanId)).map(({ date, block: b }) =>
    ({ date: shown(date), label: labelOf(b), span: `${hmOf(b.from)}〜${b.endKnown ? hmOf(b.to) : ''}`, block: b }));
  const allDay = days.map(date => ({ date: shown(date), labels: dayBlocks(src, date, excludePlanId).allDay.map(labelOf) })).filter(a => a.labels.length > 0);
  return { rows: rows.slice(0, NOTICE_MAX), more: Math.max(0, rows.length - NOTICE_MAX), allDay: allDay.slice(0, NOTICE_MAX) };
}
