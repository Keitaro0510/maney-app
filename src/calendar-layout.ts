// 時間の枠の計算（D55 の3つ目。設計 docs/superpowers/specs/2026-12-23-calendar-views-design.md）。
// 日付の並び・前へ次への幅・四角の横の並べ方・15分きざみ・四角の組み立て・動かしたときの知らせの文。
// 画面も DOM も保存も使わない（Node で試す。tests/calendar-layout.test.mjs）。色は呼ぶ側が決めて渡す
import { planTimeOnDay, hm2min } from './plans.ts';
import { DAYS } from './dates.ts';

/** カレンダーの表示。list は今の「選んだ日の中身」、ほかは時間の枠の日数 */
export type CalView = 'list' | '1' | '3' | '7';
/** 1時間の高さ（px） */
export const HOUR_PX: Record<Exclude<CalView, 'list'>, number> = { 1: 52, 3: 52, 7: 46 };
/** 終わりの時刻の上限（23:59）。24:00 は時刻の入力欄で表せないので作らない */
export const LAST_MIN = 1439;
const DAY_MIN = 1440;
const STEP = 15;

const ms = (ds: string): number => { const [y, m, d] = ds.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const dsOf = (t: number): string => new Date(t).toISOString().slice(0, 10);
const parts = (ds: string): { y: number; m: number; d: number; w: number } => {
  const t = new Date(ms(ds));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), w: t.getUTCDay() };
};

/** 'YYYY-MM-DD' に n 日足す（時差・夏時間に左右されないように UTC で数える） */
export const addDay = (ds: string, n: number): string => dsOf(ms(ds) + n * 86400000);

/** 表示に並べる日。1日（と一覧）は選んだ日、3日は選んだ日から3日、週は選んだ日の週（日曜はじまり） */
export function viewDays(sel: string, view: CalView): string[] {
  if (view === '3') return [0, 1, 2].map(i => addDay(sel, i));
  if (view === '7') { const sun = addDay(sel, -parts(sel).w); return [0, 1, 2, 3, 4, 5, 6].map(i => addDay(sun, i)); }
  return [sel];
}

/** 前へ・次へで動く幅 */
export const stepOf = (view: CalView): number | 'month' => (view === 'list' ? 'month' : Number(view));

/** 終日の段に出す札の数 */
export const chipLimit = (view: CalView): number => (view === '7' ? 3 : 4);

/** 時間の枠の見出し。1日は「11月12日（木）・今日」、何日かは「11月8日〜14日」（月・年をまたぐときだけ書き足す） */
export function rangeTitle(days: readonly string[], today: string): string {
  const a = parts(days[0]);
  if (days.length === 1) return `${a.m}月${a.d}日（${DAYS[a.w]}）${days[0] === today ? '・今日' : ''}`;
  const b = parts(days[days.length - 1]);
  return `${a.m}月${a.d}日〜${b.y !== a.y ? `${b.y}年${b.m}月` : b.m !== a.m ? `${b.m}月` : ''}${b.d}日`;
}

/** 重なる四角を横に並べる。重なっているかたまりごとに、空いた列へ順に入れる（端が接するだけなら重ならない）。始まりの早い順（同じなら長い順） */
export function packColumns<T extends { from: number; to: number }>(items: readonly T[]): { item: T; col: number; cols: number }[] {
  const sorted = [...items].sort((x, y) => x.from - y.from || y.to - x.to);
  const out: { item: T; col: number; cols: number }[] = [];
  let group: { item: T; col: number; cols: number }[] = [], ends: number[] = [], groupEnd = -1;
  const close = (): void => { group.forEach(g => { g.cols = ends.length; }); out.push(...group); group = []; ends = []; };
  for (const item of sorted) {
    if (group.length && item.from >= groupEnd) close();
    let col = ends.findIndex(e => e <= item.from);
    if (col < 0) { col = ends.length; ends.push(0); }
    ends[col] = item.to;
    group.push({ item, col, cols: 0 });
    groupEnd = group.length === 1 ? item.to : Math.max(groupEnd, item.to);
  }
  if (group.length) close();
  return out;
}

