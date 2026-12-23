// カレンダーの時間の枠（1日・3日・週。D55 の3つ目。設計 docs/superpowers/specs/2026-12-23-calendar-views-design.md）。
// 見た目は見本 docs/design/calendar-views-mock.html の grid・colItems・evHtml。並べ方の計算は src/calendar-layout.ts
// - 自分の予定とシフトは塗り、会社の写しは薄い色（見るだけ）。結び付けたバイト先のシフトは、後ろの帯
// - 予定を押すと直すシート、シフトと帯の札はシフトを直すシート、写しと相手の予定は見るだけのシート
// - 空いた所は、1回目で「＋ 新しい予定」の枠、2回目でその時刻の予定のシート
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { flushSync } from 'react-dom';
import { rowsOf, saveRows } from '../sync.ts';
import { toast } from '../ui.ts';
import { updatePlan, toDbTime } from '../plans.ts';
import { planOverlaps, shiftOverlaps, labelOf } from '../overlap.ts';
import { getToday, getNow, ds2d, DAYS, hhmm } from '../dates.ts';
import { allJobs, allShifts, jobName, shiftContent } from '../shifts.ts';
import { jobColorById, planColor, calendarTone } from '../palette.ts';
import { calendarStore, notImported, copiesOf } from '../calendars.ts';
import { getHoliday } from '../holidays.ts';
import * as MoneyTasks from '../tasks.ts';
import { taskRows, openTaskSheet } from './tasks.tsx';
import { openPlanModal, openPlanEdit } from './plans.tsx';
import { openShiftModal, openShiftEdit } from './shift.tsx';
import { openLedgerModal } from './ledger.tsx';
import { moneyOnDay } from './calendar-money.ts';
import { useShow } from './calendar-show.tsx';
import {
  HOUR_PX, viewDays, rangeTitle, chipLimit, slotSpan, gridDay, moveSpan, resizeEnd, dropMessage, addDay, flickSpeed, swipeGo,
  type CalView, type GridPlan, type GridShift, type GridCopy, type GridBlock,
} from '../calendar-layout.ts';
import type { SharedCalendar } from '../share.ts';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import { BottomSheet, GlassButton, Icon, cssVars, fmt } from '../react/parts.tsx';
import type { IconName } from '../react/icons.tsx';

type GridView = Exclude<CalView, 'list'>;

// ---------- 見るだけのシートと、足すシート ----------
interface Peek { title: string; time: string; from: string; note: string; color: string }
const peekStore = createStore<{ open: boolean; seq: number; item: Peek | null }>({ open: false, seq: 0, item: null });
const openPeek = (item: Peek): void => peekStore.set(s => ({ open: true, seq: s.seq + 1, item }));
const closePeek = (): void => peekStore.set(s => (s.open ? { ...s, open: false } : s));
const addStore = createStore<{ open: boolean; ds: string }>({ open: false, ds: '' });
const closeAdd = (): void => addStore.set(s => (s.open ? { ...s, open: false } : s));
const ADDS: { kind: 'plan' | 'shift' | 'ledger'; name: string; label: string; icon: IconName }[] = [
  { kind: 'plan', name: '予定', label: '予定を足す', icon: 'calplus' },
  { kind: 'shift', name: 'シフト', label: 'シフトを足す', icon: 'shift' },
  { kind: 'ledger', name: '支出', label: '支出を記録', icon: 'plus' },
];

/** 時間の枠のシート（見るだけのシート #cal-peek と、足すシート #cal-add-sheet）。アプリの枠が置く */
export function TimeGridSheets() {
  const p = useStore(peekStore), a = useStore(addStore);
  const add = (kind: 'plan' | 'shift' | 'ledger'): void => {
    closeAdd();
    if (kind === 'plan') openPlanModal(a.ds);
    else if (kind === 'shift') openShiftModal(a.ds);
    else openLedgerModal(a.ds);
  };
  const it = p.item;
  return <>
    <BottomSheet open={p.open} onClose={closePeek} title="予定（見るだけ）" id="cal-peek"
      right={<GlassButton icon="check" tint label="閉じる" id="cal-peek-done" onClick={closePeek} />}>
      {it && <div className="sh-body">
        <div className="group cal-peek-card" style={cssVars({ '--c': it.color })}>
          <div className="row"><i className="cal-show-dot" aria-hidden="true" /><span className="grow"><span>{it.title}</span><small>{it.time}</small></span></div>
          <div className="row"><span className="grow">カレンダー</span><span className="cal-peek-from">{it.from}</span></div>
        </div>
        <p className="foot">{it.note}</p>
      </div>}
    </BottomSheet>
    <BottomSheet open={a.open} onClose={closeAdd} title={a.ds ? `${mdText(a.ds)}に足す` : '足す'} id="cal-add-sheet">
      <div className="sh-body">
        <div className="s-acts cal-acts">
          {ADDS.map(b => (
            <button key={b.kind} type="button" data-add={b.kind} className={'s-btn ' + (b.kind === 'plan' ? 's-rec' : 's-pill')} aria-label={b.label} onClick={() => add(b.kind)}>
              <Icon name={b.icon} /><span>{b.name}</span>
            </button>
          ))}
        </div>
      </div>
    </BottomSheet>
  </>;
}

