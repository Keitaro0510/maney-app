// シフト・バイト先・給与実績の画面（D20 の 5・D50・D51）。jobs・shifts・salary_actuals の行を直接読み書きする（D47 の手順4）。
// バイト先・シフトは行の ID で扱う（名前や並びの番号では探さない）
// 見た目は D51「景色」（見本 docs/design/ios-mock.html のシフト。決まりはスキル maney-design）:
// - いちばん上: 月ごとの給料の見込みのカード。横に払って月を変える（指に 1:1 でついてきて、離した速さで次・前・戻るを決める）。下にページの点
// - 主な操作: 「シフトを追加」（シート。日付をいくつでも選ぶ）・「給料の実績」（押した先のページ）
// - その月のシフトの一覧（押すと「シフトを直す」シート）・今年の収入（確定申告用。D38 の数字はここに1か所だけ）・バイト先（押すとシート）
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { LazyMotion, domAnimation, m as motionEl, useMotionValue, animate, type AnimationPlaybackControls } from 'motion/react';
import { saveRows, currentRows, currentSettings } from '../sync.ts';
import { viaOf } from '../proposals.ts';
import { gY, gM, getNow, addM, ds2d, DAYS, monthDay, monthDate, calcH, hhmm } from '../dates.ts';
import { endsAfterStart, followMonth } from '../clock.ts';
import { getHoliday } from '../holidays.ts';
import { PLAN_COLORS, COLOR_NAMES, jobColorObj, jobColorById } from '../palette.ts';
import { toast } from '../ui.ts';
import {
  allJobs, activeJobs, jobById, jobName, allShifts, monthShifts, jobPayDay, getActualSalary, calcShiftInc,
  totalShiftIncNoTransportForJob, insertShifts, shiftContent, addJobChange, updateJobChange, deleteJobChange, salaryChanges, type JobInput,
} from '../shifts.ts';
import { incomeSummary } from '../analysis.ts';
import type { JobRow, ShiftRow } from '../rows.ts';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import {
  Page, LargeTitle, SubPage, Panel, PanelHeading, ActionButton, GlassButton, SmallSeg, Switch, Yen, BottomSheet, DatePicker, Icon,
  pickedText, cssVars, fmt, useCommit,
} from '../react/parts.tsx';

const newId = (): string => crypto.randomUUID();
/** 入れ物の形（開くたびに seq を1つ上げ、入力を作り直す） */
type SheetState<P> = { open: boolean; seq: number; params: P };
type YM = { y: number; m: number };

// ---------- 小さな道具 ----------
/** 「11/25（水）」。m は 0 が1月 */
const md = (y: number, m: number, d: number): string => `${m + 1}/${d}（${DAYS[new Date(y, m, d).getDay()]}）`;
/** 「3時間」「7.5時間」 */
const hrs = (h: number): string => `${Math.round(h * 10) / 10}時間`;
/** 文字から数字だけを読む（「1,200」も 1200 にする）。読めなければ 0 */
const digits = (s: string): number => parseInt(s.replace(/[^\d]/g, ''), 10) || 0;
/** 「22時」「22時30分」 */
const clock = (t: string): string => { const [h, mi] = t.split(':').map(Number); return `${h}時${mi ? mi + '分' : ''}`; };
/** 'HH:MM' → DB の時刻（'HH:MM:00'） */
const toDbTime = (t: string): string => (t.length === 5 ? `${t}:00` : t);
const ymKey = (v: YM): number => v.y * 12 + v.m;
/** 動きを減らす設定か */
const reduced = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- シフトの一覧で見ている月（上の給料のカードと同じ月） ----------
const listStore = createStore<YM>({ y: getNow().getFullYear(), m: getNow().getMonth() });
export function onShiftDayChanged(prev: Date, now: Date): void {
  listStore.set(s => followMonth(s, prev, now));
}

/** 給料のカードに並べる月（m は 0 が1月）。先月〜2か月先と、シフトのある月・見ている月を、すき間なく並べる */
function cardMonths(sel: YM): YM[] {
  const now = { y: gY(), m: gM() };
  let lo = Math.min(ymKey(addM(now.y, now.m, -1)), ymKey(sel)), hi = Math.max(ymKey(addM(now.y, now.m, 2)), ymKey(sel));
  for (const s of allShifts()) {
    const k = Number(s.date.slice(0, 4)) * 12 + Number(s.date.slice(5, 7)) - 1;
    if (k < lo) lo = k;
    if (k > hi) hi = k;
  }
  const out: YM[] = [];
  for (let k = lo; k <= hi; k++) out.push({ y: Math.floor(k / 12), m: k % 12 });
  return out;
}

/** その月のシフトの数字（給料は交通費を入れた額） */
function monthSum(y: number, m: number) {
  const list = monthShifts(y, m).sort((a, b) => a.date.localeCompare(b.date));
  let total = 0, transport = 0, hours = 0;
  for (const s of list) {
    const r = calcShiftInc(s);
    total += r.total; transport += r.transport;
    hours += calcH(hhmm(s.start_time), hhmm(s.end_time), s.rest_minutes);
  }
  return { list, total, transport, hours };
}

// ---------- 給料のカード（横に払うと月が変わる） ----------
/** 1か月の給料の見込みのカード */
function SalaryCard({ y, m, current }: { y: number; m: number; current: boolean }) {
  const { list, total, transport, hours } = monthSum(y, m);
  const pay = addM(y, m, 1);
  const jobIds = [...new Set(list.map(s => s.job_id))];
  const when = (id: string | null) => md(pay.y, pay.m, monthDay(pay.y, pay.m, jobPayDay(jobById(id))));
  const sub = !list.length ? 'この月のシフトは、まだありません'
    : jobIds.length === 1 ? `${when(jobIds[0])}に${jobName(jobIds[0])}から振り込み`
    : `振り込み ${jobIds.map(id => `${when(id)} ${jobName(id)}`).join('・')}`;
  const label = `${y !== gY() ? y + '年' : ''}${m + 1}月`;
  return (
    <section className="s-panel" role="group" aria-roledescription="スライド" aria-label={`${y}年${m + 1}月の給料`} aria-hidden={!current} data-ym={`${y}-${m + 1}`}>
      <h2 className="s-ph"><Icon name="coin" />{`${label}の給料（見込み）`}</h2>
      <p className="st-big num"><Yen value={total} /></p>
      <p className="st-sub">{sub}</p>
      <div className="st3">
        <span><small>出勤</small><b className="num">{list.length}日</b></span>
        <span><small>働く時間</small><b className="num">{hrs(hours)}</b></span>
        <span><small>交通費</small><b className="num">{'¥' + fmt(transport)}</b></span>
      </div>
      <div className="mcar-pad" />
    </section>
  );
}

