// 会社の予定をまとめて貼るシート（D55 の2つ目）。「PC で貼る」は会社の PC のページ（paste.html）に入れる番号、「ここに貼る」はこの画面で貼る
// 読み取りは src/paste-parse.ts、読み書きは src/calendars.ts。見た目は見本 docs/design/ios-mock.html の pasteBody。CSS は src/styles/screens/paste.css
import { useEffect, useRef, useState } from 'react';
import { calendarStore, createPasteCode, loadCalendars, pasteCodeStatus, replaceEvents, type PasteCodeStatus } from '../calendars.ts';
import { getToday } from '../dates.ts';
import { dayLabel, dropLine, missingText, pasteState, requestText, sameList, toEvents } from '../paste-parse.ts';
import { state } from '../state.ts';
import { createStore } from '../store.ts';
import type { CalendarRow } from '../rows.ts';
import { useStore } from '../react/store.ts';
import { BottomSheet, Icon, SmallSeg } from '../react/parts.tsx';
import { CopyButton, PasteBad, PasteDays, selectLine } from '../react/paste-view.tsx';
import { showCalendarDay } from './calendar.tsx';

const sheetStore = createStore<{ open: boolean; seq: number; id: string }>({ open: false, seq: 0, id: '' });
export const openPasteSheet = (id: string): void => sheetStore.set(s => ({ open: true, seq: s.seq + 1, id }));
const closePasteSheet = (): void => sheetStore.set(s => (s.open ? { ...s, open: false } : s));

interface Done { from: string; to: string; deleted: number; inserted: number }
type Where = 'pc' | 'here';
const WHERE = [{ value: 'pc', label: 'PC で貼る' }, { value: 'here', label: 'ここに貼る' }] as const;

export function PasteSheet() {
  const s = useStore(sheetStore), { data } = useStore(calendarStore);
  const calendar = data?.calendars.find(c => c.id === s.id), last = useRef(calendar);
  if (calendar) last.current = calendar; // 閉じる動きの間も、名前を出しておく
  const c = calendar ?? last.current;
  return (
    <BottomSheet open={s.open} onClose={closePasteSheet} id="paste-sheet" title={`${c?.name ?? ''} の予定を貼る`}>
      {c && <PasteBody key={s.seq} seq={s.seq} calendar={c} />}
    </BottomSheet>
  );
}

function PasteBody({ seq, calendar }: { seq: number; calendar: CalendarRow }) {
  const [where, setWhere] = useState<Where>('pc');
  const [done, setDone] = useState<Done | null>(null);
  if (done) return (
    <div className="sh-body">
      <div className="p-ok" role="status">
        <span className="ok"><Icon name="check" /></span>
        <h3>{dayLabel(done.from, getToday())}〜{dayLabel(done.to, getToday())} を<br />入れ替えました</h3>
        <p>{calendar.name}・{done.deleted > 0 && `前の${done.deleted}件 → `}{done.inserted}件</p>
      </div>
      <button type="button" className="btn filled k-go p-wide" onClick={() => { closePasteSheet(); showCalendarDay(done.from); }}>カレンダーで見る</button>
      <button type="button" className="btn p-wide" onClick={closePasteSheet}>閉じる</button>
    </div>
  );
  const seg = <SmallSeg id="paste-where" label="貼る場所" options={WHERE} value={where} onChange={setWhere} />;
  return where === 'pc' ? <PasteCode seg={seg} calendar={calendar} onDone={setDone} /> : <PasteHere seg={seg} seq={seq} calendar={calendar} onDone={setDone} />;
}

// ---------- PC で貼る ----------
/** 出した番号。シートを閉じても時間までは使えるので、開き直したら同じ番号を出す（端末には保存しない）。
 * issueId: 番号ごとの印。dead: 使えない（replaced: 別の端末で新しい番号を出した） */
interface Code { userId: string | undefined; calendarId: string; code: string; until: number; issueId?: string; dead: false | 'expired' | 'replaced' }
const codeStore = createStore<Code | null>(null);
const secondsLeft = (c: Code): number => (c.dead ? 0 : Math.max(0, Math.ceil((c.until - Date.now()) / 1000)));
const CHECK_EVERY = 5000;
/** アプリを開き直したとき、これより前に使われた番号の結果は出さない（もう見たか、一覧の「入っている期間」で分かる） */
const RECENT_SECONDS = 30 * 60;
/** もう見せた結果（番号の印）。同じ結果を何度も出して、新しい番号を出せなくならないように */
const shown = new Set<string>();

