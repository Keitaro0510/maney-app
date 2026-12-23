// カレンダーの時間の枠（1日・3日・週。D55 の3つ目。設計 docs/superpowers/specs/2026-12-23-calendar-views-design.md）。
// 見た目は見本 docs/design/calendar-views-mock.html の grid・colItems・evHtml。並べ方の計算は src/calendar-layout.ts
// - 自分の予定とシフトは塗り、会社の写しは薄い色（見るだけ）。結び付けたバイト先のシフトは、後ろの帯
// - 予定を押すと直すシート、シフトと帯の札はシフトを直すシート、写しと相手の予定は見るだけのシート
// - 空いた所は、1回目で「＋ 新しい予定」の枠、2回目でその時刻の予定のシート
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { rowsOf } from '../sync.ts';
import { getToday, getNow, ds2d, DAYS, hhmm } from '../dates.ts';
import { allJobs, allShifts, jobName } from '../shifts.ts';
import { jobColorById, planColor, calendarTone } from '../palette.ts';
import { calendarStore, notImported } from '../calendars.ts';
import { getHoliday } from '../holidays.ts';
import * as MoneyTasks from '../tasks.ts';
import { taskRows, openTaskSheet } from './tasks.tsx';
import { openPlanModal, openPlanEdit } from './plans.tsx';
import { openShiftModal, openShiftEdit } from './shift.tsx';
import { openLedgerModal } from './ledger.tsx';
import { moneyOnDay } from './calendar-money.ts';
import { useShow } from './calendar-show.tsx';
import {
  HOUR_PX, viewDays, rangeTitle, chipLimit, slotSpan, gridDay,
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

// ---------- 時間の枠 ----------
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
  const readOnly = !!partner;

  // はじめは 7:30 が上。次からは、その表示で見ていた位置
  useLayoutEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = SCROLLED[view] ?? hh * 7.5; }, [view, hh]);
  // 見ている日が変わったら、空いた所の枠は消す
  const daysKey = days.join();
  useEffect(() => { setSlot(null); }, [daysKey]);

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

  const who = partner ? '相手の予定です。見るだけで、ここでは直せません' : '会社の予定の写しです。直すのは会社のカレンダーのほうです';
  const peekPlan = (p: GridPlan): void => openPeek({ title: p.title, time: p.start_time ? `${mdText(p.start_date)} ${hhmm(p.start_time)}〜${hhmm(p.end_time)}` : `${mdText(p.start_date)}${p.end_date !== p.start_date ? `〜${mdText(p.end_date)}` : ''}・終日`, from: '相手のカレンダー', note: who, color: p.color });
  const pressBlock = (b: GridBlock): void => {
    setSlot(null);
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
    <section className={'s-panel cal-grid' + (n === 1 ? ' one' : n >= 5 ? ' narrow' : '')} id="cal-grid" aria-label="時間の枠"
      style={cssVars({ '--hh': `${hh}px`, '--n': n })}>
      <div className="cal-tg-top">
        <h2>{rangeTitle(days, today)}</h2>
        {!readOnly && <GlassButton small icon="plus" label="予定・シフト・支出を足す" id="cal-grid-add" onClick={() => addStore.set({ open: true, ds: sel })} />}
      </div>
      {n > 1 && (
        <div className="cal-tg-h">
          <div className="cal-gut" />
          <div className="cal-cols">
            {days.map(ds => {
              const d = ds2d(ds);
              return <button key={ds} type="button" className={'cal-dl' + wdClass(ds) + (ds === today ? ' td' : '') + (ds === sel ? ' on' : '')} data-day={ds}
                aria-pressed={ds === sel} aria-label={`${mdText(ds)}（${DAYS[d.getDay()]}）${ds === today ? '・今日' : ''}`} onClick={() => onPick(ds)}>
                <span>{DAYS[d.getDay()]}</span><b>{d.getDate()}</b>
              </button>;
            })}
          </div>
        </div>
      )}
      {anyChip && (
        <div className="cal-tg-ad">
          <div className="cal-gut">終日</div>
          <div className="cal-cols">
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
          <div className="cal-cols cal-tg-grid">
            {days.map((ds, i) => (
              <div key={ds} className={'cal-col' + (ds === today ? ' tdc' : '')} data-day={ds} onClick={pressCol(ds)}>
                {perDay[i].bands.map(b => (
                  <div key={b.key} className="cal-band" style={cssVars({ '--c': b.color, top: (b.from / 60) * hh, height: ((b.to - b.from) / 60) * hh })}>
                    <button type="button" data-band="" data-id={b.id ?? undefined} aria-label={`${b.title} の勤務・${mdText(b.date)} ${spanText(b)}。押すと直せます`}
                      onClick={() => { setSlot(null); if (b.id) openShiftEdit(b.id); }}>勤務</button>
                  </div>
                ))}
                {perDay[i].blocks.map(({ item: b, col, cols }) => {
                  const h = ((b.to - b.from) / 60) * hh, short = h < 34;
                  const style: CSSProperties = { top: (b.from / 60) * hh, height: Math.max(h - 2, 16), left: `calc(${(col / cols) * 100}% + 1px)`, width: `calc(${100 / cols}% - 3px)` };
                  return (
                    <button key={b.key} type="button" data-block={b.kind} data-id={b.id ?? undefined}
                      className={`cal-ev ${b.kind === 'copy' ? 'copy' : 'own'}${b.done ? ' done' : ''}${b.endKnown ? '' : ' open'}${short ? ' short' : ''}`}
                      style={{ ...cssVars({ '--c': b.color }), ...style }} aria-label={`${kindName(b)}・${b.title}・${mdText(b.date)} ${spanText(b)}。${can(b)}`}
                      onClick={() => pressBlock(b)}>
                      <b>{b.title}</b><span>{spanText(b)}</span>
                    </button>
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
            {ti >= 0 && <div className="cal-now" style={{ top: (nowMin / 60) * hh }} aria-hidden="true"><i style={{ left: `${(ti / n) * 100}%`, width: `${100 / n}%` }} /></div>}
          </div>
        </div>
      </div>
    </section>
  );
}
