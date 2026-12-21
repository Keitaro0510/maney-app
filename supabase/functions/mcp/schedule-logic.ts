// MCP の、空き時間と重なりの道具（get_free_time・check_overlap・add_plan の知らせ。D55）の、DB や MCP に触れない部分。
// 数え方は、アプリと同じ src/overlap.ts を使う。npm:・jsr: の import を持たない（Node のテストが、そのまま読めるように）。
import { dayBlocks, freeTimes, hmOf, planOverlaps, titleOf, whatOf, type Block, type OverlapSource } from '../../../src/overlap.ts';
import { hm2min } from '../../../src/plans.ts';
import { weekday, type Row } from './money-view.ts';

type Found = { date: string; block: Block }[];

const allDayOf = (blocks: readonly Block[]): Row[] => blocks.map(b => ({ title: titleOf(b) }));
const rowOf = (b: Block): Row => ({ from: hmOf(b.from), to: hmOf(b.to), what: whatOf(b) });

/** get_free_time: その日の空き（free）と、勤務中で会議のない時間（work_free） */
export function freeTimeView(src: OverlapSource, ds: string, opts: { dayStart?: string; dayEnd?: string; linkedJobIds: string[] }): Row {
  const day = dayBlocks(src, ds);
  const { free, workFree } = freeTimes(day, hm2min(opts.dayStart ?? '07:00'), hm2min(opts.dayEnd ?? '23:00'), opts.linkedJobIds);
  return { date: ds, weekday: weekday(ds), all_day: allDayOf(day.allDay), free, work_free: workFree };
}

/** check_overlap: 指定した時間に重なるもの。個人の予定を入れるつもりで調べる。end を省くと1時間 */
export function overlapView(src: OverlapSource, ds: string, start: string, end?: string): Row {
  const plan = { id: '', title: '', start_date: ds, end_date: ds, start_time: start, end_time: end ?? null, done: false };
  const [mine] = dayBlocks({ plans: [plan], shifts: [], jobs: [], copies: [] }, ds).timed;
  const found = planOverlaps(src, plan);
  return {
    date: ds, from: hmOf(mine.from), to: hmOf(mine.to), overlap: found.length > 0,
    all_day: allDayOf(dayBlocks(src, ds).allDay), overlaps: found.map(f => rowOf(f.block)),
  };
}

/** 予定を保存したあとに添える、重なりの一覧（add_plan・update_plan の overlaps） */
export const overlapRows = (found: Found): Row[] => found.map(f => ({ date: f.date, ...rowOf(f.block) }));

/** 予定を保存したあとに添える文。重なりがなければ空。日付が2つにまたがるときだけ、日付も書く */
export function overlapNote(found: Found): string {
  if (!found.length) return '';
  const dated = new Set(found.map(f => f.date)).size > 1;
  return `（重なり: ${found.map(({ date, block: b }) => `${dated ? `${date} ` : ''}${whatOf(b)}${hmOf(b.from)}〜${hmOf(b.to)}`).join('、')}）`;
}