/** 端を越えて引いたときの手ごたえ（越えた分の一部だけついてくる。Apple の rubber-band） */
const rubber = (over: number, dim: number, c = 0.55): number => (over * dim * c) / (dim + c * Math.abs(over));
/** 離した速さから、止まる所を先読みする（Apple の projection。速さは px/秒） */
const project = (v: number, rate = 0.998): number => (v / 1000) * rate / (1 - rate);
const GAP = 10;

/**
 * 月ごとの給料のカードを横に並べ、指で払って月を変える（矢印は置かない）。
 * 指が触れている間は 1:1 でついてくる。離すと、その速さで止まる所を先読みし、次・前・戻るを決めて、ばねで寄せる（速さを引きつぐ）。
 * 動いている途中でも、つかみ直せる。動きを減らす設定では、払うとすぐ切り替わる。キーボードは左右の矢印、ページの点も押せる
 */
function MonthCarousel() {
  const sel = useStore(listStore);
  const months = cardMonths(sel);
  const idx = Math.max(0, months.findIndex(v => v.y === sel.y && v.m === sel.m));
  const boxRef = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  const step = w + GAP;
  const x = useMotionValue(0);
  const anim = useRef<AnimationPlaybackControls | null>(null);
  const aim = useRef<number | null>(null); // 寄せている先の x（寄せ終われば null）
  const drag = useRef<{ id: number; x0: number; y0: number; base: number; from: number; axis: 'x' | 'y' | null; hist: [number, number][] } | null>(null);
  const [dot, setDot] = useState(idx);
  const dotRef = useRef(idx);
  const showDot = (i: number): void => { if (dotRef.current !== i) { dotRef.current = i; setDot(i); } };
  const live = useRef({ months, idx, step });
  live.current = { months, idx, step };

  // カードの幅を測る（左右の余白 16px を引いた幅。となりのカードが 6px 見える）
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = (): void => { const cs = getComputedStyle(el); setW(el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 見ている月が外から変わった（日付が変わった・シフトを足した・幅が変わった）ら、その月のカードに置く
  useLayoutEffect(() => {
    if (!w || drag.current?.axis === 'x') return;
    const px = -idx * step;
    if (anim.current && aim.current === px) return; // 寄せている途中（払った先と同じ）
    anim.current?.stop(); anim.current = null; aim.current = null;
    x.set(px);
    showDot(idx);
  }, [idx, step, w, x]);

  useEffect(() => () => anim.current?.stop(), []);

  /** i 番目のカードへ寄せる（v は離したときの速さ px/秒）。見ている月も変える */
  const goTo = (i: number, v = 0): void => {
    const { months: ms, step: st } = live.current;
    const to = Math.max(0, Math.min(ms.length - 1, i)), px = -to * st;
    showDot(to);
    anim.current?.stop();
    if (reduced()) { anim.current = null; aim.current = null; x.set(px); }
    else {
      aim.current = px;
      const a = animate(x, px, { type: 'spring', velocity: v, stiffness: 420, damping: 42, restDelta: 0.5, restSpeed: 5 });
      anim.current = a;
      void a.finished.then(() => { if (anim.current === a) { anim.current = null; aim.current = null; } });
    }
    const t = ms[to];
    if (t && (t.y !== listStore.get().y || t.m !== listStore.get().m)) listStore.set({ y: t.y, m: t.m });
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const from = live.current.idx;
    // 動いている途中なら、その場でつかむ（止めて、今の位置から引く）
    if (anim.current) { anim.current.stop(); anim.current = null; aim.current = null; }
    drag.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, base: x.get(), from, axis: null, hist: [[e.timeStamp, e.clientX]] };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const g = drag.current;
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
    if (!g.axis) {
      // 少し動いてから、横に払うのか縦にスクロールするのかを決める（10px の遊び）
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      g.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (g.axis === 'y') { drag.current = null; settle(g, 0); return; }
      boxRef.current?.setPointerCapture(e.pointerId);
      g.x0 = e.clientX; g.base = x.get(); g.hist = [[e.timeStamp, e.clientX]];
      return;
    }
    if (g.axis !== 'x') return;
    const { months: ms, step: st } = live.current;
    const min = -(ms.length - 1) * st;
    let pos = g.base + (e.clientX - g.x0);
    if (pos > 0) pos = rubber(pos, w);
    else if (pos < min) pos = min - rubber(min - pos, w);
    x.set(pos);
    g.hist.push([e.timeStamp, e.clientX]);
    if (g.hist.length > 6) g.hist.shift();
    showDot(Math.max(0, Math.min(ms.length - 1, Math.round(-pos / st))));
  };
  /** 離したとき: 速さで止まる所を先読みし、払う前のカードの前後1枚までで、いちばん近いカードへ寄せる */
  const settle = (g: NonNullable<typeof drag.current>, v: number): void => {
    const { step: st } = live.current;
    if (!st) return;
    const end = x.get() + project(v);
    const near = Math.round(-end / st);
    goTo(Math.max(g.from - 1, Math.min(g.from + 1, near)), v);
  };
  const onPointerEnd = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const g = drag.current;
    if (!g || e.pointerId !== g.id) return;
    drag.current = null;
    if (g.axis !== 'x') { settle(g, 0); return; }
    // 速さは、最後の 100ms の動きから（指を止めてから離したら 0）
    const h = g.hist.filter(([t]) => e.timeStamp - t < 100);
    let v = 0;
    if (h.length >= 2) { const [t0, x0] = h[0], [t1, x1] = h[h.length - 1]; if (t1 > t0) v = (x1 - x0) / (t1 - t0) * 1000; }
    settle(g, v);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); goTo(dotRef.current - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); goTo(dotRef.current + 1); }
  };

  // ページの点は7つまで。多いときは今の月のまわりだけ出し、先がある端の点を小さくする
  const N = 7, n = months.length;
  const lo = n <= N ? 0 : Math.max(0, Math.min(n - N, dot - 3)), hi = Math.min(n, lo + N);
  const dots: number[] = [];
  for (let i = lo; i < hi; i++) dots.push(i);
  return <>
    <div className="mcar" ref={boxRef} tabIndex={0} role="group" aria-roledescription="カルーセル" aria-label="月ごとの給料の見込み。左右に払うと、月が変わります"
      id="shift-cards" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd} onKeyDown={onKeyDown}>
      <LazyMotion features={domAnimation}>
        <motionEl.div className="mcar-track" style={{ x }}>
          {months.map((v, i) => <SalaryCard key={ymKey(v)} y={v.y} m={v.m} current={i === dot} />)}
        </motionEl.div>
      </LazyMotion>
    </div>
    <div className="pdots" role="group" aria-label="月を選ぶ">
      {dots.map(i => {
        const v = months[i], edge = (i === lo && lo > 0) || (i === hi - 1 && hi < n);
        return <button key={ymKey(v)} type="button" tabIndex={-1} className={(i === dot ? 'on' : '') + (edge ? ' sm' : '')} aria-label={`${v.y}年${v.m + 1}月の給料を見る`} aria-current={i === dot ? 'true' : undefined} onClick={() => goTo(i)}><i /></button>;
      })}
    </div>
  </>;
}

