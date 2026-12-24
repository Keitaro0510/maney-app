// タスクの画面（D3・D10・D50・D51）。計算は src/tasks.ts、部品は src/react/parts.tsx、見た目は src/styles/screens/task.css。
// - タスクのタブ（#sec-task）: 上の欄で足す（書きはじめると、期限とタグのボタンが出る）・期限ごとのまとまり・丸で完了・タグで絞る。
//   完了したものは横線で残し、7日たったらいちばん下の「完了したタスク」にたたむ
// - 着手中（D54）: 取りかかったもの（started_at あり・未完了）は、期限にかかわらずいちばん上にまとめる。丸の右半分を塗り、メモの最後の行（途中経過）を出す
// - タスクを直すシート（#task-sheet）: 名前・段階（未着手｜着手中｜済み。D54）・期限・予定の準備・タグ・メモ・消す。予定の詳細から、準備のタスクを足すときにも使う（D44）
// - 開いたときの「今日のタスク」（#task-startup）: 期限切れ・今日・2週間以内。開くたびに出し、「今日は表示しない」で止める（D10）
// - ホームの四角（#home-tasks）: 今日のタスクと期限切れの件数
// タグは文字で打たずに、ボタン（Chip）で付け外しする（D51。5回目でユーザーが頼んだ）。保存の形（tags の配列）は今までと同じ。
// 完了できるのは、タブと「今日のタスク」の2か所だけ（D10）。
// データが変わると、state を読んでいる部品が自分で描き直す（useAppState）ので、描き直しを頼む関数はない
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { state } from '../state.ts';
import { currentRows, saveRows, userKey } from '../sync.ts';
import { getToday } from '../dates.ts';
import { dayKey } from '../clock.ts';
import * as calc from '../tasks.ts';
import type { TaskRow } from '../tasks.ts';
import { toast } from '../ui.ts';
import { sw } from '../navigation.ts';
import { planAnchorId, planChoices } from '../plans.ts';
import { rowVia } from '../proposals.ts';
import type { PlanRow } from '../rows.ts';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import { BottomSheet, Chip, GlassButton, Icon, LargeTitle, Page, Panel, SmallSeg, Switch, cssVars } from '../react/parts.tsx';

/** 今のタスクの行（サーバーの写しに、送信待ちを重ねたもの） */
export function taskRows(): TaskRow[] {
  return state.server ? ((currentRows().tasks || []) as unknown as TaskRow[]) : [];
}
const findTask = (id: string | null): TaskRow | undefined => taskRows().find(t => t.id === id);

/** 今の予定の行（準備のタスクのひもづけ先。D44） */
export function planRows(): PlanRow[] {
  return state.server ? ((currentRows().plans || []) as unknown as PlanRow[]) : [];
}

const WEEK = '日月火水木金土';
const md = (ds: string): string => { const [, m, d] = ds.split('-').map(Number); return `${m}/${d}`; };
const mdw = (ds: string): string => { const [y, m, d] = ds.split('-').map(Number); return `${m}/${d}（${WEEK[new Date(y, m - 1, d).getDay()]}）`; };
/** 日時（ISO）を、端末の時刻での「12/14（月）」にする */
const mdwOf = (iso: string): string => mdw(dayKey(new Date(iso)));

/** key の日から n 日あとの日付 */
function addDays(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number);
  return dayKey(new Date(y, m - 1, d + n));
}
/** 明日の日付（今日の次の日） */
const tomorrowKey = (): string => addDays(getToday(), 1);

/** 完了・完了の取り消し（取り消すと completed_at を空に戻す。D3）。カレンダーの日の中身の丸からも使う（#241） */
export function setTaskDone(id: string, done: boolean): void {
  if (!findTask(id)) return;
  saveRows([{ table: 'tasks', action: 'update', id, row: { completed_at: done ? new Date().toISOString() : null } }]);
}

