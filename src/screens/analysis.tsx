// 分析（D28）。家計簿タブの「分析」の中に、React で作るグラフを足していく場所。
// 今あるグラフ（カテゴリのドーナツ・日別の棒）は、移すまで ledger.ts がそのまま描く。
// 見た目は方眼のノート（D45）: まとまりの名前はマステ、目盛りと気づきは手書き、色は ledger-ink.ts でトークンから読む
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import * as ui from '../ui.ts';
import { mountReact } from '../react/mount.tsx';
import { useAppState } from '../react/use-app-state.ts';
import { currentRows, rowsOf } from '../sync.ts';
import { ledgerEntries } from '../ledger.ts';
import * as ink from './ledger-ink.ts';
import { getNow, getToday, DAYS } from '../dates.ts';
import { monthlyTotals, incomeSummary, dailyExpenseHeat, averageWage, fmtHours, spendInWork, categoryTrend, OTHER_CAT, dayOfMonthAverages, averageOnDays, eventDaySet, compareEventDays, weekdayAverages, weekdayRangeStart, topWeekday, type WeekdayRange, type SpendPeriod, type MonthTotal, type MonthHeat } from '../analysis.ts';
import { jobPayDay } from '../shifts.ts';
import { yearConfirmedIncome, yearEstimatedIncome } from './shift.ts';

const yen = (n: number): string => (n < 0 ? '-' : '') + '¥' + Math.abs(n).toLocaleString();

/** 期間の選択肢（小さいラベルシール。選んだものは押しこまれる） */
function RangeChips<T extends string | number>({ items, value, onPick }: { items: { id: T; label: string }[]; value: T; onPick: (id: T) => void }) {
  return (
    <div className="pay-chips ana-range" role="group" aria-label="期間">
      {items.map(r => <button key={String(r.id)} type="button" className={`chip${r.id === value ? ' sel' : ''}`} aria-pressed={r.id === value} onClick={() => onPick(r.id)}>{r.label}</button>)}
    </div>
  );
}