// ---------- シフトの一覧（見ている月） ----------
// シフトを消す。消したあと数秒「元に戻す」を出す（押し間違えたときのため。D45 の追記）
function delShift(id: string): void {
  const removed = allShifts().find(s => s.id === id);
  if (!removed) return; // 一覧が古かった（別の端末などで消えた）
  if (!saveRows([{ table: 'shifts', action: 'delete', id }])) return;
  const d = ds2d(removed.date), row = shiftContent(removed);
  // 元に戻すときは、同じ id の行として入れ直す
  toast(`${d.getMonth() + 1}/${d.getDate()} の${jobName(removed.job_id)}のシフトを消しました`, { actionLabel: '元に戻す', onAction: () => { if (allShifts().some(s => s.id === id)) return; saveRows([{ table: 'shifts', action: 'insert', id, row }]); } });
}

function ShiftList() {
  const sel = useStore(listStore);
  const { y, m } = sel, k = ymKey(sel);
  // 月が変わったら、払った向きから一覧を入れかえる（.go-n・.go-p）
  const [prevK, setPrevK] = useState(k);
  const [dir, setDir] = useState(0);
  if (prevK !== k) { setPrevK(k); setDir(Math.sign(k - prevK)); }
  const { list } = monthSum(y, m);
  const jobs = allJobs(), rows = currentRows();
  return (
    <section key={k} className={'s-panel shl' + (dir > 0 ? ' go-n' : dir < 0 ? ' go-p' : '')} id="shift-list" aria-label={`${y}年${m + 1}月のシフト`}>
      <div className="p-h"><h2 id="shift-list-month-label">{`${y !== gY() ? y + '年' : ''}${m + 1}月のシフト`}</h2><span>{`${list.length}件`}</span></div>
      {!list.length ? <p className="shl-empty">「シフトを追加」から入れられます。</p> : list.map(s => {
        const c = jobColorById(s.job_id, jobs), d = ds2d(s.date), w = d.getDay(), r = calcShiftInc(s), name = jobName(s.job_id);
        const start = hhmm(s.start_time), end = hhmm(s.end_time);
        const notes = [hrs(calcH(start, end, s.rest_minutes)), r.restMin > 0 ? `休憩${r.restMin}分` : '', r.nightH > 0 ? `深夜 ${hrs(r.nightH)}` : '', r.transport > 0 ? `交通費 ¥${fmt(r.transport)}` : '', viaOf(rows, 'shifts', s.id)].filter(Boolean);
        return (
          <button key={s.id} type="button" className="rowline shift-row" style={cssVars({ '--inset': '64px' })} data-id={s.id} onClick={() => openShiftEdit(s.id)}>
            <span className={'sr-d' + (w === 0 || getHoliday(s.date) ? ' su' : w === 6 ? ' sa' : '')}><b>{d.getDate()}</b><small>{DAYS[w]}</small></span>
            <span className="kb" style={cssVars({ '--c': c.dot })} />
            <span className="grow"><span>{`${name}　${start}〜${end}`}</span><small>{notes.join('・')}</small></span>
            <span className="num">{'¥' + fmt(r.wage + r.nightWage)}</span>
          </button>
        );
      })}
    </section>
  );
}

// ---------- 収入の数え方（分析でも使う） ----------
// 振込年で収入を集計（扶養計算用）
export function yearConfirmedIncome(): number {
  let total = currentSettings().other_income || 0;
  const y = gY(), today = new Date();
  allJobs().forEach(job => {
    const pay = jobPayDay(job);
    for (let payM = 1; payM <= 12; payM++) {
      const shiftMo = addM(y, payM - 1, -1);
      const actual = getActualSalary(job.id, shiftMo.y, shiftMo.m);
      const payDate = monthDate(y, payM - 1, pay);
      if (actual) total += actual.actual_amount;
      else if (payDate <= today) total += totalShiftIncNoTransportForJob(job.id, shiftMo.y, shiftMo.m);
    }
  });
  return total;
}

export function yearEstimatedIncome(): number {
  let total = currentSettings().other_income || 0;
  const y = gY();
  allJobs().forEach(job => {
    for (let payM = 1; payM <= 12; payM++) {
      const shiftMo = addM(y, payM - 1, -1);
      const actual = getActualSalary(job.id, shiftMo.y, shiftMo.m);
      total += actual ? actual.actual_amount : totalShiftIncNoTransportForJob(job.id, shiftMo.y, shiftMo.m);
    }
  });
  return total;
}