// ---------- 小さな道具 ----------
const hm = (m: number): string => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
const pad = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const mdText = (ds: string): string => { const d = ds2d(ds); return `${d.getMonth() + 1}月${d.getDate()}日`; };
const md = (ds: string): string => `${Number(ds.slice(5, 7))}/${Number(ds.slice(8, 10))}`;
const wdClass = (ds: string): string => { const w = ds2d(ds).getDay(); return getHoliday(ds) ? ' hol' : w === 0 ? ' su' : w === 6 ? ' sa' : ''; };
const spanText = (b: GridBlock): string => `${hm(b.from)}〜${b.endKnown ? hm(Math.min(b.to, 1440)) : ''}`;

/** 貼っていない日の知らせの文（見えている日のうち、まだ入っていない日） */
function coverText(name: string, left: readonly string[], days: readonly string[]): string {
  if (left.length === 1) return `${name} は ${md(left[0])} が、まだ入っていません`;
  const tail = days.slice(days.length - left.length).join() === left.join();
  return tail ? `${name} は ${md(left[0])} から先が、まだ入っていません`
    : `${name} は ${left.slice(0, 3).map(md).join('・')}${left.length > 3 ? ` ほか${left.length - 3}日` : ''} が、まだ入っていません`;
}

/** 開いている間だけ覚える、表示ごとの送った位置 */
const SCROLLED: Partial<Record<GridView, number>> = {};

/** 今の時刻（分）。1分ごとに描き直す */
function useNowMin(): number {
  const read = (): number => { const n = getNow(); return n.getHours() * 60 + n.getMinutes(); };
  const [min, setMin] = useState(read);
  useEffect(() => { const t = setInterval(() => setMin(read()), 60000); return () => clearInterval(t); }, []);
  return min;
}

// ---------- 動かしたものを保存する ----------
type Span = { date: string; from: number; to: number };
/** 長押ししても動かないものの知らせ */
function lockedMessage(b: GridBlock, partner: boolean): string {
  if (b.kind === 'copy') return '会社の予定は、ここでは動かせません（見るだけ）';
  if (partner) return '相手の予定は見るだけです';
  return '何日もある予定は、直すシートで変えてください';
}
/** 予定かシフトを next の日時にして保存する。保存したら前の日時（と、終わりの時刻が空だったか）を返す（なければ null） */
function saveSpan(kind: 'plan' | 'shift', id: string, next: Span, keepOpenEnd: boolean): { span: Span; openEnd: boolean } | null {
  if (kind === 'plan') {
    const p = rowsOf('plans').find(x => x.id === id);
    if (!p || !p.start_time) return null;
    const prev = { date: p.start_date, from: hmMin(p.start_time), to: p.end_time ? hmMin(p.end_time) : hmMin(p.start_time) + 60 };
    const ok = saveRows([updatePlan(p, { start_date: next.date, end_date: next.date, start_time: toDbTime(pad(next.from)), end_time: keepOpenEnd ? null : toDbTime(pad(next.to)) })]);
    return ok ? { span: prev, openEnd: !p.end_time } : null;
  }
  const sh = rowsOf('shifts').find(x => x.id === id);
  if (!sh) return null;
  const prev = { date: sh.date, from: hmMin(sh.start_time), to: hmMin(sh.end_time) };
  const row = { ...shiftContent(sh), date: next.date, start_time: toDbTime(pad(next.from)), end_time: toDbTime(pad(next.to)) };
  return saveRows([{ table: 'shifts', action: 'update', id, row }]) ? { span: prev, openEnd: false } : null;
}
const hmMin = (t: string): number => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
/** 重なったものの呼び名（隠したカレンダーも数える。D55） */
function overlapLabels(kind: 'plan' | 'shift', id: string, next: Span, keepOpenEnd: boolean): string[] {
  const src = { plans: rowsOf('plans'), shifts: rowsOf('shifts'), jobs: rowsOf('jobs'), copies: copiesOf(calendarStore.get().data) };
  if (kind === 'plan') {
    const p = src.plans.find(x => x.id === id);
    if (!p) return [];
    const draft = { ...p, start_date: next.date, end_date: next.date, start_time: pad(next.from), end_time: keepOpenEnd ? null : pad(next.to) };
    return [...new Set(planOverlaps(src, draft, id).map(o => labelOf(o.block)))];
  }
  const sh = src.shifts.find(x => x.id === id);
  if (!sh) return [];
  return [...new Set(shiftOverlaps(src, { date: next.date, job_id: sh.job_id, start_time: pad(next.from), end_time: pad(next.to) }, id).map(labelOf))];
}
/** 動かした（長さを変えた）ものを保存し、知らせる。「元に戻す」は、その行がまだあるときだけ前の日時で保存し直す */
function commitMove(b: GridBlock, next: Span, resized: boolean): void {
  if (!b.id || (b.kind !== 'plan' && b.kind !== 'shift')) return;
  const kind = b.kind, id = b.id, keepOpenEnd = kind === 'plan' && !b.endKnown && !resized;
  const prev = saveSpan(kind, id, next, keepOpenEnd);
  if (!prev) return;
  const missing = notImported(calendarStore.get().data, [next.date]).map(m => m.name);
  toast(dropMessage({ ...next, resized, overlaps: overlapLabels(kind, id, next, keepOpenEnd), missing }), {
    actionLabel: '元に戻す',
    // 終わりの時刻が空だった予定は、空に戻す（長さを変えたあとでも）
    onAction: () => { if (saveSpan(kind, id, prev.span, prev.openEnd)) toast('元に戻しました'); },
  });
}

