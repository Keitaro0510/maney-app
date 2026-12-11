// ホームの画面（D11・D20 の 8・D50）。計算は ../home.ts・../money.ts。
// いちばん大事な数字・タスクの1行・記録のボタン・提案・今日のお知らせ・これからのお金の動き・くわしく
import { memo, useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { currentRows, rowsOf, currentSettings } from '../sync.ts';
import { getToday, getNow, gY, gM, gD, toDS, addM, ds2d, monthDay, DAYS, hhmm } from '../dates.ts';
import * as MoneyCalc from '../money.ts';
import { elementById } from '../ui.ts';
import { estimateAcct, buildBalanceSeries } from '../home.ts';
import { mascotView, daysSinceRecord, charDelayMs } from '../mascot.ts';
import { mascotFacts } from '../mascot-facts.ts';
import { decorateMascot, initMascotMotion, mascotLineHeld } from '../mascot-motion.ts';
import { ensureHolidays, getHoliday } from '../holidays.ts';
import { recordStreak } from '../streak.ts';
import { allCards, cycle, getActualCard, cardCloseDay } from '../cards.ts';
import { allJobs, allShifts, activeJobs, jobName, jobPayDay, jobCloseDayNum, totalShiftIncForJob, getActualSalary, calcShiftInc } from '../shifts.ts';
import { monthlyRowsIn, monthlyPayLabel } from './monthly.tsx';
import { ledgerEntries, inMonth } from '../ledger.ts';
import { monthEndForecast } from '../analysis.ts';
import { plansOnDay } from '../plans.ts';
import { planColor } from '../palette.ts';
import { HomeTasks } from './tasks.tsx';
import { HomeProposals } from './proposals.tsx';
import { openLedgerModal } from './ledger.tsx';
import { openPlanModal } from './plans.tsx';
import { openWd } from './atm.tsx';
import { token } from '../theme.ts';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import { useChart } from '../react/use-chart.ts';
import { getVersion } from '../state.ts';
import { sessionStore } from '../navigation.ts';
import { CloseIcon, Sheet, type SheetOpen } from '../react/parts.tsx';

// お金を「-¥1,200」「¥3,400」の形にする（マイナスはそのまま出す。D11）
const yenSigned = (v: number): string => (v < 0 ? '-' : '') + '¥' + Math.abs(v).toLocaleString();
// 金銭出納帳の書き方（D45）。¥ は付けず、増減は「+30,000」「−50,000」、残高は「185,700」（マイナスは数学の − で書く）
const signed = (v: number): string => (v < 0 ? '−' : '+') + Math.abs(v).toLocaleString();
const plain = (v: number): string => (v < 0 ? '−' : '') + Math.abs(v).toLocaleString();
const md = (dt: Date): string => `${dt.getMonth() + 1}/${dt.getDate()}`;
const eventLabel = (e: { kind: string; label: string }): string => e.kind === 'salary' ? `${e.label}の給料` : e.kind === 'card_bill' ? `${e.label}の引き落とし` : e.label;
// これからのお金の動きの種類（D11）。名前の前に小さく印刷の字で書く
const UPCOMING_KIND: Record<string, string> = { salary: '給料', fixed_income: '入金', ledger_income: '入金', fixed_cost: '引き落とし', card_bill: 'カード', ledger_expense: '口座払い', withdrawal: 'ATM', plan: '予定' };

// ---------- マスコットの棒人間（D33・D42） ----------
// 絵（SVG）は、ここで1回だけ作る。動かすのは src/mascot-motion.ts（id で要素を取って、属性を書き換える）。
// React はこの部分を描き直さない（memo・props なし）ので、動きのコードが書いた属性や、吹き出しの中身とぶつからない
let motionStarted = false;
const MascotFigure = memo(function MascotFigure() {
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (motionStarted) return;
    motionStarted = true;
    initMascotMotion({ setLine: text => setMascotLine(elementById('home-mascot-text'), text) });
  }, []);
  // 押すと、動きを選ぶシート（D42 の追記）。シートと Motion は、初めて押したときに読む（起動を重くしない）
  const open = (): void => { const b = btn.current; void import('../react/mascot-sheet.tsx').then(m => m.openMascotSheet(b)); };
  return (
    // 動き（D41・D42）: 呼吸・押すと動きを選ぶシート（src/react/mascot-sheet.tsx）・ときどき小ワザ・記録でコインのお祝い・夜は座って眠る（Zzz）・記録が7日続くと王冠
    <div className="mascot" id="home-mascot" hidden>
      <div className="mascot-stage">
        <button ref={btn} type="button" className="mascot-btn" id="home-mascot-btn" aria-label="棒人間の動きを選ぶ" aria-haspopup="dialog" onClick={open}>
          <svg className="mascot-fig" viewBox="0 0 64 70" width="64" height="70" aria-hidden="true" focusable="false">
            <ellipse id="mf-shadow" cx="32" cy="66.8" rx="11" ry="2.2" />
            <g id="mf-body">
              <path id="mf-lines" className="mf-line" />
              <circle id="mf-head" className="mf-line" r="6.5" />
              <g id="mf-head-grp"><g id="home-mascot-crown" {...{ hidden: true }}></g></g>
            </g>
          </svg>
          <span className="mascot-zzz" id="home-mascot-zzz" aria-hidden="true" hidden><i>z</i><i>z</i><i>Z</i></span>
        </button>
        <div className="mascot-coins" id="home-mascot-coins" aria-hidden="true"></div>
      </div>
      <div className="mascot-bubble" id="home-mascot-text" role="status"></div>
    </div>
  );
});

