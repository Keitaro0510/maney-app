// ホームの画面（D11・D50・D51「景色」）。計算は ../home.ts・../money.ts。見本は docs/design/ios-mock.html のホーム。
// 上から: 空（使えるお金・お金の状態・口座の残高といちばん低い日）→ 丘（これから90日の残高の形。棒人間がぶらぶらする。home-land.tsx）
// → 地面（記録のボタン・これからのお金〔予定／グラフ〕・今日のお知らせ・月ごとの残高・4つの四角〔タスク・給料日まで・今日の予定・口座の残高〕・くわしく）
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { currentRows, rowsOf, currentSettings } from '../sync.ts';
import { getToday, getNow, gY, gM, gD, toDS, addM, ds2d, monthDay, DAYS, hhmm } from '../dates.ts';
import * as MoneyCalc from '../money.ts';
import { estimateAcct, buildBalanceSeries } from '../home.ts';
import { mascotView, daysSinceRecord } from '../mascot.ts';
import { mascotFacts, factLines, noticeLines, ambientLines } from '../mascot-facts.ts';
import { ensureHolidays, getHoliday } from '../holidays.ts';
import { recordStreak } from '../streak.ts';
import { allCards, cycle, getActualCard, cardCloseDay } from '../cards.ts';
import { allJobs, allShifts, activeJobs, jobName, jobPayDay, jobCloseDayNum, totalShiftIncForJob, getActualSalary, calcShiftInc } from '../shifts.ts';
import { monthlyRowsIn, monthlyPayLabel } from './monthly.tsx';
import { ledgerEntries, inMonth } from '../ledger.ts';
import { monthEndForecast } from '../analysis.ts';
import { plansOnDay } from '../plans.ts';
import { HomeTasks } from './tasks.tsx';
import { openLedgerModal } from './ledger.tsx';
import { openPlanModal } from './plans.tsx';
import { openWd } from './atm.tsx';
import { useHomeAnnounce } from './weekly-review.tsx';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import { sessionStore } from '../navigation.ts';
import { Page, Panel, ActionButton, BottomSheet, Icon, Money, Yen, fmt, cssVars, type IconName } from '../react/parts.tsx';
import { Land } from './home-land.tsx';

const md = (dt: Date): string => `${dt.getMonth() + 1}/${dt.getDate()}`;
const mdw = (dt: Date): string => `${md(dt)}（${DAYS[dt.getDay()]}）`;
/** 「18.5万」の形（1万未満は「3,400」） */
const man = (v: number): string => (Math.abs(v) >= 10000 ? `${(v / 10000).toFixed(1)}万` : fmt(v));
const eventLabel = (e: { kind: string; label: string }): string => e.kind === 'salary' ? `${e.label}の給料` : e.kind === 'card_bill' ? `${e.label}の引き落とし` : e.label;
/** お金の動きの種類（名前の前に小さく出す） */
const KIND_LABEL: Record<string, string> = { salary: '給料', fixed_income: '入金', ledger_income: '入金', fixed_cost: '引き落とし', card_bill: 'カード', ledger_expense: '口座払い', withdrawal: 'ATM', plan: '予定' };
/** お金の動きの種類ごとの絵と色（ek-in: 入る・ek-card: カード・ek-bill: 引き落とし） */
function kindIcon(kind: string): { icon: IconName; k: 'in' | 'card' | 'bill' | 'now' } {
  if (kind === 'salary' || kind === 'fixed_income' || kind === 'ledger_income') return { icon: 'coin', k: 'in' };
  if (kind === 'card_bill') return { icon: 'card', k: 'card' };
  if (kind === 'withdrawal') return { icon: 'yen', k: 'bill' };
  if (kind === 'plan') return { icon: 'cal', k: 'bill' };
  return { icon: 'phone', k: 'bill' };
}
const isIncome = (kind: string): boolean => kind === 'salary' || kind === 'fixed_income' || kind === 'ledger_income';

// ---------- ホーム ----------
export function HomeSection() {
  useAppState();
  const ready = useStore(sessionStore).phase === 'app';
  return (
    <Page title="ホーム" className="home-scroll">
      <div className="home-c">{ready ? <HomeBody /> : <Hero />}</div>
    </Page>
  );
}

/** お金の状態（使えるお金の大きさで、ことばにする） */
function condition(amount: number): string {
  return amount < 0 ? '足りなくなりそう' : amount >= 100000 ? '余裕あり' : amount >= 30000 ? 'ふつう' : 'ひかえめに';
}