// ---------- 期限とタグのボタン（上の欄とシートで同じものを使う） ----------
/** 期限の選び方。「日付…」を選ぶと、日付の欄が出る */
type DueMode = 'none' | 'today' | 'tomorrow' | 'pick';
const DUE_CHIPS: readonly { v: DueMode; label: string }[] = [
  { v: 'none', label: 'なし' }, { v: 'today', label: '今日' }, { v: 'tomorrow', label: '明日' }, { v: 'pick', label: '日付…' },
];
/** 選んだ期限（'YYYY-MM-DD' か null） */
function dueOf(mode: DueMode, pick: string): string | null {
  if (mode === 'today') return getToday();
  if (mode === 'tomorrow') return tomorrowKey();
  if (mode === 'pick') return pick || null;
  return null;
}
/** 期限から、どのボタンを選んでいるか */
function modeOf(due: string | null | undefined): DueMode {
  if (!due) return 'none';
  return due === getToday() ? 'today' : due === tomorrowKey() ? 'tomorrow' : 'pick';
}
/** 「日付…」を選んだときに、はじめに入っている日（期限がなければ、あさって） */
const firstPick = (due: string | null | undefined): string => due || addDays(getToday(), 2);

/** 期限のボタン（1つだけ選ぶ）。children は「日付…」のあとに置くもの（日付の欄） */
function DueChips({ mode, onMode, id, className = '', lead, children }: {
  mode: DueMode; onMode: (m: DueMode) => void; id: string; className?: string; lead?: ReactNode; children?: ReactNode;
}) {
  return (
    <div className={'chips ' + className} role="radiogroup" aria-label="期限" id={id}>
      {lead}
      {DUE_CHIPS.map(c => <Chip key={c.v} checked={mode === c.v} onClick={() => onMode(c.v)} data={{ due: c.v }}>{c.label}</Chip>)}
      {children}
    </div>
  );
}

/**
 * タグのボタン（いくつでも選べる）。今までに使ったタグを並べ、押すと付く・もう一度押すと外れる。
 * 最後の点線の「＋ 新しいタグ」を押すと、その場で名前の欄になる（Enter か、外を押すと足す。Esc でやめる）
 */
function TagChips({ selected, onChange, id, className = '', lead }: {
  selected: string[]; onChange: (tags: string[]) => void; id: string; className?: string; lead?: ReactNode;
}) {
  const [extra, setExtra] = useState<string[]>([]); // まだどのタスクにも付いていない、ここで足したタグ
  const [adding, setAdding] = useState(false);
  const newRef = useRef<HTMLButtonElement>(null);
  const back = useRef(false); // Enter で足したら、「新しいタグ」のボタンにフォーカスを戻す（続けて足せる）
  useEffect(() => { if (!adding && back.current) { back.current = false; newRef.current?.focus(); } }, [adding]);
  const all = [...new Set([...calc.taskTags(taskRows()), ...extra, ...selected])];
  const toggle = (tag: string): void => onChange(selected.includes(tag) ? selected.filter(t => t !== tag) : [...selected, tag]);
  const commit = (input: HTMLInputElement, focusBack: boolean): void => {
    if (input.dataset.done) return; // Enter のあとの blur で、2回足さない
    input.dataset.done = '1';
    const name = input.value.replace(/[、,\n]/g, '').trim();
    if (name) {
      if (!all.includes(name)) setExtra(x => [...x, name]);
      if (!selected.includes(name)) onChange([...selected, name]);
    }
    back.current = focusBack;
    setAdding(false);
  };
  const key = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.nativeEvent.isComposing) return; // 変換を決める Enter では足さない
    if (e.key === 'Enter') { e.preventDefault(); commit(e.currentTarget, true); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.currentTarget.dataset.done = '1'; back.current = true; setAdding(false); }
  };
  return (
    <div className={'chips ' + className} role="group" aria-label="タグ（いくつでも）" id={id}>
      {lead}
      {all.map(tag => <Chip key={tag} role="checkbox" checked={selected.includes(tag)} onClick={() => toggle(tag)} className="task-tag-choice">{tag}</Chip>)}
      {adding
        ? <input className="chip-in" autoFocus placeholder="タグの名前" maxLength={12} enterKeyHint="done" autoComplete="off" aria-label="新しいタグの名前"
            onKeyDown={key} onBlur={e => commit(e.currentTarget, false)} />
        : <button ref={newRef} type="button" className="chip chip-new" onClick={() => setAdding(true)}><Icon name="plus" />新しいタグ</button>}
    </div>
  );
}