// セリフを1文字ずつ出す（動きは CSS。文字ごとに --i を付け、順に出す）。同じセリフのままの再描画では、触らない（何度も動かさない）。
// 読み上げには全文を1つだけ渡し、1文字ずつの span は読み上げから外す。動きを減らす設定のときは CSS 側で最初から全部出す
function setMascotLine(box: HTMLElement, text: string): void {
  if (box.dataset.text === text) return;
  box.dataset.text = text;
  const chars = Array.from(text);
  const full = document.createElement('span'); full.className = 'sr-only'; full.textContent = text;
  const line = document.createElement('span'); line.className = 'mascot-line'; line.setAttribute('aria-hidden', 'true');
  line.style.setProperty('--step', `${charDelayMs(chars.length)}ms`);
  chars.forEach((c, i) => { const s = document.createElement('span'); s.className = 'mascot-ch'; s.style.setProperty('--i', String(i)); s.textContent = c; line.appendChild(s); });
  box.replaceChildren(full, line);
}

// 表情（姿勢）とセリフは src/mascot.ts が決める。祝日は1日1回だけ調べに行く（ネットにつながらなければ、祝日なしで動く）
const holidayStore = createStore(0);
let holidayAskedFor: string | null = null;
function useMascot(spendable: number): void {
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
  const v = mascotView({ spendable, streak, recordedToday: dates.includes(today), daysSinceRecord: daysSinceRecord(dates, today), facts, hour: getNow().getHours(), today });
  // 描いたあとに、吹き出しと飾り（夜・王冠・朝ののび・記録のお祝い。D41）を動きのコードに渡す。
  // データが変わるたび（送信が終わったときも）に描き直すので、ひとことを出している最中は、ふだんのセリフで上書きしない（終わったら動きのコードが戻す）
  useLayoutEffect(() => {
    if (!mascotLineHeld()) setMascotLine(elementById('home-mascot-text'), v.text);
    elementById('home-mascot').hidden = false;
    decorateMascot({ hour: getNow().getHours(), streak, mood: v.mood, line: v.text });
  });
}

