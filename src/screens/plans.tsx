// 予定の入力のシートと、予定を消す前の確かめ（D20 の 6・D40・D44・D50・D51）。予定は plans の行を直接読み書きする（D47 の手順2）
// 見た目は見本 docs/design/ios-mock.html の PLAN（下に浮かぶガラスのシート。右上の白い丸の ✓ で保存）。CSS は src/styles/screens/calendar.css
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { rowsOf, saveRows } from '../sync.ts';
import { getToday, ds2d } from '../dates.ts';
import { budgetsForDays, planFields, insertPlan, updatePlan, deletePlanChange, nextPlanPosition, plansOnDay, planGroup, hhmm } from '../plans.ts';
import { prepTasksOf } from '../tasks.ts';
import { PLAN_COLORS, COLOR_NAMES } from '../palette.ts';
import { toast } from '../ui.ts';
import { sortByPosition, type PlanRow } from '../rows.ts';
import { taskRows, openNewTaskSheet } from './tasks.tsx';
import { PlanOverlap } from './plan-overlap.tsx';
import type { OverlapPlan } from '../overlap.ts';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import { BottomSheet, GlassButton, DatePicker, Switch, Chip, Icon, pickedText, type ModalOpen } from '../react/parts.tsx';

const findPlan = (id: string | null): PlanRow | undefined => (id ? rowsOf('plans').find(p => p.id === id) : undefined);

// ---------- 入力のシート ----------
// multi=新しい予定（日付をいくつでも選ぶ）、single・range=直すとき（1日・前からある連続の予定）
type PlanDateMode = 'multi' | 'single' | 'range';
type PlanParams = { ds?: string; id: string | null; time?: { start: string; end: string } };
const planStore = createStore<ModalOpen<PlanParams>>({ open: false, seq: 0, params: { id: null } });
// 右上の ✓（シートの上のバー）は、入力の中身（PlanForm）が持つ。押せるか・押したときの保存を、ここで受け渡す
const validStore = createStore(false);
const saveRef: { current: () => void } = { current: () => {} };

/** 新しい予定を足すシートを開く。ds を渡すと、その日を選んだ状態で開く。time を渡すと、終日でなくその時刻で開く（時間の枠の空いた所。D55 の3つ目） */
export function openPlanModal(ds?: string, time?: { start: string; end: string }): void {
  planStore.set(s => ({ open: true, seq: s.seq + 1, params: { ds, id: null, time } }));
}
/** 予定を直すシートを開く（もうなければ開かない） */
export function openPlanEdit(id: string): void {
  if (!findPlan(id)) return;
  planStore.set(s => ({ open: true, seq: s.seq + 1, params: { id } }));
}
const closePlanModal = (): void => planStore.set(s => (s.open ? { ...s, open: false } : s));

export function PlanModal() {
  const s = useStore(planStore);
  const valid = useStore(validStore);
  const edit = !!s.params.id;
  return (
    <BottomSheet open={s.open} onClose={closePlanModal} id="plan-sheet" title={edit ? '予定を直す' : '予定を追加'}
      right={<GlassButton icon="check" tint label={edit ? '保存' : '追加'} id="plan-save" disabled={!valid} onClick={() => saveRef.current()} />}>
      <PlanForm key={s.seq} p={s.params} />
    </BottomSheet>
  );
}

/** 'YYYY-MM-DD' → { y, m（1〜12）}（DatePicker の月） */
const ymOf = (ds: string): { y: number; m: number } => ({ y: Number(ds.slice(0, 4)), m: Number(ds.slice(5, 7)) });
const md = (ds: string): string => `${Number(ds.slice(5, 7))}/${Number(ds.slice(8, 10))}`;