/** 月ごとの収支の推移（D28 の 1）。棒＝収入（マステ）と支出（墨の斜線）、折れ線＝その月の収支（青インク） */
function MonthlyTrend({ totals }: { totals: MonthTotal[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const theme = ink.useThemeVersion();
  const key = JSON.stringify(totals); // 中身が同じなら作り直さない
  const empty = totals.every(t => t.income === 0 && t.expense === 0);
  useEffect(() => {
    if (!canvas.current || empty) return;
    const c = ink.inks();
    const scales = ink.inkScales(); // 収支がマイナスの月は、0 より下まで伸びる
    const chart = new Chart(canvas.current.getContext('2d'), {
      data: {
        labels: totals.map(t => t.label),
        datasets: [
          { type: 'line', label: '収支', data: totals.map(t => t.net), borderColor: c.ink, backgroundColor: c.paper, borderWidth: 2.4, pointRadius: 3.2, pointBorderWidth: 2, pointBorderColor: c.ink, pointBackgroundColor: c.paper, tension: 0, order: 0 },
          { type: 'bar', label: '収入', data: totals.map(t => t.income), backgroundColor: c.tape, borderColor: c.sumi, borderWidth: 1, borderSkipped: 'bottom', order: 1 },
          { type: 'bar', label: '支出', data: totals.map(t => t.expense), backgroundColor: ink.hatch(c.sumiSoft, c.paper), borderColor: c.sumi, borderWidth: 1, borderSkipped: 'bottom', order: 1 },
        ],
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: ink.inkLegend('bottom'),
          tooltip: ink.inkTooltip({ label: (t: { dataset: { label: string }; parsed: { y: number } }) => `${t.dataset.label} ${yen(t.parsed.y)}` }),
        },
        scales,
      },
    });
    return () => chart.destroy(); // データが変わったら作り直す
  }, [key, empty, theme]);

  const last = totals[totals.length - 1];
  return (
    <section className="card ana-card">
      <h2 className="tape-label bleed">月ごとの収支の推移（直近12か月）</h2>
      {empty ? <p className="empty">この期間の記録はまだありません</p> : (
        <>
          <div className="chart-wrap"><canvas ref={canvas} aria-label="月ごとの収入・支出・収支のグラフ" /></div>
          <p className="ana-say">{last.label}は 収入 {yen(last.income)}・支出 {yen(last.expense)}・収支 <span className={last.net < 0 ? 'redpen' : 'ink-text'}>{yen(last.net)}</span></p>
          <p className="ana-note">家計簿の記録だけ。毎月のお金は含みません</p>
        </>
      )}
    </section>
  );
}

const WEEKDAY_RANGES: { id: WeekdayRange; label: string }[] = [{ id: 'all', label: '全期間' }, { id: '6m', label: '直近6か月' }, { id: '3m', label: '直近3か月' }];

/** 曜日ごとの平均支出（D32 の 1）。その曜日の1日あたり。いちばん多い曜日は赤ペン。期間は切り替え */
function WeekdayCard() {
  useAppState();
  const ledger = ledgerEntries(currentRows()); // 家計簿の記録（D47 の手順3。データが変わると、上の useAppState で描き直す）
  const [range, setRange] = useState<WeekdayRange>('3m');
  const canvas = useRef<HTMLCanvasElement>(null);
  const theme = ink.useThemeVersion();
  const today = getToday();
  const start = weekdayRangeStart(ledger, range, today);
  const list = start ? weekdayAverages(ledger, start, today) : null;
  const top = list ? topWeekday(list) : null;
  const key = JSON.stringify(list);
  useEffect(() => {
    if (!canvas.current || !list || !top) return;
    const chart = new Chart(canvas.current.getContext('2d'), {
      type: 'bar',
      data: {
        labels: list.map(w => w.label),
        datasets: [{ label: '1日あたりの平均支出', data: list.map(w => w.avg), ...ink.inkBars(list.length, list.findIndex(w => w.dow === top.dow)) }],
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: ink.inkTooltip({ label: (t: { parsed: { y: number } }) => `平均 ${yen(t.parsed.y)}` }) },
        scales: ink.inkScales({ xSize: 13 }),
      },
    });
    return () => chart.destroy();
  }, [key, theme]);

  return (
    <section className="card ana-card">
      <h2 className="tape-label bleed">曜日ごとの支出（1日あたりの平均）</h2>
      <RangeChips items={WEEKDAY_RANGES} value={range} onPick={setRange} />
      {!list || !top ? <p className="empty">この期間の支出の記録はありません</p> : (
        <>
          <div className="chart-wrap"><canvas ref={canvas} aria-label="曜日ごとの平均支出のグラフ" /></div>
          <p className="ana-say"><span className="redpen">{top.label}曜日</span>が最も多く、1日あたり平均 {yen(top.avg)}（{top.days}日分）</p>
          <p className="ana-note">支出のなかった日も 0 円として平均します。家計簿の記録だけで、毎月のお金は含みません</p>
        </>
      )}
    </section>
  );
}


const TREND_RANGES: { id: number; label: string }[] = [{ id: 6, label: '直近6か月' }, { id: 12, label: '直近12か月' }];