// ---------- 一覧の1行 ----------
/** 一覧の1行。左の丸で完了（D3）。名前を押すと「タスクを直す」シートを開く */
export function TaskRowView({ t }: { t: TaskRow }) {
  const today = getToday();
  const done = !!t.completed_at;
  const doing = calc.isDoing(t);
  const overdue = !done && !!t.due_date && calc.daysBetween(today, t.due_date) < 0;
  const plan = t.plan_id ? planRows().find(p => p.id === t.plan_id) : undefined;
  // 着手中（D54）は、メモの最後の行（途中経過）を別の行に出す。ほかはメモの1行目を、名前の下の小さな行に
  const note = doing ? calc.lastNote(t.memo) : '';
  // 取りかかった日・期限・準備の予定・メモの1行目・作成元（Claude が追加・Muse の提案。D46）を、名前の下に小さく
  const parts: ReactNode[] = [
    doing && t.started_at && `${mdwOf(t.started_at)}から着手`,
    calc.dueLabel(t.due_date, today, done),
    plan && <span key="plan" className="task-plan-link">{`${md(plan.start_date)}「${plan.title}」の準備`}</span>,
    !doing && (t.memo || '').split('\n')[0],
    rowVia('tasks', t as unknown as Record<string, unknown>),
  ].filter(Boolean);
  const tags = t.tags || [];
  return (
    <div className={'rowline tr task-row' + (done ? ' done' : '') + (doing ? ' doing' : '') + (overdue ? ' overdue' : '')} style={cssVars({ '--inset': '54px' })}>
      <button type="button" className="circ" role="checkbox" aria-checked={done} data-doing={doing || undefined}
        aria-label={`「${t.title}」${doing ? '（着手中）' : ''}を完了にする`} onClick={() => setTaskDone(t.id, !done)} />
      <button type="button" className="grow tr-b" onClick={e => openTaskSheet(t.id, e.currentTarget)}>
        <span>{t.title}</span>
        {!!(parts.length || tags.length) && (
          <small className={overdue ? 'red' : undefined}>
            {!!parts.length && <span>{parts.flatMap((p, i) => (i ? ['・', p] : [p]))}</span>}
            {tags.map(tag => <span key={tag} className="tag task-tag">{tag}</span>)}
          </small>
        )}
        {!!note && <span className="tr-note task-note">{note}</span>}
      </button>
    </div>
  );
}

/** まとまりの見出し（「期限切れ　1件」）。期限切れは赤と注意の絵 */
function GroupHead({ k, title, count, as: H = 'h2' }: { k: string; title: string; count: string; as?: 'h2' | 'h3' }) {
  return <H className={'tg-h' + (k === 'overdue' ? ' late' : k === 'doing' ? ' doing' : '')}><span>{k === 'overdue' && <Icon name="alert" />}{k === 'doing' && <Icon name="doing" />}{title}</span><span className="num">{count}</span></H>;
}