const snap = (delta: number): number => Math.round(delta / STEP) * STEP || 0;

/** 動かす。動かした量を15分きざみにし（10:10 の予定は 10:25 などへ）、長さを保って 0:00〜23:59 に収める。
 *  端では目盛りの上で止める: 上は 0:00、下は終わりが 23:59 を超えないいちばん下の15分（22:00〜23:00 → 22:45〜23:45。D55） */
export function moveSpan(o: { from: number; to: number }, delta: number): { from: number; to: number } {
  const step = snap(delta);
  if (!step) return { from: o.from, to: o.to }; // 動かした量が 0 なら、そのまま（24時まである四角を 23:59 に寄せない）
  const dur = o.to - o.from;
  const bottom = Math.floor((LAST_MIN - dur) / STEP) * STEP;
  // 下へ動かすときは、もう下がれない予定を上へ戻さない（24時まである四角や、長い予定）
  const from = step > 0 ? Math.max(o.from, Math.min(o.from + step, bottom)) : Math.max(0, o.from + step);
  return { from, to: from + dur };
}

/** 長さを変える。終わりだけを15分きざみで動かし、15分より短くせず、23:59 を超えない */
export function resizeEnd(o: { from: number; to: number }, delta: number): { from: number; to: number } {
  return { from: o.from, to: Math.min(LAST_MIN, Math.max(o.from + STEP, o.to + snap(delta))) };
}

/** 払う速さ（px/ms。左がマイナス）。離す前の win ms の動きだけで測る（押したまま止まってから速く払っても届く） */
export function flickSpeed(pts: readonly { x: number; t: number }[], now: number, win = 100): number {
  const recent = pts.filter(p => now - p.t <= win);
  if (recent.length < 2) return 0;
  const a = recent[0], b = recent[recent.length - 1];
  return (b.x - a.x) / Math.max(b.t - a.t, 1);
}

/** 払いが届いたか。幅の22%を超えたか、30px を超えて同じ向きに 0.5px/ms より速く払ったか */
export function swipeGo(dx: number, w: number, speed: number): boolean {
  return Math.abs(dx) > w * 0.22 || (Math.abs(dx) > 30 && Math.abs(speed) > 0.5 && Math.sign(speed) === Math.sign(dx));
}

/** 空いた所を押したときの枠。30分きざみの位置に1時間（始まりは 23:00 まで） */
export function slotSpan(min: number): { from: number; to: number } {
  const from = Math.min(Math.max(0, Math.floor(min / 30) * 30), 23 * 60);
  return { from, to: Math.min(from + 60, LAST_MIN) };
}

// ---------- 四角の組み立て ----------

/** 予定（自分のものも相手のものも）。color は CSS の色 */
export interface GridPlan { id: string; title: string; start_date: string; end_date: string; start_time: string | null; end_time: string | null; color: string; done: boolean }
/** シフト。title はバイト先の名前、color はバイト先の色 */
export interface GridShift { id: string; date: string; jobId: string | null; title: string; start_time: string; end_time: string; color: string }
/** 会社の予定の写し。title が空なら「予定あり」。calendar はカレンダーの名前、color はカレンダーの色 */
export interface GridCopy { key: string; date: string; start_time: string | null; end_time: string | null; title: string | null; calendar: string; color: string }
export type BlockKind = 'plan' | 'shift' | 'band' | 'copy';
/** 時間の枠の四角。from・to は 0時からの分。endKnown が false なら、終わりの時刻がない（1時間とみなした）予定 */
export interface GridBlock {
  key: string; kind: BlockKind; id: string | null; date: string; from: number; to: number; endKnown: boolean;
  title: string; color: string; movable: boolean; done: boolean; calendar: string | null;
}
export interface GridDay { blocks: { item: GridBlock; col: number; cols: number }[]; bands: GridBlock[]; allDayPlans: GridPlan[]; allDayCopies: GridCopy[] }

/** 終わりの時刻がない予定は、1時間とみなす（src/overlap.ts と同じ） */
const ASSUME = 60;