/** カテゴリ別の月推移（D32 の 2）。支出を、月ごとにカテゴリで積み上げた棒。上位5つ＋その他 */
function CategoryTrendCard() {
  useAppState();
  const ledger = ledgerEntries(currentRows()); // 家計簿の記録（D47 の手順3。データが変わると、上の useAppState で描き直す）
  const [months, setMonths] = useState(6);
  const canvas = useRef<HTMLCanvasElement>(null);
  const theme = ink.useThemeVersion();
  const now = getNow();
  const trend = categoryTrend(ledger, now.getFullYear(), now.getMonth(), months);
  const empty = trend.series.length === 0;
  const key = JSON.stringify(trend);
  useEffect(() => {
    if (!canvas.current || empty) return;
    const c = ink.inks();
    const chart = new Chart(canvas.current.getContext('2d'), {
      type: 'bar',
      data: {
        labels: trend.labels,
        datasets: trend.series.map(s => ({ label: s.cat, data: s.amounts, backgroundColor: ink.catFill(s.cat, s.cat === OTHER_CAT), borderColor: c.sumi, borderWidth: 1, borderSkipped: false })),
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: ink.inkLegend('bottom'),
          tooltip: ink.inkTooltip({ label: (t: { dataset: { label: string }; parsed: { y: number } }) => `${t.dataset.label} ${yen(t.parsed.y)}` }),
        },
        scales: ink.inkScales({ stacked: true }),
      },
    });
    return () => chart.destroy();
  }, [key, empty, theme]);

  const last = trend.series.length ? trend.monthTotals[trend.monthTotals.length - 1] : 0;
  return (
    <section className="card ana-card">
      <h2 className="tape-label bleed">カテゴリ別の月ごとの支出</h2>
      <RangeChips items={TREND_RANGES} value={months} onPick={setMonths} />
      {empty ? <p className="empty">この期間の支出の記録はありません</p> : (
        <>
          <div className="chart-wrap ana-tall"><canvas ref={canvas} aria-label="カテゴリ別の月ごとの支出の積み上げグラフ" /></div>
          <p className="ana-say">{trend.labels[trend.labels.length - 1]}の支出は {yen(last)}</p>
          <p className="ana-note">多いカテゴリ5つを分け、残りは「{OTHER_CAT}」にまとめています（家計簿の記録だけで、毎月のお金は含みません）</p>
        </>
      )}
    </section>
  );
}

const CYCLE_RANGES: { id: WeekdayRange; label: string }[] = [{ id: 'all', label: '全期間' }, { id: '12m', label: '直近12か月' }, { id: '6m', label: '直近6か月' }];

/** 月の中の時期（D32 の 3）。1〜31日それぞれの、1日あたりの平均支出。給料日（青インクで塗る）・カードの締め日（マステの色）の日は色を変える */
function MonthCycleCard() {
  const { st } = useAppState();
  const ledger = ledgerEntries(currentRows()); // 家計簿の記録（D47 の手順3。データが変わると、上の useAppState で描き直す）
  const [range, setRange] = useState<WeekdayRange>('6m');
  const canvas = useRef<HTMLCanvasElement>(null);
  const theme = ink.useThemeVersion();
  const today = getToday();
  const start = weekdayRangeStart(ledger, range, today);
  const list = start ? dayOfMonthAverages(ledger, start, today) : null;
  const jobs = st.jobs.filter(j => !j._deleted);
  const payDays = [...new Set((jobs.length ? jobs.map(jobPayDay) : [parseInt(String(st.shiftPayDay)) || 10]).filter(d => d >= 1 && d <= 31))].sort((a, b) => a - b);
  const closeDays = [...new Set(st.cards.filter(c => !c._deleted).map(c => parseInt(String(c.closeDay))).filter(d => d >= 1 && d <= 31))].sort((a, b) => a - b);
  const empty = !list || list.every(c => c.total === 0);
  const key = JSON.stringify([list, payDays, closeDays]);
  useEffect(() => {
    if (!canvas.current || !list || empty) return;
    const c = ink.inks();
    const fill = (day: number) => (payDays.includes(day) ? c.ink : closeDays.includes(day) ? c.tape : ink.alpha(c.ink, 0.22));
    const chart = new Chart(canvas.current.getContext('2d'), {
      type: 'bar',
      data: {
        labels: list.map(d => d.day),
        datasets: [{ label: '1日あたりの平均支出', data: list.map(d => d.avg), backgroundColor: list.map(d => fill(d.day)), borderColor: list.map(d => (closeDays.includes(d.day) && !payDays.includes(d.day) ? c.sumi : c.ink)), borderWidth: 1.2, borderSkipped: 'bottom' }],
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: ink.inkTooltip({ title: (items: { label: string }[]) => `${items[0].label}日`, label: (t: { parsed: { y: number } }) => `平均 ${yen(t.parsed.y)}` }) },
        scales: ink.inkScales({ xSize: 10, xMaxTicks: 11 }),
      },
    });
    return () => chart.destroy();
  }, [key, empty, theme]);

  const all = list ? averageOnDays(list, list.map(c => c.day)) : null;
  const payAvg = list ? averageOnDays(list, payDays) : null;
  const top = list && !empty ? list.reduce((a, c) => (c.avg > a.avg ? c : a)) : null;
  return (
    <section className="card ana-card">
      <h2 className="tape-label bleed">月の中の時期（日にち別の平均支出）</h2>
      <RangeChips items={CYCLE_RANGES} value={range} onPick={setRange} />
      {empty ? <p className="empty">この期間の支出の記録はありません</p> : (
        <>
          <div className="chart-wrap"><canvas ref={canvas} aria-label="日にち別の平均支出のグラフ" /></div>
          <p className="ana-key" aria-hidden="true">
            <span className="ana-swatch pay" />給料日（{payDays.join('・')}日）{closeDays.length > 0 && <><span className="ana-swatch close" />カードの締め日（{closeDays.join('・')}日）</>}
          </p>
          {top && <p className="ana-say"><span className="redpen">{top.day}日</span>が最も多く、1日あたり平均 {yen(top.avg)}</p>}
          {payAvg !== null && all !== null && <p className="ana-say">給料日の日は 平均 {yen(payAvg)}（ふだんを含めた全体は {yen(all)}）</p>}
          <p className="ana-note">支出のなかった日も 0 円として平均します。29〜31日は、その日がある月だけ数えます。家計簿の記録だけで、毎月のお金は含みません</p>
        </>
      )}
    </section>
  );
}

