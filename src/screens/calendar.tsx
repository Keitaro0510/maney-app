// カレンダーの画面（D20 の 9・D50・D51「景色」）。月の表・選んだ日の中身（予定など）・相手のカレンダー（D39）。祝日は src/holidays.ts。
// 見た目は見本 docs/design/ios-mock.html の scrCal（calCells・calSelect・calGo・calMove・calToday）。CSS は src/styles/screens/calendar.css
// - 大きな題「11月 2026年」の右に「今日」「‹」「›」。月の表は横に払っても月が変わる
// - 日を押すと、下の「選んだ日の中身」がその日になる（いつも、どこかの日を選んでいる。はじめは今日）
// - 月のマスには、予定・シフト・お金の点（色は下の凡例）と、タスクの件数の印（D10）
import { Fragment, useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { saveRows, currentRows, rowsOf, currentSettings, userKey } from '../sync.ts';
import { stepOf, addDay, viewDays, type CalView } from '../calendar-layout.ts';
import { withdrawalsOn } from '../withdrawals.ts';
import { viaOf } from '../proposals.ts';
import { getToday, getNow, gY, gM, toDS, addM, ds2d, monthDay, fmtMD, DAYS, hhmm } from '../dates.ts';
import { followMonth } from '../clock.ts';
import { toast } from '../ui.ts';
import * as MoneyTasks from '../tasks.ts';
import { taskRows, planRows, openTaskSheet, openNewTaskSheet, setTaskDone } from './tasks.tsx';
import { allJobs, allShifts, jobName, monthShifts, jobPayDay, jobCloseDayNum, calcShiftInc } from '../shifts.ts';
import { monthlyRowsIn } from './monthly.tsx';
import { plansOnDay, planTimeOnDay, hm2min, planGroup, updatePlan } from '../plans.ts';
import { ledgerEntries, onDay, payLabel } from '../ledger.ts';
import { allCards, cardCloseDay, cardBillAmount } from '../cards.ts';
import { jobColorById, planColor, calendarTone } from '../palette.ts';
import { calendarStore } from '../calendars.ts';
import { ensureHolidays, getHoliday } from '../holidays.ts';
import { openPlanModal, openPlanEdit } from './plans.tsx';
import { openShiftModal } from './shift.tsx';
import { openLedgerModal, openLdgEdit } from './ledger.tsx';
import { moneyOnDay } from './calendar-money.ts';
import { TimeGrid } from './calendar-time.tsx';
import { useShow, getShow, openShowSheet } from './calendar-show.tsx';
import {
  listShares, fetchSharedCalendar, sharedPlansOnDay, sharedPlanTime, sharedShiftsOnDay, sharedShiftTime,
  type ShareRow, type SharedCalendar,
} from '../share.ts';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import { sessionStore, sw, useOnOpen } from '../navigation.ts';
import { Page, LargeTitle, GlassPill, GlassButton, Seg, ActionButton, PanelHeading, Icon, fmt } from '../react/parts.tsx';

interface CalState {
  /** 見ている月（m は 0〜11） */
  y: number; m: number;
  /** 選んだ日（'YYYY-MM-DD'）。null なら、その月の決まった日（今の月なら今日、ほかの月なら1日） */
  sel: string | null;
  /** 月を変えた向き（-1・+1。月の表をその向きから出す。0 なら動かさない） */
  dir: number;
  /** 見ている相手（null なら自分）。相手のカレンダーは見るだけ（D39） */
  owner: ShareRow | null;
  /** 見られる相手（承認済み） */
  viewable: ShareRow[];
  partner: { key: string; data: SharedCalendar } | null;
  partnerError: string;
  /** 表示（D55 の3つ目）。list は月の表と選んだ日の中身、ほかは時間の枠の日数。端末ごとに覚える */
  view: CalView;
  /** 月の表の広がり（0 たたむ〜1 広げる）。表示を変えると、その表示の既定に戻る */
  fold: number;
}
const calStore = createStore<CalState>({ y: getNow().getFullYear(), m: getNow().getMonth(), sel: null, dir: 0, owner: null, viewable: [], partner: null, partnerError: '', view: 'list', fold: 1 });

// ---------- 表示の切り替え（D55 の3つ目） ----------
const VIEW_NAME = 'cal-view';
const VIEWS: readonly CalView[] = ['list', '1', '3', '7'];
const foldOf = (view: CalView): number => (view === 'list' ? 1 : 0);
/** 端末に覚えた表示（なければ null） */
function readView(): CalView | null {
  try { const v = localStorage.getItem(userKey(VIEW_NAME)); return VIEWS.includes(v as CalView) ? v as CalView : null; } catch { return null; }
}
/** 表示を変えて、端末に覚える。月の表は、その表示の既定（一覧は広げる・ほかはたたむ）に戻す */
function setView(view: CalView): void {
  calStore.set(s => (s.view === view ? { ...s, fold: foldOf(view) } : { ...s, view, fold: foldOf(view) }));
  try { localStorage.setItem(userKey(VIEW_NAME), view); } catch { /* 覚えられなくても、開いている間は効く */ }
}
const STEP_NAME: Record<CalView, string> = { list: '月', 1: '日', 3: '3日', 7: '週' };
/** 選んだ日を n 日動かす。月をまたいだら、見ている月もその月にする */
function goDays(n: number): void {
  const s = calStore.get();
  selectDay(addDay(s.sel || defaultSel(s.y, s.m), n));
}
/** その日を選び、見ている月もその月にする（時間の枠で、月をまたぐ日を選んだ・払ったときも、題と月の表を合わせる） */
function selectDay(ds: string): void {
  const y = Number(ds.slice(0, 4)), m = Number(ds.slice(5, 7)) - 1;
  calStore.set(s => ({ ...s, sel: ds, y, m, dir: Math.sign(y * 12 + m - (s.y * 12 + s.m)) }));
}
/** 前へ・次へ（一覧は1か月、ほかは表示の日数） */
function calStep(dir: number): void {
  const st = stepOf(calStore.get().view);
  if (st === 'month') calMove(dir); else goDays(dir * st);
}
const holidayStore = createStore(0); // 祝日を読み終えたら1つ上げる（描き直す）

let viewableAt = 0;
const VIEWABLE_TTL = 60000;
const EMPTY_CAL: SharedCalendar = { plans: [], shifts: [] };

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
  calStore.set({ ...s, owner: next, partnerError: '', partner: null, dir: 0 });
}

