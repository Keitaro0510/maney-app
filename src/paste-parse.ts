// 貼った会社の予定の文を、1行ずつ読む（D55 の2つ目）。アプリ（src/screens/calendar-paste.tsx）と、会社の PC のページ（src/paste-main.tsx）が同じものを使う
// - 1行に1件。「日付 時刻-時刻 名前」「日付 終日 名前」「日付 なし」だけを読む。迷う書き方は推測せず、読めない行（bad）にする
// - DOM・通信・今の時刻には触らない（今日は、渡してもらう）。日付は 'YYYY-MM-DD' のまま計算する
import type { CalendarLevel } from './rows.ts';

/** 読めた1行。line は 0 から。none は「なし」の行（予定がない日） */
export interface PasteRow { line: number; date: string; kind: 'none' | 'allday' | 'timed'; start: string | null; end: string | null; title: string | null }
export interface BadLine { line: number; raw: string; why: string }
/** 貼った文と期間から決まる、画面に出すもの全部。problem は、入れ替えられない理由（なければ null） */
export interface PasteState {
  /** 何も貼っていない */
  empty: boolean;
  rows: PasteRow[]; bad: BadLine[];
  /** 入れ替える期間（読めた行がなければ ''） */
  from: string; to: string;
  /** 期間の中の予定と、期間の外で入れない予定 */
  events: PasteRow[]; outside: PasteRow[];
  /** 期間の全部の日と、そのうち1行もない日 */
  days: string[]; missing: string[];
  problem: string | null;
  /** 読んだ日（年のない日付と、一覧の日の書き方に使う） */
  today: string;
}
/** DB の関数に渡す1件 */
export interface EventInput { date: string; start_time: string | null; end_time: string | null; title: string | null }

export const MAX_DAYS = 62;
/** 入れ替えられる日。今日から何日前・何日後まで（DB の paste_calendar_events と同じ） */
const BACK_DAYS = 31, AHEAD_DAYS = 366, HALF_YEAR = 182;
const MAX_EVENTS = 1000, MAX_TITLE = 40, DAY = 86400000;
const WEEKDAYS = '日月火水木金土';

// ---------- 日付（端末の時刻のずれに左右されないように、UTC で数える） ----------
const pad = (n: number): string => String(n).padStart(2, '0');
const toMs = (ds: string): number => Date.parse(`${ds}T00:00:00Z`);
const toDs = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
export const addDays = (ds: string, n: number): string => toDs(toMs(ds) + n * DAY);
const gap = (a: string, b: string): number => Math.round((toMs(b) - toMs(a)) / DAY);
const weekday = (ds: string): number => new Date(toMs(ds)).getUTCDay();
const md = (ds: string): string => `${+ds.slice(5, 7)}/${+ds.slice(8)}`;
/** 12/22(火)。today を渡すと、今日から半年より離れた日には年も付ける（2027/6/22(火)。年のない日付は、いちばん近い日と読むため） */
export const dayLabel = (ds: string, today?: string): string =>
  `${today && Math.abs(gap(today, ds)) > HALF_YEAR ? `${ds.slice(0, 4)}/` : ''}${md(ds)}(${WEEKDAYS[weekday(ds)]})`;
/** ない日（2/30 など）は null */
function realDate(y: number, m: number, d: number): string | null {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? toDs(t.getTime()) : null;
}