/** 振り込まれる月（1〜12月）ごとの給料。受け取った分（実績か、給料日を過ぎた分）と、これからの見込み。yearConfirmedIncome と同じ数え方 */
function payMonthBars(y: number): { got: number; plan: number }[] {
  const today = new Date();
  return Array.from({ length: 12 }, (_, i) => {
    let got = 0, plan = 0;
    for (const job of allJobs()) {
      const shiftMo = addM(y, i, -1);
      const actual = getActualSalary(job.id, shiftMo.y, shiftMo.m);
      if (actual) got += actual.actual_amount;
      else {
        const est = totalShiftIncNoTransportForJob(job.id, shiftMo.y, shiftMo.m);
        if (monthDate(y, i, jobPayDay(job)) <= today) got += est; else plan += est;
      }
    }
    return { got, plan };
  });
}

// 今年の収入（D38）。確定申告に使う数字だけ。壁（扶養の限度額）との比べ・「超えています」は出さない。年の数字は、画面の中でここ1か所だけ
function YearIncome() {
  const y = gY(), s = incomeSummary(yearConfirmedIncome(), yearEstimatedIncome());
  const other = currentSettings().other_income || 0;
  const bars = payMonthBars(y), max = Math.max(1, ...bars.map(b => b.got + b.plan));
  const said = bars.map((b, i) => (b.got + b.plan ? `${i + 1}月 ¥${fmt(b.got + b.plan)}${b.plan ? '（見込み）' : ''}` : '')).filter(Boolean).join('、');
  return (
    <Panel icon="ledger" title={`${y}年の収入（確定申告用）`} id="income-content">
      <p className="st-big num" id="income-total"><Yen value={s.total} /></p>
      <p className="st-sub">{`シフトどおりなら。振り込まれた年で数え、交通費は含めません${other ? `。バイト以外の給与（設定に入れた ¥${fmt(other)}）も足しています` : ''}`}</p>
      <div className="st3 two">
        <span><small>受け取った</small><b className="num" id="income-received">{'¥' + fmt(s.received)}</b></span>
        <span><small>これから受け取る</small><b className="num" id="income-upcoming">{'¥' + fmt(s.upcoming)}</b></span>
      </div>
      <div className="yb-plot" role="img" aria-label={`振り込まれる月ごとの給料。${said || 'まだありません'}`}>
        {bars.map((b, i) => (b.got + b.plan ? <span key={i} className={'yb' + (b.plan ? ' plan' : '')} style={{ height: `${((b.got + b.plan) / max * 100).toFixed(1)}%` }} /> : <span key={i} />))}
      </div>
      <div className="yb-x" aria-hidden="true">{bars.map((_, i) => <span key={i} className={i === gM() ? 'on' : ''}>{i + 1}</span>)}</div>
      <p className="legend yb-legend"><span><i className="s" style={cssVars({ '--c': 'var(--label)' })} />受け取った</span><span><i className="o" />これから（見込み）</span></p>
    </Panel>
  );
}

// ---------- シフトのタブ ----------
const salaryStore = createStore({ open: false });
const openSalary = (): void => salaryStore.set({ open: true });
const closeSalary = (): void => salaryStore.set({ open: false });

export function ShiftSection() {
  useAppState();
  const sal = useStore(salaryStore);
  return <>
    <Page title="シフト">
      <LargeTitle id="shift-title">シフト</LargeTitle>
      <MonthCarousel />
      <div className="s-acts two">
        <ActionButton primary icon="plus" id="shift-add-btn" onClick={() => openShiftModal()}>シフトを追加</ActionButton>
        <ActionButton icon="check" id="salary-open" onClick={openSalary}>給料の実績</ActionButton>
      </div>
      <ShiftList />
      <YearIncome />
      <JobList />
    </Page>
    <SubPage open={sal.open} onBack={closeSalary} title="給料の実績" id="salary-page"><SalaryTable /></SubPage>
  </>;
}

// ---------- 給料の実績（押した先のページ） ----------
/** 実績額の欄。書き終えたとき（change）に保存する */
function SalaryInput({ job, y, payM, shiftY, shiftM, value }: { job: JobRow; y: number; payM: number; shiftY: number; shiftM: number; value: number | null }) {
  const ref = useCommit<HTMLInputElement>(el => {
    const current = jobById(job.id);
    if (!current) return; // 表が古かった（別の端末などで消えた）
    const changes = salaryChanges(current, y, payM, shiftY, shiftM, digits(el.value), newId);
    if (changes.length) saveRows(changes);
  });
  return <input ref={ref} className="in-amt num salary-input" type="text" inputMode="numeric" enterKeyHint="done" autoComplete="off" placeholder="実績額" aria-label={`${payM}月払いの実績額（${job.name}）`}
    defaultValue={value ? fmt(value) : ''} data-job={job.id} data-pay-month={payM} />;
}

