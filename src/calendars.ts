// 会社のカレンダーと、予定の写し（calendars・calendar_events。D55）の読み書き。
// - ほかのデータ（src/sync.ts の送信待ち・行の履歴）とは別に、直接読み書きする。だから、変えるには通信が要る
// - 読んだものは端末にも置き、電波がなくても見られるようにする。ログアウトで消す（src/auth.ts の reallyLogout）
// - 画面（React）は calendarStore を読む。DOM には触らないので、Node でテストできる
import type { SupabaseClient } from '@supabase/supabase-js';
import { createStore, type Store } from './store.ts';
import { loadTable } from './data.ts';
import { loadStored, store } from './sync.ts';
import { state } from './state.ts';
import type { CopyEvent } from './overlap.ts';
import { addDays, dayLabel, type EventInput } from './paste-parse.ts';
import type { CalendarEventRow, CalendarRow } from './rows.ts';

/** loadedAt: サーバーから読んだ時刻（ISO） */
export interface CalendarData { calendars: CalendarRow[]; events: CalendarEventRow[]; loadedAt: string }
/** data が空なら、まだ1度も読めていない。stale は、今の中身が古いかもしれない（端末の写し・読めなかった） */
export const calendarStore: Store<{ data: CalendarData | null; stale: boolean }> = createStore<{ data: CalendarData | null; stale: boolean }>({ data: null, stale: false });

/** カレンダーの設定で決める列 */
export type CalendarInput = Pick<CalendarRow, 'name' | 'color' | 'visible' | 'store_level' | 'ai_level' | 'job_id'>;

/** 端末の保存場所の名前（キーは maney:<接続先>:<利用者>:v2:calendars） */
export const CALENDARS_KEY = 'calendars';

type Supa = Pick<SupabaseClient, 'from' | 'rpc'>;
let supa: Supa | null = null;
/** 読み込みの番号。あとから始まった読み込み・保存・ログアウトがあれば、前の読み込みの結果は捨てる */
let turn = 0;

/** 起動するときに src/main.ts が1回呼ぶ */
export function initCalendars(client: Supa): void { supa = client; }
function need(): Supa {
  if (!supa) throw new Error('会社のカレンダー（src/calendars.ts）を、initCalendars の前に使いました');
  return supa;
}

/** 今の中身を変え、端末にも置く */
function keep(data: CalendarData, stale: boolean): void {
  store(CALENDARS_KEY, data);
  calendarStore.set({ data, stale });
}

/** 画面から消す（ログアウトしたとき）。端末の写しには触らない */
export function clearCalendars(): void {
  turn++;
  calendarStore.set({ data: null, stale: false });
}

/** 開いた直後: サーバーを待たずに、端末の写しを出す */
export function restoreCalendars(): void {
  const data = loadStored<CalendarData>(CALENDARS_KEY);
  if (data) calendarStore.set({ data, stale: true });
}

/** サーバーから読む。読めなければ、前の中身のまま古い印を付ける */
export async function loadCalendars(): Promise<void> {
  if (!state.currentUser) return;
  const mine = ++turn, userId = state.currentUser.id;
  const current = (): boolean => mine === turn && state.currentUser?.id === userId;
  try {
    const client = need();
    const [calendars, events] = await Promise.all([
      loadTable(client, 'calendars'), loadTable(client, 'calendar_events', undefined, ['date', 'id']),
    ]);
    if (current()) keep({ calendars: calendars as unknown as CalendarRow[], events: events as unknown as CalendarEventRow[], loadedAt: new Date().toISOString() }, false);
  } catch (e) {
    console.warn('会社のカレンダーを読めませんでした:', e);
    if (current()) calendarStore.set(s => ({ ...s, stale: true }));
  }
}

/** 保存できない理由（直し方の分かる文）。others は、ほかのカレンダー */
export function calendarProblem(i: CalendarInput, others: readonly CalendarRow[]): string | null {
  const name = i.name.trim();
  if (!name) return 'カレンダーの名前を入れてください';
  if ([...name].length > 20) return '名前は20文字までにしてください';
  if (others.some(c => c.name === name)) return '同じ名前のカレンダーがあります。別の名前にしてください';
  if (i.store_level === 'busy' && i.ai_level === 'title') return '名前を保存しないカレンダーは、AI に名前を見せられません';
  return null;
}

const GONE = 'このカレンダーは、もうありません。設定を開き直してください';

/** 足す（id が null）・直す。誤りの文を返す。成功なら null。送信待ちには入れないので、つながらなければ保存しない。
 *  直すときは、変えた列だけを渡す（ほかの列は送らない。別の端末でせばめた範囲を、古い中身で元に戻さないため） */