// ---------- 1行の読み取り ----------
const TIME = String.raw`(\d{1,2})(?::(\d{2})|時(?:(半)|(\d{1,2})分)?)`;
const SEP = String.raw`\s*(?:[-‐–—−~〜]|から)\s*`;
const DATE_RE = /^(?:(\d{4})[/\-年](\d{1,2})[/\-月](\d{1,2})日?|(\d{1,2})[/月](\d{1,2})日?)(?!\d)\s*(?:\(([日月火水木金土])(?:曜日?)?\)|([日月火水木金土])(?:曜日?)?(?=\s|\d))?\s*/;
const TIME_RE = new RegExp(String.raw`^${TIME}${SEP}${TIME}(?![\d:])\s*(.*)$`);
/** 時刻のあとに、午前・午後が付いている（PMO のような名前は、名前として読む） */
const HALF_DAY_RE = /^\(?(?:[ap]\.?m\.?(?![a-z])|午前|午後)/i;
/** 時刻のあとに、もう1つ時間が書いてある（2件目をなくさない） */
const SECOND_TIME_RE = new RegExp(`(?:^|${TIME})${SEP}${TIME}`);
/** 名前の中に、別の日の予定が書いてある（写すときに改行が消えて、行がつながった） */
const JOINED_RE = new RegExp(String.raw`(?:^|\s)(?:\d{4}[/\-年])?\d{1,2}[/\-月]\d{1,2}日?(?!\d)\s*(?:\(?[日月火水木金土](?:曜日?)?\)?)?\s*(?:終日|(?:予定)?なし|${TIME})`);
/** 名前の所に2件目が隠れていれば、読まない。「予定ありだけ」のカレンダーでは名前が見えず、消えたことに気づけないため */
const hidesAnother = (title: string): boolean => SECOND_TIME_RE.test(title) || JOINED_RE.test(title);
/** 目に見えない文字（幅のない空白・書く向きの印）。写したときに混ざる */
const HIDDEN_RE = /[\u200b\u200e\u200f\u202a-\u202e\u2060\ufeff]/g;

const minutes = (h: string, colon?: string, half?: string, min?: string): number => {
  const m = half ? 30 : Number(colon ?? min ?? 0);
  return m < 60 ? Number(h) * 60 + m : NaN;
};
const hm = (min: number): string => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
const titleOf = (s: string | undefined): string | null => [...(s ?? '').trim()].slice(0, MAX_TITLE).join('').trim() || null;

/** 1行を読む。飛ばす行（空・コードの囲み）は null、読めなければ理由の文 */
function readLine(raw: string, today: string): Omit<PasteRow, 'line'> | string | null {
  const s = raw.normalize('NFKC').replace(HIDDEN_RE, '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().replace(/^[-*•・]\s*/, '');
  if (!s || s.startsWith('```')) return null;
  const m = DATE_RE.exec(s);
  if (!m) return '日付が読めません';
  const month = Number(m[2] ?? m[4]), day = Number(m[3] ?? m[5]), said = m[6] ?? m[7], year = Number(today.slice(0, 4));
  const date = m[1] ? realDate(Number(m[1]), month, day)
    : [year - 1, year, year + 1].map(y => realDate(y, month, day)).filter(d => d !== null).sort((a, b) => Math.abs(gap(today, a)) - Math.abs(gap(today, b)))[0];
  if (!date) return '日付が読めません';
  const real = WEEKDAYS[weekday(date)];
  if (said && said !== real) return `曜日が合いません（${md(date)} は${real}曜）`;

  const rest = s.slice(m[0].length);
  if (/^(?:予定)?なし$/.test(rest)) return { date, kind: 'none', start: null, end: null, title: null };
  const allDay = /^終日(?:\s+(.*))?$/.exec(rest);
  if (allDay && hidesAnother(allDay[1] ?? '')) return '時刻が読めません';
  if (allDay) return { date, kind: 'allday', start: null, end: null, title: titleOf(allDay[1]) };
  const t = TIME_RE.exec(rest);
  if (!t || HALF_DAY_RE.test(t[9]) || hidesAnother(t[9])) return '時刻が読めません';
  const start = minutes(t[1], t[2], t[3], t[4]), end = minutes(t[5], t[6], t[7], t[8]);
  if (!(start < 1440 && end <= 1440)) return '時刻が読めません'; // 60分以上（NaN）も、ここで止まる
  if (end <= start) return '終わりが始まりより後になっていません。日をまたぐ予定は、2行に分けてください';
  return { date, kind: 'timed', start: hm(start), end: hm(end), title: titleOf(t[9]) };
}

// ---------- 行の区切り（欄の中の場所と、行の番号を合わせる） ----------
interface Line { start: number; end: number; next: number }
function linesOf(text: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  for (const m of text.matchAll(/\r\n|\n|\r/g)) { lines.push({ start, end: m.index, next: m.index + m[0].length }); start = m.index + m[0].length; }
  lines.push({ start, end: text.length, next: text.length });
  return lines;
}
/** 欄の中で、その行を選ぶ範囲。もうない行は、最後 */
export function lineRange(text: string, line: number): [number, number] {
  const l = linesOf(text)[line];
  return l ? [l.start, l.end] : [text.length, text.length];
}
/** その行を外した文 */
export function dropLine(text: string, line: number): string {
  const lines = linesOf(text), l = lines[line];
  if (!l) return text;
  return line === lines.length - 1 && line > 0 ? text.slice(0, lines[line - 1].end) : text.slice(0, l.start) + text.slice(l.next);
}

// ---------- 画面に出すもの・送るもの ----------
/** 貼った文を読む。from・to は、画面で期間を変えたときだけ渡す */
export function pasteState(text: string, today: string, from?: string, to?: string): PasteState {
  const lines = linesOf(text).map(l => text.slice(l.start, l.end)), read = lines.map(raw => readLine(raw, today));
  // 予定と「なし」が同じ日にあれば、どちらが正しいか分からない
  const busy = new Set(read.flatMap(r => (r && typeof r === 'object' && r.kind !== 'none' ? [r.date] : [])));
  const rows: PasteRow[] = [], bad: BadLine[] = [];
  read.forEach((r, line) => {
    const why = typeof r === 'string' ? r : r?.kind === 'none' && busy.has(r.date) ? '同じ日に予定があります' : null;
    if (why) bad.push({ line, raw: lines[line].trim(), why });
    else if (r && typeof r === 'object') rows.push({ line, ...r });
  });

  const dates = rows.map(r => r.date).sort(), first = from || dates[0] || '', last = to || dates.at(-1) || '';
  const length = first && last ? gap(first, last) + 1 : 0, okay = length >= 1 && length <= MAX_DAYS;
  const inside = (r: PasteRow): boolean => r.date >= first && r.date <= last;
  const planned = rows.filter(r => r.kind !== 'none'), events = planned.filter(inside);
  const days = okay ? Array.from({ length }, (_, i) => addDays(first, i)) : [], written = new Set(rows.map(r => r.date));
  const empty = !text.trim();
  const problem = empty ? null
    : bad.length ? `読めない行が${bad.length}件あります。直すか、外してください`
    : !rows.length ? '読める行がありません'
    : length < 1 ? '終わりの日を、始まりの日より後にしてください'
    : !okay ? `一度に入れ替えられるのは${MAX_DAYS}日分までです`
    : first < addDays(today, -BACK_DAYS) || last > addDays(today, AHEAD_DAYS) ? `入れ替えられるのは、${BACK_DAYS}日前から1年後までの日です`
    : events.length > MAX_EVENTS ? `一度に入れられるのは${MAX_EVENTS}件までです` : null;
  return { empty, rows, bad, from: first, to: last, events, outside: planned.filter(r => !inside(r)), days, missing: days.filter(d => !written.has(d)), problem, today };
}

/** 前の文の予定が、1つでも残っているか。残っていなければ別の一覧に貼りかえたので、画面で変えた期間は使わない（前の週の予定を消さないように） */
export function sameList(before: string, after: string, today: string): boolean {
  const keys = (text: string): string[] => pasteState(text, today).rows.map(r => [r.date, r.kind, r.start, r.end, r.title].join('|'));
  const old = new Set(keys(before));
  return keys(after).some(k => old.has(k));
}

/** 送る形にする。「予定ありだけ」のカレンダーなら、ここで名前を捨てる（端末から出さない） */
export const toEvents = (p: PasteState, level: CalendarLevel): EventInput[] =>
  p.events.map(r => ({ date: r.date, start_time: r.start, end_time: r.end, title: level === 'title' ? r.title : null }));

const MISSING_MAX = 6;
/** 期間の中の、行のない日を知らせる文。なければ空 */
export function missingText({ missing, today }: PasteState): string {
  if (!missing.length) return '';
  const more = missing.length - MISSING_MAX;
  return `行のない日: ${missing.slice(0, MISSING_MAX).map(d => dayLabel(d, today)).join('・')}${more > 0 ? ` ほか${more}日` : ''}。この日の予定はなくなります。`;
}

/** 会社の AI に渡す「お願い文」。期間は次の月曜から日曜。names: 短い名前も書かせる */
export function requestText(today: string, names: boolean): string {
  const monday = addDays(today, (8 - weekday(today)) % 7 || 7), d = (n: number): string => md(addDays(monday, n));
  return [
    `来週（${d(0)}〜${d(6)}）の私の予定を、次の形だけで出してください。`,
    `${d(0)} 10:00-11:00${names ? ' 定例' : ''}`,
    `${d(1)} 終日${names ? ' 研修' : ''}`,
    `${d(2)} なし`,
    '・1行に1件。前置きや説明は書かない',
    '・予定のない日は「なし」と書き、どの日も1行は書く',
    names ? '・名前は10文字までの短い言い方にする。参加者・場所・資料は書かない' : '・会議の名前・参加者・場所・資料は書かない',
    '・日をまたぐ予定は、日ごとに分ける',
  ].join('\n');
}