/** 予定・シフトの日とない日（D32 の 4）。「予定かシフトのある日」と「ない日」の、1日あたりの平均支出を比べる */
function EventDaysCard() {
  const { st } = useAppState();
  const ledger = ledgerEntries(currentRows()); // 家計簿の記録（D47 の手順3。データが変わると、上の useAppState で描き直す）
  const [range, setRange] = useState<WeekdayRange>('6m');
  const canvas = useRef<HTMLCanvasElement>(null);
  const theme = ink.useThemeVersion();
  const today = getToday();
  const start = weekdayRangeStart(ledger, range, today);
  const cmp = start ? compareEventDays(ledger, eventDaySet(rowsOf('plans'), st.shifts), start, today) : null;
  const empty = !cmp || (cmp.withEvent.total === 0 && cmp.without.total === 0);
  const key = JSON.stringify(cmp);
  useEffect(() => {
    if (!canvas.current || !cmp || empty) return;
    const c = ink.inks();
    const chart = new Chart(canvas.current.getContext('2d'), {
      type: 'bar',
      data: {
        labels: [`予定・シフトのある日（${cmp.withEvent.days}日）`, `ない日（${cmp.without.days}日）`],
        datasets: [{ label: '1日あたりの平均支出', data: [cmp.withEvent.avg, cmp.without.avg], backgroundColor: [c.ink, ink.alpha(c.ink, 0.22)], borderColor: c.ink, borderWidth: 1.5, borderSkipped: 'bottom', maxBarThickness: 72 }],
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: ink.inkTooltip({ label: (t: { parsed: { y: number } }) => `平均 ${yen(t.parsed.y)}` }) },
        scales: ink.inkScales({ xSize: 12 }),
      },
    });
    return () => chart.destroy();
  }, [key, empty, theme]);

  let summary = '';
  if (cmp && !empty) {
    const { withEvent: w, without: o } = cmp;
    if (!w.days) summary = 'この期間に、予定やシフトのある日はありません';
    else if (!o.days) summary = 'この期間は、毎日に予定かシフトがあります';
    else if (w.avg === 0 && o.avg === 0) summary = '';
    else if (o.avg === 0) summary = '予定・シフトのない日は、支出がありませんでした';
    else {
      const r = w.avg / o.avg;
      summary = r >= 1.1 ? `予定・シフトのある日は、ない日の約 ${(Math.round(r * 10) / 10).toString()} 倍使っています` : r <= 0.9 ? `予定・シフトのある日は、ない日より少なめ（約 ${(Math.round(r * 10) / 10).toString()} 倍）です` : '予定・シフトのある日とない日で、ほとんど変わりません';
    }
  }
  return (
    <section className="card ana-card">
      <h2 className="tape-label bleed">予定・シフトのある日とない日</h2>
      <RangeChips items={CYCLE_RANGES} value={range} onPick={setRange} />
      {empty || !cmp ? <p className="empty">この期間の支出の記録はありません</p> : (
        <>
          <div className="chart-wrap"><canvas ref={canvas} aria-label="予定・シフトのある日とない日の平均支出のグラフ" /></div>
          <p className="ana-say">ある日 平均 <span className="ink-text">{yen(cmp.withEvent.avg)}</span>／ない日 平均 <span className="ink-text">{yen(cmp.without.avg)}</span></p>
          {summary && <p className="ana-say">{summary}</p>}
          {cmp.withEvent.days > 0 && cmp.withEvent.days < 10 && <p className="ana-note redpen">予定・シフトのある日が {cmp.withEvent.days} 日だけなので、参考程度に見てください</p>}
          <p className="ana-note">予定は、はじめの日から終わりの日までの全日と、シフトの日を数えます。支出のなかった日も 0 円として平均します。家計簿の記録だけで、毎月のお金は含みません</p>
        </>
      )}
    </section>
  );
}

