// 分析（D28・D32・D51）。家計簿の「分析」と、ホームの「くわしく」で使う。
// 見た目は見本 docs/design/ios-mock.html の家計簿の「分析」: 月ごとの支出の棒（予算の点線・途中の月は斜線・予算より多い月は黄）、
// その月のカテゴリ別の横棒、「ほかの見方」の一覧。ほかの見方（曜日・予定のある日・月の中の時期・バイトの時間・収支の推移・カテゴリの推移・
// 支出カレンダー・今年の収入）は、押した先のページ（家計簿では SubPage）で開く。
// グラフは HTML と CSS で描く（Chart.js は使わない）。棒は押す・矢印キーで選べ、選んだ棒の金額を上に大きく出す（棒の読み上げの名前にも金額を入れる）。
// 描き方の決まりはスキル dataviz（細い棒・データの端だけ丸く・参照の線は点線 1.5px・色は名前と並べる）
import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useAppState } from '../react/use-app-state.ts';
import { currentRows, rowsOf, currentSettings } from '../sync.ts';
import { ledgerEntries, inMonth, type LedgerEntry } from '../ledger.ts';
import { catLook, yen, signed } from './ledger-ink.ts';
import { getNow, getToday, DAYS, addM } from '../dates.ts';
import { monthlyTotals, incomeSummary, dailyExpenseHeat, averageWage, fmtHours, spendInWork, categoryTrend, OTHER_CAT, dayOfMonthAverages, averageOnDays, eventDaySet, compareEventDays, weekdayAverages, weekdayRangeStart, topWeekday, type WeekdayRange } from '../analysis.ts';
import { jobPayDay, activeJobs, allJobs, allShifts } from '../shifts.ts';
import { activeCards } from '../cards.ts';
import { yearConfirmedIncome, yearEstimatedIncome } from './shift.tsx';
import { Panel, RowLine, ColorCircle, Chip, Money, GlassButton, Icon, cssVars, type IconName } from '../react/parts.tsx';

/** ほかの見方（押した先のページ）の種類 */
export type AnalysisMore = 'weekday' | 'events' | 'cycle' | 'work' | 'trend' | 'cats' | 'heat' | 'income';
/** ほかの見方の題（押した先のページの題にも使う） */
export const MORE_TITLES: Record<AnalysisMore, string> = {
  weekday: '曜日ごとの支出', events: '予定・シフトのある日とない日', cycle: '月の中の時期', work: '支出をバイトの時間にすると',
  trend: '月ごとの収支', cats: 'カテゴリ別の推移', heat: '支出カレンダー', income: '今年の収入',
};
/** 押した先のページの大きな題（長いものは、1行に収まるように縮める） */
export const MORE_PAGE_TITLES: Record<AnalysisMore, string> = { ...MORE_TITLES, events: '予定のある日とない日', work: 'バイトの時間にすると' };

const pad2 = (n: number): string => String(n).padStart(2, '0');
const ymKey = (y: number, m: number): string => `${y}-${pad2(m + 1)}`;
const expenseOf = (ledger: readonly LedgerEntry[], y: number, m: number): number =>
  inMonth(ledger, y, m).filter(l => l.kind === 'expense').reduce((a, l) => a + l.amount, 0);
const NOTE_LEDGER = '家計簿の記録だけで、毎月のお金は含みません';