// ---------- タスクのタブ ----------
export function TaskTab() {
  useAppState();
  const today = getToday();
  const tasks = taskRows();
  const tags = calc.taskTags(tasks);
  const [filter, setFilter] = useState<string | null>(null);
  const shownFilter = filter && tags.includes(filter) ? filter : null;
  // 上の欄。書きはじめると（欄にフォーカスすると）期限とタグのボタンを出し、何も書かずに外を押すとしまう
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [dueMode, setDueMode] = useState<DueMode>('none');
  const [pick, setPick] = useState(() => firstPick(null));
  const [newTags, setNewTags] = useState<string[]>([]);
  const [folded, setFolded] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const pickFocus = useRef(false);

  // しまうのは、押し終わったとき（click）。押したとき（pointerdown）にしまうと、下の一覧が上へずれて、押した丸や行に指が届かない
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent): void => {
      const target = e.target as Element | null;
      if (!target || boxRef.current?.contains(target) || target.closest?.('.sheet')) return;
      if (!titleRef.current?.value.trim()) setOpen(false);
    };
    document.addEventListener('click', outside, true);
    return () => document.removeEventListener('click', outside, true);
  }, [open]);
  // 「日付…」を押したら、日付の欄へフォーカスを移す（見本と同じ。選ぶ画面は、欄を押すと開く）
  useEffect(() => {
    if (dueMode !== 'pick' || !pickFocus.current) return;
    pickFocus.current = false;
    dateRef.current?.focus();
  }, [dueMode]);

  const onFocus = (): void => {
    if (open) return;
    setOpen(true);
    if (shownFilter && !newTags.length) setNewTags([shownFilter]); // 絞っているタグを、はじめから付けておく
  };
  const chooseDue = (m: DueMode): void => { pickFocus.current = m === 'pick'; setDueMode(m); };

  /** 上の欄から足す（名前と期限とタグだけ。メモはあとから「タスクを直す」で） */
  const add = (event: FormEvent): void => {
    event.preventDefault();
    const name = title.trim();
    if (!name) { titleRef.current?.focus(); return; }
    const ok = saveRows([{ table: 'tasks', action: 'insert', id: crypto.randomUUID(), row: {
      title: name, due_date: dueOf(dueMode, pick), completed_at: null, memo: '', tags: [...new Set(newTags)], position: calc.nextPosition(tasks),
    } }]);
    if (!ok) return;
    setTitle('');
    setDueMode('none');
    setNewTags(shownFilter ? [shownFilter] : []);
    titleRef.current?.focus(); // 続けて入れられるように
  };

  let list: ReactNode;
  if (!tasks.length) {
    list = <p className="empty task-empty">タスクはまだありません。上の欄に、やることを書いて ＋ を押してください。期限は、あとから付けられます。</p>;
  } else {
    const shown = shownFilter ? tasks.filter(task => task.tags?.includes(shownFilter)) : tasks;
    if (!shown.length) list = <p className="empty task-filter-empty">{`「${shownFilter}」のタスクはありません`}</p>;
    else {
      const g = calc.groupForTab(shown, today, new Date());
      list = <>
        {g.sections.map(s => {
          const left = s.tasks.filter(t => !t.completed_at).length;
          return (
            <section key={s.key} className={`s-panel task-section task-${s.key}`} aria-label={s.title}>
              <GroupHead k={s.key} title={s.title} count={left ? `${left}件` : '済み'} />
              {s.tasks.map(t => <TaskRowView key={t.id} t={t} />)}
            </section>
          );
        })}
        {!!g.folded.length && <>
          <button type="button" className="fold" aria-expanded={folded} aria-controls="task-folded" onClick={() => setFolded(f => !f)}>
            <Icon name="chev" />{`完了したタスク（${g.folded.length}件）`}
          </button>
          <div id="task-folded" hidden={!folded}>
            <section className="s-panel task-section" aria-label="完了したタスク">
              {g.folded.map(t => <TaskRowView key={t.id} t={t} />)}
            </section>
            <p className="foot task-folded-note">完了して7日たったタスクです</p>
          </div>
        </>}
      </>;
    }
  }

  return (
    <Page title="タスク">
      <LargeTitle>タスク</LargeTitle>
      <div className={'t-box' + (open ? ' open' : '')} ref={boxRef}>
        <form className="t-add task-add" onSubmit={add}>
          <input ref={titleRef} id="task-add-title" placeholder="やることを書く" aria-label="新しいタスクの名前" enterKeyHint="done" autoComplete="off"
            value={title} onChange={e => setTitle(e.currentTarget.value)} onFocus={onFocus} />
          <GlassButton type="submit" icon="plus" tint label="足す" id="task-add-btn" />
        </form>
        <div className="t-opts">
          <DueChips mode={dueMode} onMode={chooseDue} id="task-add-due" lead={<span className="chip-l" aria-hidden="true">期限</span>}>
            {dueMode === 'pick' && <input ref={dateRef} type="date" className="chip-date" aria-label="期限の日付" value={pick} onChange={e => setPick(e.currentTarget.value)} />}
          </DueChips>
          <TagChips selected={newTags} onChange={setNewTags} id="task-add-tags" lead={<span className="chip-l" aria-hidden="true">タグ</span>} />
        </div>
        {!!tags.length && (
          <div className="chips t-filt" role="radiogroup" aria-label="タグで絞る" id="task-filter">
            <span className="chip-l" aria-hidden="true">絞る</span>
            {[null, ...tags].map(tag => <Chip key={tag ?? ''} checked={shownFilter === tag} onClick={() => setFilter(tag)}>{tag || 'すべて'}</Chip>)}
          </div>
        )}
      </div>
      <div id="task-list">{list}</div>
    </Page>
  );
}

