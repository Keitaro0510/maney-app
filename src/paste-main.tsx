// 会社の PC で開くページ（paste.html。D55 の2つ目）。iPhone に出た番号で、1つのカレンダーの予定を入れ替える。それだけができる。
// アプリの起動・ログイン・同期・supabase-js は import しない。この PC には何も保存しない（scripts/check-paste-page.mjs がビルドのたびに確かめる）。
// 見た目は見本 docs/design/paste-mock.html。左に「頼む・貼る」、右に「見比べる・入れ替える」
import './styles/app.css';
import './styles/paste-page.css';
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { dayKey } from './clock.ts';
import { formatCode, isFullCode, openCode, sendEvents, type PasteError } from './paste-client.ts';
import { dayLabel, dropLine, missingText, pasteState, requestText, sameList, toEvents } from './paste-parse.ts';
import { CopyButton, PasteBad, PasteDays, selectLine } from './react/paste-view.tsx';
import type { CalendarLevel } from './rows.ts';

const MESSAGES: Record<PasteError, string> = {
  code: '番号が違うか、時間が切れています。iPhone で新しい番号を出してください',
  offline: 'この PC からは maney につながりません。iPhone の「ここに貼る」を使ってください',
  unknown: '入ったかどうか分かりません。iPhone の画面で確かめてください',
  refused: '入れられませんでした。iPhone の「ここに貼る」を使ってください',
};
type Code = { state: 'none' | 'wait' } | { state: 'ok'; calendar: string; level: CalendarLevel } | { state: 'ng'; error: PasteError };
interface Done { calendar: string; from: string; to: string; deleted: number; inserted: number }