// ---------- 棒グラフ（見本の .mb-plot。縦の棒を押す・矢印キーで選ぶ） ----------
export interface Bar {
  key: string; label: string; value: number;
  /** 読み上げの名前（金額を入れる。棒を見なくても値がわかるように） */
  aria: string;
  /** 見た目: part（途中の月。斜線）・over（予算より多い。黄）・hi（いちばん多い。黄）・pay（給料日。緑）・close（締め日。黄） */
  cls?: string;
  /** 積み上げ（下から順） */
  segs?: { color: string; value: number }[];
  /** 2本並べる（収入・支出） */
  pair?: [number, number];
}
function Bars({ bars, sel, onSel, max, refLine, bw = 22, showLabel }: {
  bars: Bar[]; sel: number; onSel: (i: number) => void; max: number; refLine?: { label: string; value: number } | null; bw?: number; showLabel?: (i: number) => boolean;
}) {
  const top = Math.max(1, max);
  const pct = (v: number): string => `${Math.min(100, Math.max(0, v / top * 100)).toFixed(1)}%`;
  const key = (e: KeyboardEvent<HTMLDivElement>): void => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const n = Math.min(bars.length - 1, Math.max(0, sel + d));
    onSel(n);
    (e.currentTarget.children[n] as HTMLElement | undefined)?.focus();
  };
  return <>
    <div className="mb-plot" style={cssVars({ '--bw': bw + 'px' })}>
      {refLine && refLine.value > 0 && <div className="mb-ref" style={{ bottom: pct(refLine.value) }}><span>{refLine.label} <b>{yen(refLine.value)}</b></span></div>}
      <div className="mb-cols" style={cssVars({ '--n': bars.length })} onKeyDown={key}>
        {bars.map((b, i) => (
          <button key={b.key} type="button" className={'mb' + (b.cls ? ' ' + b.cls : '')} aria-pressed={i === sel} aria-label={b.aria} tabIndex={i === sel ? 0 : -1} onClick={() => onSel(i)}>
            {b.pair ? <span className="mb-pair"><i className="a" style={{ height: pct(b.pair[0]) }} /><i className="b" style={{ height: pct(b.pair[1]) }} /></span>
              : b.segs ? <span className="mb-stk" style={{ height: pct(b.value) }}>{b.segs.filter(s => s.value > 0).map((s, j) => <i key={j} style={cssVars({ '--c': s.color, flexGrow: s.value })} />)}</span>
                : <i style={{ height: pct(b.value) }} />}
          </button>
        ))}
      </div>
      <span className="mb-base" />
    </div>
    <div className="mb-x" style={cssVars({ '--n': bars.length })} aria-hidden="true">
      {bars.map((b, i) => <span key={b.key} className={i === sel ? 'on' : ''}>{!showLabel || showLabel(i) || i === sel ? b.label : ''}</span>)}
    </div>
  </>;
}

/** 選んだ棒の大きな数字と説明 */
function Readout({ value, sub, text }: { value?: number; sub: ReactNode; text?: ReactNode }) {
  return (
    <div className="mb-sel">
      <p className="st-big">{text ?? <Money value={value || 0} />}</p>
      <p className="st-sub">{sub}</p>
    </div>
  );
}

/** 凡例（色の四角と名前） */
function Legend({ items }: { items: { label: string; color?: string; cls?: string }[] }) {
  return <p className="legend ldg-legend">{items.map(it => <span key={it.label}><i className={it.cls ?? 's'} style={it.color ? cssVars({ '--c': it.color }) : undefined} />{it.label}</span>)}</p>;
}

/** 期間の選択肢（丸い札） */
function RangeChips<T extends string | number>({ items, value, onPick }: { items: { id: T; label: string }[]; value: T; onPick: (id: T) => void }) {
  return (
    <div className="chips ldg-range" role="radiogroup" aria-label="期間">
      {items.map(r => <Chip key={String(r.id)} checked={r.id === value} onClick={() => onPick(r.id)}>{r.label}</Chip>)}
    </div>
  );
}

/** カテゴリの横棒の1行（色の丸・名前・割合・金額・棒） */
function CatRow({ cat, kind = 'expense', amount, max, share, extra }: { cat: string; kind?: 'expense' | 'income'; amount: number; max: number; share?: number; extra?: ReactNode }) {
  const look = catLook(cat, kind);
  return (
    <div className="cb">
      <ColorCircle name={look.icon} color={look.color} />
      <span className="cb-n">{cat || '（カテゴリなし）'}{share != null && <small>{share}%</small>}</span>
      <span className="cb-v num">{extra ?? yen(amount)}</span>
      <span className="cb-t"><i style={cssVars({ '--c': look.color, width: `${(max > 0 ? amount / max * 100 : 0).toFixed(1)}%` })} /></span>
    </div>
  );
}