/** 月の表の範囲（最初の日の曜日と日数） */
function monthGrid(y: number, m: number): { first: number; dim: number } {
  return { first: new Date(y, m, 1).getDay(), dim: new Date(y, m + 1, 0).getDate() };
}

// 今のカレンダーに見える月の、相手の予定とシフトを読む
async function loadPartner(): Promise<void> {
  const s = calStore.get();
  if (!s.owner) return;
  const { dim } = monthGrid(s.y, s.m);
  // 見ている月の1日〜末日と、時間の枠に並べる日（月をまたぐ3日・週。D55 の3つ目）を合わせた範囲
  const shown = s.view === 'list' ? [] : viewDays(s.sel || defaultSel(s.y, s.m), s.view);
  const from = [toDS(s.y, s.m, 1), ...shown].sort()[0], to = [toDS(s.y, s.m, dim), ...shown].sort().at(-1) as string;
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

/** 日付が変わったとき。今の月を見ていれば、新しい今日の月にする（選んだ日は、決まった日＝新しい今日に戻す） */
export function onCalendarDayChanged(prev: Date, now: Date): void {
  calStore.set(s => {
    const ym = followMonth({ y: s.y, m: s.m }, prev, now);
    return ym.y === s.y && ym.m === s.m ? s : { ...s, ...ym, sel: null, dir: 0 };
  });
}

/** 自分のカレンダーで、その日を開く（会社の予定を貼ったあとの「カレンダーで見る」。D55） */
export function showCalendarDay(ds: string): void {
  calStore.set(s => ({ ...s, y: Number(ds.slice(0, 4)), m: Number(ds.slice(5, 7)) - 1, sel: ds, dir: 0, owner: null, partner: null, partnerError: '' }));
  sw('cal');
}

/** 選んだ日を、その月の決まった日（今の月なら今日、ほかの月なら1日）に戻す（前は「日の詳細を閉じる」だった） */
export function closeDayDetail(): void { calStore.set(s => (s.sel ? { ...s, sel: null } : s)); }

/** その月で、はじめに選んでおく日（今の月なら今日、ほかの月なら1日） */
function defaultSel(y: number, m: number): string {
  return y === gY() && m === gM() ? getToday() : toDS(y, m, 1);
}

// dir: -1|+1。月単位で動かす（見本の calMove）
function calMove(dir: number): void {
  calStore.set(s => { const nm = addM(s.y, s.m, dir); return { ...s, y: nm.y, m: nm.m, sel: null, dir }; });
}
// 今日の月にして、今日を選ぶ（見本の calToday）
function calToday(): void {
  calStore.set(s => {
    const dir = Math.sign((gY() * 12 + gM()) - (s.y * 12 + s.m));
    return { ...s, y: gY(), m: gM(), sel: null, dir };
  });
}

/** 予定の「済み」を切り替える（D2）。済みにした予定は、予算を見込みの支出に入れない */
export function togglePlanDone(id: string): void {
  const p = rowsOf('plans').find(x => x.id === id);
  if (!p) return; // 選んだ日の中身が古かった（別の端末などで消えた）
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
  const scrollRef = useRef<HTMLDivElement>(null);
  const agendaRef = useRef<HTMLElement>(null);

  // 開いたとき（ログインしたときも）に、見られる相手の一覧を読み直す（1分に1回まで）
  useOnOpen('cal', () => { void refreshViewable(); });
  useEffect(() => { if (ready) void refreshViewable(); }, [ready]);
  // ログインしたら、端末に覚えた表示にする（D55 の3つ目）
  useEffect(() => { if (!ready) return; const v = readView(); if (v) calStore.set(c => ({ ...c, view: v, fold: foldOf(v) })); }, [ready]);
  // 当月・前月・翌月分の祝日を取得（カレンダーに表示されるため）
  useEffect(() => {
    const p = addM(s.y, s.m, -1), n = addM(s.y, s.m, 1);
    let alive = true;
    void ensureHolidays([toDS(s.y, s.m, 1), toDS(p.y, p.m, 1), toDS(n.y, n.m, 1)]).then(() => { if (alive) holidayStore.set(v => v + 1); });
    return () => { alive = false; };
  }, [s.y, s.m]);
  useEffect(() => { void loadPartner(); }, [s.owner?.owner_id, s.y, s.m, s.sel, s.view]);

  const sel = s.sel || defaultSel(s.y, s.m);
  const viewing = !!s.owner;
  const show = useShow(); // 表示のオン・オフ（D55 の3つ目）。相手のカレンダーには使わない

  // 日を押したとき: 下の中身をその日にする。中身が画面の下のほう（タブバーの近く）に隠れていれば、見えるところまで送る（#71）
  const pickDay = (ds: string): void => {
    flushSync(() => calStore.set(c => ({ ...c, sel: ds })));
    const box = scrollRef.current, ag = agendaRef.current;
    if (!box || !ag) return;
    const view = box.getBoundingClientRect(), top = ag.getBoundingClientRect().top;
    if (top > view.bottom - 230) {
      const reduce = matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
      box.scrollBy({ top: top - (view.top + view.height * 0.45), behavior: reduce ? 'auto' : 'smooth' });
    }
  };
  // 追加のボタン。選んだ日に足す（相手のカレンダーは見るだけなので出さない）
  const add = (kind: 'plan' | 'shift' | 'ledger'): void => {
    if (viewing) return;
    if (kind === 'plan') openPlanModal(sel);
    else if (kind === 'shift') openShiftModal(sel);
    else openLedgerModal(sel);
  };

  return (
    <Page title={`${s.m + 1}月`} scrollRef={scrollRef} className={s.view === 'list' ? '' : 'cal-fit'}>
      <LargeTitle id="cal-title" sub={`${s.y}年`} right={<>
        <GlassPill onClick={calToday} id="cal-today">今日</GlassPill>
        <GlassButton small icon="back" label={`前の${STEP_NAME[s.view]}`} onClick={() => calStep(-1)} id="cal-prev" />
        <GlassButton small icon="chev" label={`次の${STEP_NAME[s.view]}`} onClick={() => calStep(1)} id="cal-next" />
        {!viewing && <GlassButton small icon="eye" label="表示するカレンダー" onClick={openShowSheet} id="cal-show" />}
      </>}>{`${s.m + 1}月`}</LargeTitle>

      {/* 相手のカレンダーに切り替える（D39。つながった相手がいるときだけ出る。見るだけ） */}
      {!!s.viewable.length && (
        <Seg id="cal-who" label="見るカレンダー" value={s.owner?.owner_id || 'me'} onChange={switchWho}
          options={[{ value: 'me', label: '自分' }, ...s.viewable.map(r => ({ value: r.owner_id, label: r.nickname || '相手' }))]} />
      )}
      {viewing && (
        <p id="cal-who-note" className={'cal-who-note' + (s.partnerError ? ' err' : '')} role="status">
          {s.partnerError || `${s.owner?.nickname || '相手'}のカレンダー（見るだけ。予定とシフトだけ見えます）`}
        </p>
      )}

      <section className="s-panel cal-month" aria-label={`${s.y}年${s.m + 1}月のカレンダー`}>
        <div className="cal-wd" aria-hidden="true">{DAYS.map((w, i) => <span key={w} className={i === 0 ? 'su' : i === 6 ? 'sa' : ''}>{w}</span>)}</div>
        <FoldBox s={s} sel={sel}>{ready && <MonthGrid s={s} sel={sel} onDay={pickDay} onSwipe={dir => (s.fold ? calMove(dir) : goDays(7 * dir))} />}</FoldBox>
        {s.view === 'list' && <p className="legend cal-legend">
          {(viewing || show.plan) && <span><i style={cv('var(--c-plan)')} />予定</span>}{(viewing || show.shift) && <span><i style={cv('var(--c-shift)')} />シフト</span>}
          {!viewing && <>{show.money && <span><i style={cv('var(--c-money)')} />お金（入金・引き落とし）</span>}{show.task && <span><b className="cal-tk-l" aria-hidden="true">1</b>タスク</span>}</>}
          {!viewing && <WorkLegend />}
        </p>}
      </section>

      <Seg id="cal-view" label="表示" value={s.view} onChange={setView}
        options={[{ value: 'list', label: '一覧' }, { value: '1', label: '1日' }, { value: '3', label: '3日' }, { value: '7', label: '週' }]} />

      {s.view !== 'list' && ready && <TimeGrid view={s.view} sel={sel} partner={viewing ? s.partner?.data ?? EMPTY_CAL : null} onPick={selectDay}
        onList={ds => { selectDay(ds); setView('list'); }} />}

      {s.view === 'list' && !viewing && (
        <div className="s-acts cal-acts" id="cal-add-row">
          <ActionButton primary icon="calplus" onClick={() => add('plan')} id="cal-add-plan" label={`${mdLabel(sel)}に予定を足す`}>予定</ActionButton>
          <ActionButton icon="shift" onClick={() => add('shift')} id="cal-add-shift" label={`${mdLabel(sel)}にシフトを足す`}>シフト</ActionButton>
          <ActionButton icon="plus" onClick={() => add('ledger')} id="cal-add-ledger" label={`${mdLabel(sel)}の支出を記録`}>支出</ActionButton>
        </div>
      )}

      {s.view === 'list' && <section ref={agendaRef} className="s-panel cal-agenda" id="day-detail" aria-label="選んだ日の予定など">
        {ready && <Agenda ds={sel} s={s} />}
      </section>}
    </Page>
  );
}

const cv = (c: string): CSSProperties => ({ '--c': c } as CSSProperties);

// ---------- 月の表のたたみ（D55 の3つ目。見本 calendar-views-mock.html の fold） ----------
const ROW_H = 54; // .cal-d の高さ
const FOLD_PAD = 4; // タスクの印（.cal-tk）が上の端で切れないように、上に足す余白
const FOLD_CUT = 6; // たたんだとき、下の行のタスクの印がのぞかないように、下の端を削る
/** たたんだときに見える行（選んだ日の行。選んだ日がほかの月なら1行目） */
const foldRow = (y: number, m: number, first: number, sel: string): number => {
  const inMonth = sel.startsWith(toDS(y, m, 1).slice(0, 8));
  return Math.floor((first + (inMonth ? Number(sel.slice(8, 10)) : 1) - 1) / 7);
};

/** 月の表をたたむ・広げる入れ物と、下のつまみ。つまみは指に 1:1 で動き、離したら速さか半分を超えたかで決める（emil:gestures） */
function FoldBox({ s, sel, children }: { s: CalState; sel: string; children: ReactNode }) {
  const { first, dim } = monthGrid(s.y, s.m), rows = Math.ceil((first + dim) / 7);
  const row = foldRow(s.y, s.m, first, sel);
  const box = useRef<HTMLDivElement>(null), inner = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; y0: number; p0: number; p: number; moved: boolean; ly: number; lt: number; v: number } | null>(null);
  const height = (p: number): number => ROW_H * (1 + (rows - 1) * p) + FOLD_PAD - FOLD_CUT * (1 - p);
  const shift = (p: number): string => `translateY(${-row * ROW_H * (1 - p)}px)`;
  const place = (p: number): void => {
    if (box.current) box.current.style.height = `${height(p)}px`;
    if (inner.current) inner.current.style.transform = shift(p);
  };
  const setFold = (fold: number): void => calStore.set(c => (c.fold === fold ? c : { ...c, fold }));
  const finish = (e: React.PointerEvent, cancel: boolean): void => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    box.current?.classList.remove('drag');
    const to = !d.moved ? (cancel ? s.fold : s.fold ? 0 : 1)
      : !cancel && Math.abs(d.v) > 0.35 ? (d.v > 0 ? 1 : 0) : (d.p > 0.5 ? 1 : 0);
    place(to);
    setFold(to);
  };
  return <>
    <div ref={box} className="cal-fold" style={{ height: height(s.fold) }}>
      <div ref={inner} className="cal-fold-in" style={{ transform: shift(s.fold) }}>{children}</div>
    </div>
    <button type="button" id="cal-fold" className="cal-fold-grab" aria-label={s.fold ? '月の表をたたむ' : '月の表を広げる'}
      onPointerDown={e => {
        e.currentTarget.setPointerCapture?.(e.pointerId);
        drag.current = { id: e.pointerId, y0: e.clientY, p0: s.fold, p: s.fold, moved: false, ly: e.clientY, lt: e.timeStamp, v: 0 };
      }}
      onPointerMove={e => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId) return;
        const dy = e.clientY - d.y0;
        if (!d.moved && Math.abs(dy) < 6) return;
        if (!d.moved) { d.moved = true; box.current?.classList.add('drag'); }
        if (e.timeStamp > d.lt) { d.v = (e.clientY - d.ly) / (e.timeStamp - d.lt); d.ly = e.clientY; d.lt = e.timeStamp; }
        d.p = Math.min(1, Math.max(0, d.p0 + dy / Math.max(1, (rows - 1) * ROW_H)));
        place(d.p);
      }}
      onPointerUp={e => finish(e, false)} onPointerCancel={e => finish(e, true)}
      // キーボード（Enter・スペース）で押したとき。指とマウスは onPointerUp で決める
      onClick={e => { if (e.detail === 0) setFold(s.fold ? 0 : 1); }} />
  </>;
}
const mdLabel = (ds: string): string => { const d = ds2d(ds); return `${d.getMonth() + 1}月${d.getDate()}日`; };

