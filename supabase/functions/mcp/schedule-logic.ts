// MCP の、空き時間と重なりの道具（get_free_time・check_overlap・add_plan の知らせ。D55）の、DB や MCP に触れない部分。
// 数え方は、アプリと同じ src/overlap.ts を使う。npm:・jsr: の import を持たない（Node のテストが、そのまま読めるように）。
import { dayBlocks, freeTimes, hmOf, planOverlaps, titleOf, whatOf, type Block, type OverlapPlan, type OverlapSource } from '../../../src/overlap.ts';
import { hm2min } from '../../../src/plans.ts';
import { weekday, type Row } from './money-view.ts';

type Found = { date: string; block: Block }[];
/** まだ入っていないカレンダーと日（DB の関数 calendar_events_for_ai の missing） */
export type Missing = { calendar: string; date: string };

const allDayOf = (blocks: readonly Block[]): Row[] => blocks.map(b => ({ title: titleOf(b) }));
/** まだ入っていないカレンダーがあるときだけ、印を足す（なければ、答えの形は変えない） */
const mark = (view: Row, notImported: readonly string[] = []): Row => (notImported.length ? { ...view, not_imported: [...notImported] } : view);
const rowOf = (b: Block): Row => ({ from: hmOf(b.from), to: hmOf(b.to), what: whatOf(b) });

/** get_free_time: その日の空き（free）と、勤務中で会議のない時間（work_free） */
export function freeTimeView(src: OverlapSource, ds: string, opts: { dayStart?: string; dayEnd?: string; linkedJobIds: string[]; notImported?: readonly string[] }): Row {
  const day = dayBlocks(src, ds);
  const { free, workFree } = freeTimes(day, hm2min(opts.dayStart ?? '07:00'), hm2min(opts.dayEnd ?? '23:00'), opts.linkedJobIds);
  return mark({ date: ds, weekday: weekday(ds), all_day: allDayOf(day.allDay), free, work_free: workFree }, opts.notImported);
}

/** check_overlap: 指定した時間に重なるもの。個人の予定を入れるつもりで調べる。end を省くと1時間 */
export function overlapView(src: OverlapSource, ds: string, start: string, end?: string, notImported?: readonly string[]): Row {
  const plan = { id: '', title: '', start_date: ds, end_date: ds, start_time: start, end_time: end ?? null, done: false };
  const [mine] = dayBlocks({ plans: [plan], shifts: [], jobs: [], copies: [] }, ds).timed;
  const found = planOverlaps(src, plan);
  return mark({
    date: ds, from: hmOf(mine.from), to: hmOf(mine.to), overlap: found.length > 0,
    all_day: allDayOf(dayBlocks(src, ds).allDay), overlaps: found.map(f => rowOf(f.block)),
  }, notImported);
}

/** 予定を保存したあとに添える、重なりの一覧（add_plan・update_plan の overlaps） */
export const overlapRows = (found: Found): Row[] => found.map(f => ({ date: f.date, ...rowOf(f.block) }));

/** 予定を保存したあとに添える文。重なりがなければ空。日付が2つにまたがるときだけ、日付も書く */
export function overlapNote(found: Found): string {
  if (!found.length) return '';
  const dated = new Set(found.map(f => f.date)).size > 1;
  return `（重なり: ${found.map(({ date, block: b }) => `${dated ? `${date} ` : ''}${whatOf(b)}${hmOf(b.from)}〜${hmOf(b.to)}`).join('、')}）`;
}

/** get_free_time・check_overlap の答えに添える文。まだ入っていないカレンダーがなければ空 */
export const notImportedNote = (names: readonly string[]): string => (names.length ? `${names.join('・')} の予定は、この日はまだ入っていません。` : '');

/** 予定を保存したあとに知らせること。時刻のない予定は、何も知らせない */
export interface SavedCheck { found: Found; allDay: string[]; notImported: string[]; days: number }
/** 保存した予定（plan）の、初日と最終日を調べる */
export function savedCheck(src: OverlapSource, plan: OverlapPlan, missing: readonly Missing[]): SavedCheck {
  if (!plan.start_time && !plan.end_time) return { found: [], allDay: [], notImported: [], days: 0 };
  const days = [...new Set([plan.start_date, plan.end_date])];
  return {
    found: planOverlaps(src, plan, plan.id),
    allDay: [...new Set(days.flatMap(d => dayBlocks(src, d, plan.id).allDay.map(titleOf)))],
    notImported: [...new Set(missing.filter(m => days.includes(m.date)).map(m => m.calendar))],
    days: days.length,
  };
}
export const savedNotes = ({ found, allDay, notImported, days }: SavedCheck): string => overlapNote(found)
  + (allDay.length ? `（この日は終日の予定があります: ${allDay.join('・')}）` : '')
  + (notImported.length ? `（${notImported.join('・')} の予定は、${days > 1 ? 'まだ入っていない日があります' : 'この日はまだ入っていません'}）` : '');