/** 番号を出す。出している途中にもう一度頼まれたら、同じ答えを待つ（2つ目を出すと、1つ目が使えなくなるため）。だめだったら理由を返す */
let issuing: { id: string; result: Promise<string> } | null = null;
function issueCode(id: string): Promise<string> {
  if (issuing?.id === id) return issuing.result;
  const before = issuing?.result, userId = state.currentUser?.id;
  const result = (async () => {
    await before; // 別のカレンダーの番号を出している途中なら、そのあとで出す
    const r = await createPasteCode(id);
    if ('error' in r) return r.error;
    codeStore.set({ userId, calendarId: id, code: r.code, until: Date.now() + r.secondsLeft * 1000, issueId: r.issueId, dead: false });
    return '';
  })();
  const mine = { id, result };
  issuing = mine;
  void result.finally(() => { if (issuing === mine) issuing = null; });
  return result;
}

function PasteCode({ seg, calendar, onDone }: { seg: React.ReactNode; calendar: CalendarRow; onDone: (d: Done) => void }) {
  const kept = useStore(codeStore), code = kept?.calendarId === calendar.id && kept.userId === state.currentUser?.id ? kept : null;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);
  const left = code ? secondsLeft(code) : 0;

  const issue = async (): Promise<void> => {
    setBusy(true); setError('');
    setError(await issueCode(calendar.id));
    setBusy(false);
  };
  const finish = (s: Extract<PasteCodeStatus, { state: 'used' }>): void => {
    if (s.issueId) shown.add(s.issueId);
    codeStore.set(null); void loadCalendars(); onDone(s);
  };
  // 開いたとき。前の番号がまだ使えそうなら、そのまま出す（使われたか・切れたかは、すぐ下で確かめる）。
  // 番号がなければ（アプリを開き直したときも）、先に様子を見る。新しい番号を出すと、少し前に PC で入れ替えた結果が消えるため
  useEffect(() => {
    if (code) return;
    void (async () => {
      setBusy(true);
      const s = await pasteCodeStatus();
      if (s?.state === 'used' && s.calendarId === calendar.id && s.issueId && !shown.has(s.issueId) && (s.usedSecondsAgo ?? Infinity) <= RECENT_SECONDS) finish(s);
      else await issue();
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // PC で入れ替わったかを、開いている間だけ確かめる。アプリに戻ってきたときは、すぐ確かめる
  const current = code?.dead ? '' : code?.code ?? '';
  useEffect(() => {
    if (!current) return;
    let alive = true;
    const patch = (v: Partial<Code>): void => codeStore.set(c => (c?.code === current ? { ...c, ...v } : c));
    const check = async (): Promise<void> => {
      if (document.visibilityState !== 'visible') return;
      const s = await pasteCodeStatus();
      if (!alive || !s) return; // つながらないだけなら、番号はまだ使えるかもしれない
      const mine = 'calendarId' in s && s.calendarId === calendar.id, kept = codeStore.get();
      // 前の DB は印を返さないので、そのときは同じ番号とみなす
      const same = s.state === 'waiting' && (!s.issueId || !kept?.issueId || s.issueId === kept.issueId);
      if (s.state === 'waiting' && mine && same) patch({ until: Date.now() + s.secondsLeft * 1000 });
      else if (s.state === 'used' && mine) finish(s);
      else patch({ dead: s.state === 'waiting' || s.state === 'used' ? 'replaced' : 'expired' }); // 別の端末で、ほかの番号を出した・切れた
    };
    void check();
    const poll = setInterval(() => void check(), CHECK_EVERY), second = setInterval(() => tick(n => n + 1), 1000);
    const seen = (): void => void check();
    document.addEventListener('visibilitychange', seen);
    return () => { alive = false; clearInterval(poll); clearInterval(second); document.removeEventListener('visibilitychange', seen); };
  }, [current, calendar.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const url = new URL('paste.html', location.href).href, off = !!code && !left;
  return (
    <div className="sh-body">
      {seg}
      <p className={'pc-n' + (off ? ' off' : '')} id="paste-code" aria-label={code ? `番号 ${[...code.code].join(' ')}` : '番号を出しています'}>
        {code && <><span>{code.code.slice(0, 4)}</span><span>{code.code.slice(4)}</span></>}
      </p>
      <p className={'pc-t' + (off ? ' off' : '')} id="paste-left">{!code ? (busy ? '番号を出しています…' : '') : off ? (code.dead === 'replaced' ? '別の端末で新しい番号を出したので、使えなくなりました' : '時間が切れました') : `あと ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}・1回だけ使えます`}</p>
      {error && <p className="foot wc-err" id="paste-err" role="alert">{error}</p>}
      {left > 0 ? <>
        <div className="group"><ol className="pc-s">
          <li><span>PC でこのページを開く</span><CopyButton id="paste-copy-url" text={url} label="ページの場所をコピー" /><small id="paste-url">{url.replace(/^https?:\/\//, '')}</small></li>
          <li><span>予定を貼って、この番号を入れる</span></li>
        </ol></div>
        <p className="foot">この番号でできるのは、{calendar.name} の予定を入れ替えることだけです。お金やほかの予定は、PC からは見えません。</p>
      </> : (off || error) && <button type="button" className="btn filled k-go p-wide" id="paste-new" disabled={busy} onClick={() => void issue()}>新しい番号を出す</button>}
    </div>
  );
}

// ---------- ここに貼る ----------
function PasteHere({ seg, seq, calendar, onDone }: { seg: React.ReactNode; seq: number; calendar: CalendarRow; onDone: (d: Done) => void }) {
  const { data } = useStore(calendarStore);
  const [text, setText] = useState('');
  const [range, setRange] = useState({ from: '', to: '' }); // 変えたときだけ入る
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const p = pasteState(text, getToday(), range.from, range.to), hide = calendar.store_level === 'busy';
  const write = (v: string): void => { setText(v); setError(''); if (!sameList(text, v, getToday())) setRange({ from: '', to: '' }); };
  const old = data?.events.filter(e => e.calendar_id === calendar.id && e.date >= p.from && e.date <= p.to).length ?? 0;
  const span = `${p.from && dayLabel(p.from, p.today)}〜${p.to && dayLabel(p.to, p.today)}`;
  const why = p.empty ? '' : p.problem ?? `${old ? `${span} の${old}件を、この${p.events.length}件に入れ替えます。` : `${span} に、この${p.events.length}件を入れます。`}${missingText(p)}`;

  const go = async (): Promise<void> => {
    if (p.empty || p.problem || busy) return;
    setBusy(true); setError('');
    const r = await replaceEvents(calendar.id, p.from, p.to, toEvents(p, calendar.store_level));
    if (sheetStore.get().seq !== seq) return;
    setBusy(false);
    if ('error' in r) setError(r.error); else onDone({ from: p.from, to: p.to, ...r });
  };
  const date = (id: string, label: string, key: 'from' | 'to') => (
    <label className="row" htmlFor={id}><span className="grow">{label}</span>
      <input id={id} type="date" value={p[key]} onChange={e => { const v = e.currentTarget.value; setRange(r => ({ ...r, [key]: v })); }} /></label>
  );
  return <>
    <div className="sh-body" inert={busy}>
      {seg}
      <div className="group"><details className="pa">
        <summary><span>会社の Claude へのお願い文</span><CopyButton id="paste-copy-ask" text={requestText(getToday(), !hide)} label="お願い文をコピー" /></summary>
        <pre>{requestText(getToday(), !hide)}</pre>
      </details></div>
      <div className="group">
        <textarea ref={box} id="paste-text" className="p-in" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} aria-label="会社の予定（1行に1件）"
          placeholder={requestText(getToday(), false).split('\n').slice(1, 4).join('\n')} value={text} onChange={e => write(e.currentTarget.value)} />
      </div>
      <PasteBad state={p} onFix={line => selectLine(box, line)} onDrop={line => write(dropLine(text, line))} />
      {p.rows.length > 0 && <>
        <div className="group"><p className="g-l">入れ替える期間</p>{date('paste-from', '最初の日', 'from')}{date('paste-to', '最後の日', 'to')}</div>
        <div className="group p-res"><p className="g-l">読み取った結果 {p.events.length}件</p><PasteDays state={p} hideNames={hide} /></div>
        {hide && <p className="foot">名前は保存しない設定なので、送りません。</p>}
      </>}
    </div>
    <div className="p-go">
      {error && <p className="foot wc-err" id="paste-err" role="alert">{error}</p>}
      <p className="foot" id="paste-why" aria-live="polite">{why}</p>
      <button type="button" className="btn filled k-go" id="paste-go" disabled={p.empty || !!p.problem || busy} onClick={() => void go()}>{busy ? '入れ替えています…' : '入れ替える'}</button>
    </div>
  </>;
}