export async function saveCalendar(input: CalendarInput, id: null): Promise<string | null>;
export async function saveCalendar(changes: Partial<CalendarInput>, id: string): Promise<string | null>;
export async function saveCalendar(input: Partial<CalendarInput>, id: string | null): Promise<string | null> {
  const userId = state.currentUser?.id;
  const row = input.name === undefined ? input : { ...input, name: input.name.trim() };
  const list = calendarStore.get().data?.calendars ?? [];
  const table = need().from('calendars');
  const { data, error } = id
    ? await table.update(row).eq('id', id).select()
    : await table.insert({ ...row, position: list.reduce((max, c) => Math.max(max, c.position + 1), 0) }).select();
  const saved = (data as CalendarRow[] | null)?.[0];
  if (!error && !saved && id) { void loadCalendars(); return GONE; } // 別の端末で消されていた
  if (error || !saved) {
    console.warn('カレンダーを保存できませんでした:', error);
    return error?.code === '23505' ? '同じ名前のカレンダーがあります。別の名前にしてください' : '保存できませんでした。通信できるところで、もう一度試してください';
  }
  patch(userId, d => ({
    ...d,
    calendars: id ? d.calendars.map(c => (c.id === id ? saved : c)) : [...d.calendars, saved],
    // 予定ありだけにしたら、DB と同じく、入っている名前もすぐ消す
    events: saved.store_level === 'busy' ? d.events.map(e => (e.calendar_id === saved.id ? { ...e, title: null } : e)) : d.events,
  }));
  return null;
}

/** 消す。写しも一緒に消える（戻せない）。誤りの文を返す。成功なら null */
export async function deleteCalendar(id: string): Promise<string | null> {
  const userId = state.currentUser?.id;
  const { error } = await need().from('calendars').delete().eq('id', id).select('id');
  if (error) {
    console.warn('カレンダーを消せませんでした:', error);
    return '消せませんでした。通信できるところで、もう一度試してください';
  }
  patch(userId, d => ({ ...d, calendars: d.calendars.filter(c => c.id !== id), events: d.events.filter(e => e.calendar_id !== id) }));
  return null;
}

/** 保存できた変更を手元に重ねてから、サーバーの中身を読み直す。待つ間に利用者が替わっていたら（userId は頼んだ人）、何もしない */
function patch(userId: string | undefined, change: (d: CalendarData) => CalendarData): void {
  if (!state.currentUser || state.currentUser.id !== userId) return;
  const { data, stale } = calendarStore.get();
  keep(change(data ?? { calendars: [], events: [], loadedAt: new Date().toISOString() }), stale);
  void loadCalendars();
}