// ---------- 月ごとの支出（6か月の棒。予算の点線） ----------
function MonthBars({ ledger, sel, pick }: { ledger: LedgerEntry[]; sel: { y: number; m: number }; pick: (y: number, m: number) => void }) {
  const now = getNow(), today = getToday();
  const cy = now.getFullYear(), cm = now.getMonth(), cur = cy * 12 + cm, s = sel.y * 12 + sel.m;
  // ふだんは今月までの6か月。選んだ月がその外なら、選んだ月を右の端にする
  const end = s >= cur - 5 && s <= cur ? cur : s;
  const data = Array.from({ length: 6 }, (_, i) => addM(Math.floor(end / 12), end % 12, i - 5)).map(({ y, m }) => ({ y, m, v: expenseOf(ledger, y, m) }));
  const budget = currentSettings().budget || 0;
  const max = Math.max(...data.map(d => d.v), budget) * 1.1;
  const i = Math.max(0, data.findIndex(d => d.y === sel.y && d.m === sel.m));
  const d = data[i];
  const isNow = d.y === cy && d.m === cm, future = d.y * 12 + d.m > cur;
  const prev = expenseOf(ledger, addM(d.y, d.m, -1).y, addM(d.y, d.m, -1).m);
  const diff = d.v - budget;
  let say: ReactNode;
  if (future) say = 'まだ始まっていない月です';
  else if (isNow) say = budget > 0 ? (diff > 0 ? <>{Number(today.slice(8))}日までの途中。予算を <b>{yen(diff)}</b> こえています</> : `${Number(today.slice(8))}日までの途中。予算まで あと ${yen(-diff)}`) : `${Number(today.slice(8))}日までの途中`;
  else if (budget > 0) say = diff > 0 ? <>予算より <b>{yen(diff)}</b> 多かった</> : `予算より ${yen(-diff)} 少なかった`;
  else say = d.v === prev ? '先月と同じ' : d.v > prev ? `先月より ${yen(d.v - prev)} 多い` : `先月より ${yen(prev - d.v)} 少ない`;
  const label = (y: number, m: number): string => (y !== cy ? `${y}年` : '') + `${m + 1}月`;
  const move = (n: number): void => { const t = addM(sel.y, sel.m, n); pick(t.y, t.m); };
  const bars: Bar[] = data.map(x => {
    const part = x.y === cy && x.m === cm, over = budget > 0 && x.v > budget;
    return { key: ymKey(x.y, x.m), label: `${x.m + 1}月`, value: x.v, cls: [part && 'part', over && 'over'].filter(Boolean).join(' '), aria: `${label(x.y, x.m)} ${yen(x.v)}${over ? '、予算より多い' : ''}${part ? '、途中' : ''}` };
  });
  const showPart = data.some(x => x.y === cy && x.m === cm), showOver = budget > 0;
  return (
    <section className="s-panel" id="ana-months">
      <div className="mh">
        <h2 className="s-ph"><Icon name="ledger" />月ごとの支出</h2>
        <GlassButton icon="back" label="前の月" onClick={() => move(-1)} />
        <GlassButton icon="chev" label="次の月" onClick={() => move(1)} />
      </div>
      <Readout value={d.v} sub={<>{label(d.y, d.m)}・{say}</>} />
      <Bars bars={bars} sel={i} onSel={k => pick(data[k].y, data[k].m)} max={max} refLine={budget > 0 ? { label: '予算', value: budget } : null} />
      {(showOver || showPart) && <Legend items={[...(showOver ? [{ label: '予算より多い月', color: 'var(--low)' }] : []), ...(showPart ? [{ label: '途中の月', cls: 's part' }] : [])]} />}
    </section>
  );
}