/** 今年の収入（D38）。確定申告に使う数字だけ: 今までに受け取った額・これから受け取る予定の額・今年の合計。壁（扶養の限度額）との比べは出さない。
 *  名前と金額を点線（リーダー）でつなぐ、帳簿の書き方 */
function IncomeCard() {
  useAppState(); // 収入の計算（shift.ts）が state を読むので、変わったら描き直す
  const s = incomeSummary(yearConfirmedIncome(), yearEstimatedIncome());
  const row = (label: string, value: number, total = false) => (
    <div className={`ana-leader${total ? ' total' : ''}`}>
      <span>{label}</span><span className="ana-dots" aria-hidden="true" /><b>{yen(value)}</b>
    </div>
  );
  return (
    <section className="card ana-card">
      <h2 className="tape-label bleed">{getNow().getFullYear()}年の収入（確定申告用）</h2>
      {row('今までに受け取った額', s.received)}
      {row('これから受け取る予定（シフト通り）', s.upcoming)}
      {row('今年の合計（シフト通りなら）', s.total, true)}
      <p className="ana-note">振り込まれた年で数えます。交通費は含みません。バイト以外の給与は、設定に入れた額を足しています。</p>
    </section>
  );
}


/** 支出カレンダー（D28 の 2）。日ごとの支出を、青インクの濃さで見せる。日付を押すと、その日の金額が出る */
function SpendHeatmap({ heat }: { heat: MonthHeat }) {
  const [picked, setPicked] = useState<number | null>(null);
  const day = picked ?? heat.maxDay; // 何も押していないときは、いちばん使った日
  const cell = day ? heat.cells[day - 1] : null;
  const weekday = (d: number): string => DAYS[(heat.offset + d - 1) % 7];
  return (
    <section className="card ana-card">
      <h2 className="tape-label bleed">支出カレンダー（{heat.y}年{heat.m + 1}月）</h2>
      <div className="heat-grid" role="group" aria-label="日ごとの支出">
        {DAYS.map(d => <div key={d} className="heat-dow">{d}</div>)}
        {Array.from({ length: heat.offset }, (_, i) => <div key={`b${i}`} />)}
        {heat.cells.map(c => (
          <button key={c.day} type="button" className={`heat-cell heat-${c.level}${c.day === day ? ' sel' : ''}`}
            aria-pressed={c.day === day} aria-label={`${c.day}日 ${c.amount ? yen(c.amount) : '支出なし'}`} onClick={() => setPicked(c.day)}>{c.day}</button>
        ))}
      </div>
      <div className="heat-legend" aria-hidden="true">少<span className="heat-cell heat-1" /><span className="heat-cell heat-2" /><span className="heat-cell heat-3" /><span className="heat-cell heat-4" />多</div>
      <p className="ana-say" aria-live="polite">
        {cell && day
          ? <>{heat.m + 1}月{day}日（{weekday(day)}）<span className="ink-text">{cell.amount ? yen(cell.amount) : '支出なし'}</span>{cell.count ? `（${cell.count}件）` : ''}</>
          : 'この月の支出はありません'}
      </p>
      <p className="ana-note">この月の支出 {yen(heat.total)}（日付を押すと、その日の金額が出ます）</p>
    </section>
  );
}