/** 凡例の、会社のカレンダー（D55） */
function WorkLegend() {
  return <>{useStore(calendarStore).data?.calendars.filter(c => c.visible).map(c => <span key={c.id}><i style={cv(calendarTone(c.color))} />{c.name}</span>)}</>;
}

/** 月の表のマス（見本の calCells）。日曜・祝日は赤、土曜は青。下に、予定・シフト・お金の点。横に払うと月が変わる */
function MonthGrid({ s, sel, onDay, onSwipe }: { s: CalState; sel: string; onDay: (ds: string) => void; onSwipe: (dir: number) => void }) {
  const { y, m } = s;
  const { first, dim } = monthGrid(y, m);
  const today = getToday();
  const partner = s.owner ? (s.partner?.data || EMPTY_CAL) : null;
  const swipe = useRef<{ x: number; y: number; id: number } | null>(null);
  const swiped = useRef(0);

  // 自分のカレンダーで使う、月ごとの値（毎月のお金の日・締め日・給料日・タスクの件数）
  const shiftDays = new Set(monthShifts(y, m).map(sh => Number(sh.date.slice(8, 10))));
  const jobs = allJobs(), cards = allCards();
  const withdrawals = rowsOf('withdrawals'), planList = rowsOf('plans');
  const fcDays = new Set(monthlyRowsIn(y, m).map(fc => monthDay(y, m, fc.day))); // 毎月のお金がある日（D14）
  const shimeD = jobs.map(j => jobCloseDayNum(j, y, m)), payD = (jobs.length ? jobs.map(jobPayDay) : [currentSettings().shift_pay_day || 10]).map(p => monthDay(y, m, p));
  const taskCount = MoneyTasks.countByDay(taskRows()); // タスクの件数（期限の日ごと。D10）
  // 会社のカレンダー（D55）。画面に出すものだけ。点は、カレンダーの色
  const work = useStore(calendarStore).data, workDays = new Set(work?.events.map(e => `${e.calendar_id} ${e.date}`));
  const show = useShow(); // 表示のオン・オフ（D55 の3つ目）

  const cells: ReactNode[] = [];
  // たたんでいるときは、見える1行のほかを Tab や読み上げで入れなくする
  const shownRow = s.fold ? -1 : foldRow(y, m, first, sel);
  for (let i = 0; i < first; i++) cells.push(<span key={'e' + i} aria-hidden="true" />);
  for (let day = 1; day <= dim; day++) {
    const ds = toDS(y, m, day), w = (first + day - 1) % 7, holiday = getHoliday(ds), isT = ds === today;
    let hasPlan: boolean, hasShift: boolean, hasMoney = false;
    let mark: ReactNode = null, markLabel = '';
    const works = partner ? [] : (work?.calendars ?? []).filter(c => c.visible && workDays.has(`${c.id} ${ds}`));
    if (partner) {
      // 相手のカレンダー: 祝日・予定・シフトだけ（見るだけ。自分のお金・タスクは出さない）
      hasPlan = sharedPlansOnDay(partner.plans, ds).length > 0;
      hasShift = sharedShiftsOnDay(partner.shifts, ds).length > 0;
    } else {
      hasPlan = show.plan && plansOnDay(planList, ds).length > 0;
      hasShift = show.shift && shiftDays.has(day);
      const isBill = cards.some(c => monthDay(y, m, c.bill_day) === day && (!c.deleted_at || cardBillAmount(c, y, m) > 0));
      const isClose = cards.some(c => !c.deleted_at && cardCloseDay(c, y, m) === day);
      hasMoney = show.money && (payD.includes(day) || shimeD.includes(day) || isClose || isBill || fcDays.has(day) || withdrawalsOn(withdrawals, ds).length > 0);
      // タスクは、日付の右上の小さな印と件数（予定の点とは形を分ける。#138・D10）
      const tc = show.task ? taskCount.get(ds) : undefined;
      if (tc) {
        mark = <span className={'cal-tk task-mark' + (tc.open ? (ds < today ? ' late' : '') : ' done')} aria-hidden="true">{tc.open ? (tc.open > 9 ? '9+' : tc.open) : '✓'}</span>;
        markLabel = tc.open ? `・未完了のタスク${tc.open}件` : '・タスクはすべて完了';
      }
    }
    const kinds = [hasPlan && ['plan', '予定'], hasShift && ['shift', 'シフト'], hasMoney && ['money', 'お金']].filter(Boolean) as [string, string][];
    const cls = ['cal-d', w === 0 ? 'su' : w === 6 ? 'sa' : '', holiday ? 'hol' : '', isT ? 'today' : ''].filter(Boolean).join(' ');
    const names = [...kinds.map(k => k[1]), ...works.map(c => c.name)];
    const label = `${m + 1}月${day}日（${DAYS[w]}）${isT ? '・今日' : ''}${holiday ? `・${holiday}` : ''}${names.length ? '・' + names.join('と') + 'あり' : ''}${markLabel}`;
    cells.push(
      <button key={ds} type="button" className={cls} data-day={ds} aria-pressed={ds === sel} aria-label={label}
        inert={shownRow >= 0 && Math.floor((first + day - 1) / 7) !== shownRow ? true : undefined}
        onClick={() => { if (Date.now() - swiped.current < 350) return; onDay(ds); }}>
        <span className="cn">{day}{mark}</span>
        <span className="cal-dots" aria-hidden="true">{[...kinds.map(([k]) => `var(--c-${k})`), ...works.map(c => calendarTone(c.color))].slice(0, 5).map((c, i) => <i key={i} style={cv(c)} />)}</span>
      </button>,
    );
  }
  // 月を変えたときは、変えた向きから出す（動きを減らす設定では CSS で止める）
  return (
    <div key={`${y}-${m}`} className={'cal-g' + (s.dir > 0 ? ' go-n' : s.dir < 0 ? ' go-p' : '')} id="cal-body"
      onPointerDown={e => { swipe.current = { x: e.clientX, y: e.clientY, id: e.pointerId }; }}
      onPointerCancel={() => { swipe.current = null; }}
      onPointerUp={e => {
        const st = swipe.current; swipe.current = null;
        if (!st || st.id !== e.pointerId) return;
        const dx = e.clientX - st.x, dy = e.clientY - st.y;
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) { swiped.current = Date.now(); onSwipe(dx < 0 ? 1 : -1); }
      }}>
      {cells}
    </div>
  );
}