// ---------- タスクを直すシート（予定の詳細から、準備のタスクを足すときにも使う。D44） ----------
interface TaskSheetState { open: boolean; seq: number; id: string | null; planId: string | null }
const taskSheetStore = createStore<TaskSheetState>({ open: false, seq: 0, id: null, planId: null });

/**
 * 閉じたら、開いたボタンにフォーカスを戻す（シートは、開く前にフォーカスがあった所へ戻す）。
 * iPhone の Safari はボタンを押してもフォーカスを移さないので、開く前に押したボタンへ移しておく
 */
function focusOpener(opener?: HTMLElement | null): void {
  if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
}

export function openTaskSheet(id: string | null, opener?: HTMLElement | null): void {
  const t = findTask(id);
  if (!t) return;
  focusOpener(opener);
  taskSheetStore.set(s => ({ open: true, seq: s.seq + 1, id: t.id, planId: t.plan_id ? planAnchorId(planRows(), t.plan_id) : null }));
}

/** 新しいタスクを足すシートを開く。planId を渡すと、その予定（のまとまりの初日）の準備のタスクにする */
export function openNewTaskSheet({ planId = null, opener }: { planId?: string | null; opener?: HTMLElement | null } = {}): void {
  if (!state.server) return;
  focusOpener(opener);
  taskSheetStore.set(s => ({ open: true, seq: s.seq + 1, id: null, planId: planId ? planAnchorId(planRows(), planId) : null }));
}
const closeTaskSheet = (): void => taskSheetStore.set(s => (s.open ? { ...s, open: false } : s));

/** シートの入力の途中（開くたびに、そのタスクの今の値から作り直す） */
interface TaskForm { title: string; stage: calc.TaskStage; dueMode: DueMode; pick: string; planId: string; memo: string; tags: string[] }
/** 段階の切り替え（D54。直すときだけ出す） */
const STAGES: readonly { value: calc.TaskStage; label: string }[] = [
  { value: 'todo', label: '未着手' }, { value: 'doing', label: '着手中' }, { value: 'done', label: '済み' },
];
function formFor(s: TaskSheetState): TaskForm {
  const t = s.id ? findTask(s.id) : undefined;
  const choices = planChoices(planRows(), getToday(), s.planId);
  return {
    title: t?.title || '', stage: t ? calc.stageOf(t) : 'todo', dueMode: modeOf(t?.due_date), pick: firstPick(t?.due_date),
    planId: s.planId && choices.some(c => c.plan.id === s.planId) ? s.planId : '',
    memo: t?.memo || '', tags: [...(t?.tags || [])],
  };
}