/** 支出を労働時間に換算（D28 の 4）。「この期間の支出は、バイト何時間分か」。時給はバイト先の平均 */
function WorkHoursCard({ period, wage, label }: { period: SpendPeriod; wage: number | null; label: string }) {
  if (wage === null) {
    return (
      <section className="card ana-card">
        <h2 className="tape-label bleed">支出をバイトの時間にすると</h2>
        <p className="empty">シフトのタブでバイト先（時給）を登録すると、支出がバイト何時間分か分かります</p>
      </section>
    );
  }
  const topAmount = period.top[0]?.amount || 1;
  return (
    <section className="card ana-card">
      <h2 className="tape-label bleed">支出をバイトの時間にすると（{label}）</h2>
      {period.total === 0 ? <p className="empty">この期間の支出はありません</p> : (
        <>
          <p className="wh-total">バイト約 <span className="wh-hours">{fmtHours(period.hours)}</span> 時間分</p>
          <p className="ana-note wh-calc">支出 {yen(period.total)} ÷ 平均時給 {yen(wage)}（8時間働くとして約 {fmtHours(period.hours / 8)} 日分）</p>
          <div className="wh-list">
            {period.top.map(t => (
              <div key={t.cat} className="wh-row">
                <div className="wh-row-head">
                  <span>{t.cat}</span>
                  <span className="wh-row-amt">{yen(t.amount)} ≒ <b>{fmtHours(t.hours)}時間</b></span>
                </div>
                <div className="wh-track">
                  <div className="wh-bar" style={{ width: `${Math.max(2, (t.amount / topAmount) * 100)}%` } as CSSProperties} />
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

/** 分析の画面。ここに、グラフの部品を1つずつ足す（D28 の 1〜4） */
function Analysis({ y, m, monthMode }: { y: number; m: number; monthMode: boolean }) {
  const { st } = useAppState();
  const ledger = ledgerEntries(currentRows()); // 家計簿の記録（D47 の手順3。データが変わると、上の useAppState で描き直す）
  const now = getNow();
  const totals = monthlyTotals(ledger, now.getFullYear(), now.getMonth(), 12);
  const wage = averageWage(st.jobs);
  return (
    <>
      <MonthlyTrend totals={totals} />
      <WeekdayCard />
      <CategoryTrendCard />
      <MonthCycleCard />
      <EventDaysCard />
      {monthMode && <SpendHeatmap key={`${y}-${m}`} heat={dailyExpenseHeat(ledger, y, m)} />}
      <WorkHoursCard period={spendInWork(ledger, y, monthMode ? m : null, wage)} wage={wage} label={monthMode ? `${y}年${m + 1}月` : `${y}年`} />
      <IncomeCard />
    </>
  );
}

/** 分析の画面を描く。「分析」を開くときと、家計簿で見ている月が変わったとき、ledger.ts の renderCharts から呼ばれる。
 *  記録が変わったときは、useAppState の知らせで部品が自分で描き直す（D27）。
 *  y・m は家計簿で見ている月（m は 0 から）。monthMode は「月」の表示か（「年」のときは月のカレンダーを出さない） */
export function renderAnalysis(y: number, m: number, monthMode: boolean): void {
  mountReact(ui.elementById('analysis-root'), <Analysis y={y} m={m} monthMode={monthMode} />);
}