// ---------- 選んだ日の中身（見本の agendaInner・agRow） ----------
const yen = (n: number): string => '¥' + fmt(n);
const timeRange = (t: { start: string; end: string }): string => t.start && t.end ? `${t.start}〜${t.end}` : t.start ? t.start : t.end ? `〜${t.end}` : '';
const join = (...xs: (string | false | null | undefined)[]): string => xs.filter(Boolean).join('・');

/** 中身の並び: 祝日 → 予定とシフト（終日が先、あとは時刻の順）→ お金 → 家計簿の記録 → タスク。同じなら足した順 */
type AgItem = { rank: number; min: number; count: boolean; node: ReactNode };

/** 1行（時刻・色の帯・名前と補足・金額）。onClick があれば押せる */
function AgLine({ time, color, title, sub, amt, amtIn, plain = false }: { time?: string; color: string; title: ReactNode; sub?: ReactNode; amt?: string; amtIn?: boolean; plain?: boolean }) {
  return <>
    <span className="ag-t">{time || ''}</span>
    <span className="kb" style={cv(color)} />
    <span className="grow"><span>{title}</span>{sub ? <small>{sub}</small> : null}</span>
    {amt ? <span className={'num' + (amtIn ? ' plus' : '') + (plain ? ' ag-plain' : '')}>{amt}</span> : null}
  </>;
}
function AgRow(o: { time?: string; color: string; title: ReactNode; sub?: ReactNode; amt?: string; amtIn?: boolean; plain?: boolean; className?: string }) {
  return <div className={'rowline ag-r' + (o.className ? ' ' + o.className : '')} style={{ '--inset': '70px' } as CSSProperties}><AgLine {...o} /></div>;
}