/** 空: 使えるお金（いちばん大事な数字。D11・D22）。この先90日の残高の最低点。足りないときはマイナスのまま */
function Hero({ sp, bal }: { sp?: ReturnType<typeof MoneyCalc.spendable>; bal?: number }) {
  const pd = sp ? ds2d(sp.minDate) : null;
  return (
    <section className={'s-hero' + (sp && sp.amount < 0 ? ' short' : '')} aria-labelledby="home-spendable-label">
      <h2 className="s-loc" id="home-spendable-label">使えるお金</h2>
      <p className="s-big num"><Money value={sp?.amount ?? 0} id="home-spendable" /></p>
      <p className="s-cond" id="home-cond">{sp ? condition(sp.amount) : ' '}</p>
      <p className="s-sub" id="home-spendable-sub">口座 <span className="num" id="home-balance">{bal === undefined ? '¥0' : <Yen value={bal} />}</span>
        {sp && pd && <>・{sp.minDays === 0 ? '今日がいちばん低い' : <>いちばん低い日 {md(pd)}</>}</>}</p>
    </section>
  );
}

function HomeBody() {
  const rows = currentRows(), today = getToday(), sp = MoneyCalc.spendable(rows, today), bal = estimateAcct();
  const series = buildBalanceSeries();
  const tl = MoneyCalc.timeline(rows, today);
  const mascot = useMascotLines(sp.amount);
  const announce = useHomeAnnounce();
  const lowDate = ds2d(series.dates[series.lowIndex] ?? today);
  return <>
    <div className="l-sky stars">
      <Hero sp={sp} bal={bal} />
      <Land series={series.balances} lowLabel={md(lowDate)} line={mascot.line} lines={mascot.lines} mood={mascot.mood} hour={mascot.hour} streak={mascot.streak} announce={announce} />
    </div>
    <div className="l-ground">
      <div className="s-acts">
        <ActionButton primary icon="plus" id="home-add-ledger" onClick={() => openLedgerModal()}>支出を記録</ActionButton>
        <ActionButton icon="calplus" id="home-add-plan" onClick={() => openPlanModal()}>予定</ActionButton>
        <ActionButton icon="yen" id="home-open-atm" onClick={() => openWd()}>ATM</ActionButton>
      </div>
      <Flow series={series} tl={tl} />
      <Alerts />
      <Months dates={series.dates} balances={series.balances} tl={tl.rows} />
      <div className="s-tiles">
        <HomeTasks />
        <PayTile tl={tl.rows} />
        <PlanTile />
        <Panel as="div" icon="wallet" title="口座の残高" className="s-tile">
          <span className="s-tv s-tv2 num">{<Yen value={bal} />}</span>
          <span className="s-tf">現金の支出は、ATM で引き出したときに口座から引きます</span>
        </Panel>
      </div>
      <MoreButton />
    </div>
  </>;
}

// ---------- 棒人間のひとこと（D33・D41。src/mascot.ts・src/mascot-facts.ts） ----------
// 祝日は1日1回だけ調べに行く（ネットにつながらなければ、祝日なしで動く）
const holidayStore = createStore(0);
let holidayAskedFor: string | null = null;
function useMascotLines(spendable: number) {
  useStore(holidayStore);
  const today = getToday();
  if (holidayAskedFor !== today) {
    holidayAskedFor = today;
    void ensureHolidays([today]).then(() => { if (getHoliday(today)) holidayStore.set(n => n + 1); });
  }
  const ledger = ledgerEntries(currentRows()), dates = ledger.map(l => l.date);
  const jobs = activeJobs();
  const facts = mascotFacts({
    ledger, payDays: jobs.length ? jobs.map(jobPayDay) : [currentSettings().shift_pay_day || 10], budget: currentSettings().budget || 0, today,
    plans: rowsOf('plans'), shifts: allShifts().map(s => ({ ...s, job: jobName(s.job_id) })), holiday: getHoliday(today),
  });
  const streak = recordStreak(dates, today).current;
  const hour = getNow().getHours();
  const v = mascotView({ spendable, streak, recordedToday: dates.includes(today), daysSinceRecord: daysSinceRecord(dates, today), facts, hour, today });
  const [, m, d] = today.split('-').map(Number);
  const lines = [...noticeLines(facts, hour).today, ...factLines(facts), ...ambientLines(facts, m, d)];
  return { line: v.text, lines, mood: v.mood, hour, streak };
}