/** 1つのバイト先の、今年の振り込みの行（新しい月が上）。勤務のない過ぎた月はたたむ（#71） */
function SalaryJob({ job, solo }: { job: JobRow; solo: boolean }) {
  const [showIdle, setShowIdle] = useState(false);
  const y = gY(), pay = jobPayDay(job), c = jobColorObj(job, allJobs()), rows = currentRows();
  const live: ReactNode[] = [], idle: ReactNode[] = [];
  // 振込月で12月〜1月。振込 y年payM月 → 勤務は前の月（1月払いなら前の年の12月）
  for (let payM = 12; payM >= 1; payM--) {
    const { y: shiftY, m: shiftM } = addM(y, payM - 1, -1);
    const payD = monthDay(y, payM - 1, pay);
    const actual = getActualSalary(job.id, shiftY, shiftM);
    const estimated = totalShiftIncNoTransportForJob(job.id, shiftY, shiftM);
    if (estimated === 0 && !actual && new Date(y, payM - 1, payD) > new Date()) continue;
    const value = actual ? actual.actual_amount : null;
    const via = actual ? viaOf(rows, 'salary_actuals', actual.id) : ''; // Claude・Muse の提案で確定したなど（D46）
    // 行の題は振り込まれる月だけにして、勤務の月・振込日・見込みは下の小さな字に（実績の欄に場所をゆずる）
    // 小さな字は「・」の所でだけ折り返す（言葉の途中で切らない）
    const small = [`${shiftY !== y ? shiftY + '年' : ''}${shiftM + 1}月分の勤務`, md(y, payM - 1, payD), solo ? job.name : '', `見込み ¥${fmt(estimated)}`, via].filter(Boolean)
      .map((t, i) => <span key={i} className="nw">{i ? '・' : ''}{t}</span>);
    const row = (
      <label key={payM} className="row two sal-row">
        <span className="grow">
          <span>{`${payM}月払い`}</span>
          <small>{small}</small>
          {value ? <span className="ok"><Icon name="check" />入力済み</span> : null}
        </span>
        <SalaryInput key={String(value)} job={job} y={y} payM={payM} shiftY={shiftY} shiftM={shiftM} value={value} />
      </label>
    );
    (estimated === 0 && !actual ? idle : live).push(row);
  }
  if (!live.length && !idle.length) return null;
  return <>
    {!solo && <h2 className="sec-h sal-h"><span className="dot" style={cssVars({ '--c': c.dot })} />{job.name}</h2>}
    <div className="group sal-group">
      {live.length ? live : <div className="row"><span className="grow sal-none">今年はまだ勤務がありません</span></div>}
      {!!idle.length && <button type="button" className="row sal-more" aria-expanded={showIdle} onClick={() => setShowIdle(v => !v)}>
        <span className="grow">{showIdle ? '勤務のない月をたたむ' : `勤務のない月も見る（${idle.length}か月）`}</span><Icon name="chev" className={'i chev' + (showIdle ? ' up' : '')} />
      </button>}
      {showIdle && idle}
    </div>
  </>;
}

function SalaryTable() {
  const jobs = allJobs();
  // 削除済みのバイト先は、今年の振り込みがあるときだけ出す（SalaryJob が null を返す）
  const shown = jobs.filter(j => !j.deleted_at || monthsWithPay(j));
  if (!shown.length) return <div id="salary-table"><p className="empty">バイト先を登録すると、ここに月ごとの給料が出ます</p></div>;
  return (
    <div id="salary-table">
      {shown.map(job => <SalaryJob key={job.id} job={job} solo={shown.length === 1} />)}
      <p className="foot">振り込まれた額を入れると、見込みの代わりにその額で数えます。</p>
    </div>
  );
}
/** 今年、そのバイト先から振り込み（見込みか実績）がある月があるか */
function monthsWithPay(job: JobRow): boolean {
  const y = gY();
  for (let payM = 1; payM <= 12; payM++) {
    const { y: sy, m: sm } = addM(y, payM - 1, -1);
    if (getActualSalary(job.id, sy, sm) || totalShiftIncNoTransportForJob(job.id, sy, sm)) return true;
  }
  return false;
}

// ---------- シフトの入力（足す・直すで同じ部品） ----------
/** バイト先を選ぶ（少なく短い名前なら切り替え、多いか長い名前なら選ぶ欄） */
function JobPick({ jobs, value, onChange, id }: { jobs: JobRow[]; value: string; onChange: (id: string) => void; id: string }) {
  if (jobs.length <= 3 && jobs.every(j => j.name.length <= 5)) {
    return <div className="row"><span className="grow">バイト先</span><SmallSeg id={id} label="バイト先" value={value} onChange={onChange} options={jobs.map(j => ({ value: j.id, label: j.name }))} /></div>;
  }
  return (
    <label className="row" htmlFor={id}><span className="grow">バイト先</span>
      <select id={id} className="plain r sf-select" value={value} onChange={e => onChange(e.currentTarget.value)}>
        {jobs.map(j => <option key={j.id} value={j.id}>{j.name}</option>)}
      </select>
    </label>
  );
}

const REST = [{ value: '0', label: 'なし' }, { value: '30', label: '30分' }, { value: '60', label: '60分' }, { value: 'other', label: 'ほか' }] as const;
/** commute: その日に交通費が出るか（shifts.commute。D51） */
type ShiftFields = { jobId: string; start: string; end: string; rest: string; other: boolean; commute: boolean };

/** 始まり・終わり・休憩の欄。休憩は「なし・30分・60分」から選び、「ほか」で分を入れる */
function TimeRest({ p, f, set, timeOk, children }: { p: string; f: ShiftFields; set: (v: Partial<ShiftFields>) => void; timeOk: boolean; children?: ReactNode }) {
  const restSel = f.other ? 'other' : (REST.find(o => o.value === String(digits(f.rest)))?.value ?? 'other');
  const otherRef = useRef<HTMLInputElement>(null);
  return <>
    <div className="group">
      <label className="row" htmlFor={`${p}-a`}><span className="grow">始まり</span><input id={`${p}-a`} type="time" value={f.start} onChange={e => set({ start: e.currentTarget.value })} /></label>
      <label className="row" htmlFor={`${p}-b`}><span className="grow">終わり</span><input id={`${p}-b`} type="time" value={f.end} aria-invalid={!timeOk} aria-describedby={`${p}-time-err`} onChange={e => set({ end: e.currentTarget.value })} /></label>
    </div>
    {/* 退勤が出勤より後でなければ知らせる。日をまたぐシフトは登録しない（給料を計算できないため） */}
    <p className="foot sf-err" id={`${p}-time-err`} role="alert" hidden={timeOk}>終わりは、始まりより後の時刻にしてください（日をまたぐシフトは入れられません）</p>
    <div className="group">
      <div className="row"><span className="grow">休憩</span>
        <SmallSeg id={`${p}-rest`} label="休憩" value={restSel} options={REST} onChange={v => {
          if (v === 'other') { set({ other: true }); setTimeout(() => otherRef.current?.focus(), 0); }
          else set({ rest: v, other: false });
        }} />
      </div>
      {restSel === 'other' && <label className="row" htmlFor={`${p}-rest-min`}><span className="grow">休憩の長さ</span>
        <input ref={otherRef} id={`${p}-rest-min`} className="plain r" type="text" inputMode="numeric" enterKeyHint="done" autoComplete="off" placeholder="0" value={f.rest} onChange={e => set({ rest: e.currentTarget.value.replace(/[^\d]/g, '') })} /><span className="pre">分</span></label>}
      {children}
    </div>
  </>;
}