// 準備のタスクを広げた予定（#241 の案C）。日を変えると、たたんだ形に戻る（覚えている日と違えば、どれも広げていないとみなす）
const prepOpenStore = createStore<{ day: string; ids: readonly string[] }>({ day: '', ids: [] });
function togglePrep(day: string, planId: string): void {
  prepOpenStore.set(s => {
    const ids = s.day === day ? s.ids : [];
    return { day, ids: ids.includes(planId) ? ids.filter(x => x !== planId) : [...ids, planId] };
  });
}

// 予定の準備のタスク（D44・#241 の案C）。何日もある予定は、まとまりのどの日にも、初日にひもづくタスクを出す。
// ふだんは「準備 1/3・次にやるタスク」の1行にたたみ、押すと広がる。広げた中の丸で済みにでき（D10 を変えた）、名前を押すと直す画面。
// いちばん下のボタンで、この予定の準備のタスクを足す。準備のタスクがない予定には何も出さない（足すのは予定を直すシートから）
function PlanPrep({ planId, title, day }: { planId: string; title: string; day: string }) {
  const opened = useStore(prepOpenStore);
  const group = planGroup(planRows(), planId);
  const prep = MoneyTasks.prepTasksOf(taskRows(), group.length ? group.map(g => g.id) : [planId]);
  if (!prep.length) return null;
  const today = getToday();
  const done = prep.length - MoneyTasks.openCount(prep);
  const next = prep.find(t => !t.completed_at);
  // たたんだ1行は短く。曜日を外す（「11/20まで」。見本と同じ）
  const nextDue = next ? MoneyTasks.dueLabel(next.due_date, today).replace(/（.）/, '') : '';
  const isOpen = opened.day === day && opened.ids.includes(planId);
  const foldId = `prep-${planId}`;
  return (
    <div className="prep">
      <button type="button" className="prep-sum" data-cal-action="toggle-prep" data-plan-id={planId} aria-expanded={isOpen} aria-controls={foldId}
        onClick={() => togglePrep(day, planId)}>
        <span className="prep-ring" aria-hidden="true" style={{ '--p': Math.round((done / prep.length) * 100) } as CSSProperties} />
        <span className="prep-nx">準備 <b>{done}/{prep.length}</b>{next ? `・${next.title}${nextDue ? ' ' + nextDue : ''}` : '・すべて済み'}</span>
        <Icon name="chev" className="i chev" />
      </button>
      <div className={'prep-fold' + (isOpen ? ' open' : '')} id={foldId} inert={!isOpen}>
        <div className="prep-in">
          {prep.map(tk => {
            const due = MoneyTasks.dueLabel(tk.due_date, today, !!tk.completed_at);
            const late = !tk.completed_at && !!tk.due_date && tk.due_date < today;
            const doing = MoneyTasks.isDoing(tk);
            return (
              <div key={tk.id} className={'prep-t' + (tk.completed_at ? ' done' : '')}>
                <button type="button" className="circ prep-ck" role="checkbox" aria-checked={!!tk.completed_at} data-cal-action="done-task" data-task-id={tk.id}
                  data-doing={doing || undefined} aria-label={`「${tk.title}」${doing ? '（着手中）' : ''}を済みにする`} onClick={() => setTaskDone(tk.id, !tk.completed_at)} />
                <button type="button" className="prep-b" data-cal-action="open-task" data-task-id={tk.id}
                  aria-label={`準備のタスク「${tk.title}」${tk.completed_at ? '（済み）' : ''}を開く`} onClick={e => openTaskSheet(tk.id, e.currentTarget)}>
                  <span className="prep-name">{tk.title}</span>
                  {due && <span className={'prep-due' + (late ? ' late' : '')}>{due}</span>}
                  <Icon name="chev" className="i chev" />
                </button>
              </div>
            );
          })}
          <button type="button" className="prep-add" data-cal-action="add-prep" data-plan-id={planId} aria-label={`「${title}」の準備のタスクを足す`}
            onClick={e => openNewTaskSheet({ planId, opener: e.currentTarget })}><Icon name="plus" />準備のタスクを足す</button>
        </div>
      </div>
    </div>
  );
}