function PlanForm({ p }: { p: PlanParams }) {
  useAppState();
  const edit = p.id ? findPlan(p.id) : undefined;
  const start = p.ds || getToday();
  const mode: PlanDateMode = !edit ? 'multi' : edit.end_date !== edit.start_date ? 'range' : 'single';
  const [title, setTitle] = useState(edit?.title || '');
  const [date, setDate] = useState(edit?.start_date || start);
  const [dateStart, setDateStart] = useState(edit?.start_date || start);
  const [dateEnd, setDateEnd] = useState(edit?.end_date || start);
  const [budget, setBudget] = useState(edit && edit.budget ? String(edit.budget) : '');
  const [memo, setMemo] = useState(edit?.memo || '');
  const [color, setColor] = useState(edit?.color || 'pink');
  const [cardId, setCardId] = useState<string | null>(edit ? edit.card_id : null); // null=現金・口座、ほかはカードの行の id
  // 新しい予定は、はじめは終日（時間の枠の空いた所から開いたときは、その時刻）
  const [allDay, setAllDay] = useState(edit ? !edit.start_time : !p.time);
  const [timeStart, setTimeStart] = useState(edit ? hhmm(edit.start_time) : p.time?.start || '');
  const [timeEnd, setTimeEnd] = useState(edit ? hhmm(edit.end_time) : p.time?.end || '');
  // 日付をいくつでも選ぶカレンダー（新しい予定。シフトと同じ作り。カレンダーで選んだ日から開いたときは、その日を選んだ状態で）
  const [days, setDays] = useState<Set<string>>(() => new Set([start]));
  const [month, setMonth] = useState(() => ymOf(start));
  const timeStartRef = useRef<HTMLInputElement>(null);
  const [focusTime, setFocusTime] = useState(0);
  useEffect(() => { if (focusTime) timeStartRef.current?.focus(); }, [focusTime]);

  const amount = parseInt(budget) || 0;
  const rangeDays = dateStart && dateEnd ? Math.round((ds2d(dateEnd).getTime() - ds2d(dateStart).getTime()) / 864e5) + 1 : 0;
  const valid = !!title.trim() && (mode === 'multi' ? days.size > 0 : mode === 'range' ? !!dateStart && !!dateEnd && rangeDays >= 1 : !!date);

  // then: 保存して閉じたあとにすること（「準備のタスクを足す」）。then があって何も変えていなければ、保存せずに閉じる
  const save = (then?: () => void): void => {
    const name = title.trim();
    if (!name) return;
    const note = memo.trim();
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
    if (then && editing && (Object.keys(fields) as (keyof typeof fields)[]).every(k => (editing[k] ?? null) === (fields[k] ?? null))) { closePlanModal(); then(); return; }
    const change = editing ? updatePlan(editing, fields) : insertPlan(crypto.randomUUID(), fields, nextPlanPosition(rowsOf('plans')));
    if (!saveRows([change])) return;
    closePlanModal();
    then?.();
  };
  // 右上の ✓ に、押せるかと保存を渡す
  useLayoutEffect(() => { saveRef.current = () => { if (valid) save(); }; validStore.set(valid); });

  const toggleDay = (k: string): void => setDays(prev => { const next = new Set(prev); if (next.has(k)) next.delete(k); else next.add(k); return next; });
  const firstDay = [...days].sort()[0];
  const planList = rowsOf('plans');
  // 重なりの知らせ（D55）に渡す、これから入れる予定。終わりが始まりより前なら捨てる（save と同じ）
  const draftOf = (s: string, e: string): OverlapPlan => ({ id: '', title, start_date: s, end_date: e, start_time: allDay ? null : timeStart || null, end_time: allDay || !timeStart || (s === e && timeEnd < timeStart) ? null : timeEnd || null, done: false });
  // 済みの予定は、もう場所を取らないので、何も知らせない
  const drafts = edit?.done ? [] : mode === 'multi' ? [...days].map(d => draftOf(d, d)) : mode === 'range' ? (rangeDays >= 1 ? [draftOf(dateStart, dateEnd)] : []) : date ? [draftOf(date, date)] : [];
  // 削除済みのカードは、今その予定が使っているときだけ出す
  const cards = sortByPosition(rowsOf('cards')).filter(c => !c.deleted_at || c.id === cardId);
  const card = cards.find(c => c.id === cardId);
  const setAllDayMode = (on: boolean): void => { setAllDay(on); if (!on) setFocusTime(n => n + 1); };
  // 今の準備のタスクの数（何日もある予定は、まとまりの初日にひもづくもの。日の中身の「準備 1/3」と同じ数）
  const group = edit ? planGroup(planList, edit.id) : [];
  const prepCount = edit ? prepTasksOf(taskRows(), group.length ? group.map(g => g.id) : [edit.id]).length : 0;

  return (
    <div className="sh-body pl-body">
      <div className="group"><label className="row"><input id="plan-title" className="plain" placeholder="タイトル（旅行、ライブなど）" aria-label="タイトル" autoComplete="off" enterKeyHint="done"
        value={title} onChange={e => setTitle(e.currentTarget.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur(); }} /></label></div>

      {/* 日にち（D40）。新しい予定は、シフトと同じく日付をいくつでも選ぶ（選んだ日ごとに1日の予定ができる）。直すときだけ、1日の予定は日付、前からある連続の予定は始まりと終わりの日 */}
      {mode === 'multi' && <>
        <DatePicker kind="plan" days={days} onToggle={toggleDay} month={month} onMonth={setMonth} mark={k => plansOnDay(planList, k).length > 0} />
        <p className="foot" id="plan-days-foot" aria-live="polite">
          {pickedText([...days])}{days.size > 1 ? (amount > 0 ? `。予算は最初の日 ${md(firstDay)} だけに入ります` : '。選んだ日ごとに、1日の予定ができます') : ''}
        </p>
      </>}
      {mode === 'single' && (
        <div className="group"><label className="row" htmlFor="plan-date"><span className="grow">日付</span><input type="date" id="plan-date" value={date} onChange={e => setDate(e.currentTarget.value)} /></label></div>
      )}
      {mode === 'range' && <>
        <div className="group">
          <label className="row" htmlFor="plan-date-start"><span className="grow">始まりの日</span><input type="date" id="plan-date-start" value={dateStart} onChange={e => setDateStart(e.currentTarget.value)} /></label>
          <label className="row" htmlFor="plan-date-end"><span className="grow">終わりの日</span><input type="date" id="plan-date-end" value={dateEnd} onChange={e => setDateEnd(e.currentTarget.value)} /></label>
        </div>
        <p className={'foot' + (dateStart && dateEnd && rangeDays < 1 ? ' pl-err' : '')} id="range-preview">
          {dateStart && dateEnd ? (rangeDays >= 1 ? `${rangeDays}日間の予定です` : '終わりの日は、始まりの日より後にしてください') : ''}
        </p>
      </>}

      {/* 時刻。終日を外すと、始まりと終わり（終わりはなくてもよい） */}
      <div className="group" id="plan-time">
        <div className="row"><span className="grow">終日</span><Switch checked={allDay} onChange={setAllDayMode} label="終日" /></div>
        {!allDay && <>
          <label className="row" htmlFor="plan-time-start"><span className="grow">始まり</span><input ref={timeStartRef} type="time" id="plan-time-start" value={timeStart} onChange={e => setTimeStart(e.currentTarget.value)} /></label>
          <label className="row" htmlFor="plan-time-end"><span className="grow">終わり<small>なくてもよい</small></span><input type="time" id="plan-time-end" value={timeEnd} onChange={e => setTimeEnd(e.currentTarget.value)} /></label>
        </>}
      </div>
      <PlanOverlap drafts={drafts} excludeId={edit?.id} />

      {/* 予算と支払い。カード払いは、カードの集計に入り、引き落とし日に残高から引かれる */}
      <div className="group">
        <label className="row" htmlFor="plan-budget"><span className="grow">予算</span><span className="pre">¥</span>
          <input id="plan-budget" className="plain r" inputMode="numeric" placeholder="0" autoComplete="off" enterKeyHint="done"
            value={budget} onChange={e => setBudget(e.currentTarget.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, 7))} /></label>
        <p className="pl-g-l" id="plan-pay-label">支払い</p>
        <div className="pl-chips" id="plan-pay" role="radiogroup" aria-labelledby="plan-pay-label">
          <Chip checked={!cardId} onClick={() => setCardId(null)} data={{ 'plan-action': 'pay', 'card-id': '' }}>現金・口座</Chip>
          {cards.map(c => <Chip key={c.id} checked={c.id === cardId} onClick={() => setCardId(c.id)} data={{ 'plan-action': 'pay', 'card-id': c.id }}>{c.name}</Chip>)}
        </div>
      </div>
      <p className="foot" id="plan-pay-hint">{`予算は、使えるお金の見通しに入ります。${card ? `${card.name}払い：カードの集計に入り、引き落とし日に口座から引かれます` : '現金・口座払い：予定の日に残高から引かれます'}`}</p>

      {/* 色（月の表の点は、予定の色の点。選んだ日の中身の帯の色） */}
      <div className="group">
        <p className="pl-g-l" id="plan-color-label">色</p>
        <div className="pl-colors" id="plan-colors" role="radiogroup" aria-labelledby="plan-color-label">
          {PLAN_COLORS.map(c => (
            <button key={c.key} type="button" role="radio" className="pl-color" style={{ '--c': c.dot } as CSSProperties} data-plan-action="color" data-color={c.key}
              aria-label={COLOR_NAMES[c.key]} aria-checked={color === c.key} onClick={() => setColor(c.key)} />
          ))}
        </div>
      </div>

      <div className="group"><label className="row"><textarea id="plan-memo" className="plain pl-memo" rows={3} placeholder="メモ" aria-label="メモ" value={memo} onChange={e => setMemo(e.currentTarget.value)} /></label></div>

      {/* 直すときだけ: この予定の準備のタスクを足す（#241 の案C。日の中身には、準備のタスクがない予定の「足す」を出さない）。直した中身は、先に保存する */}
      {edit && (
        <div className="group">
          <button type="button" className="row" data-plan-action="add-prep" disabled={!valid} onClick={() => { const id = edit.id; save(() => openNewTaskSheet({ planId: id })); }}>
            <span className="grow">準備のタスクを足す{prepCount ? <small>{`今 ${prepCount} 件`}</small> : null}</span><Icon name="plus" className="i pl-prep-i" />
          </button>
        </div>
      )}

      {/* 直すときだけ: 消す（準備のタスクがあれば、消す前に聞く。D44） */}
      {edit && <button type="button" className="btn pl-del" data-plan-action="delete" onClick={() => { const id = edit.id; closePlanModal(); deletePlan(id); }}>この予定を消す</button>}
    </div>
  );
}

