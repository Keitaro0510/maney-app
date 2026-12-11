// 予定の入力画面と、予定を消す前の確かめ（D20 の 6・D40・D44・D50）。予定は plans の行を直接読み書きする（D47 の手順2）
import { useEffect, useRef, useState } from 'react';
import { rowsOf, saveRows } from '../sync.ts';
import { getToday, ds2d, toDS, DAYS } from '../dates.ts';
import { budgetsForDays, planFields, insertPlan, updatePlan, deletePlanChange, nextPlanPosition, hhmm } from '../plans.ts';
import { PLAN_COLORS, COLOR_NAMES } from '../palette.ts';
import { toast } from '../ui.ts';
import { sortByPosition, type PlanRow } from '../rows.ts';
import { taskRows } from './tasks.tsx';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import { CloseIcon, Modal, Sheet, type ModalOpen } from '../react/parts.tsx';
import type { CSSProperties } from 'react';

const findPlan = (id: string | null): PlanRow | undefined => (id ? rowsOf('plans').find(p => p.id === id) : undefined);

// ---------- 入力画面 ----------
// multi=新しい予定（日付を複数選ぶ）、single・range=編集のとき（1日・前からある連続の予定）
type PlanDateMode = 'multi' | 'single' | 'range';
type PlanParams = { ds?: string; id: string | null };
const planStore = createStore<ModalOpen<PlanParams>>({ open: false, seq: 0, params: { id: null } });

/** 新しい予定を足す画面を開く。ds を渡すと、その日を選んだ状態で開く */
export function openPlanModal(ds?: string): void {
  planStore.set(s => ({ open: true, seq: s.seq + 1, params: { ds, id: null } }));
}
/** 予定を直す画面を開く（もうなければ開かない） */
export function openPlanEdit(id: string): void {
  if (!findPlan(id)) return;
  planStore.set(s => ({ open: true, seq: s.seq + 1, params: { id } }));
}
const closePlanModal = (): void => planStore.set(s => (s.open ? { ...s, open: false } : s));

export function PlanModal() {
  const s = useStore(planStore);
  return <Modal id="plan-mbg" open={s.open} seq={s.seq}><PlanForm key={s.seq} p={s.params} /></Modal>;
}