// ---------- 今日のお知らせ（引き落とし日・給料日・締め日・今日のシフトと予定）。1枚の付箋に、1行ずつ書く（D45） ----------
function homeAlerts(): ReactNode[] {
  const y = gY(), m = gM(), d = gD(), todayDS = toDS(y, m, d), alerts: ReactNode[] = [];
  allCards().forEach(card => {
    if (monthDay(y, m, card.bill_day) === d) {
      const f = cycle(card, 0), actual = getActualCard(card.id, y, m);
      if (actual) alerts.push(<li key={'cb' + card.id} className="abar ok">今日 <strong>{card.name}</strong> 引き落とし ¥{actual.actual_amount.toLocaleString()} <span className="act-badge">実額反映済</span></li>);
      else if (f.amount > 0) alerts.push(<li key={'cb' + card.id} className="abar-action"><strong>{card.name}</strong> の引き落とし日（推定 ¥{f.amount.toLocaleString()}）</li>);
    }
    if (!card.deleted_at && cardCloseDay(card, y, m) === d) alerts.push(<li key={'cc' + card.id} className="abar neutral">今日は <strong>{card.name}</strong> の締め日</li>);
  });
  allJobs().forEach(job => {
    const jPayD = monthDay(y, m, jobPayDay(job)), jShimeD = jobCloseDayNum(job, y, m);
    if (d === jPayD) {
      const sm = addM(y, m, -1), estInc = totalShiftIncForJob(job.id, sm.y, sm.m), actual = getActualSalary(job.id, sm.y, sm.m);
      if (actual) alerts.push(<li key={'jp' + job.id} className="abar ok">今日 <strong>{job.name}</strong> 給料（{sm.m + 1}月分） 入金 ¥{actual.actual_amount.toLocaleString()} <span className="act-badge">実額反映済</span></li>);
      else if (estInc > 0) alerts.push(<li key={'jp' + job.id} className="abar-action"><strong>{job.name}</strong> 給料の入金日（{sm.m + 1}月分 推定 ¥{estInc.toLocaleString()}）</li>);
    }
    if (d === jShimeD && d !== jPayD) alerts.push(<li key={'jc' + job.id} className="abar neutral">今日は <strong>{job.name}</strong> の締め日 — {jPayD}日払い</li>);
  });
  monthlyRowsIn(y, m).filter(fc => monthDay(y, m, fc.day) === d).forEach(fc => {
    alerts.push(fc.kind === 'income'
      ? <li key={'fc' + fc.id} className="abar ok">今日 <strong>{fc.name}</strong> 入金 ¥{fc.amount.toLocaleString()}</li>
      : <li key={'fc' + fc.id} className="abar warn">今日 <strong>{fc.name}</strong> {monthlyPayLabel(fc)} ¥{fc.amount.toLocaleString()}</li>);
  });
  allShifts().filter(s => s.date === todayDS).forEach(s => {
    const r = calcShiftInc(s);
    alerts.push(<li key={'sh' + s.id} className="abar info">今日 <strong>{jobName(s.job_id)}</strong> {hhmm(s.start_time)}〜{hhmm(s.end_time)} (¥{r.total.toLocaleString()})</li>);
  });
  // 予定は、行の頭の点を予定の色にする
  plansOnDay(rowsOf('plans'), todayDS).filter(p => !p.done).forEach(p => {
    const c = planColor(p.color);
    alerts.push(<li key={'pl' + p.id} className="abar plan" style={{ '--dot': c.dot } as CSSProperties}><strong>{p.title}</strong>{(p.budget || 0) > 0 ? ` 予算 ¥${(p.budget || 0).toLocaleString()}` : ''}</li>);
  });
  return alerts;
}

// ---------- ホーム ----------
export function HomeSection() {
  useAppState();
  const ready = useStore(sessionStore).phase === 'app';
  return <>
    <div className="page-title">ホーム</div>
    {/* いちばん大事な数字（D11・D22）: この先90日の残高の最低点（使えるお金）。足りないときはマイナスのまま。数えるのは src/money.ts */}
    <MascotFigure />
    {ready ? <HomeBody /> : <HomeMain />}
  </>;
}

/** 使えるお金（いちばん大事な数字）。紙に青インクで大きく書き、簿記の締めの赤い二重線を引く（D45）。足りないときは赤ペン（.short） */
function HomeMain({ sp, bal }: { sp?: ReturnType<typeof MoneyCalc.spendable>; bal?: number }) {
  const pd = sp ? ds2d(sp.minDate) : null;
  return (
    <section className={'home-main' + (sp && sp.amount < 0 ? ' short' : '')} aria-labelledby="home-spendable-label">
      <h2 className="home-main-label" id="home-spendable-label">使えるお金</h2>
      {/* ¥ は少し小さく（D45） */}
      <p className="home-main-amount" id="home-spendable">{sp ? <>{sp.amount < 0 ? '-' : ''}<span className="home-yen">¥</span>{Math.abs(sp.amount).toLocaleString()}</> : '¥0'}</p>
      {/* いちばん低くなる日は、赤ペンの丸で囲む */}
      <p className="home-main-sub" id="home-spendable-sub">{sp && pd && (sp.minDays === 0
        ? `この先${sp.days}日で、今日がいちばん低い残高です`
        : <>いちばん低くなるのは <span className="circled">{`${pd.getMonth() + 1}/${pd.getDate()}`}</span>（{sp.minDays}日後）<small>{sp.days}日先まで</small></>)}</p>
      <p className="home-main-balance"><span>口座の残高（推定）</span><span className="home-leader" aria-hidden="true"></span>
        <span id="home-balance" className={bal !== undefined && bal < 0 ? 'negative' : undefined}>{bal === undefined ? '¥0' : yenSigned(bal)}</span></p>
      <p className="home-main-note">現金の支出は、ATM で引き出したときに口座から引いています</p>
    </section>
  );
}