// ---------- 予定を消す（D44: 準備のタスクがあれば、消す前に聞く） ----------
interface DeleteState { open: boolean; opener?: HTMLElement | null; id: string | null; title: string }
const deleteStore = createStore<DeleteState>({ open: false, id: null, title: '' });
const closeDelete = (): void => deleteStore.set(s => (s.open ? { ...s, open: false } : s));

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
    <BottomSheet open={s.open} onClose={closeDelete} id="plan-delete-sheet" title="予定を消す">
      <div className="sh-body pd-body">
        <p className="pd-desc" id="plan-delete-desc">{s.id ? `「${s.title}」には、準備のタスクが ${linked.length} 件あります。一緒に消しますか？` : ''}</p>
        <ul className="group pd-tasks" id="plan-delete-tasks" aria-label="準備のタスク">{linked.map(t => <li key={t.id} className={'row' + (t.completed_at ? ' done' : '')}>{t.title}</li>)}</ul>
        <div className="pd-acts">
          <button type="button" className="btn pd-all" data-plan-delete="all" onClick={() => finishDeletePlan('all')}>一緒に消す</button>
          <button type="button" className="btn tinted" data-plan-delete="keep" onClick={() => finishDeletePlan('keep')}>タスクは残す（ひもづけだけ外す）</button>
          <button type="button" className="btn tinted" data-plan-delete="cancel" onClick={closeDelete}>キャンセル</button>
        </div>
      </div>
    </BottomSheet>
  );
}