// ---------- これからのお金（予定の並び／グラフ。見本の flow） ----------
type Series = ReturnType<typeof buildBalanceSeries>;
const flowView = createStore<'list' | 'chart'>('list');

function Flow({ series, tl }: { series: Series; tl: ReturnType<typeof MoneyCalc.timeline> }) {
  const view = useStore(flowView);
  // 日ごとにまとめる（その日の終わりの残高と、いちばん大きい動きの絵）
  const days: { date: string; kind: string; balance: number; low: boolean }[] = [];
  for (const e of tl.rows) {
    const last = days[days.length - 1];
    if (last && last.date === e.date) { if (Math.abs(e.amount) > 0 && !isIncome(last.kind) && isIncome(e.kind)) last.kind = e.kind; }
    else days.push({ date: e.date, kind: e.kind, balance: 0, low: false });
    const cur = days[days.length - 1];
    if (e.balance !== null) cur.balance = e.balance;
    if (e.lowest) cur.low = true;
  }
  const say = flowSentence(series, tl.rows);
  return (
    <Panel icon="flow" title="これからのお金" className="s-flow" id="home-upcoming" right={
      <div className="s-tg" role="radiogroup" aria-label="見せ方" data-view={view}>
        <span className="s-tg-hl" aria-hidden="true" />
        <button type="button" role="radio" aria-checked={view === 'list'} onClick={() => flowView.set('list')}>予定</button>
        <button type="button" role="radio" aria-checked={view === 'chart'} onClick={() => flowView.set('chart')}>グラフ</button>
      </div>}>
      <p className="s-say">{say}</p>
      <div className="s-views" data-view={view}>
        <div className="s-view s-v-list" inert={view !== 'list'}>
          <div className="s-strip" role="list" aria-label="これからの口座の残高">
            <div className="s-col" role="listitem"><span className="s-d">今日</span><span className="ek-now"><Icon name="wallet" /></span><span className="s-v num">{man(tl.start)}</span></div>
            {days.map(d => {
              const ki = kindIcon(d.kind), dt = ds2d(d.date);
              return (
                <div key={d.date} className={'s-col' + (d.low ? ' low' : '')} role="listitem" aria-label={`${md(dt)} ${KIND_LABEL[d.kind] || ''} 残高 ${fmt(d.balance)}円${d.low ? '（いちばん低い）' : ''}`}>
                  <span className="s-d">{md(dt)}</span><span className={'ek-' + ki.k}><Icon name={ki.icon} /></span><span className="s-v num">{man(d.balance)}</span>
                </div>
              );
            })}
            {!days.length && <p className="s-empty">この先90日、口座のお金の動きはありません</p>}
          </div>
        </div>
        <div className="s-view s-v-chart" inert={view !== 'chart'}>
          {view === 'chart' && <BalanceChart series={series} />}
        </div>
      </div>
    </Panel>
  );
}

/** 「12/28 のカードの引き落としで減り、1/10 がいちばん低くなります。」 */
function flowSentence(series: Series, rows: MoneyCalc.TimelineRow[]): ReactNode {
  const lowDate = series.dates[series.lowIndex];
  if (!lowDate || series.lowIndex === 0) return 'この先90日で、今日がいちばん低い残高です。';
  const before = rows.filter(r => r.date <= lowDate && r.amount < 0);
  const big = before.reduce<MoneyCalc.TimelineRow | null>((a, r) => (!a || r.amount < a.amount ? r : a), null);
  const low = md(ds2d(lowDate));
  return big
    ? <>{md(ds2d(big.date))} の{eventLabel(big)}で減り、<b>{low}</b> がいちばん低くなります。</>
    : <><b>{low}</b> がいちばん低くなります。</>;
}