// 選んだ日のできごとを集める（自分のカレンダー）
function buildDay(ds: string): AgItem[] {
  const rows = currentRows();
  const shifts = allShifts().filter(s => s.date === ds), jobs = allJobs(), lds = onDay(ledgerEntries(rows), ds), plans = plansOnDay(rowsOf('plans'), ds);
  const items: AgItem[] = [];
  const show = getShow(); // 表示のオン・オフ（D55 の3つ目）。お金を切っても、家計簿の記録は残す
  const money = (node: ReactNode): void => { if (show.money) items.push({ rank: 2, min: 0, count: true, node }); };
  const MONEY = 'var(--c-money)';

  moneyOnDay(ds).forEach(it => money(<AgRow color={MONEY} title={it.title} sub={it.sub} amt={it.amount === null ? undefined : (it.income ? '+' : '−') + yen(it.amount)} amtIn={it.income} />));

  if (show.plan) plans.forEach(p => {
    const t = planTimeOnDay(p, ds);
    const multi = p.end_date !== p.start_date ? `${fmtMD(ds2d(p.start_date))}〜${fmtMD(ds2d(p.end_date))}` : '';
    const budget = (p.budget || 0) > 0 ? `予算 ${yen(p.budget || 0)}` : '';
    // 作成元（Claude が追加・Muse の提案。D46）・メモ・済み（D2）も、補足に添える
    const sub = join(p.start_date === p.end_date && t.start && t.end ? timeRange(t) : '', multi, budget, viaOf(rows, 'plans', p.id), p.memo, p.done && '済み・予算に含めない');
    const time = t.start || (t.end ? '〜' + t.end : '終日');
    items.push({
      rank: 1, min: t.min, count: true, node: (
        <div className={'ag-plan' + (p.done ? ' done' : '')}>
          <div className={'rowline ag-r ag-pl' + (p.done ? ' done' : '')} style={{ '--inset': '70px' } as CSSProperties}>
            {/* 押すと直す画面。消すのも、その画面の下から */}
            <button type="button" className="ag-main" data-cal-kind="plans" data-id={p.id} data-cal-action="edit-plan"
              aria-label={`「${p.title}」を直す（${join(time, sub)}）`} onClick={() => openPlanEdit(p.id)}>
              <AgLine time={time} color={planColor(p.color).dot} title={p.title} sub={sub} />
            </button>
            {/* 「済み」のチェック（D2）: 済みにした予定は、予算を見込みの支出に入れない。列の名前は done のまま（D11 で見直す） */}
            <button type="button" className="circ ag-done" role="checkbox" aria-checked={!!p.done} data-cal-kind="plans" data-id={p.id} data-cal-action="toggle-plan"
              aria-label={`「${p.title}」を済みにする（予算に含めない）`} onClick={() => togglePlanDone(p.id)} />
          </div>
          <PlanPrep planId={p.id} title={p.title} day={ds} />
        </div>
      ),
    });
  });
  if (show.shift) shifts.forEach(s => {
    const c = jobColorById(s.job_id, jobs), r = calcShiftInc(s), start = hhmm(s.start_time), end = hhmm(s.end_time);
    const sub = join(`${start}〜${end}`, r.restMin > 0 && `休憩${r.restMin}分`, r.nightH > 0 && `深夜${r.nightH.toFixed(1)}h`, r.transport > 0 && `交通費 ${yen(r.transport)}`, '給料の見込み', viaOf(rows, 'shifts', s.id));
    items.push({ rank: 1, min: hm2min(start), count: true, node: <AgRow time={start} color={c.dot} title={jobName(s.job_id)} sub={sub} amt={yen(r.total)} plain /> });
  });
  // 会社の予定の写し（D55）。見るだけなので、押せない
  const work = calendarStore.get().data;
  work?.calendars.filter(c => c.visible).forEach(c => work.events.filter(e => e.calendar_id === c.id && e.date === ds).forEach(e => {
    const start = hhmm(e.start_time), end = hhmm(e.end_time);
    items.push({ rank: 1, min: start ? hm2min(start) : -1, count: true, node: <AgRow className="ag-copy" time={start || '終日'} color={calendarTone(c.color)} title={e.title || '予定あり'} sub={join(start && `${start}〜${end}`, c.name)} /> });
  }));
  const cards = rowsOf('cards');
  lds.forEach(l => {
    const inc = l.kind !== 'expense';
    // 押すと記録を直す画面
    items.push({
      rank: 3, min: 0, count: true, node: (
        <button type="button" className="rowline ag-r" style={{ '--inset': '70px' } as CSSProperties} data-cal-kind="ledger" data-id={l.id} data-cal-action="edit-ledger"
          aria-label={`${inc ? '収入' : '支出'}「${l.name}」${(inc ? '+' : '−') + yen(l.amount)}を直す`} onClick={() => openLdgEdit(l.id)}>
          <AgLine color={inc ? 'var(--c-in)' : 'var(--label-3)'} title={l.name} sub={join(inc ? '収入' : '支出', l.category, payLabel(l, cards))} amt={(inc ? '+' : '−') + yen(l.amount)} amtIn={inc} />
        </button>
      ),
    });
  });
  // タスク（D10）: 名前を出す。左の丸で済みにできる（#241 で D10 を変えた）
  if (show.task) MoneyTasks.tasksOnDay(taskRows(), ds).forEach(t => items.push({
    rank: 4, min: 0, count: true, node: (
      <div className={'rowline ag-r ag-task' + (t.completed_at ? ' done' : '')} style={{ '--inset': '70px' } as CSSProperties}>
        <span className="ag-t" />
        <button type="button" className="circ ag-tc" role="checkbox" aria-checked={!!t.completed_at} data-cal-action="done-task" data-task-id={t.id}
          data-doing={MoneyTasks.isDoing(t) || undefined} aria-label={`「${t.title}」${MoneyTasks.isDoing(t) ? '（着手中）' : ''}を済みにする`}
          onClick={() => setTaskDone(t.id, !t.completed_at)} />
        <span className="grow"><span className="task-ri-title">{t.title}</span><small>{t.completed_at ? 'タスク・済み' : MoneyTasks.isDoing(t) ? 'タスク・着手中・この日まで' : 'タスク・この日まで'}</small></span>
      </div>
    ),
  }));
  return items;
}