function PastePage() {
  const [names, setNames] = useState(false);
  const [text, setText] = useState('');
  const [range, setRange] = useState({ from: '', to: '' }); // 変えたときだけ入る
  const [typed, setTyped] = useState('');
  const [code, setCode] = useState<Code>({ state: 'none' });
  const [error, setError] = useState<PasteError | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const box = useRef<HTMLTextAreaElement>(null), again = useRef<HTMLButtonElement>(null);
  const asked = useRef(0), checked = useRef(''), sending = useRef(false);
  /** この番号で送ったのに、答えが届かなかった（入ったかもしれない）。文を直しても、番号を打ちかえるまで覚えておく */
  const unsure = useRef(false);

  const today = dayKey(new Date()), p = pasteState(text, today, range.from, range.to), ask = requestText(today, names);
  const hide = code.state === 'ok' && code.level === 'busy', ready = code.state === 'ok' && !p.empty && !p.problem;
  const write = (v: string): void => { setText(v); setError(null); if (!sameList(text, v, today)) setRange({ from: '', to: '' }); };

  // 終わったら、押したボタンがなくなるので「続けて貼る」に、続けるときは貼る欄に、焦点を移す
  const was = useRef(done);
  useEffect(() => { if (was.current !== done) { was.current = done; (done ? again : box).current?.focus({ preventScroll: !!done }); } }, [done]);

  const typeCode = async (raw: string): Promise<void> => {
    const next = formatCode(raw);
    setTyped(next);
    if (next === checked.current) return;
    checked.current = next; setError(null); unsure.current = false;
    const mine = ++asked.current; // 打ちかえたら、前の番号の答えは使わない
    if (!isFullCode(next)) { setCode({ state: 'none' }); return; }
    setCode({ state: 'wait' });
    const r = await openCode(next);
    if (asked.current === mine) setCode('error' in r ? { state: 'ng', error: r.error } : { state: 'ok', ...r });
  };
  // 日本語入力の変換の途中は、打った字のまま出す（ここで整えると、変換とぶつかって別の番号になる）。決まったら整えて確かめる
  const composeCode = (raw: string): void => { asked.current++; checked.current = ''; setTyped(raw); setCode({ state: 'none' }); };
  const go = async (): Promise<void> => {
    if (code.state !== 'ok' || !ready || sending.current) return;
    sending.current = true; setBusy(true); setError(null);
    const { from, to } = p, r = await sendEvents(typed, from, to, toEvents(p, code.level));
    sending.current = false; setBusy(false);
    if ('error' in r) {
      // 答えが届かなかったあとの「番号が使えない」は、前の1回が入っていたしるし（そのあと文を直していても）。番号の誤りと見せない
      const lost = r.error === 'code' && unsure.current;
      if (r.error === 'unknown') unsure.current = true;
      setError(lost ? 'unknown' : r.error);
      if (r.error === 'code') setCode(lost ? { state: 'none' } : { state: 'ng', error: 'code' });
      return;
    }
    asked.current++; checked.current = ''; unsure.current = false;
    setText(''); setRange({ from: '', to: '' }); setTyped(''); setCode({ state: 'none' });
    setDone({ calendar: code.calendar, from, to, ...r });
  };
  const date = (id: string, label: string, key: 'from' | 'to') => (
    <input className="pp-box" type="date" id={id} aria-label={label} value={p[key]} onChange={e => { const v = e.currentTarget.value; setError(null); setRange(r => ({ ...r, [key]: v })); }} />
  );
  const status = code.state === 'ok' ? `${code.calendar} に入れます。名前${code.level === 'busy' ? 'は送りません' : 'も送ります'}`
    : code.state === 'wait' ? '確かめています…' : code.state === 'ng' ? MESSAGES[code.error] : '';
  // 番号の誤りは、番号の横に出している
  const failed = error && error !== 'code' ? MESSAGES[error] : '', missing = missingText(p);

  return (
    <main className="pp">
      <header>
        <svg className="pp-fig" viewBox="0 0 64 70" aria-hidden="true"><ellipse className="sh" cx="32" cy="66.8" rx="11" ry="2.2" /><path className="l" d="M32.84 43.25L32.32 28.26L32.16 26.26M32.32 28.26L26.97 35.49L20.23 41.46M32.32 28.26L38.16 35.1L45.29 40.58M32.84 43.25L31.49 54.67L29.54 66M32.84 43.25L34.79 54.58L36.14 66" /><circle className="l" cx="31.67" cy="19.78" r="6.5" /></svg>
        <div><h1>maney に予定を貼る</h1><p>予定を入れるだけのページです。お金やほかの予定は、ここからは見えません。</p></div>
      </header>
      <div className="pp-cols">
        <div className="pp-col">
          <section className="pp-pn" aria-labelledby="pp-h1">
            <div className="pp-h">
              <h2 id="pp-h1">1. 会社の Claude に頼む</h2>
              <div className="pp-seg" role="radiogroup" aria-label="書かせるもの">
                {([[false, '時刻だけ'], [true, '短い名前も']] as const).map(([v, label]) => <button key={label} type="button" role="radio" aria-checked={names === v} onClick={() => setNames(v)}>{label}</button>)}
              </div>
            </div>
            <div className="pp-ask"><pre id="pp-ask">{ask}</pre><CopyButton key={String(names)} id="pp-copy" text={ask} label="お願い文をコピー" /></div>
          </section>
          <section className="pp-pn" aria-labelledby="pp-h2">
            <div className="pp-h"><h2 id="pp-h2"><label htmlFor="pp-text">2. 出てきた予定を貼る</label></h2></div>
            <textarea ref={box} id="pp-text" className="pp-box" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} disabled={!!done} readOnly={busy}
              placeholder={ask.split('\n').slice(1, 4).join('\n')} value={text} onChange={e => write(e.currentTarget.value)} />
          </section>
        </div>
        <div className="pp-col pp-side">
          {done ? (
            <section className="pp-pn pp-done" role="status">
              <span className="ok"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg></span>
              <h2>{dayLabel(done.from, today)}〜{dayLabel(done.to, today)} を入れ替えました</h2>
              <p>{done.calendar}・{done.deleted > 0 && `前の${done.deleted}件 → `}{done.inserted}件</p>
              <p>このページは、もう閉じて大丈夫です。貼った文は、この PC に残していません。</p>
              <button ref={again} type="button" className="pp-gl" id="pp-again" onClick={() => setDone(null)}>続けて貼る</button>
            </section>
          ) : <>
            <section className="pp-pn" aria-labelledby="pp-h3" inert={busy}>
              <div className="pp-h"><h2 id="pp-h3">読み取った結果</h2>{p.rows.length > 0 && <span>{p.events.length}件</span>}</div>
              <div className="pp-res">
                {p.empty ? <p className="pp-emp">予定を貼ると、ここに日ごとに並びます。</p> : <>
                  <PasteBad state={p} onFix={line => selectLine(box, line)} onDrop={line => write(dropLine(text, line))} />
                  {p.rows.length > 0 && <PasteDays state={p} hideNames={hide} />}
                </>}
              </div>
            </section>
            <section className="pp-pn" aria-labelledby="pp-h4">
              <div className="pp-h"><h2 id="pp-h4">3. 入れ替える</h2></div>
              <div className="pp-fm" inert={busy}>
                <label htmlFor="pp-code">iPhone の番号</label>
                <div className="pp-cd">
                  <input className="pp-box pp-code" id="pp-code" autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} placeholder="7KQ4-M2XP" aria-describedby="pp-code-status" value={typed} 
                    onChange={e => { const v = e.currentTarget.value; if ((e.nativeEvent as InputEvent).isComposing) composeCode(v); else void typeCode(v); }} onCompositionEnd={e => void typeCode(e.currentTarget.value)} />
                  <p id="pp-code-status" role="status" className={code.state === 'ng' ? 'ng' : undefined}>{status}</p>
                </div>
                {p.rows.length > 0 && <>
                  <span id="pp-range">入れ替える期間</span>
                  <div className="pp-dts" role="group" aria-labelledby="pp-range">{date('pp-from', '最初の日', 'from')}<span>〜</span>{date('pp-to', '最後の日', 'to')}</div>
                </>}
              </div>
              <p className="pp-why" id="pp-why" aria-live="polite">
                {p.empty ? '' : p.problem ? <span className="w">{p.problem}</span> : <>
                  {dayLabel(p.from, today)}〜{dayLabel(p.to, today)} を、この{p.events.length}件に入れ替えます。
                  {missing && <span className="w br">{missing}</span>}
                  {code.state === 'none' && !failed && <span className="br">iPhone の番号を入れてください。</span>}
                </>}
              </p>
              {failed && <p className="pp-why w" id="pp-error" role="alert">{failed}</p>}
              <button type="button" className="pp-go" id="pp-go" disabled={!ready || busy} onClick={() => void go()}>{busy ? '入れ替えています…' : '入れ替える'}</button>
            </section>
          </>}
        </div>
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<PastePage />);
