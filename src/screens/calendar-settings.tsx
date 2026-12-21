// 設定の「会社のカレンダー」のページと、足す・直す・消すシート（D55）。読み書きは src/calendars.ts（送信待ちを通らないので、通信が要る）
// 見た目は見本 docs/design/ios-mock.html の workPage・wcBody。CSS は src/styles/screens/settings.css の .wc-
import { useLayoutEffect, useRef, useState } from 'react';
import { calendarStore, calendarProblem, saveCalendar, deleteCalendar, asOf, type CalendarInput } from '../calendars.ts';
import type { CalendarLevel, CalendarRow } from '../rows.ts';
import { allJobs } from '../shifts.ts';
import { PLAN_COLORS, COLOR_NAMES, calendarTone } from '../palette.ts';
import { toast } from '../ui.ts';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import { ActionButton, BottomSheet, GlassButton, Icon, SmallSeg, Switch, cssVars } from '../react/parts.tsx';

/** 設定の一覧の行の右に出す文字 */
export function useWorkLabel(): string {
  const n = useStore(calendarStore).data?.calendars.length;
  return n ? `${n}件` : 'まだ';
}

const levels = (c: CalendarRow): string => [
  c.store_level === 'busy' ? '「予定あり」だけ保存' : '短い名前まで保存',
  c.ai_level === 'busy' ? 'AI には「予定あり」だけ' : 'AI にも名前まで',
  c.visible ? '' : '非表示',
].filter(Boolean).join('・');

export function WorkSection() {
  const { data, stale } = useStore(calendarStore);
  if (!data) return <p className="wc-empty" role="status">{stale ? '読めませんでした。通信できるところで、設定を開き直してください' : '読み込み中…'}</p>;
  return <>
    {data.calendars.length ? (
      <div className="group" id="work-list" style={cssVars({ '--inset': '42px' })}>
        {data.calendars.map(c => (
          <button key={c.id} type="button" className="row two" data-calendar-id={c.id} onClick={() => openWorkSheet(c.id)}>
            <span className="wc-dot" style={cssVars({ '--c': calendarTone(c.color) })} />
            <span className="grow">{c.name}<small>{levels(c)}</small></span>
            <Icon name="chev" className="i chev" />
          </button>
        ))}
      </div>
    ) : <p className="wc-empty">まだありません。仕事ごとに1つ足すと、会議の時間がカレンダーに出て、予定を足すときに重なりを知らせます。</p>}
    <p className="foot">会社の予定の写しです。maney では見るだけで、直すのは会社のカレンダーのほうです。参加者・資料・場所は保存しません。{stale && `（${asOf(data.loadedAt)} 時点）`}</p>
    <ActionButton icon="plus" className="full" id="work-add" onClick={() => openWorkSheet(null)}>カレンダーを足す</ActionButton>
  </>;
}

// ---------- 足す・直す・消すシート ----------
/** asking: 消す前の確かめを出している */
const sheetStore = createStore<{ open: boolean; seq: number; id: string | null; asking: boolean }>({ open: false, seq: 0, id: null, asking: false });
const openWorkSheet = (id: string | null): void => sheetStore.set(s => ({ open: true, seq: s.seq + 1, id, asking: false }));
const closeWorkSheet = (): void => sheetStore.set(s => (s.open ? { ...s, open: false } : s));
const ask = (asking: boolean): void => sheetStore.set(s => ({ ...s, asking }));
// 右上の ✓（シートの上のバー）は、入力の中身（WorkForm）が持つ。押せるか・押したときの保存を、ここで受け渡す
const validStore = createStore(false);
const saveRef: { current: () => void } = { current: () => {} };

export function WorkSheet() {
  const s = useStore(sheetStore), valid = useStore(validStore);
  return (
    <BottomSheet open={s.open} onClose={closeWorkSheet} id="work-sheet" title={s.asking ? 'カレンダーを消す' : s.id ? 'カレンダーを直す' : 'カレンダーを足す'}
      right={s.asking ? undefined : <GlassButton icon="check" tint label="保存" id="wc-save" disabled={!valid} onClick={() => saveRef.current()} />}>
      <WorkForm key={s.seq} id={s.id} asking={s.asking} />
    </BottomSheet>
  );
}

const LEVELS = [{ value: 'busy', label: '「予定あり」だけ' }, { value: 'title', label: '短い名前まで' }] as const;
const NEW: CalendarInput = { name: '', color: 'green', visible: true, store_level: 'busy', ai_level: 'busy', job_id: null };