/** 残高の見通しの折れ線（90日・お金が動く日に印・いちばん低いところに点線）。指でなぞるか、左右の矢印キーで、その日の残高とお金の動きが出る */
function BalanceChart({ series }: { series: Series }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [at, setAt] = useState<number | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [anim] = useState(() => !matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => { ro.disconnect(); clearTimeout(hideTimer.current); };
  }, []);
  const ser = series.balances, n = ser.length, { w: W, h: H } = size;
  const L = 18, R = 18, T = 36, B = H - 24;
  const mn = Math.min(...ser), mx = Math.max(...ser), span = Math.max(1, mx - mn), lo = mn - span * 0.22, hi = mx + span * 0.04;
  const X = (d: number): number => +(L + (n > 1 ? d / (n - 1) : 0) * (W - L - R)).toFixed(1);
  const Y = (v: number): number => +(T + (hi - v) / (hi - lo) * (B - T)).toFixed(1);
  const low = series.lowIndex;
  const evs = series.marks.map((m, i) => (m.length && i > 0 ? i : -1)).filter(i => i >= 0);
  let path = '';
  if (W && n) { path = `M${X(0)} ${Y(ser[0])}`; for (let d = 1; d < n; d++) if (ser[d] !== ser[d - 1]) path += `H${X(d)}V${Y(ser[d])}`; path += `H${X(n - 1)}`; }
  const show = (d: number): void => { setAt(Math.max(0, Math.min(n - 1, d))); clearTimeout(hideTimer.current); };
  const fromEvent = (e: React.PointerEvent): void => { const r = e.currentTarget.getBoundingClientRect(); show(Math.round((e.clientX - r.left - L) / (W - L - R) * (n - 1))); };
  const label = (d: number): string => (d === 0 ? '今日' : mdw(ds2d(series.dates[d])));
  const tipText = at !== null ? `¥${fmt(ser[at])} ${label(at)}${series.marks[at]?.length ? ' ' + series.marks[at].join('・') : ''}` : '';
  const months: number[] = [];
  series.dates.forEach((ds, i) => { if (i > 0 && ds.endsWith('-01')) months.push(i); });
  return (
    <div ref={box} className={'s-chart' + (at !== null ? ' scrub' : '') + (anim ? ' drawn-anim' : '')} tabIndex={0} role="group" id="balance-chart"
      aria-label="これから90日の口座の残高の折れ線グラフ。指でなぞるか、左右の矢印キーで、その日の残高を見られます"
      onPointerDown={e => { try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* なくてもよい */ } fromEvent(e); }}
      onPointerMove={e => { if (e.pointerType === 'mouse' || e.buttons) fromEvent(e); }}
      onPointerUp={e => { if (e.pointerType !== 'mouse') { clearTimeout(hideTimer.current); hideTimer.current = setTimeout(() => setAt(null), 1600); } }}
      onPointerLeave={e => { if (e.pointerType === 'mouse') setAt(null); }}
      onBlur={() => setAt(null)}
      onKeyDown={e => {
        const stops = [0, ...evs, n - 1], cur = at ?? -1;
        if (e.key === 'ArrowRight') { show(stops.find(s => s > cur) ?? n - 1); e.preventDefault(); }
        else if (e.key === 'ArrowLeft') { show([...stops].reverse().find(s => s < cur) ?? 0); e.preventDefault(); }
        else if (e.key === 'Escape') setAt(null);
      }}>
      {W > 0 && n > 0 && <>
        <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
          <defs><linearGradient id="c-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style={{ stopColor: 'var(--label)', stopOpacity: 0.24 }} /><stop offset="1" style={{ stopColor: 'var(--label)', stopOpacity: 0 }} /></linearGradient></defs>
          <path className="c-area" d={`${path}V${B}H${X(0)}Z`} fill="url(#c-g)" />
          <line className="c-ref" x1={L} x2={W - R} y1={Y(mn)} y2={Y(mn)} />
          <path className="c-line" pathLength={1} d={path} />
          {evs.map(d => <circle key={d} className={'c-mk' + (d === low ? ' c-low' : '')} cx={X(d)} cy={Y(ser[d])} r={d === low ? 5.5 : 4} style={cssVars({ '--t': (d / (n - 1)).toFixed(2) })} />)}
          {low > 0 && !evs.includes(low) && <circle className="c-mk c-low" cx={X(low)} cy={Y(ser[low])} r={5.5} />}
          <circle className="c-pulse" cx={X(0)} cy={Y(ser[0])} r={4.5} />
          <circle className="c-mk" cx={X(0)} cy={Y(ser[0])} r={4.5} />
          {at !== null && <g className="c-cross"><line className="c-x" x1={X(at)} x2={X(at)} y1={T - 4} y2={B} /><circle className="c-dot" cx={X(at)} cy={Y(ser[at])} r={5.5} /></g>}
        </svg>
        <p className="c-cap">これから90日の口座の残高</p>
        <p className="c-tip" aria-live="polite" style={{ left: at !== null ? Math.max(4, Math.min(W - 180, X(at) - 80)) : 0 }}>{at !== null && <><b>¥{fmt(ser[at])}</b>{label(at)}{series.marks[at]?.length ? <span>{series.marks[at].join('・')}</span> : null}</>}</p>
        <span className="sr-only" aria-live="polite">{tipText}</span>
        <span className="c-ref-lab" style={{ left: L, top: +(Y(mn) - 18).toFixed(1) }}>いちばん低い <b className="num">¥{fmt(mn)}</b></span>
        <span className="c-lab" style={{ left: X(0), top: B + 9 }}>今日</span>
        {months.map(i => <span key={i} className="c-lab" style={{ left: X(i), top: B + 9 }}>{`${Number(series.dates[i].slice(5, 7))}月`}</span>)}
        {low > 0 && <span className="c-lab c-lab-low" style={{ left: X(low), top: B + 9 }}>{md(ds2d(series.dates[low]))}</span>}
      </>}
    </div>
  );
}