// ---------- その月のカテゴリ別 ----------
function CategoryPanel({ ledger, y, m }: { ledger: LedgerEntry[]; y: number; m: number }) {
  const map = new Map<string, number>();
  for (const l of inMonth(ledger, y, m)) if (l.kind === 'expense') map.set(l.category, (map.get(l.category) || 0) + l.amount);
  const cats = [...map.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const total = cats.reduce((a, [, v]) => a + v, 0), top = cats.length ? cats[0][1] : 1;
  return (
    <Panel icon="dots" title={`${m + 1}月のカテゴリ別`} id="ana-cats">
      {cats.length ? cats.map(([c, v]) => <CatRow key={c} cat={c} amount={v} max={top} share={Math.round(v / total * 100)} />)
        : <p className="ag-empty">この月の支出はありません</p>}
    </Panel>
  );
}

// ---------- ほかの見方の一覧 ----------
function MorePanel({ ledger, y, m, onMore }: { ledger: LedgerEntry[]; y: number; m: number; onMore: (k: AnalysisMore) => void }) {
  const wage = averageWage(allJobs());
  const work = spendInWork(ledger, y, m, wage);
  const today = getToday();
  const start = weekdayRangeStart(ledger, '6m', today);
  const cmp = start ? compareEventDays(ledger, eventDaySet(rowsOf('plans'), allShifts()), start, today) : null;
  const ratio = cmp && cmp.without.avg > 0 && cmp.withEvent.days > 0 ? Math.round(cmp.withEvent.avg / cmp.without.avg * 10) / 10 : null;
  const items: [AnalysisMore, string][] = [
    ['weekday', '1日あたりの平均'],
    ['events', ratio !== null ? `ある日は、ない日の約 ${ratio} 倍` : 'ある日は、ない日の何倍使うか'],
    ['cycle', '日にち別の平均'],
    ['work', wage === null ? 'バイト先の時給を入れると出ます' : `${m + 1}月はバイト約 ${fmtHours(work.hours)} 時間ぶん`],
    ['trend', '直近12か月の収入と支出'],
    ['cats', '月ごとの、カテゴリ別の支出'],
    ['heat', `${m + 1}月の、日ごとの支出の多さ`],
    ['income', '確定申告用の、今年の収入'],
  ];
  return (
    <Panel icon="flow" title="ほかの見方" id="ana-more">
      {items.map(([k, sub]) => (
        <RowLine key={k} onClick={() => onMore(k)} label={`${MORE_TITLES[k]}。${sub}`}>
          <span className="grow"><span>{MORE_TITLES[k]}</span><small>{sub}</small></span>
          <Icon name="chev" className="i chev" />
        </RowLine>
      ))}
    </Panel>
  );
}

/**
 * 分析の画面。y・m は見ている月（m は 0 から）。onMonth を渡すと、棒を選んだ月を知らせる（家計簿の記録の月とそろえる）。
 * onMore を渡すと「ほかの見方」を一覧にし、押したら onMore（押した先のページを開く）。渡さなければ、ほかの見方を下に並べて見せる（ホームのくわしくなど）。
 * monthMode が false のときは、月のカレンダー（支出カレンダー）を出さない
 */
export function Analysis({ y, m, monthMode = true, onMonth, onMore }: { y: number; m: number; monthMode?: boolean; onMonth?: (y: number, m: number) => void; onMore?: (k: AnalysisMore) => void }) {
  useAppState();
  const ledger = ledgerEntries(currentRows()); // 家計簿の記録（D47 の手順3。データが変わると、上の useAppState で描き直す）
  const [sel, setSel] = useState({ y, m });
  useEffect(() => { setSel({ y, m }); }, [y, m]);
  const pick = (ny: number, nm: number): void => { setSel({ y: ny, m: nm }); onMonth?.(ny, nm); };
  return <>
    <MonthBars ledger={ledger} sel={sel} pick={pick} />
    <CategoryPanel ledger={ledger} y={sel.y} m={sel.m} />
    {onMore ? <MorePanel ledger={ledger} y={sel.y} m={sel.m} onMore={onMore} />
      : (Object.keys(MORE_TITLES) as AnalysisMore[]).filter(k => monthMode || k !== 'heat').map(k => <AnalysisMoreBody key={k} k={k} y={sel.y} m={sel.m} heading />)}
  </>;
}

// ====================== ほかの見方（押した先のページの中身） ======================
/** ほかの見方の中身。heading を付けると、上に題を出す（ページの題がないところに並べるとき） */
export function AnalysisMoreBody({ k, y, m, heading = false }: { k: AnalysisMore; y: number; m: number; heading?: boolean }) {
  useAppState();
  const ledger = ledgerEntries(currentRows());
  const body = k === 'weekday' ? <WeekdayView ledger={ledger} />
    : k === 'events' ? <EventsView ledger={ledger} />
      : k === 'cycle' ? <CycleView ledger={ledger} />
        : k === 'work' ? <WorkView ledger={ledger} y={y} m={m} />
          : k === 'trend' ? <TrendView ledger={ledger} />
            : k === 'cats' ? <CatsTrendView ledger={ledger} />
              : k === 'heat' ? <HeatView ledger={ledger} y={y} m={m} />
                : <IncomeView />;
  return <div className={'ldg-more ldg-more-' + k}>{heading && <h2 className="ldg-more-h">{MORE_TITLES[k]}</h2>}{body}</div>;
}

const RANGES_SHORT: { id: WeekdayRange; label: string }[] = [{ id: '3m', label: '直近3か月' }, { id: '6m', label: '直近6か月' }, { id: 'all', label: '全期間' }];
const RANGES_LONG: { id: WeekdayRange; label: string }[] = [{ id: '6m', label: '直近6か月' }, { id: '12m', label: '直近12か月' }, { id: 'all', label: '全期間' }];

/** 曜日ごとの支出（D32 の 1）。いちばん多い曜日を黄で強める */
function WeekdayView({ ledger }: { ledger: LedgerEntry[] }) {
  const [range, setRange] = useState<WeekdayRange>('3m');
  const today = getToday();
  const start = weekdayRangeStart(ledger, range, today);
  const list = start ? weekdayAverages(ledger, start, today) : null;
  const top = list ? topWeekday(list) : null;
  const [picked, setPicked] = useState<number | null>(null);
  const i = picked ?? (top ? list!.findIndex(w => w.dow === top.dow) : 0);
  return (
    <Panel icon="cal" title="1日あたりの平均支出">
      <RangeChips items={RANGES_SHORT} value={range} onPick={setRange} />
      {!list || !top ? <p className="ag-empty">この期間の支出の記録はありません</p> : <>
        <Readout value={list[i].avg} sub={`${list[i].label}曜日・${list[i].days}日の平均`} />
        <Bars bars={list.map(w => ({ key: String(w.dow), label: w.label, value: w.avg, cls: w.dow === top.dow ? 'hi' : '', aria: `${w.label}曜日 平均 ${yen(w.avg)}` }))}
          sel={i} onSel={setPicked} max={Math.max(...list.map(w => w.avg)) * 1.1} bw={24} />
        <Legend items={[{ label: 'いちばん多い曜日', color: 'var(--low)' }]} />
        <p className="p-foot"><b className="strong">{top.label}曜日</b>が最も多く、1日あたり平均 {yen(top.avg)}（{top.days}日分）。支出のなかった日も 0 円として平均します。{NOTE_LEDGER}</p>
      </>}
    </Panel>
  );
}

/** 予定・シフトのある日とない日（D32 の 4） */
function EventsView({ ledger }: { ledger: LedgerEntry[] }) {
  const [range, setRange] = useState<WeekdayRange>('6m');
  const today = getToday();
  const start = weekdayRangeStart(ledger, range, today);
  const cmp = start ? compareEventDays(ledger, eventDaySet(rowsOf('plans'), allShifts()), start, today) : null;
  const empty = !cmp || (cmp.withEvent.total === 0 && cmp.without.total === 0);
  let summary = '';
  if (cmp && !empty) {
    const { withEvent: w, without: o } = cmp;
    if (!w.days) summary = 'この期間に、予定やシフトのある日はありません';
    else if (!o.days) summary = 'この期間は、毎日に予定かシフトがあります';
    else if (o.avg === 0) summary = '予定・シフトのない日は、支出がありませんでした';
    else {
      const r = Math.round(w.avg / o.avg * 10) / 10;
      summary = r >= 1.1 ? `予定・シフトのある日は、ない日の約 ${r} 倍使っています` : r <= 0.9 ? `予定・シフトのある日は、ない日より少なめ（約 ${r} 倍）です` : '予定・シフトのある日とない日で、ほとんど変わりません';
    }
  }
  const max = cmp ? Math.max(cmp.withEvent.avg, cmp.without.avg) : 1;
  const row = (icon: IconName, color: string, label: string, days: number, avg: number) => (
    <div className="cb">
      <ColorCircle name={icon} color={color} />
      <span className="cb-n">{label}<small>{days}日</small></span>
      <span className="cb-v num">{yen(avg)}</span>
      <span className="cb-t"><i style={cssVars({ '--c': color, width: `${(max > 0 ? avg / max * 100 : 0).toFixed(1)}%` })} /></span>
    </div>
  );
  return (
    <Panel icon="calplus" title="1日あたりの平均支出">
      <RangeChips items={RANGES_LONG} value={range} onPick={setRange} />
      {empty || !cmp ? <p className="ag-empty">この期間の支出の記録はありません</p> : <>
        {summary && <p className="s-say ldg-say">{summary}</p>}
        {row('calplus', 'var(--c-plan)', '予定・シフトのある日', cmp.withEvent.days, cmp.withEvent.avg)}
        {row('dots', '#8E8E93', 'ない日', cmp.without.days, cmp.without.avg)}
        {cmp.withEvent.days > 0 && cmp.withEvent.days < 10 && <p className="p-foot">予定・シフトのある日が {cmp.withEvent.days} 日だけなので、参考程度に見てください</p>}
        <p className="p-foot">予定は、はじめの日から終わりの日までの全日と、シフトの日を数えます。支出のなかった日も 0 円として平均します。{NOTE_LEDGER}</p>
      </>}
    </Panel>
  );
}

/** 月の中の時期（D32 の 3）。1〜31日の1日あたりの平均。給料日は緑、カードの締め日は黄 */
function CycleView({ ledger }: { ledger: LedgerEntry[] }) {
  const [range, setRange] = useState<WeekdayRange>('6m');
  const today = getToday();
  const start = weekdayRangeStart(ledger, range, today);
  const list = start ? dayOfMonthAverages(ledger, start, today) : null;
  const jobs = activeJobs();
  const payDays = [...new Set((jobs.length ? jobs.map(jobPayDay) : [currentSettings().shift_pay_day || 10]).filter(d => d >= 1 && d <= 31))].sort((a, b) => a - b);
  const closeDays = [...new Set(activeCards().map(c => c.close_day).filter(d => d >= 1 && d <= 31))].sort((a, b) => a - b);
  const empty = !list || list.every(c => c.total === 0);
  const top = list && !empty ? list.reduce((a, c) => (c.avg > a.avg ? c : a)) : null;
  const [picked, setPicked] = useState<number | null>(null);
  const i = picked ?? (top ? top.day - 1 : 0);
  const all = list ? averageOnDays(list, list.map(c => c.day)) : null;
  const payAvg = list ? averageOnDays(list, payDays) : null;
  return (
    <Panel icon="cal" title="日にち別の平均支出">
      <RangeChips items={RANGES_LONG} value={range} onPick={setRange} />
      {empty || !list ? <p className="ag-empty">この期間の支出の記録はありません</p> : <>
        <Readout value={list[i].avg} sub={`${list[i].day}日・1日あたりの平均${payDays.includes(list[i].day) ? '（給料日）' : closeDays.includes(list[i].day) ? '（カードの締め日）' : ''}`} />
        <Bars bars={list.map(c => ({ key: String(c.day), label: String(c.day), value: c.avg, cls: payDays.includes(c.day) ? 'mb-pay' : closeDays.includes(c.day) ? 'mb-close' : '', aria: `${c.day}日 平均 ${yen(c.avg)}` }))}
          sel={i} onSel={setPicked} max={Math.max(...list.map(c => c.avg)) * 1.1} bw={6} showLabel={k => [0, 4, 9, 14, 19, 24, 29].includes(k)} />
        <Legend items={[{ label: `給料日（${payDays.join('・')}日）`, color: 'var(--c-in)' }, ...(closeDays.length ? [{ label: `カードの締め日（${closeDays.join('・')}日）`, color: 'var(--c-card)' }] : [])]} />
        {top && <p className="p-foot"><b className="strong">{top.day}日</b>が最も多く、1日あたり平均 {yen(top.avg)}{payAvg !== null && all !== null ? `。給料日は平均 ${yen(payAvg)}（全体は ${yen(all)}）` : ''}</p>}
        <p className="p-foot">支出のなかった日も 0 円として平均します。29〜31日は、その日がある月だけ数えます。{NOTE_LEDGER}</p>
      </>}
    </Panel>
  );
}

/** 支出をバイトの時間にすると（D28 の 4）。時給はバイト先の平均 */
function WorkView({ ledger, y, m }: { ledger: LedgerEntry[]; y: number; m: number }) {
  const wage = averageWage(allJobs());
  if (wage === null) return <Panel icon="shift" title={`${y}年${m + 1}月`}><p className="ag-empty">シフトのタブでバイト先（時給）を登録すると、支出がバイト何時間分か分かります</p></Panel>;
  const p = spendInWork(ledger, y, m, wage, 5);
  const top = p.top[0]?.amount || 1;
  return (
    <Panel icon="shift" title={`${y}年${m + 1}月`}>
      {p.total === 0 ? <p className="ag-empty">この月の支出はありません</p> : <>
        <div className="mb-sel">
          <p className="st-big">約 {fmtHours(p.hours)}<small className="ldg-unit">時間</small></p>
          <p className="st-sub">支出 {yen(p.total)} ÷ 平均時給 {yen(wage)}（8時間働くとして約 {fmtHours(p.hours / 8)} 日分）</p>
        </div>
        <div className="ldg-gap" />
        {p.top.map(t => <CatRow key={t.cat} cat={t.cat} amount={t.amount} max={top} extra={<>{yen(t.amount)}<small className="ldg-hours">≒ {fmtHours(t.hours)}時間</small></>} />)}
      </>}
    </Panel>
  );
}

/** 月ごとの収支（D28 の 1）。直近12か月の収入（緑）と支出（白）の棒 */
function TrendView({ ledger }: { ledger: LedgerEntry[] }) {
  const now = getNow();
  const totals = monthlyTotals(ledger, now.getFullYear(), now.getMonth(), 12);
  const [picked, setPicked] = useState<number | null>(null);
  const i = picked ?? totals.length - 1;
  const t = totals[i];
  const empty = totals.every(x => x.income === 0 && x.expense === 0);
  return (
    <Panel icon="flow" title="直近12か月">
      {empty ? <p className="ag-empty">この期間の記録はまだありません</p> : <>
        <Readout text={<span className="num">{signed(t.net)}</span>} sub={<>{t.y}年{t.label}の収支・収入 <b className="plus">+{yen(t.income)}</b>・支出 {yen(t.expense)}</>} />
        <Bars bars={totals.map(x => ({ key: ymKey(x.y, x.m), label: String(x.m + 1), value: Math.max(x.income, x.expense), pair: [x.income, x.expense], aria: `${x.y}年${x.label} 収入 ${yen(x.income)}、支出 ${yen(x.expense)}、収支 ${signed(x.net)}` }))}
          sel={i} onSel={setPicked} max={Math.max(...totals.map(x => Math.max(x.income, x.expense))) * 1.1} bw={9} />
        <Legend items={[{ label: '収入', color: 'var(--c-in)' }, { label: '支出', color: 'var(--label)' }]} />
        <p className="p-foot">{NOTE_LEDGER}</p>
      </>}
    </Panel>
  );
}

const TREND_RANGES: { id: number; label: string }[] = [{ id: 6, label: '直近6か月' }, { id: 12, label: '直近12か月' }];
/** カテゴリ別の推移（D32 の 2）。月ごとに、多いカテゴリ5つ＋その他で積み上げる */
function CatsTrendView({ ledger }: { ledger: LedgerEntry[] }) {
  const [months, setMonths] = useState(6);
  const now = getNow();
  const trend = categoryTrend(ledger, now.getFullYear(), now.getMonth(), months);
  const [picked, setPicked] = useState<number | null>(null);
  const i = Math.min(picked ?? trend.labels.length - 1, trend.labels.length - 1);
  const empty = trend.series.length === 0;
  const color = (cat: string): string => cat === OTHER_CAT ? '#8E8E93' : catLook(cat).color;
  const monthSeries = trend.series.map(s => ({ cat: s.cat, v: s.amounts[i] })).filter(s => s.v > 0).sort((a, b) => b.v - a.v);
  const topV = monthSeries.length ? monthSeries[0].v : 1;
  return (
    <Panel icon="dots" title="月ごとの、カテゴリ別の支出">
      <RangeChips items={TREND_RANGES} value={months} onPick={n => { setMonths(n); setPicked(null); }} />
      {empty ? <p className="ag-empty">この期間の支出の記録はありません</p> : <>
        <Readout value={trend.monthTotals[i]} sub={`${trend.labels[i]}の支出`} />
        <Bars bars={trend.labels.map((label, k) => ({ key: label + k, label: label.replace(/^\d+年/, ''), value: trend.monthTotals[k], segs: trend.series.map(s => ({ color: color(s.cat), value: s.amounts[k] })),
          aria: `${label} ${yen(trend.monthTotals[k])}（${trend.series.filter(s => s.amounts[k] > 0).map(s => `${s.cat} ${yen(s.amounts[k])}`).join('、')}）` }))}
          sel={i} onSel={setPicked} max={Math.max(...trend.monthTotals) * 1.1} bw={months > 6 ? 14 : 22} />
        <Legend items={trend.series.map(s => ({ label: s.cat, color: color(s.cat) }))} />
        <div className="ldg-gap" />
        {monthSeries.map(s => <CatRow key={s.cat} cat={s.cat} amount={s.v} max={topV} share={Math.round(s.v / (trend.monthTotals[i] || 1) * 100)} />)}
        <p className="p-foot">多いカテゴリ5つを分け、残りは「{OTHER_CAT}」にまとめています。{NOTE_LEDGER}</p>
      </>}
    </Panel>
  );
}

/** 支出カレンダー（D28 の 2）。日ごとの支出の多さを、白の濃さで見せる。日付を押すと、その日の金額が出る */
function HeatView({ ledger, y, m }: { ledger: LedgerEntry[]; y: number; m: number }) {
  const heat = dailyExpenseHeat(ledger, y, m);
  const [picked, setPicked] = useState<number | null>(null);
  useEffect(() => { setPicked(null); }, [y, m]);
  const day = picked ?? heat.maxDay;
  const cell = day ? heat.cells[day - 1] : null;
  const weekday = (d: number): string => DAYS[(heat.offset + d - 1) % 7];
  return (
    <Panel icon="cal" title={`${y}年${m + 1}月`}>
      <Readout value={cell?.amount || 0} sub={cell && day ? `${m + 1}月${day}日（${weekday(day)}）${cell.count ? `・${cell.count}件` : '・支出なし'}` : 'この月の支出はありません'} />
      <div className="cal-wd" aria-hidden="true">{DAYS.map((w, k) => <span key={w} className={k === 0 ? 'su' : k === 6 ? 'sa' : ''}>{w}</span>)}</div>
      <div className="ldg-heat" role="group" aria-label="日ごとの支出">
        {Array.from({ length: heat.offset }, (_, k) => <span key={'b' + k} />)}
        {heat.cells.map(c => (
          <button key={c.day} type="button" className={`hc l${c.level}`} aria-pressed={c.day === day} aria-label={`${c.day}日 ${c.amount ? yen(c.amount) : '支出なし'}`} onClick={() => setPicked(c.day)}>{c.day}</button>
        ))}
      </div>
      <p className="legend ldg-legend ldg-heat-key" aria-hidden="true">少<i className="hc l1" /><i className="hc l2" /><i className="hc l3" /><i className="hc l4" />多</p>
      <p className="p-foot">この月の支出 {yen(heat.total)}。日付を押すと、その日の金額が出ます</p>
    </Panel>
  );
}

/** 今年の収入（D38）。確定申告に使う数字だけ */
function IncomeView() {
  const s = incomeSummary(yearConfirmedIncome(), yearEstimatedIncome());
  const row = (label: string, value: number, strong = false) => (
    <div className={'rowline ldg-lead' + (strong ? ' strong' : '')}><span className="grow"><span>{label}</span></span><span className="num">{yen(value)}</span></div>
  );
  return (
    <Panel icon="coin" title={`${getNow().getFullYear()}年`}>
      <Readout value={s.total} sub="今年の合計（シフト通りなら）" />
      {row('今までに受け取った額', s.received)}
      {row('これから受け取る予定（シフト通り）', s.upcoming)}
      {row('今年の合計', s.total, true)}
      <p className="p-foot">振り込まれた年で数えます。交通費は含みません。バイト以外の給与は、設定に入れた額を足しています。</p>
    </Panel>
  );
}