// 相手の日の中身（見るだけ）。予定とシフトだけ
function buildPartnerDay(ds: string, data: SharedCalendar | undefined): AgItem[] {
  const items: AgItem[] = [];
  if (!data) return items;
  sharedPlansOnDay(data.plans, ds).forEach(p => {
    const t = sharedPlanTime(p, ds);
    const multi = p.end_date !== p.start_date ? `${fmtMD(ds2d(p.start_date))}〜${fmtMD(ds2d(p.end_date))}` : '';
    items.push({ rank: 1, min: t.min, count: true, node: <AgRow time={t.start || (t.end ? '〜' + t.end : '終日')} color={planColor(p.color).dot} title={p.title} sub={join(timeRange(t), multi)} /> });
  });
  sharedShiftsOnDay(data.shifts, ds).forEach(sh => {
    const t = sharedShiftTime(sh);
    items.push({ rank: 1, min: hm2min(t.start), count: true, node: <AgRow time={t.start} color="var(--c-shift)" title={sh.job} sub={`シフト・${t.start}〜${t.end}`} /> });
  });
  return items;
}

/** 選んだ日の中身（見本の agendaInner。#day-detail） */
function Agenda({ ds, s }: { ds: string; s: CalState }) {
  useStore(calendarStore); // 会社の予定（D55）が届いたら描き直す
  useShow(); // 表示のオン・オフが変わったら描き直す
  const d = ds2d(ds), hd = getHoliday(ds), isT = ds === getToday();
  const items = s.owner ? buildPartnerDay(ds, s.partner?.data) : buildDay(ds);
  if (hd) items.push({ rank: 0, min: 0, count: false, node: <AgRow color="var(--red)" title={hd} sub="祝日" /> });
  items.sort((a, b) => a.rank - b.rank || a.min - b.min); // 同じ値は、足した順のまま（安定な並べ替え）
  const n = items.filter(i => i.count).length;
  return <>
    <PanelHeading title={`${d.getMonth() + 1}月${d.getDate()}日（${DAYS[d.getDay()]}）${isT ? '・今日' : ''}`} count={n ? `${n}件` : ''} />
    <div id="day-detail-content">
      {items.length ? items.map((i, k) => <Fragment key={k}>{i.node}</Fragment>)
        : <p className="ag-empty">{s.owner ? 'この日の予定・シフトはありません。' : 'この日は、まだ何もありません。'}</p>}
    </div>
  </>;
}