// ---------- 今日のお知らせ（引き落とし日・給料日・締め日・今日のシフト）。あるときだけ出す ----------
function homeAlerts(): ReactNode[] {
  const y = gY(), m = gM(), d = gD(), todayDS = toDS(y, m, d), alerts: ReactNode[] = [];
  allCards().forEach(card => {
    if (monthDay(y, m, card.bill_day) === d) {
      const f = cycle(card, 0), actual = getActualCard(card.id, y, m);
      if (actual) alerts.push(<li key={'cb' + card.id}>今日 <b>{card.name}</b> の引き落とし ¥{fmt(actual.actual_amount)}（実額）</li>);
      else if (f.amount > 0) alerts.push(<li key={'cb' + card.id}>今日は <b>{card.name}</b> の引き落とし日（推定 ¥{fmt(f.amount)}）</li>);
    }
    if (!card.deleted_at && cardCloseDay(card, y, m) === d) alerts.push(<li key={'cc' + card.id}>今日は <b>{card.name}</b> の締め日</li>);
  });
  allJobs().forEach(job => {
    const jPayD = monthDay(y, m, jobPayDay(job)), jShimeD = jobCloseDayNum(job, y, m);
    if (d === jPayD) {
      const sm = addM(y, m, -1), estInc = totalShiftIncForJob(job.id, sm.y, sm.m), actual = getActualSalary(job.id, sm.y, sm.m);
      if (actual) alerts.push(<li key={'jp' + job.id}>今日 <b>{job.name}</b> の給料（{sm.m + 1}月分）¥{fmt(actual.actual_amount)}（実額）</li>);
      else if (estInc > 0) alerts.push(<li key={'jp' + job.id}>今日は <b>{job.name}</b> の給料日（{sm.m + 1}月分 推定 ¥{fmt(estInc)}）</li>);
    }
    if (d === jShimeD && d !== jPayD) alerts.push(<li key={'jc' + job.id}>今日は <b>{job.name}</b> の締め日（{jPayD}日払い）</li>);
  });
  monthlyRowsIn(y, m).filter(fc => monthDay(y, m, fc.day) === d).forEach(fc => {
    alerts.push(fc.kind === 'income'
      ? <li key={'fc' + fc.id}>今日 <b>{fc.name}</b> の入金 ¥{fmt(fc.amount)}</li>
      : <li key={'fc' + fc.id}>今日 <b>{fc.name}</b> {monthlyPayLabel(fc)} ¥{fmt(fc.amount)}</li>);
  });
  allShifts().filter(s => s.date === todayDS).forEach(s => {
    const r = calcShiftInc(s);
    alerts.push(<li key={'sh' + s.id}>今日 <b>{jobName(s.job_id)}</b> {hhmm(s.start_time)}〜{hhmm(s.end_time)}（¥{fmt(r.total)}）</li>);
  });
  return alerts;
}

function Alerts() {
  const alerts = homeAlerts();
  if (!alerts.length) return null;
  return <Panel icon="bell" title="今日のお知らせ" id="alerts-home" className="s-alerts"><ul className="s-alist">{alerts}</ul></Panel>;
}