/** バイト先の交通費の往復分（入れていなければ 0） */
const roundTrip = (job: JobRow | undefined): number => (parseInt(String(job?.transport)) || 0) * 2;

/**
 * 交通費の行（見本の「交通費を足す」のスイッチ）。バイト先に交通費があれば、この日に足すかを選ぶ（在宅・送ってもらった日などは切る）。
 * バイト先に交通費がなければ、今までどおり「なし」とだけ出す（スイッチは出さない。直すときは、その行の値をそのまま残す）
 */
function CommuteRow({ p, job, on, set }: { p: string; job: JobRow | undefined; on: boolean; set: (v: Partial<ShiftFields>) => void }) {
  const fare = roundTrip(job);
  if (!fare) return <div className="row"><span className="grow">交通費</span><span className="val" id={`${p}-transport`}>なし</span></div>;
  return (
    <div className="row"><span className="grow">交通費<small id={`${p}-transport`}>{`¥${fmt(fare)}（往復）`}</small></span>
      <Switch checked={on} onChange={v => set({ commute: v })} label="交通費を足す" id={`${p}-commute`} />
    </div>
  );
}

/** 入力から、1日の給料の見込み */
function shiftPreview(f: ShiftFields) {
  const job = jobById(f.jobId), rest = digits(f.rest);
  const timeOk = !f.start || !f.end || endsAfterStart(f.start, f.end);
  const r = job && f.start && f.end && timeOk ? calcShiftInc({ job_id: job.id, start_time: f.start, end_time: f.end, rest_minutes: rest, commute: f.commute }) : null;
  const hours = f.start && f.end && timeOk ? calcH(f.start, f.end, rest) : 0;
  return { job, rest, timeOk, r, hours };
}

// ---------- シフトを足す（シート。日付をいくつでも選んで、まとめて入れる。D40） ----------
const shiftStore = createStore<SheetState<{ ds?: string }>>({ open: false, seq: 0, params: {} });
/** シフトを足す画面を開く。ds を渡すと、その日を選んだ状態で開く */
export function openShiftModal(ds?: string): void { shiftStore.set(s => ({ open: true, seq: s.seq + 1, params: { ds } })); }
const closeShiftModal = (): void => shiftStore.set(s => (s.open ? { ...s, open: false } : s));

/** シフトを足すシートと、直すシート（アプリの枠が置く） */
export function ShiftModal() {
  return <><ShiftAddSheet /><ShiftEditSheet /></>;
}

type AddState = ShiftFields & { days: Set<string>; cal: YM };
function addInit(ds?: string): AddState {
  const jobs = activeJobs(), sel = listStore.get();
  const d = ds ? ds2d(ds) : null;
  return {
    jobId: jobs[0]?.id || '', start: '09:00', end: '17:00', rest: '0', other: false, commute: true,
    days: new Set(ds ? [ds] : []), cal: d ? { y: d.getFullYear(), m: d.getMonth() + 1 } : { y: sel.y, m: sel.m + 1 },
  };
}

function ShiftAddSheet() {
  useAppState();
  const s = useStore(shiftStore);
  const [f, setF] = useState<AddState>(() => addInit(s.params.ds));
  const [seq, setSeq] = useState(s.seq);
  if (seq !== s.seq) { setSeq(s.seq); setF(addInit(s.params.ds)); }
  const set = (v: Partial<AddState>): void => setF(c => ({ ...c, ...v }));
  const jobs = activeJobs();
  const jobId = jobs.some(j => j.id === f.jobId) ? f.jobId : jobs[0]?.id || '';
  const { job, rest, timeOk, r, hours } = shiftPreview({ ...f, jobId });
  const n = f.days.size, one = r ? r.total : 0;
  const ok = !!job && n > 0 && timeOk && hours > 0;
  const shiftDays = new Set(allShifts().map(x => x.date));

  const save = (): void => {
    if (!ok || !job) return;
    const ks = [...f.days].sort();
    // 交通費が出るかは、選んだ日すべてに同じ値。スイッチを出していない（バイト先に交通費がない）ときは、既定の「出る」で入れる
    // （ほかのバイト先で切ったあとに選び直しても、見えない値を残さない）
    if (!saveRows(insertShifts(job, ks, { start: f.start, end: f.end, rest, commute: f.commute || !roundTrip(job) }, newId))) return;
    closeShiftModal();
    const d0 = ds2d(ks[0]);
    listStore.set({ y: d0.getFullYear(), m: d0.getMonth() });
    toast(ks.length > 1 ? `${job.name}のシフトを${ks.length}日分入れました` : `${d0.getMonth() + 1}/${d0.getDate()} の${job.name}のシフトを入れました`);
  };
  const note = !jobs.length ? '先にバイト先を登録してください'
    : n ? `1日 ${hrs(hours)}${r && r.nightH > 0 ? `（深夜 ${hrs(r.nightH)}）` : ''}・¥${fmt(one)}（交通費 ¥${fmt(r ? r.transport : 0)} を含む）× ${n}日`
    : '下のカレンダーで日付を選んでください';
  return (
    <BottomSheet open={s.open} onClose={closeShiftModal} title="シフトを追加" id="shift-sheet"
      right={<GlassButton icon="check" tint label="追加" id="sf-ok" onClick={save} disabled={!ok} />}>
      <div className="sh-body">
        <p className={'k-amt num sf-amt' + (one * n === 0 ? ' zero' : '')} aria-live="polite"><span className="yen">¥</span><span id="sf-total">{fmt(one * n)}</span></p>
        <p className="foot k-note" id="sf-note">{note}</p>
        {jobs.length
          ? <div className="group"><JobPick jobs={jobs} value={jobId} onChange={v => set({ jobId: v })} id="sf-job" /></div>
          : <button type="button" className="s-btn s-pill full" onClick={() => { closeShiftModal(); openJobSheet(null); }}><Icon name="plus" /><span>バイト先を追加</span></button>}
        <DatePicker kind="shift" days={f.days} month={f.cal} onMonth={cal => set({ cal })} mark={k => shiftDays.has(k)}
          onToggle={k => setF(c => { const days = new Set(c.days); if (days.has(k)) days.delete(k); else days.add(k); return { ...c, days }; })} />
        <p className="foot" id="sf-days">{pickedText([...f.days])}</p>
        <TimeRest p="sf" f={{ ...f, jobId }} set={set} timeOk={timeOk}>
          <CommuteRow p="sf" job={job} on={f.commute} set={set} />
        </TimeRest>
        <p className="foot">{`給料の見込みは、バイト先の時給と、${clock(hhmm(job?.night_start) || '22:00')}からの深夜の割り増しで出しています。交通費は、バイト先に入れた額です。${roundTrip(job) ? '在宅や送ってもらった日など、交通費の出ない日は切ってください。' : ''}`}</p>
      </div>
    </BottomSheet>
  );
}