/** 読んだ時刻（ISO）→「11/12 8:05」（端末の時刻） */
export function asOf(loadedAt: string): string {
  const d = new Date(loadedAt);
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 重なりの計算（src/overlap.ts）に渡す形。非表示のカレンダーも含める（見落としを防ぐため） */
export function copiesOf(d: CalendarData | null): CopyEvent[] {
  if (!d) return [];
  const byId = new Map(d.calendars.map(c => [c.id, c]));
  return d.events.flatMap(e => {
    const c = byId.get(e.calendar_id);
    return c ? [{ date: e.date, start_time: e.start_time, end_time: e.end_time, title: e.title, calendar: c.name, job_id: c.job_id }] : [];
  });
}

// ---------- 予定の貼り付け（D55 の2つ目。読み取りは src/paste-parse.ts） ----------
/** 期間を丸ごと入れ替える。予定ありだけのカレンダーなら、名前は送らない（DB のトリガーは最後の備え） */
export async function replaceEvents(id: string, from: string, to: string, events: EventInput[]): Promise<{ deleted: number; inserted: number } | { error: string }> {
  const calendar = calendarStore.get().data?.calendars.find(c => c.id === id);
  if (!calendar) return { error: GONE };
  const sent = calendar.store_level === 'title' ? events : events.map(e => ({ ...e, title: null }));
  const { data, error, status } = await need().rpc('replace_calendar_events', { p_calendar_id: id, p_from: from, p_to: to, p_events: sent });
  if (error || !data) {
    console.warn('会社の予定を入れ替えられませんでした:', error);
    if (error?.code === '42501') return { error: GONE };
    // 答えが届かない・サーバーの側で止まった: 入ったあとかもしれない。同じ中身で入れ替えるだけなので、押し直してよい
    // supabase-js は、答えが届かないとき code を空にする
    if (!error || !error.code || status >= 500) { void loadCalendars(); return { error: UNSURE }; }
    return { error: error.code === '22023' && error.message ? `入れ替えられませんでした（${error.message}）` : '入れ替えられませんでした。少し待って、もう一度試してください' };
  }
  void loadCalendars();
  return { deleted: data.deleted, inserted: data.inserted };
}

const UNSURE = '入ったかどうか分かりません。通信できるところで、もう一度押してください（2回押しても、同じ中身になるだけです）';
/** 番号の印と、使われてからの秒数。前の DB は返さないので、そのときは項目ごと付けない */
const marks = (d: { issue_id?: unknown; used_seconds_ago?: unknown }): { issueId?: string; usedSecondsAgo?: number } => ({
  ...(typeof d.issue_id === 'string' ? { issueId: d.issue_id } : {}),
  ...(typeof d.used_seconds_ago === 'number' ? { usedSecondsAgo: d.used_seconds_ago } : {}),
});

/** 会社の PC のページで使う番号を出す（10分・1回）。前の番号は使えなくなる。issueId は番号ごとの印（前の DB では返らない） */
export async function createPasteCode(id: string): Promise<{ code: string; secondsLeft: number; issueId?: string } | { error: string }> {
  const { data, error } = await need().rpc('create_paste_code', { p_calendar_id: id });
  if (error || !data) {
    console.warn('番号を出せませんでした:', error);
    return { error: error?.code === '42501' ? GONE : '番号を出せませんでした。通信できるところで、もう一度試してください' };
  }
  return { code: data.code, secondsLeft: data.seconds_left, ...marks(data) };
}

/** issueId: どの番号の様子か。usedSecondsAgo: 使われてからの秒数（どちらも、前の DB では返らない） */
export type PasteCodeStatus =
  | { state: 'waiting'; calendarId: string; secondsLeft: number; issueId?: string }
  | { state: 'used'; calendarId: string; from: string; to: string; deleted: number; inserted: number; issueId?: string; usedSecondsAgo?: number }
  | { state: 'expired' } | { state: 'none' };
/** 出した番号の様子。読めなければ null（つながらないだけなので、番号は使えるかもしれない） */
export async function pasteCodeStatus(): Promise<PasteCodeStatus | null> {
  const { data, error } = await need().rpc('get_paste_code_status');
  if (error || !data) return null;
  if (data.state === 'waiting') return { state: 'waiting', calendarId: data.calendar_id, secondsLeft: data.seconds_left, ...marks(data) };
  if (data.state === 'used') return { state: 'used', calendarId: data.calendar_id, from: data.from, to: data.to, deleted: data.deleted, inserted: data.inserted, ...marks(data) };
  return { state: data.state === 'expired' ? 'expired' : 'none' };
}

/** 写しが入っている期間（終わりの日を含む）。DB の形は '{[2026-12-21,2026-12-28),…}'（終わりの日を含まない）。古い写しには列がない */
export const coveredRanges = (covered: string | undefined): [string, string][] =>
  [...(covered ?? '').matchAll(/\[(\d{4}-\d{2}-\d{2}),(\d{4}-\d{2}-\d{2})\)/g)].map(m => [m[1], addDays(m[2], -1)]);

const spanLabel = ([from, to]: [string, string]): string => (from === to ? dayLabel(from) : `${dayLabel(from)}〜${dayLabel(to)}`);
/** 一覧に出す、入っている期間。low: 今日の分が入っていない（色を変える）。1度も入れていなければ、まだ使っていないとみなす */
export function coveredLabel(covered: string | undefined, today: string): { text: string; low: boolean } {
  const all = coveredRanges(covered), now = all.find(([from, to]) => from <= today && today <= to), later = all.filter(([from]) => from > today).map(spanLabel).join('・');
  if (now) return { text: `${dayLabel(now[1])} まで入っています${later ? `（ほかに ${later}）` : ''}`, low: false };
  if (later) return { text: `${later} だけ入っています`, low: true };
  return all.length ? { text: '今日からは、まだ入っていません', low: true } : { text: 'まだ入っていません', low: false };
}

/** days のうち、写しがまだ入っていないカレンダーと日。1度も入れていないカレンダーは出さない。非表示のカレンダーは出す（見落としを防ぐため） */
export function notImported(d: CalendarData | null, days: readonly string[]): { name: string; days: string[] }[] {
  return (d?.calendars ?? []).flatMap(c => {
    const ranges = coveredRanges(c.covered), left = ranges.length ? days.filter(ds => !ranges.some(([from, to]) => from <= ds && ds <= to)) : [];
    return left.length ? [{ name: c.name, days: left }] : [];
  });
}
