// カレンダーの画面（D20 の 9・D50）。月の表・日の詳細・相手のカレンダー（D39）。祝日は src/holidays.ts。
import { Fragment, useEffect, useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { saveRows, currentRows, rowsOf, currentSettings } from '../sync.ts';
import { withdrawalsOn } from '../withdrawals.ts';
import { viaOf } from '../proposals.ts';
import { getToday, getNow, gY, gM, gD, toDS, addM, ds2d, monthDay, fmtMD, DAYS, hhmm } from '../dates.ts';
import { followMonth } from '../clock.ts';
import { toast } from '../ui.ts';
import * as MoneyTasks from '../tasks.ts';
import { taskRows, planRows, openTaskSheet, openNewTaskSheet } from './tasks.tsx';
import { allJobs, allShifts, jobName, monthShifts, jobPayDay, jobCloseDayNum, getActualSalary, totalShiftIncForJob, calcShiftInc } from '../shifts.ts';
import { monthlyRowsIn, monthlyPayLabel } from './monthly.tsx';
import { plansOnDay, planTimeOnDay, hm2min, planGroup, updatePlan } from '../plans.ts';
import { ledgerEntries, onDay, payLabel } from '../ledger.ts';
import { allCards, cardCloseDay, cardBillAmount, cardCycleForBillMonth, getActualCard } from '../cards.ts';
import { jobColorById, planColor } from '../palette.ts';
import { ensureHolidays, getHoliday } from '../holidays.ts';
import { openPlanModal, openPlanEdit, deletePlan } from './plans.tsx';
import { openShiftModal } from './shift.tsx';
import { openLedgerModal, openLdgEdit, delLedger } from './ledger.tsx';
import type { ShiftRow } from '../rows.ts';
import {
  listShares, fetchSharedCalendar, sharedPlansOnDay, sharedPlanTime, sharedShiftsOnDay, sharedShiftTime,
  type ShareRow, type SharedCalendar,
} from '../share.ts';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import { sessionStore, useOnOpen } from '../navigation.ts';
import { CloseIcon } from '../react/parts.tsx';

interface CalState {
  y: number; m: number;
  /** 日の詳細を出している日（null なら閉じている） */
  sel: string | null;
  /** 見ている相手（null なら自分）。相手のカレンダーは見るだけ（D39） */
  owner: ShareRow | null;
  /** 見られる相手（承認済み） */
  viewable: ShareRow[];
  partner: { key: string; data: SharedCalendar } | null;
  partnerError: string;
}
const calStore = createStore<CalState>({ y: getNow().getFullYear(), m: getNow().getMonth(), sel: null, owner: null, viewable: [], partner: null, partnerError: '' });
const holidayStore = createStore(0); // 祝日を読み終えたら1つ上げる（描き直す）

let viewableAt = 0;
const VIEWABLE_TTL = 60000;
const EMPTY_CAL: SharedCalendar = { plans: [], shifts: [] };

/** 設定で共有が変わったとき、次にカレンダーを開いたときに、相手の一覧を読み直す */
/** 共有の一覧が変わったとき（設定で承認・解除したなど）。見られる人の一覧と、相手の予定を読み直す */
export function resetShareView(): void { viewableAt = 0; calStore.set(s => ({ ...s, partner: null })); void refreshViewable().then(loadPartner); }

async function refreshViewable(): Promise<void> {
  if (Date.now() - viewableAt < VIEWABLE_TTL) return;
  try {
    const viewable = (await listShares()).filter(r => r.direction === 'viewing' && r.status === 'approved');
    viewableAt = Date.now();
    calStore.set(s => ({ ...s, viewable }));
  } catch (e) {
    console.warn('共有の一覧を読めませんでした', e);
    viewableAt = Date.now() - VIEWABLE_TTL + 15000; // 15秒あとにもう一度試す（読めなければ、今ある一覧のまま）
  }
  const s = calStore.get();
  if (s.owner && !s.viewable.some(r => r.owner_id === s.owner?.owner_id)) calStore.set({ ...s, owner: null, partner: null });
}

function switchWho(who: string): void {
  const s = calStore.get();
  const next = who === 'me' ? null : s.viewable.find(r => r.owner_id === who) || null;
  if (next?.owner_id === s.owner?.owner_id) return;
  calStore.set({ ...s, owner: next, partnerError: '', partner: null, sel: null });
}

/** 月の表の範囲（6週分などの、最初の日の曜日と日数） */
function monthGrid(y: number, m: number): { first: number; dim: number; total: number } {
  const first = new Date(y, m, 1).getDay(), dim = new Date(y, m + 1, 0).getDate();
  return { first, dim, total: Math.ceil((first + dim) / 7) * 7 };
}

// 今のカレンダーに見える範囲の相手の予定とシフトを読む
async function loadPartner(): Promise<void> {
  const s = calStore.get();
  if (!s.owner) return;
  const { first, total } = monthGrid(s.y, s.m);
  const a = new Date(s.y, s.m, 1 - first), b = new Date(s.y, s.m, total - first);
  const from = toDS(a.getFullYear(), a.getMonth(), a.getDate()), to = toDS(b.getFullYear(), b.getMonth(), b.getDate());
  const key = `${s.owner.owner_id}:${from}:${to}`;
  if (s.partner?.key === key) return;
  const owner = s.owner.owner_id;
  try {
    const data = await fetchSharedCalendar(owner, from, to);
    if (calStore.get().owner?.owner_id === owner) calStore.set(c => ({ ...c, partner: { key, data }, partnerError: '' }));
  } catch (e) {
    console.warn('相手のカレンダーを読めませんでした', e);
    if (calStore.get().owner?.owner_id === owner) calStore.set(c => ({ ...c, partnerError: '相手のカレンダーを読み込めませんでした。つながりを確かめてください' }));
  }
}

export function onCalendarDayChanged(prev: Date, now: Date): void {
  calStore.set(s => ({ ...s, ...followMonth({ y: s.y, m: s.m }, prev, now) }));
}

/** 日の詳細を閉じる */
export function closeDayDetail(): void { calStore.set(s => (s.sel ? { ...s, sel: null } : s)); }

// dir: -1|+1。月単位で動かす
function calShift(dir: number): void {
  calStore.set(s => { const nm = addM(s.y, s.m, dir); return { ...s, y: nm.y, m: nm.m, sel: null }; });
}

/** 予定の「済み」を切り替える（D2）。済みにした予定は、予算を見込みの支出に入れない */
export function togglePlanDone(id: string): void {
  const p = rowsOf('plans').find(x => x.id === id);
  if (!p) return; // 日の詳細が古かった（別の端末などで消えた）
  const done = !p.done;
  if (!saveRows([updatePlan(p, { done })])) return;
  // 済みにしたとき、終わっていない準備のタスクがあれば知らせる（D44。止めはしない）
  if (done) {
    const group = planGroup(rowsOf('plans'), p.id);
    const left = MoneyTasks.openCount(MoneyTasks.prepTasksOf(taskRows(), group.length ? group.map(g => g.id) : [p.id]));
    if (left) toast(`「${p.title}」の準備のタスクが、まだ ${left} 件終わっていません`, { ms: 7000 });
  }
}

// ---------- 画面 ----------
export function CalendarSection() {
  useAppState();
  const s = useStore(calStore);
  useStore(holidayStore);
  const ready = useStore(sessionStore).phase === 'app';
  const detailRef = useRef<HTMLDivElement>(null);

  // 開いたとき（ログインしたときも）に、見られる相手の一覧を読み直す（1分に1回まで）
  useOnOpen('cal', () => { void refreshViewable(); });
  useEffect(() => { if (ready) void refreshViewable(); }, [ready]);
  // 当月・前月・翌月分の祝日を取得（カレンダーに表示されるため）
  useEffect(() => {
    const p = addM(s.y, s.m, -1), n = addM(s.y, s.m, 1);
    let alive = true;
    void ensureHolidays([toDS(s.y, s.m, 1), toDS(p.y, p.m, 1), toDS(n.y, n.m, 1)]).then(() => { if (alive) holidayStore.set(v => v + 1); });
    return () => { alive = false; };
  }, [s.y, s.m]);
  useEffect(() => { void loadPartner(); }, [s.owner?.owner_id, s.y, s.m]);

  // 月表示の日を押したとき: 詳細を出し、詳細が画面の下のほうに隠れていれば、見えるところまで動かす（#71）。
  // カレンダーの下のほうは残すため、詳細の上の端が画面の 35% の高さに来るまでにとどめる
  const dayCellClick = (ds: string): void => {
    flushSync(() => calStore.set(c => ({ ...c, sel: ds })));
    const detail = detailRef.current;
    if (!detail) return;
    const top = detail.getBoundingClientRect().top;
    if (top > innerHeight * 0.6) {
      const reduce = matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
      scrollBy({ top: top - innerHeight * 0.35, behavior: reduce ? 'auto' : 'smooth' });
    }
  };
  const viewing = !!s.owner;
  // 追加のボタン。日の詳細の中のボタンは、その日に足す
  const add = (kind: 'add-plan' | 'add-shift' | 'add-ledger', ds?: string): void => {
    if (viewing) return; // 相手のカレンダーは見るだけ
    if (kind === 'add-plan') openPlanModal(ds);
    else if (kind === 'add-shift') openShiftModal(ds);
    else openLedgerModal(ds);
  };
  const sel = s.sel || undefined;

  return <>
    <div className="page-title">カレンダー</div>
    {/* 相手のカレンダーに切り替える（D39。つながった相手がいるときだけ出る。見るだけ） */}
    <div id="cal-who" className="cal-who" role="group" aria-label="見るカレンダー" hidden={!s.viewable.length}>
      {!!s.viewable.length && <>
        <button type="button" className={'chip cal-who-btn' + (viewing ? '' : ' sel')} data-cal-who="me" aria-pressed={!viewing} onClick={() => switchWho('me')}>自分</button>
        {s.viewable.map(r => {
          const on = s.owner?.owner_id === r.owner_id;
          return <button key={r.owner_id} type="button" className={'chip cal-who-btn' + (on ? ' sel' : '')} data-cal-who={r.owner_id} aria-pressed={on} onClick={() => switchWho(r.owner_id)}>{r.nickname || '相手'}</button>;
        })}
      </>}
    </div>
    <p id="cal-who-note" className={'cal-who-note' + (s.partnerError ? ' err' : '')} role="status" hidden={!viewing}>
      {s.owner ? (s.partnerError || `${s.owner.nickname || '相手'}のカレンダー（見るだけ。予定とシフトだけ見えます）`) : ''}
    </p>
    <div className="card cal-month">
      <div className="cal-nav">
        <button type="button" className="btn sm" aria-label="前の月" onClick={() => calShift(-1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg></button>
        <h2 id="cal-title">{s.y + '年' + (s.m + 1) + '月'}</h2>
        <button type="button" className="btn sm" aria-label="次の月" onClick={() => calShift(1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg></button>
      </div>
      <div id="cal-month-wrap">
        <div className="cal-grid" id="cal-hdr">{DAYS.map(d => <div key={d} className="chdr">{d}</div>)}</div>
        <div className="cal-grid" id="cal-body">{ready && <MonthCells s={s} onDay={dayCellClick} />}</div>
        <p className="cal-detail-hint" id="cal-detail-hint">{viewing ? '日付を押すと、下にその日の予定・シフトが表示されます。' : '日付を押すと、下にその日の予定・シフト・記録が表示されます。'}</p>
      </div>
    </div>
    <div ref={detailRef} className="card" id="day-detail" style={{ display: s.sel ? 'block' : 'none' }}>
      <div id="day-detail-content">{s.sel && <DayDetail ds={s.sel} s={s} />}</div>
      {/* 相手を見ているあいだは、追加のボタンを出さない */}
      <div id="cal-day-add" className="cal-day-add" hidden={viewing}>
        <button type="button" className="btn" data-cal-action="add-plan" onClick={() => add('add-plan', sel)}>＋ 予定</button>
        <button type="button" className="btn" data-cal-action="add-shift" onClick={() => add('add-shift', sel)}>＋ シフト</button>
        <button type="button" className="btn" data-cal-action="add-ledger" onClick={() => add('add-ledger', sel)}>＋ 支出</button>
      </div>
    </div>
    <div id="cal-add-row" className="cal-add-row" hidden={viewing}>
      <button type="button" className="btn primary full" data-cal-action="add-plan" data-cal-date="none" onClick={() => add('add-plan')}>＋ 予定を追加</button>
      <button type="button" className="btn full" data-cal-action="add-shift" data-cal-date="none" onClick={() => add('add-shift')}>＋ シフトを追加</button>
    </div>
  </>;
}

/** 月の表のマス。日曜・祝日は赤ペン、土曜は青インクで日付を書く */
function MonthCells({ s, onDay }: { s: CalState; onDay: (ds: string) => void }) {
  const { y: calY, m: calM } = s;
  const { first, dim, total } = monthGrid(calY, calM);
  const prev = new Date(calY, calM, 0).getDate();
  const partner = s.owner ? (s.partner?.data || EMPTY_CAL) : null;
  const byDay: Record<number, ShiftRow[]> = {};
  monthShifts(calY, calM).forEach(sh => { const d = Number(sh.date.slice(8, 10)); (byDay[d] = byDay[d] || []).push(sh); });
  const jobs = allJobs(), cards = allCards();
  const withdrawals = rowsOf('withdrawals'), planList = rowsOf('plans');
  const fcDays = new Set(monthlyRowsIn(calY, calM).map(fc => monthDay(calY, calM, fc.day))); // 毎月のお金がある日（D14）
  const shimeD = jobs.map(j => jobCloseDayNum(j, calY, calM)), payD = (jobs.length ? jobs.map(jobPayDay) : [currentSettings().shift_pay_day || 10]).map(p => monthDay(calY, calM, p));
  const taskCount = MoneyTasks.countByDay(taskRows()); // タスクの件数（期限の日ごと。D10）
  const cells: ReactNode[] = [];
  for (let i = 0; i < total; i++) {
    let day, y2 = calY, m2 = calM, other = false;
    if (i < first) { day = prev - first + i + 1; m2 = calM - 1; if (m2 < 0) { m2 = 11; y2--; } other = true; }
    else if (i >= first + dim) { day = i - first - dim + 1; m2 = calM + 1; if (m2 > 11) { m2 = 0; y2++; } other = true; }
    else day = i - first + 1;
    const isT = !other && y2 === getNow().getFullYear() && m2 === getNow().getMonth() && day === getNow().getDate();
    const ds = toDS(y2, m2, day);
    const dow = new Date(y2, m2, day).getDay();
    const holiday = getHoliday(ds);
    const dnumCls = holiday || dow === 0 ? 'sun' : dow === 6 ? 'sat' : '';
    const pills: ReactNode[] = [];
    if (holiday && !other) pills.push(<div key="h" className="pill holiday">{holiday}</div>);
    let taskMark: ReactNode = null, taskLabel = '';
    if (partner) {
      // 相手のカレンダー: 祝日・予定・シフトだけ（見るだけ。自分のお金・タスクは出さない）
      if (!other) {
        sharedShiftsOnDay(partner.shifts, ds).forEach((sh, k) => pills.push(<div key={'s' + k} className="pill" style={pc(planColor('teal').dot)}>{sharedShiftTime(sh).start}</div>));
        sharedPlansOnDay(partner.plans, ds).sort((a, b) => sharedPlanTime(a, ds).min - sharedPlanTime(b, ds).min).forEach((p, k) => {
          const t = sharedPlanTime(p, ds);
          pills.push(<div key={'p' + k} className="pill" style={pc(planColor(p.color).dot)}>{(t.start ? t.start + ' ' : '') + p.title}</div>);
        });
      }
    } else {
      const shifts = other ? [] : (byDay[day] || []), wdT = other ? [] : withdrawalsOn(withdrawals, ds), plans = other ? [] : plansOnDay(planList, ds);
      const isPay = !other && payD.includes(day), isShime = !other && shimeD.includes(day);
      const isClose = !other && cards.some(c => !c.deleted_at && cardCloseDay(c, calY, calM) === day), isBill = !other && cards.some(c => monthDay(calY, calM, c.bill_day) === day && (!c.deleted_at || cardBillAmount(c, calY, calM) > 0));
      // タスクは日付の横の小さな丸で示す。予定の札とは形を分ける（#138）
      const tc = other ? null : taskCount.get(ds);
      if (tc) {
        taskMark = <span className={'task-mark' + (tc.open ? (ds < getToday() ? ' overdue' : '') : ' done')} aria-hidden="true">{tc.open ? (tc.open > 9 ? '9+' : tc.open) : '✓'}</span>;
        taskLabel = tc.open ? `、未完了のタスク${tc.open}件` : '、タスクはすべて完了';
      }
      if (isPay) pills.push(<div key="pay" className="pill payday">給料日</div>);
      if (isShime && !isPay) pills.push(<div key="shime" className="pill shime">締め日</div>);
      if (isClose && !isShime) pills.push(<div key="close" className="pill shime">締め日</div>);
      if (isBill) pills.push(<div key="bill" className="pill hikiotoshi">引落</div>);
      if (!other && fcDays.has(day)) pills.push(<div key="fc" className="pill fixedcost">毎月</div>);
      if (wdT.length) pills.push(<div key="wd" className="pill wd">ATM</div>);
      shifts.forEach(sh => pills.push(<div key={'s' + sh.id} className="pill" style={pc(jobColorById(sh.job_id, jobs).dot)}>{(sh.start_time || '').slice(0, 5)}</div>));
      // 予定は時刻順に並べ、時刻があれば先頭に表示する（長い名前は CSS で省略する）
      plans.sort((a, b) => planTimeOnDay(a, ds).min - planTimeOnDay(b, ds).min);
      plans.forEach(p => { const t = planTimeOnDay(p, ds); pills.push(<div key={'p' + p.id} className={'pill' + (p.done ? ' done' : '')} style={pc(planColor(p.color).dot)}>{(t.start ? t.start + ' ' : '') + p.title}</div>); });
      // 支出・収入の金額はセルに出さない（D10。日の詳細・家計簿では見られる）
    }
    const selected = ds === s.sel;
    cells.push(
      <div key={ds} className={'cday' + (other ? ' otherm' : '') + (isT ? ' today' : '') + (selected ? ' selected' : '')} data-day={ds} role="button" tabIndex={0}
        aria-label={`${y2}年${m2 + 1}月${day}日の詳細を表示${taskLabel}`} aria-expanded={selected} aria-controls="day-detail" aria-describedby="cal-detail-hint"
        onClick={() => onDay(ds)} onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onDay(ds); } }}>
        <div className="cday-top"><div className={'dnum' + (dnumCls ? ' ' + dnumCls : '')}>{day}</div>{taskMark}</div>{pills}
      </div>);
  }
  return <>{cells}</>;
}

const pc = (color: string): CSSProperties => ({ '--pc': color } as CSSProperties);
const yen = (n: number): string => '¥' + n.toLocaleString();
const timeRange = (t: { start: string; end: string }): string => t.start && t.end ? `${t.start}〜${t.end}` : t.start ? t.start : t.end ? `〜${t.end}` : '';
const Dot = ({ color }: { color: string }) => <span className="cal-item-dot" style={pc(color)} aria-hidden="true"></span>;

// 日の詳細の1行（D45）。印刷の小さなラベル（何か・時刻）、手書きの名前と補足、手書きの金額、2行目の右に操作のシール
type ItemParts = { kind: string; name?: ReactNode; nameCls?: string; sub?: ReactNode; dot?: string; lead?: ReactNode; amt?: string; amtIn?: boolean; acts?: ReactNode; cls?: string };
function CalItem(o: ItemParts) {
  return (
    <div className={'ri cal-item' + (o.cls ? ' ' + o.cls : '')}>
      {o.lead ?? (o.dot ? <Dot color={o.dot} /> : null)}
      <div className="cal-item-body">
        <div className="cal-item-kind">{o.kind}</div>
        {o.name ? <div className={'cal-item-name' + (o.nameCls ? ' ' + o.nameCls : '')}>{o.name}</div> : null}
        {o.sub ? <div className="cal-item-sub">{o.sub}</div> : null}
      </div>
      {o.amt ? <span className={'cal-item-amt' + (o.amtIn ? ' in' : '')}>{o.amt}</span> : null}
      {o.acts ? <div className="cal-item-acts">{o.acts}</div> : null}
    </div>
  );
}

// 予定の準備のタスク（D44）。何日もある予定は、まとまりのどの日にも、初日にひもづくタスクを出す。
// タスクを押すと編集の画面（完了はタスクのタブで。D10）。下のボタンで、この予定の準備のタスクを足す
function PlanPrep({ planId, title, dot }: { planId: string; title: string; dot: string }) {
  const group = planGroup(planRows(), planId);
  const prep = MoneyTasks.prepTasksOf(taskRows(), group.length ? group.map(g => g.id) : [planId]);
  const left = MoneyTasks.openCount(prep), today = getToday();
  return (
    <div className="plan-prep" style={pc(dot)}>
      {!!prep.length && <div className="plan-prep-head"><span>準備のタスク</span><span className={'plan-prep-count' + (left ? '' : ' all-done')}>{left ? `残り ${left} 件` : 'すべて済み'}</span></div>}
      {prep.map(tk => {
        const due = MoneyTasks.dueLabel(tk.due_date, today, !!tk.completed_at);
        const late = !tk.completed_at && !!tk.due_date && tk.due_date < today;
        return (
          <button key={tk.id} type="button" className={'plan-prep-task' + (tk.completed_at ? ' done' : '')} data-cal-action="open-task" data-task-id={tk.id}
            aria-label={`準備のタスク「${tk.title}」${tk.completed_at ? '（済み）' : ''}を開く`} onClick={e => openTaskSheet(tk.id, e.currentTarget)}>
            <span className="plan-prep-mark" aria-hidden="true"></span><span className="plan-prep-name">{tk.title}</span>
            {due && <span className={'plan-prep-due' + (late ? ' late' : '')}>{due}</span>}
            <svg className="plan-prep-more" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
          </button>
        );
      })}
      <button type="button" className="btn sm plan-prep-add" data-cal-action="add-prep" data-plan-id={planId} aria-label={`「${title}」の準備のタスクを足す`}
        onClick={e => openNewTaskSheet({ planId, opener: e.currentTarget })}><span aria-hidden="true">＋</span>準備のタスクを足す</button>
    </div>
  );
}

// 指定日のできごとを集める。終日(-1)が先頭、以降は時刻の順。同じ時刻は足した順
type DayItem = { sort: number; node: ReactNode };
function buildDay(ds: string): DayItem[] {
  const d = ds2d(ds), y = d.getFullYear(), m = d.getMonth(), day = d.getDate();
  const rows = currentRows();
  const shifts = allShifts().filter(s => s.date === ds), jobs = allJobs(), lds = onDay(ledgerEntries(rows), ds), wdList = withdrawalsOn(rowsOf('withdrawals'), ds),
    plans = plansOnDay(rowsOf('plans'), ds), fcList = monthlyRowsIn(y, m).filter(fc => monthDay(y, m, fc.day) === day);
  const items: DayItem[] = [];
  const push = (sort: number, node: ReactNode): void => { items.push({ sort, node }); };

  // タスク（D10）: 日の詳細には名前を出す（見るだけ。完了はタスクのタブで）
  MoneyTasks.tasksOnDay(taskRows(), ds).forEach(t => push(-1, <CalItem kind={t.completed_at ? 'タスク・済み' : 'タスク'} name={t.title} nameCls="task-ri-title" cls={'task-ri' + (t.completed_at ? ' done' : '')} />));

  jobs.forEach(job => {
    const jPayD = monthDay(y, m, jobPayDay(job)), jShimeD = jobCloseDayNum(job, y, m);
    if (day === jPayD) {
      const sm = addM(y, m, -1);
      const act = getActualSalary(job.id, sm.y, sm.m);
      const si = act ? act.actual_amount : totalShiftIncForJob(job.id, sm.y, sm.m);
      const actVia = act ? viaOf(rows, 'salary_actuals', act.id) : ''; // 実額を Claude・Muse の提案で確定したなど（D46）
      if (si > 0) push(-1, <CalItem kind={`給料の入金${act ? '・実額' : ''}${actVia ? '・' + actVia : ''}`} name={job.name} amt={'+' + yen(si)} amtIn />);
    }
    if (day === jShimeD && day !== jPayD) push(-1, <CalItem kind="バイトの締め日" name={job.name} />);
  });
  allCards().forEach(card => {
    const cl = cardCloseDay(card, y, m), billD = monthDay(y, m, card.bill_day);
    if (!card.deleted_at && day === cl) {
      const billM = addM(y, m, 1);
      const isPending = new Date(y, m, cl) >= new Date(gY(), gM(), gD());
      push(-1, <CalItem kind="カードの締め日" name={card.name} sub={`${isPending ? '集計中・' : ''}${billM.m + 1}月${monthDay(billM.y, billM.m, card.bill_day)}日に引き落とし`} />);
    }
    if (day === billD) {
      const actual = getActualCard(card.id, y, m);
      const billCycle = cardCycleForBillMonth(card, y, m);
      const amt = actual ? actual.actual_amount : billCycle.amount;
      if (card.deleted_at && !amt) return; // 削除したカードは、引き落とす分があるときだけ出す
      const isFuture = new Date(y, m, billD) > new Date(gY(), gM(), gD());
      const actualVia = actual ? viaOf(rows, 'card_bill_actuals', actual.id) : ''; // 実額を Muse の提案で入れたなど（D46）
      push(-1, <CalItem kind={`${isFuture ? 'カードの引き落とし予定日' : 'カードの引き落とし日'}${actual ? '・実額' : ''}${actualVia ? '・' + actualVia : ''}`} name={card.name}
        sub={`${fmtMD(billCycle.cs)}〜${fmtMD(billCycle.ce)} の利用分`} amt={'−' + yen(amt)} />);
    }
  });
  fcList.forEach(fc => push(-1, <CalItem kind={`毎月のお金・${monthlyPayLabel(fc)}`} name={fc.name} amt={(fc.kind === 'income' ? '+' : '−') + yen(fc.amount)} amtIn={fc.kind === 'income'} />));
  wdList.forEach(w => push(-1, <CalItem kind="ATM" name="現金を引き出し" amt={'−' + yen(w.amount)} />));
  plans.forEach(p => {
    const c = planColor(p.color);
    const isMultiDay = p.end_date !== p.start_date;
    const t = planTimeOnDay(p, ds);
    // ボタンには行の ID を持たせ、押したときにまだあるかを確かめる
    const acts = <>
      <button type="button" className="btn sm edit" data-cal-kind="plans" data-id={p.id} data-cal-action="edit-plan" onClick={() => openPlanEdit(p.id)}>編集</button>
      <button type="button" className="btn sm del" data-cal-kind="plans" data-id={p.id} data-cal-action="delete-plan" onClick={e => deletePlan(p.id, e.currentTarget)}>削除</button>
    </>;
    // 「済み」のチェック（D2）: 済みにした予定は、予算を見込みの支出に入れない。列の名前は done のまま（D11 で見直す）
    const check = (
      <label className="plan-done" title="済みにすると、予算を見込みの支出に入れません">
        <input type="checkbox" checked={!!p.done} aria-label={`「${p.title}」を済みにする（予算に含めない）`} data-cal-kind="plans" data-id={p.id} data-cal-action="toggle-plan" onChange={() => togglePlanDone(p.id)} />
        <span className={'check-box' + (p.done ? ' is-done' : '')} aria-hidden="true"></span>
      </label>
    );
    // 作成元（Claude が追加・Muse の提案。D46）も、小さなラベルに添える
    const kind = ['予定', timeRange(t), isMultiDay ? `${ds2d(p.start_date).getDate()}〜${ds2d(p.end_date).getDate()}日` : '', viaOf(rows, 'plans', p.id)].filter(Boolean).join('・');
    const sub = (p.memo || p.done) ? <>{p.memo || ''}{p.memo && p.done ? <br /> : null}{p.done ? <span className="plan-done-note">済み・予算に含めない</span> : null}</> : null;
    push(t.min,
      <div className={'ri plan-ri' + (p.done ? ' done' : '')}>
        <CalItem kind={kind} name={<><Dot color={c.dot} /> {p.title}</>} sub={sub} lead={check} amt={(p.budget || 0) > 0 ? '−' + yen(p.budget || 0) : ''} acts={acts} cls="plan-ri-main" />
        <PlanPrep planId={p.id} title={p.title} dot={c.dot} />
      </div>);
  });
  shifts.forEach(s => {
    const c = jobColorById(s.job_id, jobs), r = calcShiftInc(s), start = hhmm(s.start_time), end = hhmm(s.end_time);
    const sub = [r.restMin > 0 ? `休憩${r.restMin}分` : '', r.nightH > 0 ? `深夜${r.nightH.toFixed(1)}h` : '', r.transport > 0 ? `交通費 ${yen(r.transport)}` : ''].filter(Boolean).join('　');
    const via = viaOf(rows, 'shifts', s.id);
    push(hm2min(start), <CalItem kind={`シフト・${start}〜${end}${via ? '・' + via : ''}`} name={jobName(s.job_id)} sub={sub} dot={c.dot} amt={'+' + yen(r.total)} amtIn />);
  });
  const cards = rowsOf('cards');
  lds.forEach(l => {
    const acts = <>
      <button type="button" className="btn sm edit" data-cal-kind="ledger" data-id={l.id} data-cal-action="edit-ledger" onClick={() => openLdgEdit(l.id)}>編集</button>
      <button type="button" className="btn sm del" data-cal-kind="ledger" data-id={l.id} data-cal-action="delete-ledger" onClick={() => delLedger(l.id)}>削除</button>
    </>;
    push(-1, <CalItem kind={`${l.kind === 'expense' ? '支出' : '収入'}・${l.category}・${payLabel(l, cards)}`} name={l.name} amt={(l.kind === 'expense' ? '−' : '+') + yen(l.amount)} amtIn={l.kind !== 'expense'} acts={acts} />);
  });
  items.sort((a, b) => a.sort - b.sort); // 同じ値は、足した順のまま（安定な並べ替え）
  return items;
}

// 相手の日の詳細（見るだけ）。予定とシフトだけ
function buildPartnerDay(ds: string, data: SharedCalendar | undefined): DayItem[] {
  const items: DayItem[] = [];
  if (!data) return items;
  sharedPlansOnDay(data.plans, ds).forEach(p => {
    const t = sharedPlanTime(p, ds);
    const multi = p.end_date !== p.start_date ? `${fmtMD(ds2d(p.start_date))}〜${fmtMD(ds2d(p.end_date))}` : '';
    items.push({ sort: t.min, node: <CalItem kind={['予定', timeRange(t)].filter(Boolean).join('・')} name={p.title} sub={multi} dot={planColor(p.color).dot} /> });
  });
  sharedShiftsOnDay(data.shifts, ds).forEach(sh => {
    const t = sharedShiftTime(sh);
    items.push({ sort: hm2min(t.start), node: <CalItem kind={`シフト・${t.start}〜${t.end}`} name={sh.job} dot={planColor('teal').dot} /> });
  });
  items.sort((a, b) => a.sort - b.sort);
  return items;
}

/** 日の詳細（月表示で日を押したとき。#day-detail） */
function DayDetail({ ds, s }: { ds: string; s: CalState }) {
  const d = ds2d(ds), hd = getHoliday(ds);
  const items = s.owner ? buildPartnerDay(ds, s.partner?.data) : buildDay(ds);
  return <>
    {/* 日付はマステに書いて貼る（祝日は赤ペンで横に書く） */}
    <div className="day-detail-head">
      <h3 className="day-detail-date"><span className="tape-label bleed">{`${d.getMonth() + 1}月${d.getDate()}日（${DAYS[d.getDay()]}）`}</span>{hd && <span className="day-detail-holiday">{hd}</span>}</h3>
      <span className="day-detail-actions"><button type="button" className="icon-btn" aria-label="日の詳細を閉じる" data-cal-action="close-detail" onClick={closeDayDetail}><CloseIcon /></button></span>
    </div>
    {items.length ? items.map((i, k) => <Fragment key={k}>{i.node}</Fragment>)
      : <div className="empty day-detail-empty">{s.owner ? 'この日の予定・シフトはありません' : 'この日は、まだ何もありません。下のボタンで足せます'}</div>}
  </>;
}

