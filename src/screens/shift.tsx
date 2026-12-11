// シフト・バイト先・給与実績の画面（D20 の 5・D50）。jobs・shifts・salary_actuals の行を直接読み書きする（D47 の手順4）。
// バイト先・シフトは行の ID で扱う（名前や並びの番号では探さない）
// 見た目は案 A「文房具ノート」（D45・#226）。押せるものだけをシールにし、金額・日付・名前は紙に手書きする
import { useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { saveRows, currentRows, currentSettings } from '../sync.ts';
import { viaOf } from '../proposals.ts';
import { gY, gM, getNow, addM, ds2d, toDS, DAYS, monthDay, monthDate, calcH, hhmm } from '../dates.ts';
import { endsAfterStart, followMonth } from '../clock.ts';
import { PLAN_COLORS, COLOR_NAMES, jobColorObj, jobColorById } from '../palette.ts';
import { toast } from '../ui.ts';
import {
  allJobs, activeJobs, jobById, jobName, allShifts, monthShifts, jobPayDay, getActualSalary, calcShiftInc, totalShiftIncNoTransport,
  totalShiftIncNoTransportForJob, insertShifts, shiftContent, addJobChange, updateJobChange, deleteJobChange, salaryChanges, type JobInput,
} from '../shifts.ts';
import { incomeSummary } from '../analysis.ts';
import type { JobRow } from '../rows.ts';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import { Modal, useCommit, type ModalOpen } from '../react/parts.tsx';

const newId = (): string => crypto.randomUUID();

/** シフトの一覧で見ている月 */
const listStore = createStore({ y: getNow().getFullYear(), m: getNow().getMonth() });
export function onShiftDayChanged(prev: Date, now: Date): void {
  listStore.set(s => followMonth(s, prev, now));
}

const Prev = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>;
const Next = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>;

// ---------- シフトを足す ----------
const shiftStore = createStore<ModalOpen<{ ds?: string }>>({ open: false, seq: 0, params: {} });
/** シフトを足す画面を開く。ds を渡すと、その日を選んだ状態で開く */
export function openShiftModal(ds?: string): void { shiftStore.set(s => ({ open: true, seq: s.seq + 1, params: { ds } })); }
const closeShiftModal = (): void => shiftStore.set(s => (s.open ? { ...s, open: false } : s));

export function ShiftModal() {
  const s = useStore(shiftStore);
  return <Modal id="shift-mbg" open={s.open} seq={s.seq}><ShiftForm key={s.seq} ds={s.params.ds} /></Modal>;
}

function ShiftForm({ ds }: { ds?: string }) {
  useAppState();
  const jobs = activeJobs();
  const [jobId, setJobId] = useState(jobs[0]?.id || '');
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('17:00');
  const [restText, setRestText] = useState('0');
  const [days, setDays] = useState<Set<string>>(() => new Set(ds ? [ds] : []));
  const [cal, setCal] = useState(() => { if (ds) { const d = ds2d(ds); return { y: d.getFullYear(), m: d.getMonth() }; } return listStore.get(); });
  const rest = parseInt(restText) || 0;
  // 退勤が出勤より後かを確かめ、違えば知らせを出す。日をまたぐシフトは登録しない（給料を計算できないため）
  const timeOk = !start || !end || endsAfterStart(start, end);
  const job = jobById(jobId);
  const r = job && start && end ? calcShiftInc({ job_id: jobId, start_time: start, end_time: end, rest_minutes: rest }) : null;

  const save = (): void => {
    const restMin = Math.max(0, rest);
    if (!start || !end || !job || job.deleted_at || days.size === 0) return;
    if (!timeOk) return;
    if (!saveRows(insertShifts(job, [...days].sort(), { start, end, rest: restMin }, newId))) return;
    closeShiftModal();
  };

  const first = new Date(cal.y, cal.m, 1).getDay(), dim = new Date(cal.y, cal.m + 1, 0).getDate(), prev = new Date(cal.y, cal.m, 0).getDate();
  const total = Math.ceil((first + dim) / 7) * 7;
  const cells: ReactNode[] = [];
  for (let i = 0; i < total; i++) {
    let day, y2 = cal.y, m2 = cal.m, other = false;
    if (i < first) { day = prev - first + i + 1; m2 = cal.m - 1; if (m2 < 0) { m2 = 11; y2--; } other = true; }
    else if (i >= first + dim) { day = i - first - dim + 1; m2 = cal.m + 1; if (m2 > 11) { m2 = 0; y2++; } other = true; }
    else day = i - first + 1;
    const d = toDS(y2, m2, day), on = days.has(d);
    cells.push(<button key={d} type="button" className={'chk-day' + (other ? ' off' : '') + (on ? ' sel' : '')} aria-label={`${m2 + 1}月${day}日`} data-shift-action="day" data-date={d} data-other={String(other)} aria-pressed={on}
      onClick={() => { if (other) return; setDays(p => { const n = new Set(p); if (n.has(d)) n.delete(d); else n.add(d); return n; }); }}>{day}</button>);
  }
  const calShift = (dir: number): void => setCal(c => { let m = c.m + dir, y = c.y; if (m < 0) { m = 11; y--; } else if (m > 11) { m = 0; y++; } return { y, m }; });

  return <>
    <h3>シフトを追加</h3>
    <div className="fg"><label htmlFor="m-job">バイト先</label>
      <select id="m-job" value={jobId} onChange={e => setJobId(e.currentTarget.value)}>
        {!jobs.length ? <option value="">先にバイト先を登録</option> : jobs.map(j => <option key={j.id} value={j.id}>{j.name}</option>)}
      </select></div>
    <div className="fgr">
      <div className="fg"><label htmlFor="m-start">出勤</label><input type="time" id="m-start" value={start} onChange={e => setStart(e.currentTarget.value)} /></div>
      <div className="fg"><label htmlFor="m-end">退勤</label><input type="time" id="m-end" value={end} aria-describedby="m-time-err" aria-invalid={!timeOk} onChange={e => setEnd(e.currentTarget.value)} /></div>
    </div>
    <div className="form-err" id="m-time-err" role="alert" hidden={timeOk}>退勤は、出勤より後の時刻にしてください（日をまたぐシフトは登録できません）</div>
    <div className="fg"><label htmlFor="m-rest">休憩時間（分）</label>
      <div className="pay-chips" id="m-rest-chips">
        {[0, 45, 60, 90].map(v => <button key={v} type="button" className={'pay-chip' + (rest === v ? ' sel' : '')} data-shift-action="rest" data-minutes={v} aria-pressed={rest === v} onClick={() => setRestText(String(v))}>{v === 0 ? 'なし' : v + '分'}</button>)}
      </div>
      <input type="number" inputMode="numeric" id="m-rest" min="0" step="5" placeholder="例: 60" value={restText} onChange={e => setRestText(e.currentTarget.value)} /></div>
    <aside className="fusen flat no-tape shift-preview" aria-label="1日あたりの見込み">
      <p className="fusen-title">1日あたりの見込み</p>
      <p className="shift-preview-sum">給料 <span className="shift-preview-v" id="m-prev">{'¥' + (r ? r.wage + r.nightWage : 0).toLocaleString()}</span> ＋ 交通費 <span className="shift-preview-v" id="m-transport">{'¥' + (r ? r.transport : 0).toLocaleString()}</span> ＝ <span className="shift-preview-v is-total" id="m-prev-total">{'¥' + (r ? r.total : 0).toLocaleString()}</span></p>
      <p className="shift-preview-sub">深夜 <span id="m-night">{r ? r.nightH.toFixed(1) + 'h' : '0h'}</span>　休憩 <span id="m-rest-lbl">{(r ? r.restMin : rest) + '分'}</span></p>
    </aside>
    <div className="fg shift-days"><label>日付を選ぶ（いくつでも）</label>
      <div className="shift-cal-head"><span id="m-month-lbl" className="shift-cal-month">{cal.y + '年' + (cal.m + 1) + '月'}</span>
        <div className="shift-cal-arrows">
          <button className="btn sm" data-shift-action="cal-prev" aria-label="前の月" onClick={() => calShift(-1)}><Prev /></button>
          <button className="btn sm" data-shift-action="cal-next" aria-label="次の月" onClick={() => calShift(1)}><Next /></button>
        </div></div>
      <div className="shift-cal-dow" id="shift-cal-dow" aria-hidden="true">{DAYS.map(d => <div key={d} className="shift-cal-dow-cell">{d}</div>)}</div>
      <div className="shift-cal-grid" id="shift-cal-grid">{cells}</div>
      <p className="shift-cal-total">選んだ日 <span className="shift-cal-total-v" id="sel-days-count">{days.size + '日'}</span>　合計 <span className="shift-cal-total-v is-total" id="m-total-all">{'¥' + (r ? r.total * days.size : 0).toLocaleString()}</span></p></div>
    <div className="shift-actions"><button className="btn" data-shift-action="close-shift" onClick={closeShiftModal}>キャンセル</button><button className="btn primary" data-shift-action="save-shift" onClick={save}>選んだ日に追加</button></div>
  </>;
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

// ---------- シフトのタブ ----------
export function ShiftSection() {
  useAppState();
  const y = gY(), m = gM(), ms = monthShifts(y, m);
  const totalInc = ms.reduce((a, s) => a + calcShiftInc(s).total, 0), transport = ms.reduce((a, s) => a + calcShiftInc(s).transport, 0);
  return <>
    <div className="page-title">シフト</div>
    <section className="card shift-secondary" aria-labelledby="shift-h-income">
      <h2 className="tape-label bleed shift-h" id="shift-h-income">今年の収入（確定申告用）</h2>
      <Income />
    </section>
    <section className="card shift-secondary" aria-labelledby="shift-h-salary">
      <h2 className="tape-label bleed shift-h" id="shift-h-salary">バイト給料の実績</h2>
      <p className="shift-lead">振り込まれた金額を書くと、見込みの代わりにその額で数えます。</p>
      <SalaryTable />
    </section>
    <section className="card shift-secondary" aria-labelledby="shift-h-month">
      {/* 今年の合計・受け取った額は、上の「今年の収入（確定申告用）」に1か所だけ出す（D38）。ここは今月と月別 */}
      <h2 className="tape-label bleed shift-h" id="shift-h-month">今月と月別の収入</h2>
      <div className="year-grid">
        <div className="year-item"><div className="year-item-l">今月の収入</div><div className="year-item-v is-income" id="year-this-month">{'¥' + (totalInc - transport).toLocaleString()}</div></div>
        <div className="year-item"><div className="year-item-l">今月の交通費</div><div className="year-item-v" id="year-transport">{'¥' + transport.toLocaleString()}</div></div>
      </div>
      <div className="st">月別の収入</div>
      <p className="month-bar-legend"><span className="month-bar-key is-actual" aria-hidden="true"></span>振り込まれた額（✓）<span className="month-bar-key" aria-hidden="true"></span>シフトからの見込み</p>
      <MonthBars />
    </section>
    <ShiftList />
    <button className="btn primary full shift-add" data-shift-action="open-add" onClick={() => openShiftModal()}><span className="shift-plus" aria-hidden="true">＋</span>シフトを追加</button>
    <section className="card shift-secondary" aria-labelledby="shift-h-jobs">
      <h2 className="tape-label bleed shift-h" id="shift-h-jobs">バイト先</h2>
      <JobList />
      <JobAdd />
    </section>
  </>;
}

// 今年の収入（D38）。確定申告に使う数字だけ。壁（扶養の限度額）との比べ・「超えています」は出さない
// 紙に書いた明細のように、ラベルと金額を点線（リーダー）でつなぐ。合計だけ青インクで大きく書く（D45）
function Income() {
  const s = incomeSummary(yearConfirmedIncome(), yearEstimatedIncome());
  const row = (label: string, value: number, total = false) => <div className={'income-row' + (total ? ' is-total' : '')}><span className="income-l">{label}</span><span className="income-dots" aria-hidden="true"></span><span className="income-v">{'¥' + value.toLocaleString()}</span></div>;
  return (
    <div id="income-content">
      {row('今までに受け取った額', s.received)}
      {row('これから受け取る予定（シフト通り）', s.upcoming)}
      {row('今年の合計（シフト通りなら）', s.total, true)}
      <p className="income-note">振り込まれた年で数えます。交通費は含みません。バイト以外の給与は、設定に入れた額を足しています。</p>
    </div>
  );
}

/** 実績額の欄。書き終えたとき（change）に保存する */
function SalaryInput({ job, y, payM, shiftY, shiftM, value }: { job: JobRow; y: number; payM: number; shiftY: number; shiftM: number; value: number | null }) {
  const ref = useCommit<HTMLInputElement>(el => {
    const current = jobById(job.id);
    if (!current) return; // 表が古かった（別の端末などで消えた）
    const changes = salaryChanges(current, y, payM, shiftY, shiftM, parseInt(el.value) || 0, newId);
    if (changes.length) saveRows(changes);
  });
  return <input ref={ref} className="salary-input" type="number" inputMode="numeric" placeholder="実績額" aria-label={`${payM}月払いの実績額（${job.name}）`}
    defaultValue={value || ''} data-shift-action="salary" data-job={job.id} data-pay-year={y} data-pay-month={payM} data-shift-year={shiftY} data-shift-month={shiftM} />;
}

function SalaryTable() {
  const y = gY(), jobs = allJobs();
  if (!jobs.length) return <div id="salary-table"><div className="empty">バイト先を登録すると、ここに月ごとの給料が出ます</div></div>;
  return (
    <div id="salary-table">
      {jobs.map(job => {
        const pay = jobPayDay(job), c = jobColorObj(job, jobs);
        // 勤務のある月（見込みの金額があるか、実績を入れた月）は出し、勤務のない過ぎた月はたたむ（#71）
        const rows: ReactNode[] = [], idleRows: ReactNode[] = [];
        // 振込月ベースで1月〜12月を表示。振込y年payM月 → 勤務月は前月(y年payM-1月、1月払いなら前年12月)
        for (let payM = 1; payM <= 12; payM++) {
          const shiftMo = addM(y, payM - 1, -1);
          const shiftY = shiftMo.y, shiftM = shiftMo.m;
          const payDate = monthDate(y, payM - 1, pay);
          const actual = getActualSalary(job.id, shiftY, shiftM);
          const estimated = totalShiftIncNoTransportForJob(job.id, shiftY, shiftM);
          if (estimated === 0 && !actual && payDate > new Date()) continue;
          const dispActual = actual ? actual.actual_amount : null;
          const via = actual ? viaOf(currentRows(), 'salary_actuals', actual.id) : ''; // Claude・Muse の提案で確定したなど（D46）
          // 1行: 何月払いか（手書き）・勤務の月と見込み・実績を書く下線の欄
          const row = (
            <div key={payM} className="salary-row">
              <div className="salary-when"><span className="salary-month">{`${payM}月払い`}</span><span className="salary-paydate">{`${payM}/${pay} 振込`}</span></div>
              <div className="salary-est">{`${shiftY !== y ? shiftY + '年' : ''}${shiftM + 1}月分の勤務`}<br />見込み <span className="salary-est-v">{'¥' + estimated.toLocaleString()}</span></div>
              <div className="salary-field">
                <SalaryInput key={String(dispActual)} job={job} y={y} payM={payM} shiftY={shiftY} shiftM={shiftM} value={dispActual} />
                {dispActual ? <span className="salary-done">✓ 入力済</span> : null}{via && <span className="salary-via">{via}</span>}
              </div>
            </div>
          );
          if (estimated === 0 && !actual) idleRows.push(row); else rows.push(row);
        }
        return (
          <div key={job.id} className="salary-job">
            <div className="salary-job-name"><span className="dot" style={{ background: c.dot }} aria-hidden="true"></span>{job.name}</div>
            {rows.length ? rows : <div className="empty">今年はまだ勤務がありません</div>}
            {!!idleRows.length && (
              <details className="salary-idle">
                <summary className="btn sm sumi">{`勤務のない月も見る（${idleRows.length}か月）`}<svg className="salary-idle-chev" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 3l5 5-5 5" /></svg></summary>
                {idleRows}
              </details>
            )}
          </div>
        );
      })}
    </div>
  );
}

// 月別の収入。方眼の上に青インクで線を引く。振り込まれた額（実績）は塗り、シフトからの見込みはうすく（D45）
function MonthBars() {
  const y = gY(), jobs = allJobs();
  const vals = Array.from({ length: 12 }, (_, m) => {
    if (!jobs.length) return totalShiftIncNoTransport(y, m);
    return jobs.reduce((sum, job) => { const a = getActualSalary(job.id, y, m); return sum + (a ? a.actual_amount : totalShiftIncNoTransportForJob(job.id, y, m)); }, 0);
  });
  const hasActual = Array.from({ length: 12 }, (_, m) => jobs.some(job => getActualSalary(job.id, y, m)));
  const maxV = Math.max(...vals, 1);
  return (
    <div id="month-bars">
      {vals.map((v, m) => {
        const pct = Math.round(v / maxV * 100), actual = hasActual[m];
        return (
          <div key={m} className={'month-bar-row' + (m === gM() ? ' is-current' : '')}>
            <span className="month-bar-label">{`${m + 1}月`}</span>
            <div className="month-bar-bg"><div className={'month-bar' + (actual ? ' is-actual' : '')} style={{ width: `${pct}%` }}></div></div>
            <span className="month-bar-val">{v > 0 ? <>{'¥' + v.toLocaleString()}{actual && <><span className="month-bar-check" aria-hidden="true">✓</span><span className="sr-only">（振り込まれた額）</span></>}</> : '-'}</span>
          </div>
        );
      })}
    </div>
  );
}

// シフトを消す。消したあと数秒「元に戻す」を出す（押し間違えたときのため。D45 の追記）
function delShift(id: string): void {
  const removed = allShifts().find(s => s.id === id);
  if (!removed) return; // 一覧が古かった（別の端末などで消えた）
  if (!saveRows([{ table: 'shifts', action: 'delete', id }])) return;
  const d = ds2d(removed.date), row = shiftContent(removed);
  // 元に戻すときは、同じ id の行として入れ直す
  toast(`${d.getMonth() + 1}/${d.getDate()} の${jobName(removed.job_id)}のシフトを消しました`, { actionLabel: '元に戻す', onAction: () => { if (allShifts().some(s => s.id === id)) return; saveRows([{ table: 'shifts', action: 'insert', id, row }]); } });
}

/** 月ごとのシフトの一覧（出勤の日数・時間・見込みの数字つき） */
function ShiftList() {
  const { y, m } = useStore(listStore);
  const ms = monthShifts(y, m).sort((a, b) => a.date.localeCompare(b.date));
  const isCurrentMonth = y === gY() && m === gM();
  const payM = addM(y, m, 1);
  const totalInc = ms.reduce((a, s) => a + calcShiftInc(s).total, 0);
  const jobsInMonth = [...new Set(ms.map(s => s.job_id))];
  const payLabel = jobsInMonth.length
    ? jobsInMonth.map(id => { const job = jobById(id); return `${job?.name ?? ''} ${payM.m + 1}月${monthDay(payM.y, payM.m, jobPayDay(job))}日`; }).join('　')
    : `${payM.m + 1}月${monthDay(payM.y, payM.m, currentSettings().shift_pay_day || 10)}日`;
  const move = (dir: number): void => listStore.set(c => addM(c.y, c.m, dir));
  const jobs = allJobs(), rows = currentRows();
  return <>
    <div className="metrics shift-metrics">
      <div className="met"><div className="met-l" id="shift-met-month-label">{`${m + 1}月出勤`}</div><div className="met-v" id="s-days">{ms.length + '日'}</div></div>
      <div className="met"><div className="met-l">総勤務時間</div><div className="met-v" id="s-hours">{ms.reduce((a, s) => a + calcH(hhmm(s.start_time), hhmm(s.end_time), s.rest_minutes), 0).toFixed(1) + 'h'}</div></div>
      <div className="met"><div className="met-l">予想収入</div><div className="met-v is-income" id="s-income">{'¥' + totalInc.toLocaleString()}</div></div>
    </div>
    <section className="card shift-list-card" aria-label="月ごとのシフト">
      <div className="month-nav">
        <button className="btn sm" data-shift-action="list-prev" aria-label="前の月" onClick={() => move(-1)}><Prev /></button>
        <div className="shift-month-head">
          {/* 今の月は青インクで書く（色はトークン。夜のノートでも読める。D45） */}
          <div className={'month-nav-label' + (isCurrentMonth ? ' is-current' : '')} id="shift-list-month-label">{`${y}年${m + 1}月のシフト`}</div>
          <div className="month-nav-sub" id="shift-list-month-sub">{`${ms.length}件　¥${totalInc.toLocaleString()}　振込 ${payLabel}`}</div>
        </div>
        <button className="btn sm" data-shift-action="list-next" aria-label="次の月" onClick={() => move(1)}><Next /></button>
      </div>
      <div id="shift-list">
        {!ms.length ? <div className="empty">この月のシフトはまだありません。「シフトを追加」から書きこめます</div> : ms.map(s => {
          // 1行: 日付（手書き）・バイト先（色の点と手書きの名前）と時間・金額（青インク）・消すボタン（目立たないゴミ箱。消したあと「元に戻す」が出る。D45 の追記）
          const c = jobColorById(s.job_id, jobs), d = ds2d(s.date), r = calcShiftInc(s), name = jobName(s.job_id);
          const notes = [r.restMin > 0 ? `休憩${r.restMin}分` : '', r.nightH > 0 ? `深夜${r.nightH.toFixed(1)}h` : '', r.transport > 0 ? `交通費¥${r.transport.toLocaleString()}` : '', viaOf(rows, 'shifts', s.id)].filter(Boolean);
          return (
            <div key={s.id} className="ri shift-row">
              <span className="shift-row-date">{`${d.getMonth() + 1}/${d.getDate()}`}<small>{`(${DAYS[d.getDay()]})`}</small></span>
              <div className="shift-row-body">
                <div className="shift-row-main"><span className="dot" style={{ background: c.dot }} aria-hidden="true"></span><span className="shift-row-job">{name}</span><span className="shift-row-time">{`${hhmm(s.start_time)}〜${hhmm(s.end_time)}`}</span></div>
                {!!notes.length && <div className="shift-row-note">{notes.map((t, i) => <span key={i}>{t}</span>)}</div>}
              </div>
              <span className="shift-row-amt">{'¥' + r.total.toLocaleString()}</span>
              <button type="button" className="row-del" data-shift-action="delete-shift" data-id={s.id} aria-label={`${d.getMonth() + 1}月${d.getDate()}日の${name}のシフトを削除`} onClick={() => delShift(s.id)}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5" /></svg></button>
            </div>
          );
        })}
      </div>
    </section>
  </>;
}

// ---------- バイト先 ----------
/** 同じ名前の、使っているバイト先があるか（DB は、使っているバイト先の名前の重なりを受け付けない） */
const nameTaken = (name: string, exceptId: string | null): boolean => activeJobs().some(j => j.name === name && j.id !== exceptId);

// 色の選択肢は、色を塗った小さなシール（押すと沈む）。見た目は css/screens/shift.css の .job-swatches
function JobSwatches({ id, sel, action, onPick }: { id: string; sel: string | null; action: string; onPick: (key: string) => void }) {
  return (
    <div className="color-swatches job-swatches" id={id} role="group" aria-label="カレンダーの色">
      {PLAN_COLORS.map(c => <button key={c.key} type="button" className={'color-swatch' + (sel === c.key ? ' sel' : '')} data-shift-action={action} data-color={c.key} aria-label={COLOR_NAMES[c.key]} aria-pressed={sel === c.key} onClick={() => onPick(c.key)}>
        <span className="color-swatch-chip" style={{ background: c.dot } as CSSProperties} aria-hidden="true"></span></button>)}
    </div>
  );
}

/** バイト先を削除済みにする（シフトと給与の実績が参照しているので、行は消さない） */
function delJob(id: string): void { const job = jobById(id); if (job && !job.deleted_at) saveRows([deleteJobChange(job, new Date().toISOString())]); }

function JobList() {
  const jobs = allJobs();
  if (!jobs.some(j => !j.deleted_at)) return <div id="job-list"><div className="empty">バイト先はまだありません。「バイト先を追加」から書きこめます</div></div>;
  return (
    <div id="job-list">
      {jobs.filter(j => !j.deleted_at).map(j => {
        const c = jobColorObj(j, jobs), close = parseInt(String(j.close_day)) || 31;
        return (
          <div key={j.id} className="ri job-row">
            <div className="job-row-body">
              <div className="job-row-name"><span className="dot" style={{ background: c.dot }} aria-hidden="true"></span>{j.name}</div>
              <div className="job-row-note"><span>{`時給 ¥${(j.wage ?? 0).toLocaleString()}`}</span><span>{`深夜 ${hhmm(j.night_start) || '22:00'}〜 +${j.night_rate || 25}%`}</span><span>{`交通費 ¥${((j.transport || 0) * 2).toLocaleString()}/回`}</span><span>{`締め日 ${close >= 28 ? '月末' : close + '日'}`}</span><span>{`給料日 翌月${jobPayDay(j)}日`}</span></div>
            </div>
            <div className="job-row-actions">
              <button className="btn sm edit" data-shift-action="edit-job" data-id={j.id} aria-label={`${j.name}を編集`} onClick={() => openJobEdit(j.id)}>編集</button>
              <button className="btn sm del" data-shift-action="delete-job" data-id={j.id} aria-label={`${j.name}を削除`} onClick={() => delJob(j.id)}>削除</button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** バイト先の入力欄（追加と編集で同じ）。値は文字のまま持つ */
type JobFields = { name: string; wage: string; nightStart: string; nightRate: string; transport: string; closeDay: string; payDay: string };
function jobInput(f: JobFields, color: string): JobInput {
  return {
    name: f.name.trim(), wage: parseInt(f.wage) || 0, nightStart: f.nightStart || '22:00', nightRate: parseInt(f.nightRate) || 25, transport: parseInt(f.transport) || 0,
    closeDay: parseInt(f.closeDay) || currentSettings().shift_close_day || 31, payDay: parseInt(f.payDay) || currentSettings().shift_pay_day || 10, color,
  };
}
function JobFieldsView({ p, f, set, nameRef }: { p: string; f: JobFields; set: (k: keyof JobFields, v: string) => void; nameRef?: RefObject<HTMLInputElement | null> }) {
  const field = (k: keyof JobFields, id: string, label: string, attrs: Record<string, string> = {}) =>
    <div className="fg"><label htmlFor={`${p}-${id}`}>{label}</label><input ref={k === 'name' ? nameRef : undefined} id={`${p}-${id}`} {...attrs} value={f[k]} onChange={e => set(k, e.currentTarget.value)} /></div>;
  return <>
    <div className="fgr">{field('name', 'name', '名前', { placeholder: 'カフェなど' })}{field('wage', 'wage', '通常時給 (¥)', { type: 'number', inputMode: 'numeric', placeholder: '1100' })}</div>
    <div className="fgr3">{field('nightStart', 'night-start', '深夜開始', { type: 'time' })}{field('nightRate', 'night-rate', '深夜割増(%)', { type: 'number', inputMode: 'numeric' })}{field('transport', 'transport', '交通費(片道¥)', { type: 'number', inputMode: 'numeric', placeholder: '230' })}</div>
    <div className="fgr">{field('closeDay', 'close-day', '締め日', { type: 'number', inputMode: 'numeric', min: '1', max: '31', placeholder: '31（末日）' })}{field('payDay', 'pay-day', '給料日（翌月）', { type: 'number', inputMode: 'numeric', min: '1', max: '31', placeholder: '10' })}</div>
  </>;
}

const EMPTY_JOB: JobFields = { name: '', wage: '', nightStart: '22:00', nightRate: '25', transport: '', closeDay: '', payDay: '' };
/** バイト先を追加（めったに使わないので、押したら欄を開く。#71） */
function JobAdd() {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<JobFields>(EMPTY_JOB);
  const [color, setColor] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const shownColor = color || PLAN_COLORS[allJobs().length % PLAN_COLORS.length].key;
  // 開く・閉じる（開いたら名前の欄へ、閉じたら「バイト先を追加」のボタンへフォーカスを移す）
  const toggle = (next: boolean): void => {
    setOpen(next);
    setTimeout(() => { if (next) nameRef.current?.focus(); else toggleRef.current?.focus(); }, 0);
  };
  const add = (): void => {
    const input = jobInput(f, shownColor);
    if (!input.name || !input.wage) return;
    if (nameTaken(input.name, null)) { toast(`「${input.name}」はもうあります`); return; }
    if (!saveRows([addJobChange(input, newId)])) return;
    setF(EMPTY_JOB); setColor(null);
    toggle(false);
    toast(`「${input.name}」を追加しました`);
  };
  return <>
    <button ref={toggleRef} type="button" className="ui-btn job-add-toggle" id="job-add-toggle" aria-expanded={open} aria-controls="job-add-form" data-shift-action="toggle-job-add" hidden={open} onClick={() => toggle(!open)}><span className="shift-plus" aria-hidden="true">＋</span>バイト先を追加</button>
    <div id="job-add-form" className="job-add-form" hidden={!open}>
      <div className="st">バイト先を追加</div>
      <JobFieldsView p="job" f={f} set={(k, v) => setF(c => ({ ...c, [k]: v }))} nameRef={nameRef} />
      <div className="fg"><label>カレンダーの色</label><JobSwatches id="job-color-swatches" sel={shownColor} action="add-color" onPick={setColor} /></div>
      <div className="shift-actions"><button type="button" className="btn" data-shift-action="close-job-add" onClick={() => toggle(false)}>やめる</button><button className="btn primary" data-shift-action="add-job" onClick={add}>追加</button></div>
    </div>
  </>;
}

// ---------- バイト先を編集 ----------
const jobEditStore = createStore<ModalOpen<{ id: string | null }>>({ open: false, seq: 0, params: { id: null } });
function openJobEdit(id: string): void {
  const j = jobById(id);
  if (!j || j.deleted_at) return;
  jobEditStore.set(s => ({ open: true, seq: s.seq + 1, params: { id } }));
}
const closeJobEdit = (): void => jobEditStore.set(s => (s.open ? { ...s, open: false } : s));

export function JobEditModal() {
  const s = useStore(jobEditStore);
  return <Modal id="job-edit-mbg" open={s.open} seq={s.seq}>{s.params.id && <JobEditForm key={s.seq} id={s.params.id} />}</Modal>;
}

function JobEditForm({ id }: { id: string }) {
  const [j] = useState(() => jobById(id));
  const [f, setF] = useState<JobFields>(() => j ? {
    name: j.name, wage: String(j.wage ?? ''), nightStart: hhmm(j.night_start) || '22:00', nightRate: String(j.night_rate || 25), transport: String(j.transport || ''),
    closeDay: String(j.close_day || currentSettings().shift_close_day || 31), payDay: String(j.pay_day || currentSettings().shift_pay_day || 10),
  } : EMPTY_JOB);
  const [color, setColor] = useState(() => (j ? jobColorObj(j, allJobs()).key : 'blue'));
  // シフトと給与の実績はバイト先の ID で参照しているので、名前を変えても直さなくてよい
  const save = (): void => {
    const job = jobById(id);
    const input = jobInput(f, color);
    if (!input.name || !input.wage || !job) return;
    if (nameTaken(input.name, job.id)) { toast(`「${input.name}」はもうあります`); return; }
    if (!saveRows([updateJobChange(job, input)])) return;
    closeJobEdit();
  };
  return <>
    <h3>バイト先を編集</h3>
    <JobFieldsView p="je" f={f} set={(k, v) => setF(c => ({ ...c, [k]: v }))} />
    <div className="fg"><label>カレンダーの色</label><JobSwatches id="je-color-swatches" sel={color} action="edit-color" onPick={setColor} /></div>
    <div className="shift-actions"><button className="btn" data-shift-action="close-job-edit" onClick={closeJobEdit}>キャンセル</button><button className="btn primary" data-shift-action="save-job-edit" onClick={save}>保存</button></div>
  </>;
}