// ---------- 時間の枠 ----------
/** 指の様子。press: 長押しを待つ・drag: 持ち上げて動かす・swipe: 横に払う・scroll: 縦に送る（何もしない）・done: 知らせを出した */
interface Gesture {
  id: number; x0: number; y0: number; x: number; y: number; t0: number; mode: 'maybe' | 'press' | 'drag' | 'swipe' | 'scroll' | 'done';
  block?: GridBlock; handle?: boolean; selStart?: boolean; moved?: boolean; lifted?: boolean; timer?: ReturnType<typeof setTimeout>;
  pts?: { x: number; t: number }[]; // 払っている間の指の位置（速さを測る）
  o?: { di: number; from: number; to: number }; c?: { di: number; from: number; to: number }; m0?: number; raf?: number;
  w?: number; movers?: HTMLElement[];
}
const reduceMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

type Chip = { key: string; label: string; color: string; kind: 'plan' | 'copy' | 'money' | 'task' | 'hol'; onClick?: (el: HTMLElement) => void; done?: boolean };

/** 時間の枠（id="cal-grid"）。partner があれば、相手のカレンダーを見るだけで出す */
export function TimeGrid({ view, sel, partner, onPick, onList }: {
  view: GridView; sel: string; partner: SharedCalendar | null; onPick: (ds: string) => void; onList: (ds: string) => void;
}) {
  useAppState();
  const work = useStore(calendarStore).data;
  const show = useShow();
  const nowMin = useNowMin();
  const days = viewDays(sel, view), n = days.length, hh = HOUR_PX[view], today = getToday(), ti = days.indexOf(today);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [slot, setSlot] = useState<{ date: string; from: number; to: number } | null>(null);
  const [selKey, setSel] = useState<string | null>(null); // 選んだ四角（key@日付）
  const [lift, setLift] = useState<string | null>(null); // 持ち上げている四角（key@日付）
  const readOnly = !!partner;
  const sectionRef = useRef<HTMLElement>(null), gridRef = useRef<HTMLDivElement>(null), ghostRef = useRef<HTMLDivElement>(null), ghostTime = useRef<HTMLSpanElement>(null);
  const G = useRef<Gesture | null>(null);
  const noClick = useRef(0);
  const suppressClick = (): void => { noClick.current = performance.now() + 400; };

  // はじめは 7:30 が上。次からは、その表示で見ていた位置
  useLayoutEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = SCROLLED[view] ?? hh * 7.5; }, [view, hh]);
  // 見ている日が変わったら、空いた所の枠は消す
  const daysKey = days.join();
  useEffect(() => { setSlot(null); setSel(null); }, [daysKey]);

  // 並べるもの
  const jobs = allJobs();
  const visibleCals = work?.calendars.filter(c => c.visible) ?? [];
  const plans: GridPlan[] = partner
    ? partner.plans.map(p => ({ id: p.id, title: p.title, start_date: p.start_date, end_date: p.end_date, start_time: p.start_time, end_time: p.end_time, color: planColor(p.color).dot, done: false }))
    : show.plan ? rowsOf('plans').map(p => ({ id: p.id, title: p.title, start_date: p.start_date, end_date: p.end_date, start_time: p.start_time, end_time: p.end_time, color: planColor(p.color).dot, done: !!p.done })) : [];
  const shifts: GridShift[] = partner
    ? partner.shifts.map(sh => ({ id: sh.id, date: sh.date, jobId: null, title: sh.job, start_time: hhmm(sh.start_time), end_time: hhmm(sh.end_time), color: 'var(--c-shift)' }))
    : show.shift ? allShifts().map(sh => ({ id: sh.id, date: sh.date, jobId: sh.job_id, title: jobName(sh.job_id), start_time: hhmm(sh.start_time), end_time: hhmm(sh.end_time), color: jobColorById(sh.job_id, jobs).dot })) : [];
  const copies: GridCopy[] = partner || !work ? [] : visibleCals.flatMap(c => work.events.filter(e => e.calendar_id === c.id).map(e => ({
    key: e.id, date: e.date, start_time: e.start_time ? hhmm(e.start_time) : null, end_time: e.end_time ? hhmm(e.end_time) : null, title: e.title, calendar: c.name, color: calendarTone(c.color),
  })));
  const linkedJobIds = visibleCals.flatMap(c => (c.job_id ? [c.job_id] : []));
  const input = { plans, shifts, copies, linkedJobIds, readOnly };
  const perDay = days.map(ds => gridDay(input, ds));
  const missing = partner || !work ? [] : notImported({ ...work, calendars: visibleCals }, days);

  const blocks = new Map<string, GridBlock>(perDay.flatMap(d => d.blocks.map(x => [`${x.item.key}@${x.item.date}`, x.item] as const)));

  // ---------- 指の動き（見本の down・move・up・startDrag・update・commit・swipeEnd） ----------
  /** 指の位置を「何列目の何分」に読みかえる */
  const hit = (x: number, y: number): { di: number; min: number } => {
    const r = gridRef.current?.getBoundingClientRect();
    if (!r) return { di: 0, min: 0 };
    return { di: Math.min(n - 1, Math.max(0, Math.floor((x - r.left) / (r.width / n)))), min: ((y - r.top) / hh) * 60 };
  };
  const place = (g: Gesture): void => {
    const el = ghostRef.current, c = g.c, b = g.block;
    if (!el || !c || !b) return;
    el.style.setProperty('--c', b.color);
    el.style.left = `calc(${(c.di / n) * 100}% + 1px)`;
    el.style.width = `calc(${100 / n}% - 3px)`;
    el.style.top = `${(c.from / 60) * hh}px`;
    el.style.height = `${Math.max(((c.to - c.from) / 60) * hh - 2, 16)}px`;
    if (ghostTime.current) ghostTime.current.textContent = `${hm(c.from)}〜${hm(c.to)}`;
  };
  const update = (g: Gesture): void => {
    if (!g.o || g.m0 === undefined) return;
    const h = hit(g.x, g.y), delta = h.min - g.m0;
    g.c = g.handle ? { di: g.o.di, ...resizeEnd(g.o, delta) } : { di: n > 1 ? h.di : g.o.di, ...moveSpan(g.o, delta) };
    place(g);
  };
  const startDrag = (g: Gesture): void => {
    const b = g.block;
    if (!b) return;
    g.mode = 'drag';
    g.o = { di: Math.max(0, days.indexOf(b.date)), from: b.from, to: b.to };
    g.c = { ...g.o };
    g.m0 = hit(g.x, g.y).min; // 持ち上げた瞬間の指の位置から数える（待つ間のずれを足さない）
    const key = `${b.key}@${b.date}`;
    setSel(key); setSlot(null);
    // 選んだ四角は、指が動きはじめてから影を出す（押しただけなら直すシートを開くので、影を一瞬も出さない）
    if (!g.selStart) { g.lifted = true; setLift(key); }
    // 枠の上下の端（44px）に指が近づいたら、枠を送る
    const body = bodyRef.current;
    const tick = (): void => {
      if (G.current !== g || g.mode !== 'drag' || !body) return;
      const r = body.getBoundingClientRect();
      const v = g.y < r.top + 44 ? -Math.ceil((r.top + 44 - g.y) / 5) : g.y > r.bottom - 44 ? Math.ceil((g.y - r.bottom + 44) / 5) : 0;
      if (v && g.moved) { body.scrollTop += v; update(g); } // 指を動かしはじめてから（長押しして離すだけでは送らない）
      g.raf = requestAnimationFrame(tick);
    };
    g.raf = requestAnimationFrame(tick);
  };
  const endDrag = (g: Gesture, save: boolean): void => {
    if (g.raf) cancelAnimationFrame(g.raf);
    setLift(null);
    const b = g.block;
    if (!save || !b || !g.o || !g.c) return;
    // 指を 8px 以上動かしていなければ保存しない。選んだ四角を押しただけなら直すシートを開き、丸を押しただけなら選ぶのをやめるだけ
    // （丸は四角の下へはみ出しているので、すぐ下の空いた所や四角を押したつもりのことがある）
    if (!g.moved) { if (g.selStart) { setSel(null); if (!g.handle) pressBlock(b); } return; }
    const date = days[g.c.di];
    if (date === b.date && g.c.from === g.o.from && g.c.to === g.o.to) return;
    commitMove(b, { date, from: g.c.from, to: g.c.to }, !!g.handle);
  };
  const swipeEnd = (g: Gesture, dx: number, speed: number): void => {
    const movers = g.movers ?? [], w = g.w ?? 1, dir = dx < 0 ? 1 : -1;
    const reset = (t: string): void => movers.forEach(m => { m.style.transition = t; m.style.transform = ''; m.style.opacity = ''; });
    if (!swipeGo(dx, w, speed)) { reset(reduceMotion() ? 'none' : 'transform .3s var(--out)'); return; }
    const next = addDay(sel, dir * n);
    if (reduceMotion()) { reset('none'); onPick(next); return; }
    movers.forEach(m => { m.style.transition = 'transform .16s var(--out)'; m.style.transform = `translateX(${-dir * w}px)`; });
    setTimeout(() => {
      flushSync(() => onPick(next));
      movers.forEach(m => { m.style.transition = 'none'; m.style.transform = `translateX(${dir * 36}px)`; m.style.opacity = '0'; });
      void sectionRef.current?.offsetWidth;
      movers.forEach(m => { m.style.transition = 'transform .34s var(--out), opacity .22s'; m.style.transform = ''; m.style.opacity = ''; });
    }, 150);
  };
  // window の指の出来事は、いつも今の描画の関数を呼ぶ
  const H = useRef({ move: (_e: PointerEvent): void => {}, up: (_e: PointerEvent, _cancel: boolean): void => {} });
  H.current.move = e => {
    const g = G.current;
    if (!g || e.pointerId !== g.id) return;
    g.x = e.clientX; g.y = e.clientY;
    const dx = g.x - g.x0, dy = g.y - g.y0, far = Math.hypot(dx, dy) > 8;
    if (g.mode === 'drag') {
      if (far && !g.moved) {
        g.moved = true;
        if (!g.lifted && g.block) { g.lifted = true; setLift(`${g.block.key}@${g.block.date}`); }
      }
      update(g);
      return;
    }
    if (g.mode === 'swipe') {
      g.pts?.push({ x: g.x, t: e.timeStamp });
      if (g.pts && g.pts.length > 12) g.pts.shift();
      g.movers?.forEach(m => { m.style.transform = `translateX(${dx}px)`; });
      return;
    }
    if ((g.mode === 'press' || g.mode === 'maybe') && far) {
      clearTimeout(g.timer);
      if (Math.abs(dx) > Math.abs(dy) * 1.2) {
        g.mode = 'swipe';
        g.pts = [{ x: g.x0, t: g.t0 }, { x: g.x, t: e.timeStamp }]; // 押した所も入れる（1回の動きで離した払いも測れる）
        g.w = sectionRef.current?.getBoundingClientRect().width ?? 1;
        g.movers = [...(sectionRef.current?.querySelectorAll<HTMLElement>('.cal-mv') ?? [])];
        g.movers.forEach(m => { m.style.transition = 'none'; });
      } else g.mode = 'scroll';
    }
  };
  H.current.up = (e, cancel) => {
    const g = G.current;
    if (!g || e.pointerId !== g.id) return;
    G.current = null;
    clearTimeout(g.timer);
    if (g.mode === 'drag') { suppressClick(); endDrag(g, !cancel); }
    else if (g.mode === 'swipe') { suppressClick(); swipeEnd(g, cancel ? 0 : g.x - g.x0, cancel ? 0 : flickSpeed(g.pts ?? [], e.timeStamp)); }
    else if (g.mode === 'scroll' || g.mode === 'done') suppressClick();
  };
  useEffect(() => {
    const move = (e: PointerEvent): void => H.current.move(e), up = (e: PointerEvent): void => H.current.up(e, false), cancel = (e: PointerEvent): void => H.current.up(e, true);
    // 持ち上げている間・払っている間は、ページも枠も送らない
    const touch = (e: TouchEvent): void => { const m = G.current?.mode; if (m === 'drag' || m === 'swipe') e.preventDefault(); };
    // アプリを隠したら、持ち上げ・払いをやめる（離したことが届かないことがある）
    const hide = (): void => { const g = G.current; if (g && document.visibilityState === 'hidden') H.current.up({ pointerId: g.id } as PointerEvent, true); };
    // 新しい1本目の指は、前の指がみな離れたあとにしか来ない。どこを押しても、取り残された前の指はやめる（枠の外でも。touchmove を止め続けないため）
    const press = (e: PointerEvent): void => { const g = G.current; if (g && e.isPrimary) H.current.up({ pointerId: g.id } as PointerEvent, true); };
    addEventListener('pointerdown', press, true);
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', cancel);
    document.addEventListener('touchmove', touch, { passive: false });
    document.addEventListener('visibilitychange', hide);
    return () => {
      removeEventListener('pointerdown', press, true);
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel);
      document.removeEventListener('touchmove', touch);
      document.removeEventListener('visibilitychange', hide);
      const g = G.current;
      if (g) { clearTimeout(g.timer); if (g.raf) cancelAnimationFrame(g.raf); G.current = null; }
    };
  }, []);
  const down = (e: ReactPointerEvent<HTMLElement>): void => {
    if (e.button > 0) return;
    const old = G.current;
    if (old) {
      if (!e.isPrimary) return; // 2本目の指は使わない
      H.current.up({ pointerId: old.id } as PointerEvent, true); // ふつうは window の pointerdown で先にやめている
    }
    noClick.current = 0; // 新しく押したら、そのあとの「押した」は、この押し方のもの
    const t = e.target as HTMLElement;
    const g: Gesture = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, t0: e.timeStamp, mode: 'maybe' };
    G.current = g;
    const el = t.closest<HTMLElement>('[data-block],[data-hdl]'), b = el?.dataset.key ? blocks.get(el.dataset.key) : undefined;
    if (!b) return;
    g.block = b;
    if (b.movable && selKey === el?.dataset.key) { g.handle = !!t.closest('[data-hdl]'); g.selStart = true; startDrag(g); return; }
    g.mode = 'press';
    g.timer = setTimeout(() => {
      if (G.current !== g || g.mode !== 'press') return;
      if (b.movable) startDrag(g);
      else { g.mode = 'done'; toast(lockedMessage(b, !!partner)); }
    }, 380);
  };
  // 持ち上げたら、影の四角を元の所に置き、少し持ち上げる
  useLayoutEffect(() => {
    const g = G.current;
    if (!lift || !g || g.mode !== 'drag') return;
    place(g);
    const id = requestAnimationFrame(() => ghostRef.current?.classList.add('lift'));
    return () => cancelAnimationFrame(id);
  }, [lift]); // eslint-disable-line react-hooks/exhaustive-deps
  // 持ち上げている間に、その行が別の端末などで消えたら、持ち上げをやめる
  useEffect(() => {
    const g = G.current, b = g?.block;
    if (!g || g.mode !== 'drag' || !b?.id) return;
    const alive = b.kind === 'plan' ? rowsOf('plans').some(p => p.id === b.id) : allShifts().some(s => s.id === b.id);
    if (!alive) { G.current = null; if (g.raf) cancelAnimationFrame(g.raf); setLift(null); setSel(null); }
  });

  const who = partner ? '相手の予定です。見るだけで、ここでは直せません' : '会社の予定の写しです。直すのは会社のカレンダーのほうです';
  const peekPlan = (p: GridPlan): void => openPeek({ title: p.title, time: p.start_time ? `${mdText(p.start_date)} ${hhmm(p.start_time)}〜${hhmm(p.end_time)}` : `${mdText(p.start_date)}${p.end_date !== p.start_date ? `〜${mdText(p.end_date)}` : ''}・終日`, from: '相手のカレンダー', note: who, color: p.color });
  const pressBlock = (b: GridBlock): void => {
    setSlot(null); setSel(null);
    if (b.kind === 'copy') { openPeek({ title: b.title, time: `${mdText(b.date)} ${spanText(b)}`, from: b.calendar || '', note: who, color: b.color }); return; }
    if (partner) {
      openPeek({ title: b.title, time: `${mdText(b.date)} ${spanText(b)}`, from: b.kind === 'plan' ? '相手の予定' : '相手のシフト', note: who, color: b.color });
      return;
    }
    if (b.kind === 'plan' && b.id) openPlanEdit(b.id);
    else if (b.id) openShiftEdit(b.id);
  };

  // 終日の段
  const chipsOf = (ds: string, i: number): Chip[] => {
    const out: Chip[] = [];
    const hol = getHoliday(ds);
    if (hol) out.push({ key: 'hol', label: hol, color: 'var(--red)', kind: 'hol' });
    perDay[i].allDayPlans.forEach(p => out.push({ key: 'p' + p.id, label: p.title, color: p.color, kind: 'plan', done: p.done, onClick: () => (partner ? peekPlan(p) : openPlanEdit(p.id)) }));
    perDay[i].allDayCopies.forEach(c => out.push({ key: 'c' + c.key, label: c.title || '予定あり', color: c.color, kind: 'copy',
      onClick: () => openPeek({ title: c.title || '予定あり', time: `${mdText(c.date)}・終日`, from: c.calendar, note: who, color: c.color }) }));
    if (!partner && show.money) moneyOnDay(ds).filter(m => m.chip).forEach((m, k) => out.push({ key: 'm' + k, label: `${m.title} ${m.amount === null ? '' : (m.income ? '+' : '−') + '¥' + fmt(m.amount)}`, color: 'var(--c-money)', kind: 'money', onClick: () => onList(ds) }));
    if (!partner && show.task) MoneyTasks.tasksOnDay(taskRows(), ds).forEach(t => out.push({ key: 't' + t.id, label: t.title, color: 'var(--label)', kind: 'task', done: !!t.completed_at, onClick: el => openTaskSheet(t.id, el) }));
    return out;
  };
  const chips = days.map(chipsOf), lim = chipLimit(view), anyChip = chips.some(c => c.length);

  // 空いた所を押したとき
  const pressCol = (ds: string) => (e: MouseEvent<HTMLDivElement>): void => {
    if (e.target !== e.currentTarget || readOnly) return;
    if (selKey) { setSel(null); return; } // 選んでいるときは、選ぶのをやめるだけ
    const r = e.currentTarget.getBoundingClientRect(), sp = slotSpan(((e.clientY - r.top) / hh) * 60);
    setSlot({ date: ds, ...sp });
  };
  const pressSlot = (): void => {
    if (!slot) return;
    setSlot(null);
    openPlanModal(slot.date, { start: pad(slot.from), end: pad(slot.to) });
  };

  const kindName = (b: GridBlock): string => (b.kind === 'copy' ? `${b.calendar} の予定` : partner ? (b.kind === 'plan' ? '相手の予定' : '相手のシフト') : b.kind === 'plan' ? '予定' : 'シフト');
  const can = (b: GridBlock): string => (b.movable ? '長押しで動かせます' : b.kind === 'copy' || partner ? '見るだけです' : '押すと直せます');

  return (
    <section ref={sectionRef} className={'s-panel cal-grid' + (n === 1 ? ' one' : n >= 5 ? ' narrow' : '')} id="cal-grid" aria-label="時間の枠"
      style={cssVars({ '--hh': `${hh}px`, '--n': n })} onPointerDown={down}
      // 動かした・払った・送ったあとの「押した」は捨てる（直すシートや空いた所の枠を出さない）
      onClickCapture={e => { if (performance.now() < noClick.current) { e.stopPropagation(); e.preventDefault(); } }}
      onContextMenu={e => { if ((e.target as HTMLElement).closest('.cal-ev,.cal-hdl')) e.preventDefault(); }}>
      <div className="cal-tg-top">
        <h2>{rangeTitle(days, today)}</h2>
        {!readOnly && <GlassButton small icon="plus" label="予定・シフト・支出を足す" id="cal-grid-add" onClick={() => addStore.set({ open: true, ds: sel })} />}
      </div>
      {n > 1 && (
        <div className="cal-tg-h">
          <div className="cal-gut" />
          <div className="cal-cols cal-mv">
            {days.map(ds => {
              const d = ds2d(ds);
              return <button key={ds} type="button" className={'cal-dl' + wdClass(ds) + (ds === today ? ' td' : '') + (ds === sel ? ' on' : '')} data-day={ds}
                aria-pressed={ds === sel} aria-label={`${mdText(ds)}（${DAYS[d.getDay()]}）${ds === today ? '・今日' : ''}`}
                onClick={() => { setSel(null); setSlot(null); onPick(ds); }}>
                <span>{DAYS[d.getDay()]}</span><b>{d.getDate()}</b>
              </button>;
            })}
          </div>
        </div>
      )}
      {anyChip && (
        <div className="cal-tg-ad">
          <div className="cal-gut">終日</div>
          <div className="cal-cols cal-mv">
            {chips.map((list, i) => (
              <div key={days[i]} className="cal-adc">
                {list.slice(0, lim).map(c => c.onClick
                  ? <button key={c.key} type="button" data-chip={c.kind} className={`cal-chip k-${c.kind}${c.done ? ' done' : ''}`} style={cssVars({ '--c': c.color })}
                    onClick={e => c.onClick?.(e.currentTarget)}>{c.kind === 'task' && <i aria-hidden="true" />}{c.label}</button>
                  : <span key={c.key} data-chip={c.kind} className={`cal-chip k-${c.kind}`} style={cssVars({ '--c': c.color })}>{c.label}</span>)}
                {list.length > lim && <button type="button" className="cal-more" onClick={() => onList(days[i])} aria-label={`${mdText(days[i])}のほか${list.length - lim}件を一覧で見る`}>ほか{list.length - lim}</button>}
              </div>
            ))}
          </div>
        </div>
      )}
      {missing.map(m => {
        const c = visibleCals.find(x => x.name === m.name);
        return <p key={m.name} className="cal-cov" style={cssVars({ '--c': calendarTone(c?.color) })}><i aria-hidden="true" />{coverText(m.name, m.days, days)}</p>;
      })}
      <div className="cal-tg-b" ref={bodyRef} onScroll={e => { SCROLLED[view] = e.currentTarget.scrollTop; }}>
        <div className="cal-tg-in" style={{ height: 24 * hh }}>
          <div className="cal-hrs" aria-hidden="true">{Array.from({ length: 23 }, (_, i) => <span key={i} style={{ top: (i + 1) * hh }}>{i + 1}:00</span>)}</div>
          <div className="cal-cols cal-tg-grid cal-mv" ref={gridRef}>
            {days.map((ds, i) => (
              <div key={ds} className={'cal-col' + (ds === today ? ' tdc' : '')} data-day={ds} onClick={pressCol(ds)}>
                {perDay[i].bands.map(b => (
                  <div key={b.key} className="cal-band" style={cssVars({ '--c': b.color, top: (b.from / 60) * hh, height: ((b.to - b.from) / 60) * hh })}>
                    <button type="button" data-band="" data-id={b.id ?? undefined} aria-label={`${b.title} の勤務・${mdText(b.date)} ${spanText(b)}。押すと直せます`}
                      onClick={() => { setSlot(null); if (b.id) openShiftEdit(b.id); }}>勤務</button>
                  </div>
                ))}
                {perDay[i].blocks.map(({ item: b, col, cols }) => {
                  const h = ((b.to - b.from) / 60) * hh, short = h < 34, key = `${b.key}@${b.date}`, on = selKey === key && b.movable;
                  const style: CSSProperties = { top: (b.from / 60) * hh, height: Math.max(h - 2, 16), left: `calc(${(col / cols) * 100}% + 1px)`, width: `calc(${100 / cols}% - 3px)` };
                  // 丸は四角の下の端にまたがる。24時の近くでは枠の下に、横に並んだ四角では列の外に出さない
                  const hdlStyle = { ...cssVars({ '--c': b.color }), top: Math.min((b.from / 60) * hh + Math.max(h - 2, 16) - 8, 24 * hh - 24), left: `clamp(0px, calc(${((col + 0.5) / cols) * 100}% - 22px), calc(100% - 44px))` };
                  return (
                    <Fragment key={key}>
                      <button type="button" data-block={b.kind} data-id={b.id ?? undefined} data-key={key}
                        className={`cal-ev ${b.kind === 'copy' ? 'copy' : 'own'}${b.done ? ' done' : ''}${b.endKnown ? '' : ' open'}${short ? ' short' : ''}${on ? ' sel' : ''}${lift === key ? ' src' : ''}`}
                        style={{ ...cssVars({ '--c': b.color }), ...style }} aria-label={`${kindName(b)}・${b.title}・${mdText(b.date)} ${spanText(b)}。${can(b)}`}
                        onClick={() => pressBlock(b)}>
                        <b>{b.title}</b><span>{spanText(b)}</span>
                      </button>
                      {/* 持ち上げている間も外さずに隠す（iPhone では、触りはじめた要素が消えると、そのあとの指の出来事が届かないことがある） */}
                      {on && <span className={'cal-hdl' + (lift === key ? ' off' : '')} data-hdl="" data-key={key} style={hdlStyle} aria-hidden="true" />}
                    </Fragment>
                  );
                })}
                {slot?.date === ds && (
                  <button type="button" className="cal-ev cal-slot" style={{ top: (slot.from / 60) * hh, height: ((slot.to - slot.from) / 60) * hh - 2, left: 1, width: 'calc(100% - 3px)' }}
                    aria-label={`${mdText(ds)} ${hm(slot.from)}〜${hm(slot.to)} に新しい予定を足す`} onClick={pressSlot}>
                    <b>＋ 新しい予定</b><span>{hm(slot.from)}〜{hm(slot.to)}</span>
                  </button>
                )}
              </div>
            ))}
            {lift && (() => { const b = blocks.get(lift); return b ? (
              <div ref={ghostRef} className="cal-ev own cal-ghost" aria-hidden="true"><b>{b.title}</b><span ref={ghostTime} /><i className="cal-hdl" /></div>
            ) : null; })()}
            {ti >= 0 && <div className="cal-now" style={{ top: (nowMin / 60) * hh }} aria-hidden="true"><i style={{ left: `${(ti / n) * 100}%`, width: `${100 / n}%` }} /></div>}
          </div>
        </div>
      </div>
    </section>
  );
}