/** 予定のその日の時間。終日なら 'allDay'、その日に時間を使わなければ null。movable は、ドラッグで動かせるか */
function planSpan(p: GridPlan, ds: string): { from: number; to: number; endKnown: boolean; movable: boolean } | 'allDay' | null {
  const { start, end } = planTimeOnDay(p, ds);
  if (!start && !end) return 'allDay';
  if (!start) return hm2min(end) > 0 ? { from: 0, to: hm2min(end), endKnown: true, movable: false } : null; // 何日もある予定の最終日
  const from = hm2min(start), to = hm2min(end);
  if (p.start_date !== p.end_date) return { from, to: DAY_MIN, endKnown: true, movable: false }; // 初日
  if (!end || to === from) return { from, to: Math.min(from + ASSUME, DAY_MIN), endKnown: false, movable: true };
  return to > from ? { from, to, endKnown: true, movable: true } : { from, to: DAY_MIN, endKnown: true, movable: false }; // 終わりが前なら24時まで（古いデータ）
}

/** その日の時間の枠に出すもの。linkedJobIds のバイト先のシフトは後ろの帯（readOnly のときは帯にしない）。readOnly ならどれも動かさない */
export function gridDay(input: { plans: readonly GridPlan[]; shifts: readonly GridShift[]; copies: readonly GridCopy[]; linkedJobIds: readonly string[]; readOnly: boolean }, ds: string): GridDay {
  const blocks: GridBlock[] = [], bands: GridBlock[] = [], allDayPlans: GridPlan[] = [], allDayCopies: GridCopy[] = [];
  const own = !input.readOnly;
  for (const p of input.plans) {
    if (ds < p.start_date || ds > p.end_date) continue;
    const span = planSpan(p, ds);
    if (span === 'allDay') allDayPlans.push(p);
    else if (span) blocks.push({ key: `p:${p.id}`, kind: 'plan', id: p.id, date: ds, ...span, movable: own && span.movable, title: p.title, color: p.color, done: p.done, calendar: null });
  }
  for (const s of input.shifts) {
    if (s.date !== ds) continue;
    const from = hm2min(s.start_time), end = hm2min(s.end_time), band = own && !!s.jobId && input.linkedJobIds.includes(s.jobId);
    const b: GridBlock = { key: `${band ? 'b' : 's'}:${s.id}`, kind: band ? 'band' : 'shift', id: s.id, date: ds, from, to: end > from ? end : DAY_MIN, endKnown: true,
      title: s.title, color: s.color, movable: own && !band, done: false, calendar: null };
    (band ? bands : blocks).push(b);
  }
  for (const c of input.copies) {
    if (c.date !== ds) continue;
    if (!c.start_time || !c.end_time) { allDayCopies.push(c); continue; }
    blocks.push({ key: `c:${c.key}`, kind: 'copy', id: null, date: ds, from: hm2min(c.start_time), to: hm2min(c.end_time), endKnown: true,
      title: c.title || '予定あり', color: c.color, movable: false, done: false, calendar: c.calendar });
  }
  return { blocks: packColumns(blocks), bands, allDayPlans, allDayCopies };
}

// ---------- 知らせの文 ----------

const hm = (m: number): string => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;

/** 動かしたときの知らせ。overlaps は重なったものの呼び名（2つまで書く）、missing はその日がまだ入っていないカレンダーの名前 */
export function dropMessage(m: { date: string; from: number; to: number; resized: boolean; overlaps: readonly string[]; missing: readonly string[] }): string {
  const p = parts(m.date);
  let s = `${p.m}/${p.d}(${DAYS[p.w]}) ${hm(m.from)}〜${hm(m.to)} に${m.resized ? 'しました' : '動かしました'}`;
  if (m.overlaps.length) s += `。${m.overlaps.slice(0, 2).join('・')}${m.overlaps.length > 2 ? `ほか${m.overlaps.length - 2}件` : ''}と重なっています`;
  if (m.missing.length) s += `。${m.missing.join('・')} は、この日がまだ入っていません`;
  return s;
}