function HomeBody() {
  const rows = currentRows(), sp = MoneyCalc.spendable(rows, getToday()), bal = estimateAcct();
  useMascot(sp.amount);
  const alerts = homeAlerts();
  const moreRef = useRef<HTMLButtonElement>(null);
  const upcoming = MoneyCalc.upcoming(rows, getToday(), 14);
  return <>
    <HomeMain sp={sp} bal={bal} />
    {/* タスクの1行（D10）。今日・期限切れがあるときだけ出す。押すと、開いたときと同じ一覧を開く */}
    <HomeTasks />
    <div className="home-actions">
      <button className="btn primary quick-ledger" id="home-add-ledger" onClick={() => openLedgerModal()}><span className="home-plus" aria-hidden="true">＋</span>支出を記録</button>
      <button className="btn quick-plan" id="home-add-plan" onClick={() => openPlanModal()}>予定を追加</button>
      <button className="btn sumi quick-wd" id="home-open-atm" onClick={() => openWd()}>ATM</button>
    </div>
    {/* Muse などからの提案（D46）。承認待ちがあるときだけ出す */}
    <HomeProposals />
    {/* 今日のお知らせ。行が多い日（月末など）は、傾けずに貼る（長い文は、傾けると読みにくい） */}
    <div id="alerts-home">
      {!!alerts.length && (
        <aside className={'fusen home-alerts' + (alerts.length > 2 ? ' flat' : '')} aria-labelledby="home-alerts-title">
          <h2 className="fusen-title" id="home-alerts-title">今日のお知らせ</h2>
          <ul>{alerts}</ul>
        </aside>
      )}
    </div>
    {/* これからのお金の動き（D11: 2週間の給料・引き落とし・予定など。src/money.ts の upcoming）。
        方眼に書いた行（D45）。種類は名前の前に小さく印刷の字で書き、入るお金は青インク、出るお金は墨で書く */}
    <section className="card home-upcoming" aria-labelledby="home-upcoming-title">
      <h2 className="st" id="home-upcoming-title">これからのお金の動き <span className="home-st-note">（2週間）</span></h2>
      <ul className="up-list" id="home-upcoming">
        {upcoming.length ? upcoming.map((e, i) => {
          const dt = ds2d(e.date), kind = UPCOMING_KIND[e.kind] || '';
          return (
            <li key={i} className="up-row"><span className="up-date">{`${md(dt)}(${DAYS[dt.getDay()]})`}</span>
              <span className="up-label">{kind && <small className="up-kind">{kind}</small>}{eventLabel(e)}</span>
              <span className={'up-amount ' + (e.amount < 0 ? 'out' : 'in')}>{`${e.amount < 0 ? '−' : '+'}¥${Math.abs(e.amount).toLocaleString()}`}</span></li>
          );
        }) : <li className="empty">この2週間、口座のお金の動きはありません</li>}
      </ul>
    </section>
    {/* くわしく（D11）: 押すと下から画面が出る */}
    <button ref={moreRef} type="button" className="btn home-tasks home-more-btn" id="home-more-btn" aria-haspopup="dialog" onClick={() => homeMoreStore.set({ open: true, opener: moreRef.current })}>
      <span className="home-more-copy"><span className="home-more-title">くわしく見る</span><span className="home-more-hint">残高の推移・90日のお金の動き・予算</span></span>
      <span className="home-tasks-more" aria-hidden="true">›</span>
    </button>
  </>;
}

// ---------- くわしく（D11・#71）: 残高の推移・これから90日のお金の動き・今月の予算の進み・着地の予想 ----------
const homeMoreStore = createStore<SheetOpen>({ open: false });
const closeHomeMore = (): void => homeMoreStore.set(s => (s.open ? { open: false } : s));