// ---------- 月ごとの残高（低い〜高い。今月は今日の位置に点） ----------
function Months({ dates, balances, tl }: { dates: string[]; balances: number[]; tl: MoneyCalc.TimelineRow[] }) {
  const months: { key: string; label: string; lo: number; hi: number; now?: number; kind: string }[] = [];
  dates.forEach((ds, i) => {
    const key = ds.slice(0, 7);
    let m = months[months.length - 1];
    if (!m || m.key !== key) { m = { key, label: `${Number(ds.slice(5, 7))}月`, lo: balances[i], hi: balances[i], kind: '' }; months.push(m); }
    m.lo = Math.min(m.lo, balances[i]); m.hi = Math.max(m.hi, balances[i]);
    if (i === 0) m.now = balances[0];
  });
  // その月でいちばん大きく動いた種類の絵
  for (const m of months) {
    const big = tl.filter(r => r.date.startsWith(m.key)).reduce<MoneyCalc.TimelineRow | null>((a, r) => (!a || Math.abs(r.amount) > Math.abs(a.amount) ? r : a), null);
    m.kind = big?.kind ?? '';
  }
  const shown = months.slice(0, 4);
  if (!shown.length) return null;
  const lo = Math.min(...shown.map(m => m.lo)), hi = Math.max(...shown.map(m => m.hi)), pc = (v: number): number => (hi > lo ? (v - lo) / (hi - lo) * 100 : 50);
  return (
    <Panel icon="cal" title="月ごとの残高（低い〜高い）" className="s-months" id="home-months">
      {shown.map(m => {
        const a = pc(m.lo), b = Math.max(pc(m.hi), a + 3), bp = a / Math.max(1, 100 - (b - a)) * 100, ki = m.kind ? kindIcon(m.kind) : { icon: 'wallet' as IconName, k: 'now' as const };
        return (
          <div key={m.key} className="s-mrow" aria-label={`${m.label} 低いとき ${fmt(m.lo)}円、高いとき ${fmt(m.hi)}円`}>
            <span className="s-m">{m.label}</span><span className={'ek-' + ki.k}><Icon name={ki.icon} /></span><span className="s-lo num">{man(m.lo)}</span>
            <span className="s-track" aria-hidden="true"><span className="s-fill" style={{ left: `${a.toFixed(1)}%`, right: `${(100 - b).toFixed(1)}%`, backgroundSize: `${(10000 / (b - a)).toFixed(1)}% 100%`, backgroundPosition: `${bp.toFixed(1)}% 0` }} />
              {m.now !== undefined && <span className="s-now" style={{ left: `${pc(m.now).toFixed(1)}%` }} />}</span>
            <span className="num">{man(m.hi)}</span>
          </div>
        );
      })}
    </Panel>
  );
}

// ---------- 4つの四角 ----------
/** 給料日まで（次にお金が入る日までの日数。前の同じ日からの進みを弧で見せる） */
function PayTile({ tl }: { tl: MoneyCalc.TimelineRow[] }) {
  const next = tl.find(r => isIncome(r.kind));
  if (!next) {
    return <Panel as="div" icon="coin" title="給料日まで" className="s-tile"><span className="s-tv">—</span><span className="s-tf">これから90日、入ってくるお金の予定はありません</span></Panel>;
  }
  const today = ds2d(getToday()), nd = ds2d(next.date);
  const days = Math.round((nd.getTime() - today.getTime()) / 86400000);
  const prev = new Date(nd.getFullYear(), nd.getMonth() - 1, nd.getDate());
  const period = Math.max(1, Math.round((nd.getTime() - prev.getTime()) / 86400000));
  const k = Math.max(0, Math.min(1, 1 - days / period));
  const names = [...new Set(tl.filter(r => r.date === next.date && isIncome(r.kind)).map(r => (r.kind === 'salary' ? '給料' : r.label)))].join('と');
  return (
    <Panel as="div" icon="coin" title="給料日まで" className="s-tile" id="home-payday">
      <span className="s-tv">{days}<small>日</small></span>
      <Arc k={k} />
      <span className="s-tf">{mdw(nd)} {names}</span>
    </Panel>
  );
}

/** 給料日までの弧（前の給料日から次の給料日までの、いまの位置） */
function Arc({ k }: { k: number }) {
  const P = 'M0 44C40 44 50 6 80 6C110 6 120 44 160 44';
  const bez = (q: number, p: number[]): number => { const u = 1 - q; return u * u * u * p[0] + 3 * u * u * q * p[1] + 3 * u * q * q * p[2] + q * q * q * p[3]; };
  const tx = k * 160;
  let dot = [0, 44], best = 1e9;
  for (const [xs, ys] of [[[0, 40, 50, 80], [44, 44, 6, 6]], [[80, 110, 120, 160], [6, 6, 44, 44]]]) {
    for (let q = 0; q <= 1; q += 0.01) { const x = bez(q, xs), dd = Math.abs(x - tx); if (dd < best) { best = dd; dot = [x, bez(q, ys)]; } }
  }
  return (
    <svg className="s-arc" viewBox="0 0 160 50" aria-hidden="true">
      <defs><clipPath id="s-clip"><rect width={dot[0].toFixed(1)} height="50" /></clipPath></defs>
      <line className="s-hz" x1="0" x2="160" y1="30" y2="30" />
      <path className="s-arc-bg" d={P} /><path className="s-arc-fg" clipPath="url(#s-clip)" d={P} />
      <circle className="s-arc-dot" cx={dot[0].toFixed(1)} cy={dot[1].toFixed(1)} r="5" />
    </svg>
  );
}

