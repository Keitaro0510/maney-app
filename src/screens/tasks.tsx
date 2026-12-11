// タスクの画面（D3・D10・D50）。計算は src/tasks.ts、部品は src/react/parts.tsx。
// - タスクのタブ（#sec-task）: 追加・編集・完了・削除。完了したものは横線で残し、7日たったらいちばん下にたたむ
// - 開いたときの一覧（#task-startup）: 期限切れ・今日・2週間以内。開くたびに出し、「今日は表示しない」で止める
// - ホームの1行（#home-tasks）
// 完了できるのは、タブと開いたときの一覧の2か所だけ（D10）。
// データが変わると、state を読んでいる部品が自分で描き直す（useAppState）ので、描き直しを頼む関数はない
import { Fragment, useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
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
import { planColor } from '../palette.ts';
import type { PlanRow } from '../rows.ts';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import { CheckRow, ChevronRight, CloseIcon, Sheet } from '../react/parts.tsx';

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

/** 明日の日付（今日の次の日） */
function tomorrowKey(): string {
  const [y, m, d] = getToday().split('-').map(Number);
  return dayKey(new Date(y, m - 1, d + 1));
}

/** 完了・完了の取り消し（取り消すと completed_at を空に戻す。D3） */
function setTaskDone(id: string, done: boolean): void {
  if (!findTask(id)) return;
  saveRows([{ table: 'tasks', action: 'update', id, row: { completed_at: done ? new Date().toISOString() : null } }]);
}

/** 一覧の1行。チェックで完了（D3）。右の「>」か名前を押すと編集の画面を開く */
export function TaskRowView({ t }: { t: TaskRow }) {
  const editRef = useRef<HTMLButtonElement>(null);
  const today = getToday();
  const overdue = !t.completed_at && !!t.due_date && calc.daysBetween(today, t.due_date) < 0;
  const memo = (t.memo || '').split('\n')[0];
  // 作成元（Claude が追加・Muse の提案。D46）も、補足に添える
  const sub = [calc.dueLabel(t.due_date, today, !!t.completed_at), memo, rowVia('tasks', t as unknown as Record<string, unknown>)].filter(Boolean).join('　');
  const plan = t.plan_id ? planRows().find(p => p.id === t.plan_id) : undefined;
  const edit = (): void => openTaskSheet(t.id, editRef.current); // 閉じたら「>」に戻す
  return (
    <CheckRow title={t.title} sub={sub} done={!!t.completed_at} onChange={done => setTaskDone(t.id, done)} onBodyClick={edit}
      className={overdue ? 'overdue' : ''}
      end={<button ref={editRef} type="button" className="icon-btn task-edit" aria-label={`「${t.title}」を編集`} onClick={edit}><ChevronRight /></button>}>
      {plan && (
        <div className="task-plan-link">
          <span className="task-plan-dot" style={{ background: planColor(plan.color).dot }} aria-hidden="true"></span>
          <span>{`${md(plan.start_date)} ${plan.title} の準備`}</span>
        </div>
      )}
      {!!t.tags?.length && <div className="task-tags">{t.tags.map(tag => <span key={tag} className="task-tag">{tag}</span>)}</div>}
    </CheckRow>
  );
}

/** 使われているタグを候補に出す。押すと入力欄で付け外しできる */
function TagSuggestions({ id, value, onChange, inputRef }: { id: string; value: string; onChange: (v: string) => void; inputRef: RefObject<HTMLInputElement | null> }) {
  const selected = calc.parseTags(value);
  return (
    <div className="task-tag-suggestions" id={id}>
      {calc.taskTags(taskRows()).map(tag => {
        const on = selected.includes(tag);
        return (
          <button key={tag} type="button" className={`chip task-tag-choice${on ? ' sel' : ''}`} aria-pressed={on}
            onClick={() => { onChange((on ? selected.filter(item => item !== tag) : [...selected, tag]).join('、')); inputRef.current?.focus(); }}>{tag}</button>
        );
      })}
    </div>
  );
}

// ---------- タスクのタブ ----------
export function TaskTab() {
  useAppState();
  const [addDue, setAddDue] = useState<string | null>(null); // 追加するときの期限（'YYYY-MM-DD' か null）
  const [filter, setFilter] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [tagText, setTagText] = useState('');
  const titleRef = useRef<HTMLInputElement>(null);
  const tagsRef = useRef<HTMLInputElement>(null);
  const today = getToday();
  const tomorrow = tomorrowKey();
  const picked = !!addDue && addDue !== today && addDue !== tomorrow;
  const tasks = taskRows();
  const tags = calc.taskTags(tasks);
  const shownFilter = filter && tags.includes(filter) ? filter : null;

  /** 上の欄から追加する（名前と期限とタグだけ。メモはあとから編集で） */
  const add = (event: FormEvent): void => {
    event.preventDefault();
    const name = title.trim();
    if (!name) { titleRef.current?.focus(); return; }
    const ok = saveRows([{ table: 'tasks', action: 'insert', id: crypto.randomUUID(), row: {
      title: name, due_date: addDue, completed_at: null, memo: '', tags: calc.parseTags(tagText), position: calc.nextPosition(tasks),
    } }]);
    if (!ok) return;
    setTitle('');
    setTagText('');
    titleRef.current?.focus(); // 続けて入れられるように
  };

  const dueChip = (due: 'none' | 'today' | 'tomorrow', label: string) => {
    const on = due === 'none' ? !addDue : due === 'today' ? addDue === today : addDue === tomorrow;
    return <button type="button" className={'chip task-chip' + (on ? ' sel' : '')} data-due={due} aria-pressed={on}
      onClick={() => setAddDue(due === 'none' ? null : due === 'today' ? today : tomorrow)}>{label}</button>;
  };

  let list;
  if (!tasks.length) {
    list = (
      <div className="card task-empty">
        <div className="task-empty-title">タスクはまだありません</div>
        <div>上の欄に、やることを書いて「追加」を押してください。期限は、あとから付けられます。</div>
      </div>
    );
  } else {
    const shown = shownFilter ? tasks.filter(task => task.tags?.includes(shownFilter)) : tasks;
    if (!shown.length) list = <div className="card task-filter-empty">{`「${shownFilter}」のタスクはありません`}</div>;
    else {
      const { sections, folded } = calc.groupForTab(shown, today, new Date());
      list = <>
        {sections.map(s => {
          const left = s.tasks.filter(t => !t.completed_at).length;
          return (
            <section key={s.key} className={`card task-section task-${s.key}`}>
              <h2 className="task-section-title">
                {/* まとまりの名前はマステ。期限切れは赤ペンのしま（D45） */}
                <span className={`tape-label bleed${s.key === 'overdue' ? ' late' : ''}`}>{s.title}</span>
                <span className="task-count">{left ? `${left}件` : '済み'}</span>
              </h2>
              {s.tasks.map(t => <TaskRowView key={t.id} t={t} />)}
            </section>
          );
        })}
        {!!folded.length && (
          <details className="card task-folded">
            <summary className="btn sm sumi task-folded-toggle">{`完了したタスク（${folded.length}件）`}</summary>
            <div className="task-folded-note">完了して7日たったタスクです</div>
            {folded.map(t => <TaskRowView key={t.id} t={t} />)}
          </details>
        )}
      </>;
    }
  }

  return <>
    <div className="page-title">タスク</div>
    <form className="task-add" onSubmit={add}>
      <input ref={titleRef} id="task-add-title" className="write task-add-input" placeholder="やることを書く" aria-label="新しいタスクの名前" enterKeyHint="done" autoComplete="off"
        value={title} onChange={e => setTitle(e.currentTarget.value)} />
      <button type="submit" className="ui-btn primary">追加</button>
    </form>
    <div className="task-due-chips" id="task-add-due" role="group" aria-label="新しいタスクの期限">
      <span className="task-due-label">期限</span>
      {dueChip('none', 'なし')}
      {dueChip('today', '今日')}
      {dueChip('tomorrow', '明日')}
      {/* 「日付…」は中に日付の入力欄がある。選んだ日を文字で出す */}
      <label className={'chip task-chip' + (picked ? ' on' : '')} data-due="pick">
        <span className="task-chip-text">{picked && addDue ? calc.dueLabel(addDue, today).replace(/まで.*$/, '') : '日付…'}</span>
        <input type="date" aria-label="期限の日付を選ぶ" value={picked && addDue ? addDue : ''} onChange={e => setAddDue(e.currentTarget.value || null)} />
      </label>
    </div>
    <div className="task-tags-row">
      <label className="task-tags-field" htmlFor="task-add-tags">タグ</label>
      <input ref={tagsRef} id="task-add-tags" className="write task-tags-input" placeholder="仕事、就活など（「、」で区切る）" autoComplete="off"
        value={tagText} onChange={e => setTagText(e.currentTarget.value)} />
    </div>
    <TagSuggestions id="task-add-tag-suggestions" value={tagText} onChange={setTagText} inputRef={tagsRef} />
    <div className="task-filter" id="task-filter" role="group" aria-label="タグでタスクを絞り込む">
      {!!tags.length && <>
        <span className="task-filter-label">タグで絞る</span>
        {[null, ...tags].map(tag => {
          const on = shownFilter === tag;
          return <button key={tag ?? ''} type="button" className={`chip task-tag-choice${on ? ' sel' : ''}`} aria-pressed={on} onClick={() => setFilter(tag)}>{tag || 'すべて'}</button>;
        })}
      </>}
    </div>
    <div id="task-list">{list}</div>
  </>;
}

// ---------- 編集の画面（予定の詳細から、準備のタスクを足すときにも使う。D44） ----------
interface TaskSheetState { open: boolean; seq: number; opener?: HTMLElement | null; id: string | null; planId: string | null }
const taskSheetStore = createStore<TaskSheetState>({ open: false, seq: 0, id: null, planId: null });

export function openTaskSheet(id: string | null, opener?: HTMLElement | null): void {
  const t = findTask(id);
  if (!t) return;
  taskSheetStore.set(s => ({ open: true, seq: s.seq + 1, opener, id: t.id, planId: t.plan_id ? planAnchorId(planRows(), t.plan_id) : null }));
}

/** 新しいタスクを足す画面を開く。planId を渡すと、その予定（のまとまりの初日）の準備のタスクにする */
export function openNewTaskSheet({ planId = null, opener }: { planId?: string | null; opener?: HTMLElement | null } = {}): void {
  if (!state.server) return;
  taskSheetStore.set(s => ({ open: true, seq: s.seq + 1, opener, id: null, planId: planId ? planAnchorId(planRows(), planId) : null }));
}
const closeTaskSheet = (): void => taskSheetStore.set(s => (s.open ? { ...s, open: false } : s));

export function TaskSheet() {
  const s = useStore(taskSheetStore);
  return (
    <Sheet open={s.open} opener={s.opener} onClose={closeTaskSheet} className="sheet" id="task-sheet" aria-labelledby="task-sheet-title">
      <TaskSheetBody key={s.seq} s={s} />
    </Sheet>
  );
}

function TaskSheetBody({ s }: { s: TaskSheetState }) {
  useAppState();
  const t = s.id ? findTask(s.id) : undefined;
  const mode = s.id ? 'edit' : 'new';
  const [title, setTitle] = useState(t?.title || '');
  const [due, setDue] = useState(t?.due_date || '');
  const choices = planChoices(planRows(), getToday(), s.planId);
  const [planId, setPlanId] = useState(s.planId && choices.some(c => c.plan.id === s.planId) ? s.planId : '');
  const [memo, setMemo] = useState(t?.memo || '');
  const [tagText, setTagText] = useState((t?.tags || []).join('、'));
  const [err, setErr] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const tagsRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (s.open && mode === 'new') titleRef.current?.focus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const save = (): void => {
    const name = title.trim();
    if (!name) { setErr(true); titleRef.current?.focus(); return; }
    const fields = {
      title: name, due_date: due || null, memo: memo.trim(), tags: calc.parseTags(tagText),
      plan_id: planId && planRows().some(p => p.id === planId) ? planId : null, // 選んだあとに消えた予定には、ひもづけない
    };
    if (!s.id) {
      if (!saveRows([{ table: 'tasks', action: 'insert', id: crypto.randomUUID(), row: { ...fields, completed_at: null, position: calc.nextPosition(taskRows()) } }])) return;
      closeTaskSheet();
      return;
    }
    if (!findTask(s.id)) { closeTaskSheet(); return; }
    if (!saveRows([{ table: 'tasks', action: 'update', id: s.id, row: fields }])) return;
    closeTaskSheet();
  };

  /** 削除（本当に消す）。消したあと数秒「元に戻す」を出す（D3） */
  const remove = (): void => {
    const row = findTask(s.id);
    closeTaskSheet();
    if (!row) return;
    if (!saveRows([{ table: 'tasks', action: 'delete', id: row.id }])) return;
    const { title: name, due_date, completed_at, memo: note, position, tags, plan_id } = row;
    toast(`「${name}」を消しました`, {
      actionLabel: '元に戻す',
      onAction: () => {
        if (findTask(row.id)) return;
        // ひもづいていた予定が、そのあいだに消えていたら、ひもづけずに戻す
        const plan = plan_id && planRows().some(p => p.id === plan_id) ? plan_id : null;
        saveRows([{ table: 'tasks', action: 'insert', id: row.id, row: { title: name, due_date, completed_at, memo: note, position, tags: tags || [], plan_id: plan } }]);
      },
    });
  };

  return <>
    <div className="sheet-head">
      <h2 id="task-sheet-title">{mode === 'edit' ? 'タスクを編集' : s.planId ? '準備のタスクを足す' : 'タスクを足す'}</h2>
      <button type="button" className="icon-btn" aria-label="閉じる" data-task-action="close" onClick={closeTaskSheet}><CloseIcon /></button>
    </div>
    <div className="fg"><label htmlFor="task-title">やること</label><input ref={titleRef} id="task-title" autoComplete="off" aria-describedby="task-title-err" value={title} onChange={e => setTitle(e.currentTarget.value)} />
      <div className="form-err task-title-err" id="task-title-err" role="alert" hidden={!err}>やることを書いてください</div></div>
    <div className="fg"><label htmlFor="task-due">期限（なくてもよい）</label><input id="task-due" type="date" value={due} onChange={e => setDue(e.currentTarget.value)} />
      <div className="task-sheet-due">
        <button type="button" className="ui-btn sm" data-due="none" onClick={() => setDue('')}>期限なし</button>
        <button type="button" className="ui-btn sm" data-due="today" onClick={() => setDue(getToday())}>今日</button>
        <button type="button" className="ui-btn sm" data-due="tomorrow" onClick={() => setDue(tomorrowKey())}>明日</button>
      </div></div>
    {/* 予定を選ぶ欄。選べるのは、まとまりの初日の予定だけ（何日もある予定は初日にひもづける。D44） */}
    <div className="fg"><label htmlFor="task-plan">予定の準備にする（なくてもよい）</label>
      <select id="task-plan" className="task-plan-select" aria-describedby="task-plan-hint" value={planId} onChange={e => setPlanId(e.currentTarget.value)}>
        <option value="">ひもづけない</option>
        {choices.map(c => <option key={c.plan.id} value={c.plan.id}>{`${c.start === c.end ? mdw(c.start) : `${mdw(c.start)}〜${md(c.end)}`} ${c.plan.title}`}</option>)}
      </select>
      <div className="hint" id="task-plan-hint">選ぶと、その予定の詳細に出ます。何日もある予定は、初日の予定にひもづきます</div></div>
    <div className="fg"><label htmlFor="task-memo">メモ</label><textarea id="task-memo" rows={3} value={memo} onChange={e => setMemo(e.currentTarget.value)}></textarea></div>
    <div className="fg"><label htmlFor="task-tags">タグ <span className="task-tags-hint">複数は「、」で区切る</span></label>
      <input ref={tagsRef} id="task-tags" placeholder="仕事、就活など" autoComplete="off" value={tagText} onChange={e => setTagText(e.currentTarget.value)} />
      <TagSuggestions id="task-edit-tag-suggestions" value={tagText} onChange={setTagText} inputRef={tagsRef} /></div>
    <div className="task-sheet-actions">
      <button type="button" className="ui-btn danger" data-task-action="delete" hidden={mode === 'new'} onClick={remove}>削除</button>
      <span className="spacer"></span>
      <button type="button" className="ui-btn" data-task-action="close" onClick={closeTaskSheet}>キャンセル</button>
      <button type="button" className="ui-btn primary" data-task-action="save" onClick={save}>{mode === 'edit' ? '保存' : '追加'}</button>
    </div>
  </>;
}

// ---------- 開いたときの一覧（D10。ゲームのお知らせのように、開くたびに出す） ----------
interface StartupState {
  open: boolean; seq: number; opener?: HTMLElement | null;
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
  if (document.querySelector('.mbg.open, dialog[open]')) return; // ほかの入力の画面が開いているときは出さない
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
 * 開いたときの一覧を開く（ホームの1行からも開く。opener はそのボタン）。出すタスクは、開いたときに決める。
 * auto: 自動で出したとき。下に「今日は表示しない」を出す。チェックしたら（その時に覚える）、その日はもう自動では出さない
 */
export function openStartupTasks(opener?: HTMLElement | null, { auto = false }: { auto?: boolean } = {}): void {
  const groups = calc.startupGroups(taskRows(), getToday()).map(g => ({ key: g.key, title: g.title, ids: g.tasks.map(t => t.id) }));
  startupStore.set(s => ({ open: true, seq: s.seq + 1, opener, auto, groups }));
}
const closeStartupTasks = (): void => startupStore.set(s => (s.open ? { ...s, open: false } : s));

export function StartupTasks() {
  const s = useStore(startupStore);
  useAppState();
  const d = new Date();
  const now = new Map(taskRows().map(t => [t.id, t]));
  return (
    <Sheet open={s.open} opener={s.opener} onClose={closeStartupTasks} className="sheet task-startup-dialog" id="task-startup" aria-labelledby="task-startup-title">
      <div className="sheet-head">
        <div><h2 id="task-startup-title">今日のタスク</h2><div className="task-startup-date" id="task-startup-date">{`${d.getMonth() + 1}月${d.getDate()}日（${WEEK[d.getDay()]}）`}</div></div>
        <button type="button" className="icon-btn" aria-label="閉じる" data-task-action="close" onClick={closeStartupTasks}><CloseIcon /></button>
      </div>
      <div id="task-startup-list">
        {s.groups.map(g => {
          const rows = g.ids.map(id => now.get(id)).filter((t): t is TaskRow => !!t);
          if (!rows.length) return null;
          return (
            <Fragment key={g.key}>
              <h3 className={`task-startup-group task-${g.key}`}>
                <span className={`tape-label${g.key === 'overdue' ? ' late' : ''}`}>{g.title}</span>
                <span className="task-count">{`${rows.length}件`}</span>
              </h3>
              {rows.map(t => <TaskRowView key={t.id} t={t} />)}
            </Fragment>
          );
        })}
      </div>
      <button type="button" className="ui-btn task-startup-all" data-task-action="all" onClick={() => { closeStartupTasks(); sw('task'); }}>すべてのタスクを見る</button>
      <label className="task-startup-hide" hidden={!s.auto} key={s.seq}>
        <input type="checkbox" id="task-startup-hide" onChange={e => writeStartup('tasksHideDay', e.currentTarget.checked ? getToday() : null)} />
        <span>今日は表示しない</span>
      </label>
    </Sheet>
  );
}

// ---------- ホームの1行（D10） ----------
/** 「タスク　今日 2件　期限切れ 1件 ›」。押すと、開いたときと同じ一覧を開く。どちらも0件なら出さない */
export function HomeTasks() {
  useAppState();
  const ref = useRef<HTMLButtonElement>(null);
  const { today, overdue } = calc.homeSummary(taskRows(), getToday());
  const parts = [today ? `今日 ${today}件` : '', overdue ? `期限切れ ${overdue}件` : ''].filter(Boolean);
  const show = !!(today || overdue);
  return (
    <button ref={ref} type="button" className="btn home-tasks" id="home-tasks" hidden={!show} aria-label={show ? `タスク: ${parts.join('、')}。一覧を開く` : undefined}
      onClick={() => openStartupTasks(ref.current)}>
      {show && <>
        <span className="home-tasks-label">タスク</span>
        <span className="home-tasks-counts">
          {!!today && <span>{`今日 ${today}件`}</span>}
          {!!overdue && <span className="overdue">{`期限切れ ${overdue}件`}</span>}
        </span>
        <span className="home-tasks-more" aria-hidden="true">›</span>
      </>}
    </button>
  );
}