export function HomeMore() {
  const s = useStore(homeMoreStore);
  return (
    <Sheet open={s.open} opener={s.opener} onClose={closeHomeMore} className="sheet home-more" id="home-more" aria-labelledby="home-more-title">
      <div className="sheet-head">
        <h2 id="home-more-title">くわしく見る</h2>
        <button type="button" className="icon-btn" id="home-more-close" aria-label="閉じる" onClick={closeHomeMore}><CloseIcon /></button>
      </div>
      {/* 中身は、開いているときだけ描く（グラフは見えていないと大きさが決まらないため） */}
      {s.open && <HomeMoreBody />}
    </Sheet>
  );
}

function HomeMoreBody() {
  useAppState();
  return <>
    <BalanceChart />
    <Timeline />
    <Budget />
    <Landing />
  </>;
}

// 残高の推移のグラフ（D45 の追記。docs/DESIGN.md の「グラフ」）。Chart.js の折れ線で描く。
// - 線は青インク、線の下をうすく塗る。0 を下回る所は、線も塗りも赤ペン。¥0 は赤ペンの点線
// - 点は今日・お金が動いた日・いちばん低い日（赤ペンの大きい点）
// - 線を押すと、その日の残高と、その日のお金の動きが付箋の吹き出しに出る
// - 色と書体は css/base.css のトークンを読む（夜のノートに切り替わったとき・手書きの書体が届いたときに描き直す）
function rgba(color: string, a: number): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  return m ? `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})` : color;
}
const yenTick = (v: number): string => { const a = Math.abs(v); return (v < 0 ? '-' : '') + (a >= 10000 ? `${Math.round(a / 1000) / 10}万` : `¥${a.toLocaleString()}`); };

function drawBalanceChart(canvas: HTMLCanvasElement): { destroy(): void } | null {
  const { labels, balances, marks, lowIndex } = buildBalanceSeries();
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const c = { paper: token('--paper') || '#FFFFFF', grid: token('--grid-strong') || '#B4CCE0', ink: token('--ink') || '#2045A8', red: token('--red') || '#E0283B', sumi: token('--sumi') || '#2A2E36', soft: token('--sumi-soft') || '#6A707C', fusen: token('--fusen') || '#FFE45C', onFusen: token('--on-fusen') || '#2A2E36', hand: token('--hand') || 'sans-serif' };
  const font = (size: number) => ({ family: c.hand, weight: 600, size });
  const showLow = lowIndex > 0;
  return new Chart(ctx, { type: 'line', data: { labels, datasets: [
    { label: '口座の残高', data: balances, borderWidth: 2.5, tension: 0.1,
      pointRadius: balances.map((_b, i) => i === lowIndex && showLow ? 6 : i === 0 ? 4.5 : marks[i].length ? 3 : 0),
      pointHoverRadius: 6,
      pointBackgroundColor: balances.map((b, i) => i === 0 ? c.paper : (i === lowIndex && showLow) || b < 0 ? c.red : c.ink),
      pointBorderColor: balances.map((b, i) => (i === lowIndex && showLow) || b < 0 ? c.red : c.ink),
      pointBorderWidth: balances.map((_b, i) => i === 0 ? 2 : 1),
      fill: { target: 'origin', above: rgba(c.ink, 0.10), below: rgba(c.red, 0.14) },
      segment: { borderColor: (s: { p0DataIndex: number }) => { const i = s.p0DataIndex; return balances[i] < 0 || balances[i + 1] < 0 ? c.red : c.ink; } } },
    { data: balances.map(() => 0), borderColor: rgba(c.red, 0.55), borderDash: [4, 4], borderWidth: 1.2, pointRadius: 0, pointHoverRadius: 0, fill: false },
  ] }, options: { responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false },
    plugins: { legend: { display: false },
      tooltip: { backgroundColor: c.fusen, titleColor: c.onFusen, bodyColor: c.onFusen, titleFont: font(13), bodyFont: font(13), cornerRadius: 0, padding: 9, displayColors: false, borderColor: 'rgba(0,0,0,.12)', borderWidth: 1,
        filter: (t: { datasetIndex: number }) => t.datasetIndex === 0,
        callbacks: { title: (t: { dataIndex: number }[]) => labels[t[0].dataIndex],
          label: (t: { raw: number }) => `残高 ${yenSigned(t.raw)}`,
          afterBody: (t: { dataIndex: number }[]) => { const i = t[0].dataIndex; return i === lowIndex && showLow ? ['▼ ここがいちばん低い', ...marks[i]] : marks[i]; } } } },
    scales: { x: { grid: { display: false }, border: { color: c.sumi, width: 1.5 }, ticks: { color: c.sumi, font: font(11), maxRotation: 0, autoSkip: true, maxTicksLimit: 7 } },
      y: { grid: { color: c.grid, drawTicks: false }, border: { display: false }, ticks: { color: c.soft, font: font(11.5), padding: 6, maxTicksLimit: 6, callback: yenTick } } } } });
}