// ---------- シフトを直す（一覧の行を押す。日付・時刻・休憩・交通費・バイト先を直す、消す） ----------
const editStore = createStore<SheetState<{ id: string | null }>>({ open: false, seq: 0, params: { id: null } });
/** シフトを直すシートを開く（カレンダーの時間の枠からも。D55 の3つ目） */
export function openShiftEdit(id: string): void { editStore.set(s => ({ open: true, seq: s.seq + 1, params: { id } })); }
const closeShiftEdit = (): void => editStore.set(s => (s.open ? { ...s, open: false } : s));

type EditState = ShiftFields & { date: string };
function editInit(sh: ShiftRow | undefined): EditState {
  const rest = sh?.rest_minutes || 0;
  return {
    jobId: sh?.job_id || '', start: hhmm(sh?.start_time) || '09:00', end: hhmm(sh?.end_time) || '17:00',
    rest: String(rest), other: ![0, 30, 60].includes(rest), commute: sh?.commute !== false, date: sh?.date || '',
  };
}

function ShiftEditSheet() {
  useAppState();
  const s = useStore(editStore);
  const shift = s.params.id ? allShifts().find(x => x.id === s.params.id) : undefined;
  const [f, setF] = useState<EditState>(() => editInit(shift));
  const [seq, setSeq] = useState(s.seq);
  if (seq !== s.seq) { setSeq(s.seq); setF(editInit(shift)); }
  const set = (v: Partial<EditState>): void => setF(c => ({ ...c, ...v }));
  // 選べるバイト先。このシフトのバイト先が削除済みなら、それも残す
  const jobs = activeJobs();
  const cur = jobById(f.jobId);
  const options = cur && cur.deleted_at ? [...jobs, cur] : jobs;
  const { job, rest, timeOk, r, hours } = shiftPreview(f);
  const ok = !!shift && !!job && !!f.date && timeOk && hours > 0;

  const save = (): void => {
    if (!ok || !shift || !job) return;
    const row = {
      ...shiftContent(shift), date: f.date, job_id: job.id, start_time: toDbTime(f.start), end_time: toDbTime(f.end), rest_minutes: Math.max(0, rest),
      commute: f.commute,
      // 時給は、バイト先を変えたときだけ、新しいバイト先の時給を写す
      wage: job.id === shift.job_id ? shift.wage : job.wage,
    };
    if (!saveRows([{ table: 'shifts', action: 'update', id: shift.id, row }])) return;
    closeShiftEdit();
  };
  const remove = (): void => { if (!shift) return; closeShiftEdit(); delShift(shift.id); };
  return (
    <BottomSheet open={s.open} onClose={closeShiftEdit} title="シフトを直す" id="shift-edit-sheet"
      right={<GlassButton icon="check" tint label="保存" id="se-ok" onClick={save} disabled={!ok} />}>
      <div className="sh-body">
        <p className={'k-amt num sf-amt' + (!r ? ' zero' : '')} aria-live="polite"><span className="yen">¥</span><span id="se-total">{fmt(r ? r.total : 0)}</span></p>
        <p className="foot k-note">{r ? `${hrs(hours)}${r.nightH > 0 ? `（深夜 ${hrs(r.nightH)}）` : ''}・交通費 ¥${fmt(r.transport)} を含む` : '時刻を入れてください'}</p>
        <div className="group">
          <JobPick jobs={options} value={f.jobId} onChange={v => set({ jobId: v })} id="se-job" />
          <label className="row" htmlFor="se-date"><span className="grow">日付</span><input id="se-date" type="date" value={f.date} onChange={e => set({ date: e.currentTarget.value })} /></label>
        </div>
        <TimeRest p="se" f={f} set={set} timeOk={timeOk}>
          <CommuteRow p="se" job={job} on={f.commute} set={set} />
        </TimeRest>
        <button type="button" className="btn sf-del" id="se-del" onClick={remove}>このシフトを消す</button>
      </div>
    </BottomSheet>
  );
}

// ---------- バイト先 ----------
/** 同じ名前の、使っているバイト先があるか（DB は、使っているバイト先の名前の重なりを受け付けない） */
const nameTaken = (name: string, exceptId: string | null): boolean => activeJobs().some(j => j.name === name && j.id !== exceptId);

function JobList() {
  const jobs = allJobs(), active = jobs.filter(j => !j.deleted_at);
  return (
    <section className="s-panel" id="job-list" aria-label="バイト先">
      <PanelHeading title="バイト先" count={`${active.length}件`} />
      {!active.length && <p className="shl-empty">バイト先はまだありません。</p>}
      {active.map(j => {
        const c = jobColorObj(j, jobs), close = parseInt(String(j.close_day)) || 31;
        const note = [`時給 ¥${fmt(j.wage ?? 0)}`, `締め日 ${close >= 28 ? '月末' : close + '日'}`, `給料日 翌月${jobPayDay(j)}日`, j.transport ? `交通費 ¥${fmt(j.transport * 2)}/回` : ''].filter(Boolean).join('・');
        return (
          <button key={j.id} type="button" className="rowline job-row" style={cssVars({ '--inset': '42px' })} data-id={j.id} onClick={() => openJobSheet(j.id)}>
            <span className="dot" style={cssVars({ '--c': c.dot })} />
            <span className="grow"><span>{j.name}</span><small>{note}</small></span>
            <Icon name="chev" className="i chev" />
          </button>
        );
      })}
      <button type="button" className="rowline job-add" style={cssVars({ '--inset': '42px' })} id="job-add-btn" onClick={() => openJobSheet(null)}>
        <Icon name="plus" /><span className="grow">バイト先を追加</span>
      </button>
    </section>
  );
}