export function TaskSheet() {
  const s = useStore(taskSheetStore);
  useAppState();
  const [f, setF] = useState<TaskForm>(() => formFor(s));
  const [seq, setSeq] = useState(s.seq);
  if (seq !== s.seq) { setSeq(s.seq); setF(formFor(s)); } // 開き直したら、入力を作り直す
  const set = <K extends keyof TaskForm>(k: K, v: TaskForm[K]): void => setF(p => ({ ...p, [k]: v }));
  const titleRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const pickFocus = useRef(false);
  const mode = s.id ? 'edit' : 'new';
  const choices = planChoices(planRows(), getToday(), s.planId);
  // 新しく足すときは、名前の欄から書けるように
  useEffect(() => {
    if (!s.open || s.id) return;
    const t = setTimeout(() => titleRef.current?.focus(), 60);
    return () => clearTimeout(t);
  }, [s.seq]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (f.dueMode !== 'pick' || !pickFocus.current) return;
    pickFocus.current = false;
    dateRef.current?.focus();
  }, [f.dueMode]);

  const save = (event?: { preventDefault(): void }): void => {
    event?.preventDefault();
    const name = f.title.trim();
    if (!name) { titleRef.current?.focus(); return; }
    const fields = {
      title: name, due_date: dueOf(f.dueMode, f.pick), memo: f.memo.trim(), tags: [...new Set(f.tags)],
      plan_id: f.planId && planRows().some(p => p.id === f.planId) ? f.planId : null, // 選んだあとに消えた予定には、ひもづけない
    };
    if (!s.id) {
      if (!saveRows([{ table: 'tasks', action: 'insert', id: crypto.randomUUID(), row: { ...fields, completed_at: null, position: calc.nextPosition(taskRows()) } }])) return;
      closeTaskSheet();
      return;
    }
    const current = findTask(s.id);
    if (!current) { closeTaskSheet(); return; }
    // 段階は、変えた列だけ送る（取りかかった日時・終えた日時は、今あるものを書き直さない。D54）
    const row = { ...fields, ...calc.stageChanges(current, f.stage, new Date().toISOString()) };
    if (!saveRows([{ table: 'tasks', action: 'update', id: s.id, row }])) return;
    closeTaskSheet();
  };

  /** 消す（本当に消す）。消したあと数秒「元に戻す」を出す（D3） */
  const remove = (): void => {
    const row = findTask(s.id);
    closeTaskSheet();
    if (!row) return;
    if (!saveRows([{ table: 'tasks', action: 'delete', id: row.id }])) return;
    const { title: name, due_date, started_at, completed_at, memo: note, position, tags, plan_id } = row;
    toast(`「${name}」を消しました`, {
      actionLabel: '元に戻す',
      onAction: () => {
        if (findTask(row.id)) return;
        // ひもづいていた予定が、そのあいだに消えていたら、ひもづけずに戻す
        const plan = plan_id && planRows().some(p => p.id === plan_id) ? plan_id : null;
        saveRows([{ table: 'tasks', action: 'insert', id: row.id, row: { title: name, due_date, started_at: started_at ?? null, completed_at, memo: note, position, tags: tags || [], plan_id: plan } }]);
      },
    });
  };

  return (
    <BottomSheet open={s.open} onClose={closeTaskSheet} id="task-sheet" className="task-sheet"
      title={mode === 'edit' ? 'タスクを直す' : s.planId ? '準備のタスクを足す' : 'タスクを足す'}
      right={<GlassButton icon="check" tint label={mode === 'edit' ? '保存' : '追加'} onClick={() => save()} disabled={!f.title.trim()} id="task-sheet-ok" />}>
      <form className="sh-body" onSubmit={save} noValidate>
        <div className="group">
          {/* 欄が2つ以上ある form は Enter で送られないので、名前の欄の Enter は自分で受ける（変換を決める Enter は除く） */}
          <label className="row"><input ref={titleRef} id="task-title" className="plain" placeholder="やること" aria-label="やること" enterKeyHint="done" autoComplete="off"
            value={f.title} onChange={e => set('title', e.currentTarget.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) save(e); }} /></label>
        </div>
        {mode === 'edit' && (
          <div className="group">
            <p className="g-l" aria-hidden="true">段階</p>
            <div className="tk-stage-w"><SmallSeg id="task-stage" label="段階" options={STAGES} value={f.stage} onChange={v => set('stage', v)} /></div>
          </div>
        )}
        <div className="group">
          <p className="g-l" aria-hidden="true">期限</p>
          <DueChips mode={f.dueMode} onMode={m => { pickFocus.current = m === 'pick'; set('dueMode', m); }} id="task-due-chips" className="wrap" />
          <label className="row" hidden={f.dueMode !== 'pick'}><span className="grow">日付</span>
            <input ref={dateRef} id="task-due" type="date" value={f.pick} onChange={e => set('pick', e.currentTarget.value)} /></label>
        </div>
        {/* 予定の準備にする（D44）。選べるのは、まとまりの初日の予定だけ（何日もある予定は初日にひもづける）。選べる予定がなければ出さない */}
        {(!!choices.length || !!f.planId) && (
          <div className="group">
            <label className="row"><span className="grow">予定の準備</span>
              <select id="task-plan" className="plain task-plan-select" aria-describedby="task-plan-hint" value={f.planId} onChange={e => set('planId', e.currentTarget.value)}>
                <option value="">ひもづけない</option>
                {choices.map(c => <option key={c.plan.id} value={c.plan.id}>{`${c.start === c.end ? mdw(c.start) : `${mdw(c.start)}〜${md(c.end)}`} ${c.plan.title}`}</option>)}
              </select></label>
          </div>
        )}
        {(!!choices.length || !!f.planId) && <p className="foot" id="task-plan-hint">選ぶと、その予定の詳細に出ます。何日もある予定は、初日の予定にひもづきます</p>}
        <div className="group">
          <p className="g-l" aria-hidden="true">タグ（いくつでも）</p>
          <TagChips selected={f.tags} onChange={v => set('tags', v)} id="task-tag-chips" className="wrap" />
        </div>
        <div className="group">
          <p className="g-l" id="task-memo-label">メモ・途中経過（Claude とのチャットで進めると、ここに足していきます）</p>
          <label className="row"><textarea id="task-memo" className="plain tk-memo" rows={4} placeholder="メモ" aria-labelledby="task-memo-label"
            value={f.memo} onChange={e => set('memo', e.currentTarget.value)} /></label>
        </div>
        {mode === 'edit' && <button type="button" className="btn tk-del" data-task-action="delete" onClick={remove}>このタスクを消す</button>}
      </form>
    </BottomSheet>
  );
}