/** 今日の予定（いちばん早いもの。ほかにもあれば件数） */
function PlanTile() {
  const plans = plansOnDay(rowsOf('plans'), getToday()).filter(p => !p.done);
  const p = plans[0];
  return (
    <Panel as="div" icon="bell" title="今日の予定" className="s-tile" id="home-plan-tile">
      {p ? <>
        <span className="s-tv s-tv2">{p.title}</span>
        <span className="s-tt">{p.start_time ? `${hhmm(p.start_time)}から` : '終日'}{plans.length > 1 ? `・ほか${plans.length - 1}件` : ''}</span>
        <span className="s-tf">{(p.budget || 0) > 0 ? `予算 ¥${fmt(p.budget || 0)}` : '予算なし'}</span>
      </> : <>
        <span className="s-tv s-tv2">なし</span>
        <span className="s-tf">今日の予定はありません</span>
      </>}
    </Panel>
  );
}

// ---------- くわしく（D11・#71）: これから90日のお金の動き・今月の予算の進み・着地の予想 ----------
const moreStore = createStore(false);
function MoreButton() {
  return (
    <button type="button" className="s-panel s-more" id="home-more-btn" aria-haspopup="dialog" onClick={() => moreStore.set(true)}>
      <span className="grow"><b>くわしく見る</b><small>90日のお金の動き・今月の予算・月末の予想</small></span><Icon name="chev" className="i chev" />
    </button>
  );
}

export function HomeMore() {
  const open = useStore(moreStore);
  return (
    <BottomSheet open={open} onClose={() => moreStore.set(false)} title="くわしく" id="home-more">
      <div className="sh-body">{open && <MoreBody />}</div>
    </BottomSheet>
  );
}

function MoreBody() {
  useAppState();
  return <><Landing /><Budget /><Timeline /></>;
}

/** これから90日のお金の動き（D22）。日付順に、その日の終わりの残高を添える。いちばん低い日に印 */
function Timeline() {
  const { start, rows } = MoneyCalc.timeline(currentRows(), getToday());
  const items: ReactNode[] = [];
  let month = -1;
  rows.forEach((e, i) => {
    const dt = ds2d(e.date), kind = KIND_LABEL[e.kind] || '';
    if (dt.getMonth() !== month) { month = dt.getMonth(); items.push(<h4 key={'m' + i} className="tl-month">{month + 1}月</h4>); }
    items.push(
      <div key={i} className={'tl-row' + (e.lowest ? ' low' : '')}>
        <span className="tl-d">{md(dt)}</span>
        <span className="tl-what">{kind && <small>{kind}</small>}{e.kind === 'card_bill' ? e.label : eventLabel(e)}</span>
        <span className={'tl-amt num ' + (e.amount < 0 ? 'out' : 'in')}>{(e.amount < 0 ? '−' : '+') + fmt(Math.abs(e.amount))}</span>
        <span className={'tl-bal num' + (e.balance !== null && e.balance < 0 ? ' neg' : '')}>{e.balance !== null && <><span className="sr-only">残高 </span>{(e.balance < 0 ? '−' : '') + fmt(Math.abs(e.balance))}{e.lowest && <span className="sr-only">（いちばん低い）</span>}</>}</span>
      </div>);
  });
  return (
    <section className="more-sec" aria-labelledby="home-forecast-title">
      <h3 className="wk-h" id="home-forecast-title">これから90日のお金の動き<span id="forecast-count">{`${rows.length}件`}</span></h3>
      <div className="group tl" id="forecast-content">
        <div className="tl-row start"><span className="tl-d">{md(ds2d(getToday()))}</span><span className="tl-what">口座の残高（推定）</span><span /><span className={'tl-bal num' + (start < 0 ? ' neg' : '')}>{(start < 0 ? '−' : '') + fmt(Math.abs(start))}</span></div>
        {items}
        {!rows.length && <p className="foot">この先90日、口座のお金の動きはありません</p>}
      </div>
    </section>
  );
}