function PlanForm({ p }: { p: PlanParams }) {
  useAppState();
  const edit = p.id ? findPlan(p.id) : undefined;
  const start = p.ds || getToday();
  const mode: PlanDateMode = !edit ? 'multi' : edit.end_date !== edit.start_date ? 'range' : 'single';
  const [title, setTitle] = useState(edit?.title || '');
  const [date, setDate] = useState(edit?.start_date || start);
  const [dateStart, setDateStart] = useState(edit?.start_date || start);
  const [dateEnd, setDateEnd] = useState(edit?.end_date || start);
  const [budget, setBudget] = useState(edit ? String(edit.budget || '') : '');
  const [memo, setMemo] = useState(edit?.memo || '');
  const [color, setColor] = useState(edit?.color || 'pink');
  const [cardId, setCardId] = useState<string | null>(edit ? edit.card_id : null); // null=現金、ほかはカードの行の id
  // 新規予定はデフォルト終日
  const [allDay, setAllDay] = useState(edit ? !edit.start_time : true);
  const [timeStart, setTimeStart] = useState(edit ? hhmm(edit.start_time) : '');
  const [timeEnd, setTimeEnd] = useState(edit ? hhmm(edit.end_time) : '');
  // 日付を複数選ぶカレンダー（新しい予定。シフトと同じ作り。日の詳細から開いたときは、その日を選んだ状態で）
  const [days, setDays] = useState<Set<string>>(() => new Set([start]));
  const base = ds2d(start);
  const [cal, setCal] = useState({ y: base.getFullYear(), m: base.getMonth() });
  const timeStartRef = useRef<HTMLInputElement>(null);
  const [focusTime, setFocusTime] = useState(0);
  useEffect(() => { if (focusTime) timeStartRef.current?.focus(); }, [focusTime]);

  const save = (): void => {
    const name = title.trim();
    if (!name) return;
    const amount = parseInt(budget) || 0, note = memo.trim();
    if (mode === 'multi') {
      // 新しい予定: 選んだ日ごとに、1日の予定を作る（予算は最初の日だけ。D40）
      if (!days.size) return;
      const ts = allDay ? '' : timeStart;
      let te = allDay ? '' : timeEnd;
      if (!ts || (te && te < ts)) te = ''; // 開始がない・終了が開始より前なら、終了は捨てる（1日の予定なので）
      const position = nextPlanPosition(rowsOf('plans'));
      const changes = budgetsForDays(days, amount).map((e, i) => insertPlan(crypto.randomUUID(),
        planFields({ title: name, start: e.date, end: e.date, timeStart: ts, timeEnd: te, budget: e.budget, memo: note, color, cardId }), position + i));
      if (!saveRows(changes)) return;
      closePlanModal();
      return;
    }
    let s: string, e: string;
    if (mode === 'range') {
      s = dateStart; e = dateEnd;
      if (!s || !e || ds2d(e) < ds2d(s)) return;
    } else {
      s = date;
      if (!s) return;
      e = s;
    }
    const ts = allDay ? '' : timeStart;
    let te = allDay ? '' : timeEnd;
    if (!ts) te = '';
    // 'HH:MM'は辞書順=時刻順なので単純比較でOK。単日で終了が開始より前なら終了を捨てる
    if (ts && te && s === e && te < ts) te = '';
    const fields = planFields({ title: name, start: s, end: e, timeStart: ts, timeEnd: te, budget: amount, memo: note, color, cardId });
    const editing = findPlan(p.id);
    if (p.id && !editing) { closePlanModal(); return; } // 開いているあいだに、別の端末などで消えた
    const change = editing ? updatePlan(editing, fields) : insertPlan(crypto.randomUUID(), fields, nextPlanPosition(rowsOf('plans')));
    if (!saveRows([change])) return;
    closePlanModal();
  };

  // 日付を複数選ぶカレンダーのマス
  const first = new Date(cal.y, cal.m, 1).getDay(), dim = new Date(cal.y, cal.m + 1, 0).getDate(), prev = new Date(cal.y, cal.m, 0).getDate();
  const total = Math.ceil((first + dim) / 7) * 7;
  const cells = [];
  for (let i = 0; i < total; i++) {
    let day, y2 = cal.y, m2 = cal.m, other = false;
    if (i < first) { day = prev - first + i + 1; m2 = cal.m - 1; if (m2 < 0) { m2 = 11; y2--; } other = true; }
    else if (i >= first + dim) { day = i - first - dim + 1; m2 = cal.m + 1; if (m2 > 11) { m2 = 0; y2++; } other = true; }
    else day = i - first + 1;
    const ds = toDS(y2, m2, day), on = days.has(ds);
    cells.push(
      <button key={ds} type="button" className={'plan-day' + (other ? ' off' : '') + (on ? ' sel' : '')} aria-label={`${m2 + 1}月${day}日`} aria-pressed={on}
        data-plan-action="day" data-date={ds} data-other={String(other)}
        onClick={() => { if (other) return; setDays(prevDays => { const next = new Set(prevDays); if (next.has(ds)) next.delete(ds); else next.add(ds); return next; }); }}>{day}</button>);
  }
  const calShift = (dir: number): void => setCal(c => { let m = c.m + dir, y = c.y; if (m < 0) { m = 11; y--; } else if (m > 11) { m = 0; y++; } return { y, m }; });
  const amount = parseInt(budget) || 0;
  const firstDay = [...days].sort()[0];
  const rangeDays = dateStart && dateEnd ? Math.round((ds2d(dateEnd).getTime() - ds2d(dateStart).getTime()) / 864e5) + 1 : 0;
  // 削除済みのカードは、今その予定が使っているときだけ出す
  const cards = sortByPosition(rowsOf('cards')).filter(c => !c.deleted_at || c.id === cardId);
  const card = cards.find(c => c.id === cardId);
  const setTimeMode = (on: boolean): void => { setAllDay(on); if (!on) setFocusTime(n => n + 1); };

  return <>
    <h3 id="plan-modal-title">{edit ? '予定を編集' : '予定を追加'}</h3>
    <div className="fg"><label htmlFor="plan-title">タイトル</label><input id="plan-title" placeholder="旅行、ライブなど" value={title} onChange={e => setTitle(e.currentTarget.value)} /></div>
    {/* 日にち（D40）。新しい予定は、シフトと同じく日付を複数選ぶ（選んだ日ごとに1日の予定ができる）。編集のときだけ、1日の予定は日付、前からある連続の予定は開始日・終了日を出す */}
    <div id="date-multi-wrap" className="fg" style={{ display: mode === 'multi' ? 'block' : 'none' }}><label id="plan-cal-label">日付（いくつでも選べます）</label>
      <div className="plan-cal-nav"><span id="plan-cal-lbl" className="plan-cal-lbl">{cal.y + '年' + (cal.m + 1) + '月'}</span>
        <div className="plan-cal-arrows">
          <button type="button" className="btn sm" data-plan-action="cal-prev" aria-label="前の月" onClick={() => calShift(-1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg></button>
          <button type="button" className="btn sm" data-plan-action="cal-next" aria-label="次の月" onClick={() => calShift(1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg></button>
        </div></div>
      <div id="plan-cal-dow" className="plan-cal-grid plan-cal-dow" aria-hidden="true">{DAYS.map(d => <div key={d}>{d}</div>)}</div>
      <div id="plan-cal-grid" className="plan-cal-grid" role="group" aria-labelledby="plan-cal-label">{cells}</div>
      <div className="plan-sel">選んだ日<span id="plan-sel-count" className="plan-sel-count">{days.size + '日'}</span></div>
      <div className="hint" id="plan-multi-hint" hidden={!(days.size > 1)}>{days.size > 1 ? `選んだ日ごとに、1日の予定ができます${amount > 0 ? `（予算は最初の日 ${firstDay.slice(5).replace('-', '/')} だけに入ります）` : ''}` : ''}</div>
    </div>
    <div id="date-single-wrap" className="fg" style={{ display: mode === 'single' ? 'block' : 'none' }}><label htmlFor="plan-date">日付</label><input type="date" id="plan-date" value={date} onChange={e => setDate(e.currentTarget.value)} /></div>
    <div id="date-range-wrap" style={{ display: mode === 'range' ? 'block' : 'none' }}>
      <div className="fgr">
        <div className="fg"><label htmlFor="plan-date-start">開始日</label><input type="date" id="plan-date-start" value={dateStart} onChange={e => setDateStart(e.currentTarget.value)} /></div>
        <div className="fg"><label htmlFor="plan-date-end">終了日</label><input type="date" id="plan-date-end" value={dateEnd} onChange={e => setDateEnd(e.currentTarget.value)} /></div>
      </div>
      <div id="range-preview" className="range-preview">{mode === 'range' && dateStart && dateEnd ? (rangeDays >= 1 ? `${rangeDays}日間の予定として登録されます` : '終了日は開始日より後にしてください') : ''}</div>
    </div>
    <div className={'plan-time' + (allDay ? ' is-all-day' : '')} id="plan-time-wrap">
      <div className="plan-time-header"><span className="plan-time-title" id="plan-time-title">時間</span>
        <div className="plan-time-toggle" role="group" aria-labelledby="plan-time-title">
          <button type="button" id="plan-mode-allday" className={'chip' + (allDay ? ' active' : '')} data-plan-action="all-day" aria-pressed={allDay} onClick={() => setTimeMode(true)}>終日</button>
          <button type="button" id="plan-mode-timed" className={'chip' + (allDay ? '' : ' active')} data-plan-action="timed" aria-pressed={!allDay} onClick={() => setTimeMode(false)}>時刻を決める</button>
        </div></div>
      <div className="fgr plan-time-inputs" id="plan-time-inputs">
        <div className="fg"><label htmlFor="plan-time-start">開始</label><input ref={timeStartRef} type="time" id="plan-time-start" value={timeStart} onChange={e => setTimeStart(e.currentTarget.value)} /></div>
        <div className="fg"><label htmlFor="plan-time-end">終了（なくてもよい）</label><input type="time" id="plan-time-end" value={timeEnd} onChange={e => setTimeEnd(e.currentTarget.value)} /></div>
      </div>
      <div className="plan-time-note" id="plan-time-hint">{allDay ? 'この予定は終日として表示されます。' : '開始時刻を入力してください。終了時刻は任意です。'}</div>
    </div>
    <div className="fg"><label htmlFor="plan-budget">予算（合計 ¥）</label><input type="number" inputMode="numeric" id="plan-budget" placeholder="5000" value={budget} onChange={e => setBudget(e.currentTarget.value)} /><div className="hint">収支見通し・残高グラフに反映されます</div></div>
    <div className="fg" id="plan-pay-wrap"><label>支払い方法</label>
      <div className="pay-chips" id="plan-pay-chips" role="group" aria-label="支払い方法">
        <button type="button" className={'pay-chip' + (!cardId ? ' sel' : '')} data-plan-action="pay" data-card-id="" aria-pressed={!cardId} onClick={() => setCardId(null)}>現金</button>
        {cards.map(c => <button key={c.id} type="button" className={'pay-chip' + (c.id === cardId ? ' sel' : '')} data-plan-action="pay" data-card-id={c.id} aria-pressed={c.id === cardId} onClick={() => setCardId(c.id)}>{c.name}</button>)}
      </div>
      <div className="hint" id="plan-pay-hint">{card ? `${card.name}払い：カードの集計に加算され、引き落とし日に残高から引かれます` : '現金・口座払いの場合は予定日に残高から引かれます'}</div></div>
    <div className="fg"><label id="plan-color-label">色</label>
      <div className="plan-swatches" id="plan-color-swatches" role="group" aria-labelledby="plan-color-label">
        {PLAN_COLORS.map(c => <button key={c.key} type="button" className={'plan-swatch' + (color === c.key ? ' sel' : '')} style={{ '--pc': c.dot } as CSSProperties} data-plan-action="color" data-color={c.key}
          aria-label={COLOR_NAMES[c.key]} aria-pressed={color === c.key} onClick={() => setColor(c.key)}></button>)}
      </div></div>
    <div className="fg"><label htmlFor="plan-memo">メモ</label><textarea id="plan-memo" placeholder="任意" value={memo} onChange={e => setMemo(e.currentTarget.value)}></textarea></div>
    <div className="plan-sheet-actions"><button type="button" className="btn" data-plan-action="close" onClick={closePlanModal}>キャンセル</button>
      <button type="button" className="btn primary" id="plan-save-btn" data-plan-action="save" onClick={save}>{edit ? '保存' : '追加'}</button></div>
  </>;
}

// ---------- 予定を消す（D44: 準備のタスクがあれば、消す前に聞く） ----------
interface DeleteState { open: boolean; opener?: HTMLElement | null; id: string | null; title: string }
const deleteStore = createStore<DeleteState>({ open: false, id: null, title: '' });
const closeDelete = (): void => deleteStore.set(s => (s.open ? { ...s, open: false, id: null } : s));

/** 予定を消す。extra: 同じ1回の保存で直すタスク（予定より先に送る。D44） */
function removePlan(id: string, extra: unknown[] = []): boolean {
  return saveRows([...extra, deletePlanChange(id)]);
}

/** 予定を消す。準備のタスクがひもづいていれば、一緒に消すか・残すかを聞く（消すのは、選んだあと） */
export function deletePlan(id: string, opener?: HTMLElement | null): void {
  const p = findPlan(id);
  if (!p) return;
  if (!taskRows().some(t => t.plan_id === p.id)) { removePlan(p.id); return; }
  deleteStore.set({ open: true, opener, id: p.id, title: p.title });
}

/** 確かめの答え。all: 準備のタスクも消す／keep: タスクは残して、ひもづけだけ外す。どちらも予定の削除と同じ1回の保存にする */
function finishDeletePlan(mode: 'all' | 'keep'): void {
  const id = deleteStore.get().id;
  closeDelete();
  if (!id || !findPlan(id)) return; // 開いているあいだに、別の端末などで消えた
  const linked = taskRows().filter(t => t.plan_id === id); // 開いているあいだに変わっていてもよいように、選んだときに数え直す
  if (!removePlan(id, linked.map(t => mode === 'all'
    ? { table: 'tasks', action: 'delete', id: t.id }
    : { table: 'tasks', action: 'update', id: t.id, row: { plan_id: null } }))) return;
  toast(mode === 'all' ? `予定と、準備のタスク ${linked.length} 件を消しました` : `予定を消しました。準備のタスク ${linked.length} 件は、タスクのタブに残っています`);
}

export function PlanDeleteSheet() {
  useAppState();
  const s = useStore(deleteStore);
  const linked = s.id ? taskRows().filter(t => t.plan_id === s.id) : [];
  return (
    <Sheet open={s.open} opener={s.opener} onClose={closeDelete} className="sheet" id="plan-delete-sheet" aria-labelledby="plan-delete-title" aria-describedby="plan-delete-desc">
      <div className="sheet-head">
        <h2 id="plan-delete-title">予定を消す</h2>
        <button type="button" className="icon-btn" aria-label="閉じる" data-plan-delete="cancel" onClick={closeDelete}><CloseIcon /></button>
      </div>
      <p className="plan-delete-desc" id="plan-delete-desc">{s.id ? `「${s.title}」には、準備のタスクが ${linked.length} 件あります。一緒に消しますか？` : ''}</p>
      <ul className="plan-delete-tasks" id="plan-delete-tasks">{linked.map(t => <li key={t.id} className={t.completed_at ? 'done' : ''}>{t.title}</li>)}</ul>
      <div className="plan-delete-actions">
        <button type="button" className="ui-btn danger" data-plan-delete="all" onClick={() => finishDeletePlan('all')}>一緒に消す</button>
        <button type="button" className="ui-btn" data-plan-delete="keep" onClick={() => finishDeletePlan('keep')}>タスクは残す（ひもづけだけ外す）</button>
        <button type="button" className="ui-btn" data-plan-delete="cancel" onClick={closeDelete}>キャンセル</button>
      </div>
    </Sheet>
  );
}