// ---------- 開いたときの「今日のタスク」（D10。ゲームのお知らせのように、開くたびに出す） ----------
interface StartupState {
  open: boolean; seq: number;
  /** 自動で出したとき。下に「今日は表示しない」を出す */
  auto: boolean;
  /** 開いたときに出すと決めたタスク（閉じるまで同じものを出す。完了にしても、横線で残す） */
  groups: { key: string; title: string; ids: string[] }[];
}
const startupStore = createStore<StartupState>({ open: false, seq: 0, auto: false, groups: [] });

// 端末に覚えること: 最後に自動で出した時刻（tasksShownAt、ミリ秒）と、「今日は表示しない」にした日（tasksHideDay）
function readStartup(name: string): string | null { try { return localStorage.getItem(userKey(name)); } catch { return null; } }
function writeStartup(name: string, value: string | null): void {
  try { if (value == null) localStorage.removeItem(userKey(name)); else localStorage.setItem(userKey(name), value); } catch { /* 覚えられなくても続ける */ }
}

/**
 * 出すタスクがあれば出す。起動したとき・日付が変わったときと、ほかのアプリから戻ってきたとき（resume）に呼ぶ。
 * 戻ってきたときは、前に出してから1時間以上たっていれば出す（shouldShowStartup）
 */
export function maybeShowStartupTasks(resume = false): void {
  if (!state.currentUser || !state.server) return;
  // ほかの入力の画面が開いているときは出さない（古い画面と、下に浮かぶシート）
  if (document.querySelector('.mbg.open, dialog[open], .sheet[data-open]')) return;
  const shown = readStartup('tasksShownAt');
  const show = calc.shouldShowStartup({
    tasks: taskRows(), today: getToday(), hideDay: readStartup('tasksHideDay'),
    resume, lastShownAt: shown ? Number(shown) : null, now: Date.now(),
  });
  if (!show) return;
  writeStartup('tasksShownAt', String(Date.now()));
  openStartupTasks(undefined, { auto: true });
}

/**
 * 開いたときの一覧を開く（ホームの四角からも開く。opener はそのボタン）。出すタスクは、開いたときに決める。
 * auto: 自動で出したとき。下に「今日は表示しない」を出す。オンにしたら（その時に覚える）、その日はもう自動では出さない
 */