function BalanceChart() {
  useAppState();
  const { balances } = buildBalanceSeries();
  const ref = useChart(drawBalanceChart, [getVersion()]);
  return (
    <section className="home-more-sec" aria-labelledby="home-chart-title">
      <h3 className="tape-label bleed" id="home-chart-title">残高の推移（今後90日）</h3>
      <p className="home-more-note">給料・カード・毎月のお金・予定（カード払い以外）を入れた見込み</p>
      <p className="home-more-note">線を押すと、その日の残高とお金の動きが出ます</p>
      {/* 青インクの折れ線（D45 の追記） */}
      <div className="chart-wrap home-chart"><canvas ref={ref} id="balance-chart" role="img" aria-label="今後90日の口座の残高の推移"></canvas></div>
      <div id="balance-warn">{balances.some(b => b < 0) && <p className="redpen home-warn">この期間に、残高がマイナスになる日があります</p>}</div>
    </section>
  );
}

// これから90日のお金の動き（D22）。金銭出納帳の形で、日付順に、その日の終わりの残高を添える（D45）。
// 月が変わるところにマステの見出し、同じ日の2行目からは「〃」。残高のいちばん低い日は、赤ペンの丸で囲む
function Timeline() {
  const { start, rows } = MoneyCalc.timeline(currentRows(), getToday());
  const items: ReactNode[] = [];
  let month = -1, prevDate = '';
  rows.forEach((e, i) => {
    const dt = ds2d(e.date), kind = UPCOMING_KIND[e.kind] || '';
    if (dt.getMonth() !== month) { month = dt.getMonth(); prevDate = ''; items.push(<li key={'m' + i} className="cash-month"><span className="tape-label">{month + 1}月</span></li>); }
    const date = e.date === prevDate
      ? <span className="d same"><span aria-hidden="true">〃</span><span className="sr-only">{md(dt)}</span></span>
      : <span className="d">{md(dt)}</span>;
    prevDate = e.date;
    items.push(
      <li key={i}>{date}
        {/* 内容の欄はせまいので、カードの引き落としは「カード Aカード」と書く（種類の字で引き落としと分かる） */}
        <span className="what">{kind && <small>{kind}</small>}{e.kind === 'card_bill' ? e.label : eventLabel(e)}</span>
        <span className={'amt ' + (e.amount < 0 ? 'out' : 'in')}>{signed(e.amount)}</span>
        <span className={'bal' + (e.balance !== null && e.balance < 0 ? ' neg' : '') + (e.lowest ? ' lowest' : '')}>{e.balance !== null && <>
          <span className="sr-only">残高 </span>{e.lowest ? <><span className="circled">{plain(e.balance)}</span><span className="sr-only">（いちばん低い）</span></> : plain(e.balance)}</>}</span>
      </li>);
  });
  return (
    <section className="home-more-sec" aria-labelledby="home-forecast-title">
      <div className="home-more-head"><h3 className="tape-label bleed" id="home-forecast-title">これから90日のお金の動き</h3><span className="home-count" id="forecast-count">{`${rows.length}件`}</span></div>
      <ul className="cash" id="forecast-content">
        <li className="cash-cols" aria-hidden="true"><span>日付</span><span>内容</span><span>金額</span><span>残高</span></li>
        <li className="cash-start"><span className="d">{md(ds2d(getToday()))}</span><span className="what">口座の残高（推定）</span><span></span>
          <span className={'bal strong' + (start < 0 ? ' neg' : '')}><span className="sr-only">残高 </span>{plain(start)}</span></li>
        {items}
        {!rows.length && <li className="empty">この先90日、口座のお金の動きはありません</li>}
      </ul>
    </section>
  );
}