function Budget() {
  const lexp = inMonth(rowsOf('ledger_entries'), gY(), gM()).filter(l => l.kind === 'expense').reduce((a, l) => a + l.amount, 0);
  const bud = currentSettings().budget || 0, pct = bud > 0 ? Math.min(100, Math.round(lexp / bud * 100)) : 0;
  return (
    <section className="more-sec" aria-labelledby="home-budget-title">
      <h3 className="wk-h" id="home-budget-title">今月の予算の進み<span>{bud > 0 ? `${pct}%` : ''}</span></h3>
      <div className="group bud">
        <p className="bud-line"><span id="h-budused">{'支出 ¥' + fmt(lexp)}</span><span id="h-budlbl">{'予算 ¥' + fmt(bud)}</span></p>
        <div className="bud-track" role="progressbar" aria-label="今月の予算の進み" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><div className={'bud-fill' + (pct > 80 ? ' over' : '')} id="h-prog" style={{ width: pct + '%' }} /></div>
      </div>
    </section>
  );
}

// 「¥18.5万」の形（1万未満は「¥3,400」）。予想は目安なので、細かい桁は出さない
const yenMan = (v: number): string => Math.abs(v) < 10000 ? '¥' + Math.round(v).toLocaleString() : '¥' + (Math.round(v / 1000) / 10).toLocaleString() + '万';
/** 今月の着地の予想（D49）。いまの支出・予想・幅を文字で、棒に「いま」「予想」「予算」の位置を出す。計算は src/analysis.ts の monthEndForecast */
function Landing() {
  const f = monthEndForecast(ledgerEntries(currentRows()), getToday());
  let body: ReactNode;
  if (!f) body = <p className="foot">先月までの家計簿がたまると、予想が出ます</p>;
  else {
    const bud = currentSettings().budget || 0;
    const scale = Math.max(f.forecastHigh, bud, 1), pct = (v: number): string => (Math.min(100, v / scale * 100)).toFixed(1) + '%';
    const over = bud > 0 ? f.forecast - bud : 0;
    const nextDay = gD() + 1, dim = new Date(gY(), gM() + 1, 0).getDate();
    const basis = nextDay > dim ? '今日で月末なので、いまの支出がそのまま着地です' : `過去${f.months}か月の、${nextDay}日〜月末の支出の平均（¥${fmt(f.typical)}）を足した見込み`;
    body = <>
      <p className="landing-line"><span>{`いま ¥${fmt(f.spent)}`}</span><span className="landing-arrow" aria-hidden="true">→</span><span>月末は <b>{`約${yenMan(f.forecast)}`}</b></span></p>
      {yenMan(f.forecastLow) !== yenMan(f.forecastHigh) && <p className="landing-range">{`（${yenMan(f.forecastLow)}〜${yenMan(f.forecastHigh)}）`}</p>}
      <div className="landing-bar" role="img" aria-label={`いまの支出 ${fmt(f.spent)}円、予想 ${fmt(f.forecast)}円${bud > 0 ? '、予算 ' + fmt(bud) + '円' : ''}`}>
        <span className="landing-range-band" style={{ left: pct(f.forecastLow), width: `calc(${pct(f.forecastHigh)} - ${pct(f.forecastLow)})` }} />
        <span className="landing-spent" style={{ width: pct(f.spent) }} />
        <span className="landing-mark forecast" style={{ left: pct(f.forecast) }} />
        {bud > 0 && <span className="landing-mark budget" style={{ left: pct(bud) }} />}
      </div>
      <p className="landing-legend"><span className="k spent">いま</span><span className="k forecast">予想</span>{bud > 0 && <span className="k budget">{`予算 ¥${fmt(bud)}`}</span>}</p>
      {bud > 0 && (over > 0 ? <p className="landing-verdict over">{`予算を 約${yenMan(over)} こえそう`}</p> : <p className="landing-verdict">{`予算に 約${yenMan(-over)} 余りそう`}</p>)}
      <p className="foot">{basis}</p>
    </>;
  }
  return (
    <section className="more-sec" aria-labelledby="home-landing-title">
      <h3 className="wk-h" id="home-landing-title">今月の着地の予想</h3>
      <div className="group landing" id="h-landing">{body}</div>
    </section>
  );
}