export function openStartupTasks(opener?: HTMLElement | null, { auto = false }: { auto?: boolean } = {}): void {
  const groups = calc.startupGroups(taskRows(), getToday()).map(g => ({ key: g.key, title: g.title, ids: g.tasks.map(t => t.id) }));
  focusOpener(opener);
  startupStore.set(s => ({ open: true, seq: s.seq + 1, auto, groups }));
}
const closeStartupTasks = (): void => startupStore.set(s => (s.open ? { ...s, open: false } : s));

/** 「今日のタスク」が開いているか（週1回のふりかえりは、閉じてから出す。D49） */
export const isStartupTasksOpen = (): boolean => startupStore.get().open;
/** 「今日のタスク」が閉じたら、fn を1回だけ呼ぶ（開いていなければ呼ばない） */
export function afterStartupTasksClosed(fn: () => void): void {
  if (!isStartupTasksOpen()) return;
  const off = startupStore.subscribe(() => { if (!startupStore.get().open) { off(); fn(); } });
}

export function StartupTasks() {
  const s = useStore(startupStore);
  useAppState();
  const [hide, setHide] = useState(false);
  const [seq, setSeq] = useState(s.seq);
  if (seq !== s.seq) { setSeq(s.seq); setHide(false); } // 開くたびに「今日は表示しない」をオフに戻す
  const d = new Date();
  const now = new Map(taskRows().map(t => [t.id, t]));
  return (
    <BottomSheet open={s.open} onClose={closeStartupTasks} id="task-startup" className="tk-startup"
      title={<>今日のタスク<small id="task-startup-date">{`${d.getMonth() + 1}月${d.getDate()}日（${WEEK[d.getDay()]}）`}</small></>}>
      <div className="sh-body tk-st-list" id="task-startup-list">
        {s.groups.map(g => {
          const rows = g.ids.map(id => now.get(id)).filter((t): t is TaskRow => !!t);
          if (!rows.length) return null;
          return (
            <section key={g.key} className={`group tk-grp task-${g.key}`} aria-label={g.title}>
              <GroupHead k={g.key} title={g.title} count={`${rows.length}件`} as="h3" />
              {rows.map(t => <TaskRowView key={t.id} t={t} />)}
            </section>
          );
        })}
      </div>
      <div className="tk-st-foot">
        <button type="button" className="btn tinted tk-all" data-task-action="all" onClick={() => { closeStartupTasks(); sw('task'); }}>すべてのタスクを見る</button>
        {s.auto && (
          <div className="tk-hide">
            <label htmlFor="task-startup-hide">今日は表示しない</label>
            <Switch checked={hide} id="task-startup-hide" label="今日は表示しない"
              onChange={v => { setHide(v); writeStartup('tasksHideDay', v ? getToday() : null); }} />
          </div>
        )}
      </div>
    </BottomSheet>
  );
}

// ---------- ホームの四角（D10・D51） ----------
/**
 * ホームの「タスク」の四角（2×2 の1つ）。今日が期限のタスクの件数と、期限切れの件数。
 * 押すと、開いたときと同じ「今日のタスク」を開く（出すタスクがなければ、タスクのタブへ）
 */
export function HomeTasks() {
  useAppState();
  const { today, overdue, doing } = calc.homeSummary(taskRows(), getToday());
  const go = (): void => {
    if (calc.startupGroups(taskRows(), getToday()).length) openStartupTasks(document.getElementById('home-tasks'));
    else sw('task');
  };
  return (
    <Panel as="button" icon="task" title="タスク" className="s-tile home-tasks" id="home-tasks" onClick={go}
      label={`タスク: 今日 ${today}件${doing ? `、着手中 ${doing}件` : ''}${overdue ? `、期限切れ ${overdue}件` : ''}。一覧を開く`}>
      <span className="s-tv">{today}<small>件</small></span>
      <span className="s-tt">今日のタスク</span>
      <span className={'s-tf' + (overdue ? ' red' : '')}>
        {!!doing && <span className="doing home-tasks-doing">{`着手中 ${doing}件`}</span>}
        {overdue ? `期限切れ ${overdue}件` : '期限切れはありません'}
      </span>
    </Panel>
  );
}