/** バイト先の入力欄の値（文字のまま持つ） */
type JobFields = { name: string; wage: string; nightStart: string; nightRate: string; transport: string; closeDay: string; payDay: string; color: string };
function jobInput(f: JobFields): JobInput {
  return {
    name: f.name.trim(), wage: digits(f.wage), nightStart: f.nightStart || '22:00', nightRate: digits(f.nightRate) || 25, transport: digits(f.transport),
    closeDay: digits(f.closeDay) || currentSettings().shift_close_day || 31, payDay: digits(f.payDay) || currentSettings().shift_pay_day || 10, color: f.color,
  };
}
function jobInit(id: string | null): JobFields {
  const j = id ? jobById(id) : undefined;
  if (!j) return { name: '', wage: '', nightStart: '22:00', nightRate: '25', transport: '', closeDay: '', payDay: '', color: PLAN_COLORS[allJobs().length % PLAN_COLORS.length].key };
  return {
    name: j.name, wage: String(j.wage ?? ''), nightStart: hhmm(j.night_start) || '22:00', nightRate: String(j.night_rate || 25), transport: j.transport ? String(j.transport) : '',
    closeDay: String(j.close_day || currentSettings().shift_close_day || 31), payDay: String(j.pay_day || currentSettings().shift_pay_day || 10), color: jobColorObj(j, allJobs()).key,
  };
}

const jobStore = createStore<SheetState<{ id: string | null }>>({ open: false, seq: 0, params: { id: null } });
/** バイト先のシートを開く（id が null なら足す） */
function openJobSheet(id: string | null): void {
  if (id) { const j = jobById(id); if (!j || j.deleted_at) return; }
  jobStore.set(s => ({ open: true, seq: s.seq + 1, params: { id } }));
}
const closeJobSheet = (): void => jobStore.set(s => (s.open ? { ...s, open: false } : s));

/** バイト先を足す・直すシート（アプリの枠が置く） */
export function JobEditModal() {
  const s = useStore(jobStore);
  const id = s.params.id;
  const [f, setF] = useState<JobFields>(() => jobInit(id));
  const [seq, setSeq] = useState(s.seq);
  if (seq !== s.seq) { setSeq(s.seq); setF(jobInit(id)); }
  const set = (k: keyof JobFields, v: string): void => setF(c => ({ ...c, [k]: v }));
  const input = jobInput(f);
  const ok = !!input.name && input.wage > 0;

  // シフトと給与の実績はバイト先の ID で参照しているので、名前を変えても直さなくてよい
  const save = (): void => {
    if (!ok) return;
    if (nameTaken(input.name, id)) { toast(`「${input.name}」はもうあります`); return; }
    if (id) {
      const job = jobById(id);
      if (!job || !saveRows([updateJobChange(job, input)])) return;
    } else {
      if (!saveRows([addJobChange(input, newId)])) return;
      toast(`「${input.name}」を追加しました`);
    }
    closeJobSheet();
  };
  /** バイト先を削除済みにする（シフトと給与の実績が参照しているので、行は消さない） */
  const remove = (): void => {
    const job = id ? jobById(id) : undefined;
    if (!job || job.deleted_at) return;
    if (!saveRows([deleteJobChange(job, new Date().toISOString())])) return;
    closeJobSheet();
    toast(`「${job.name}」を消しました`);
  };
  const num = (k: keyof JobFields, label: string, ph: string, pre?: string, post?: string) => (
    <label className="row" htmlFor={`job-${k}`}><span className="grow">{label}</span>{pre && <span className="pre">{pre}</span>}
      <input id={`job-${k}`} className="plain r" type="text" inputMode="numeric" autoComplete="off" enterKeyHint="next" placeholder={ph} value={f[k]} onChange={e => set(k, e.currentTarget.value)} />{post && <span className="pre">{post}</span>}</label>
  );
  return (
    <BottomSheet open={s.open} onClose={closeJobSheet} title={id ? 'バイト先を直す' : 'バイト先を追加'} id="job-sheet"
      right={<GlassButton icon="check" tint label={id ? '保存' : '追加'} id="job-ok" onClick={save} disabled={!ok} />}>
      <div className="sh-body">
        <div className="group">
          <label className="row" htmlFor="job-name"><input id="job-name" className="plain" placeholder="名前（カフェなど）" autoComplete="off" enterKeyHint="next" aria-label="名前" value={f.name} onChange={e => set('name', e.currentTarget.value)} /></label>
        </div>
        <div className="group">
          {num('wage', '時給', '1100', '¥')}
          {num('transport', '交通費（片道）', '0', '¥')}
        </div>
        <div className="group">
          <label className="row" htmlFor="job-nightStart"><span className="grow">深夜の始まり</span><input id="job-nightStart" type="time" value={f.nightStart} onChange={e => set('nightStart', e.currentTarget.value)} /></label>
          {num('nightRate', '深夜の割り増し', '25', undefined, '%')}
        </div>
        <div className="group">
          {num('closeDay', '締め日', '31', undefined, '日')}
          {num('payDay', '給料日（翌月）', '10', undefined, '日')}
        </div>
        <p className="foot">締め日に 28 以上を入れると、月末で締めます。</p>
        <div className="group">
          <p className="sf-gl" id="job-color-l">カレンダーの色</p>
          <div className="job-colors" id="job-colors" role="radiogroup" aria-labelledby="job-color-l">
            {PLAN_COLORS.map(c => <button key={c.key} type="button" role="radio" aria-checked={f.color === c.key} aria-label={COLOR_NAMES[c.key]} data-color={c.key} style={cssVars({ '--c': c.dot })} onClick={() => set('color', c.key)}><span /></button>)}
          </div>
        </div>
        {id && <>
          <button type="button" className="btn sf-del" id="job-del" onClick={remove}>このバイト先を消す</button>
          <p className="foot">消しても、これまでのシフトと給料の実績は残ります。</p>
        </>}
      </div>
    </BottomSheet>
  );
}