function Budget() {
  const lexp = inMonth(rowsOf('ledger_entries'), gY(), gM()).filter(l => l.kind === 'expense').reduce((a, l) => a + l.amount, 0);
  const bud = currentSettings().budget || 0, pct = bud > 0 ? Math.min(100, Math.round(lexp / bud * 100)) : 0;
  return (
    <section className="home-more-sec" aria-labelledby="home-budget-title">
      <h3 className="tape-label bleed" id="home-budget-title">今月の予算の進み</h3>
      <p className="home-bud"><span id="h-budused">{'支出 ¥' + lexp.toLocaleString()}</span><span id="h-budlbl">{'予算 ¥' + bud.toLocaleString()}</span></p>
      {/* 8割を超えたら、赤ペンの色にする（色は css/screens/home.css） */}
      <div className="pwrap home-bud-bar"><div className={'pbar' + (pct > 80 ? ' over' : '')} id="h-prog" style={{ width: pct + '%' }}></div></div>
    </section>
  );
}

// 「¥18.5万」の形（1万未満は「¥3,400」）。予想は目安なので、細かい桁は出さない
const yenMan = (v: number): string => Math.abs(v) < 10000 ? '¥' + Math.round(v).toLocaleString() : '¥' + (Math.round(v / 1000) / 10).toLocaleString() + '万';
// 今月の着地の予想（D49）。いまの支出・予想・幅を文字で、棒に「いま」「予想」「予算」の位置を出す。計算は src/analysis.ts の monthEndForecast
function Landing() {
  const f = monthEndForecast(ledgerEntries(currentRows()), getToday());
  let body: ReactNode;
  if (!f) body = <p className="home-more-note">先月までの家計簿がたまると、予想が出ます</p>;
  else {
    const bud = currentSettings().budget || 0;
    const scale = Math.max(f.forecastHigh, bud, 1), pct = (v: number): string => (Math.min(100, v / scale * 100)).toFixed(1) + '%';
    const over = bud > 0 ? f.forecast - bud : 0;
    const nextDay = gD() + 1, dim = new Date(gY(), gM() + 1, 0).getDate();
    const basis = nextDay > dim ? '今日で月末なので、いまの支出がそのまま着地です' : `過去${f.months}か月の、${nextDay}日〜月末の支出の平均（¥${f.typical.toLocaleString()}）を足した見込み`;
    body = <>
      <p className="landing-line"><span>{`いま ¥${f.spent.toLocaleString()}`}</span><span className="landing-arrow" aria-hidden="true">→</span><span>月末は <b>{`約${yenMan(f.forecast)}`}</b></span></p>
      {/* 幅は、少ない月と多い月で違うときだけ出す（過去の月が1つだけなら同じになる） */}
      {yenMan(f.forecastLow) !== yenMan(f.forecastHigh) && <p className="landing-range">{`（${yenMan(f.forecastLow)}〜${yenMan(f.forecastHigh)}）`}</p>}
      <div className="landing-bar" role="img" aria-label={`いまの支出 ${f.spent.toLocaleString()}円、予想 ${f.forecast.toLocaleString()}円${bud > 0 ? '、予算 ' + bud.toLocaleString() + '円' : ''}`}>
        <span className="landing-range-band" style={{ left: pct(f.forecastLow), width: `calc(${pct(f.forecastHigh)} - ${pct(f.forecastLow)})` }}></span>
        <span className="landing-spent" style={{ width: pct(f.spent) }}></span>
        <span className="landing-mark forecast" style={{ left: pct(f.forecast) }}></span>
        {bud > 0 && <span className="landing-mark budget" style={{ left: pct(bud) }}></span>}
      </div>
      <p className="landing-legend"><span className="k spent">いま</span><span className="k forecast">予想</span>{bud > 0 && <span className="k budget">{`予算 ¥${bud.toLocaleString()}`}</span>}</p>
      {bud > 0 && (over > 0 ? <p className="landing-verdict over">{`予算を 約${yenMan(over)} こえそう`}</p> : <p className="landing-verdict">{`予算に 約${yenMan(-over)} 余りそう`}</p>)}
      <p className="home-more-note">{basis}</p>
    </>;
  }
  return (
    <section className="home-more-sec" aria-labelledby="home-landing-title">
      <h3 className="tape-label bleed" id="home-landing-title">今月の着地の予想</h3>
      {/* 月末の支出の予想（D49） */}
      <div id="h-landing">{body}</div>
    </section>
  );
}