function WorkForm({ id, asking }: { id: string | null; asking: boolean }) {
  useAppState();
  const { data } = useStore(calendarStore);
  const all = data?.calendars ?? [], saved = all.find(c => c.id === id), others = all.filter(c => c.id !== id);
  const [f, setF] = useState<CalendarInput>(() => (saved
    ? { name: saved.name, color: saved.color, visible: saved.visible, store_level: saved.store_level, ai_level: saved.ai_level, job_id: saved.job_id }
    : { ...NEW, color: PLAN_COLORS.map(c => c.key).filter(k => !all.some(c => c.color === k))[0] || NEW.color }));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const set = (v: Partial<CalendarInput>): void => { setFailed(''); setF(x => ({ ...x, ...v })); };
  const name = f.name.trim();
  const problem = calendarProblem(f, others);
  const events = data?.events.filter(e => e.calendar_id === id) ?? [];
  const lost = saved?.store_level === 'title' && f.store_level === 'busy' ? events.filter(e => e.title).length : 0;
  // 消したバイト先は、今つないでいるときだけ出す
  const jobs = allJobs().filter(j => !j.deleted_at || j.id === f.job_id);

  // 消したあと、シートが閉じる動きの間も、消す前の名前と件数を出しておく
  const gone = useRef({ name: '', count: 0 });
  if (saved) gone.current = { name: saved.name, count: events.length };

  /** 終わるまで、もう一度は押せない。だめなら閉じずに知らせる（書いたものは残る）。うまくいけば、押せないまま閉じる */
  const run = async (task: Promise<string | null>): Promise<void> => {
    setBusy(true); setFailed('');
    const seq = sheetStore.get().seq, error = await task;
    const now = sheetStore.get(), here = now.open && now.seq === seq;
    if (error) { setBusy(false); setFailed(error); if (!here) toast(error); } else if (here) closeWorkSheet(); // 途中でシートを閉じていたら、画面の知らせで伝える
  };
  const valid = !problem && !busy;
  useLayoutEffect(() => { saveRef.current = () => { if (valid) void run(saveCalendar(f, id)); }; validStore.set(valid); });

  // まだ何も書いていないうちは、叱らない。保存できたあと閉じるまでの間も（自分と同じ名前がもうあるため）
  const error = failed || (name && !busy ? problem : '');
  const errorLine = error ? <p className="foot wc-err" id="wc-err" role="alert">{error}</p> : null;

  if (asking && id) return (
    <div className="sh-body">
      <p className="wc-ask">「{gone.current.name}」と、入っている会社の予定 {gone.current.count}件を消します。元に戻せません。</p>
      <p className="foot">会社のカレンダーのほうは、そのまま残ります。</p>
      {errorLine}
      <div className="wc-acts">
        <button type="button" className="btn wc-del" id="wc-delete-yes" disabled={busy} onClick={() => void run(deleteCalendar(id))}>消す</button>
        <button type="button" className="btn tinted" id="wc-delete-no" onClick={() => { setFailed(''); ask(false); }}>キャンセル</button>
      </div>
    </div>
  );
  const example = (level: CalendarLevel): string => `${level === 'busy' ? '予定あり' : '定例'}（${name || '仕事A'}）`;
  return (
    <div className="sh-body">
      <div className="group"><label className="row"><input id="wc-name" className="plain" placeholder="名前（仕事A など）" aria-label="カレンダーの名前" aria-invalid={!!error} aria-describedby={error ? 'wc-err' : undefined}
        autoComplete="off" enterKeyHint="done" value={f.name} onChange={e => set({ name: e.currentTarget.value })}
        onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur(); }} /></label></div>
      {errorLine}
      <p className="foot">カレンダーの名前は AI にも渡ります。社名を出したくないときは、「仕事A」のような名前にしてください。</p>

      <div className="group">
        <p className="pl-g-l" id="wc-color-label">色</p>
        <div className="pl-colors" role="radiogroup" aria-labelledby="wc-color-label">
          {PLAN_COLORS.map(c => <button key={c.key} type="button" role="radio" className="pl-color" style={cssVars({ '--c': calendarTone(c.key) })} data-color={c.key}
            aria-label={COLOR_NAMES[c.key]} aria-checked={f.color === c.key} onClick={() => set({ color: c.key })} />)}
        </div>
      </div>

      <div className="group wc-seg">
        <p className="pl-g-l">maney に保存する範囲</p>
        <SmallSeg id="wc-store" label="maney に保存する範囲" options={LEVELS} value={f.store_level}
          onChange={store_level => set(store_level === 'busy' ? { store_level, ai_level: 'busy' } : { store_level })} />
      </div>
      {lost > 0 && <p className="foot wc-warn" id="wc-warn" role="status">保存すると、入っている名前 {lost}件も消えます。元に戻せません。</p>}
      <div className="group wc-seg">
        <p className="pl-g-l">AI に見せる範囲</p>
        <SmallSeg id="wc-ai" label="AI に見せる範囲" value={f.ai_level} onChange={ai_level => set({ ai_level })}
          options={[LEVELS[0], { value: 'title', label: '名前まで', disabled: f.store_level === 'busy' }]} />
      </div>
      <p className="foot">AI に見せる範囲は、Claude・JARVIS などすべての AI に効きます。{f.store_level === 'busy' && '名前を保存しないときは、AI にも名前は渡りません。'}</p>
      <div className="group">
        <p className="pl-g-l">見え方の例</p>
        <dl className="wc-see" id="wc-see">
          <dt>会社の予定</dt><dd>10:00〜11:00 定例</dd>
          <dt>maney では</dt><dd>{example(f.store_level)}</dd>
          <dt>AI には</dt><dd>{example(f.ai_level)}</dd>
        </dl>
      </div>

      <div className="group"><label className="row" htmlFor="wc-job"><span className="grow">同じ仕事のシフト</span>
        <select id="wc-job" className="plain r" value={f.job_id ?? ''} onChange={e => set({ job_id: e.currentTarget.value || null })}>
          <option value="">なし</option>
          {jobs.map(j => <option key={j.id} value={j.id}>{j.name}</option>)}
        </select></label></div>
      <p className="foot">選ぶと、その仕事の勤務中の会議を、シフトとの重なりに数えません。</p>
      <div className="group"><div className="row"><span className="grow">カレンダーに出す</span><Switch checked={f.visible} onChange={visible => set({ visible })} label="カレンダーに出す" id="wc-visible" /></div></div>
      <p className="foot">出さないときも、予定の重なりは知らせます。</p>
      {id && <button type="button" className="btn wc-del wc-del-go" id="wc-delete" onClick={() => { setFailed(''); ask(true); }}>このカレンダーを消す</button>}
    </div>
  );
}
