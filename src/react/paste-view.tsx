// 貼った会社の予定の、読めない行と、日ごとの一覧（D55 の2つ目）。アプリ（src/screens/calendar-paste.tsx）と、会社の PC のページ（src/paste-main.tsx）が同じものを使う。
// 会社の PC のページにアプリの中身を持ち込まないように、状態・同期・Supabase・ほかの画面の部品は import しない（scripts/check-paste-page.mjs が見張る）
// 見た目は見本 docs/design/ios-mock.html・paste-mock.html。CSS は src/styles/screens/paste.css の .pb・.pl
import { useEffect, useState, type RefObject } from 'react';
import { dayLabel, lineRange, type PasteRow, type PasteState } from '../paste-parse.ts';

/** 読めない行。直す: 欄の中のその行を選ぶ、入れない: その行を欄から消す */
export function PasteBad({ state, onFix, onDrop }: { state: PasteState; onFix: (line: number) => void; onDrop: (line: number) => void }) {
  if (!state.bad.length) return null;
  return (
    <div className="pb">
      <p className="pb-h">読めない行 {state.bad.length}件</p>
      <ul>{state.bad.map(b => (
        <li key={b.line}>
          <q>{b.raw}</q><small>{b.line + 1}行目・{b.why}</small>
          <span className="pb-a">
            <button type="button" onClick={() => onFix(b.line)}>直す</button>
            <button type="button" onClick={() => onDrop(b.line)}>入れない</button>
          </span>
        </li>
      ))}</ul>
    </div>
  );
}

/** 日ごとの一覧。hideNames: 名前を保存しないカレンダーなので、「予定あり」と出す */
export function PasteDays({ state, hideNames }: { state: PasteState; hideNames: boolean }) {
  const { from, to, rows } = state, byDay = new Map<string, PasteRow[]>();
  for (const r of rows) byDay.set(r.date, [...(byDay.get(r.date) ?? []), r]);
  const inside = (ds: string): boolean => ds >= from && ds <= to;
  // 期間が正しくない間（62日より長いなど）も、読めた行は出しておく
  const days = [...new Set([...state.days, ...rows.filter(r => r.kind !== 'none' || inside(r.date)).map(r => r.date)])].sort();
  return (
    <dl className="pl">{days.map(ds => {
      const list = [...(byDay.get(ds) ?? [])].sort((a, b) => (a.start ?? '').localeCompare(b.start ?? '')), out = !inside(ds);
      return (
        <div key={ds} className={out ? 'out' : undefined}>
          <dt>{dayLabel(ds, state.today)}</dt>
          <dd>
            {list.map(r => (r.kind === 'none' ? <p key={r.line} className="no">なし</p>
              : <p key={r.line}><b>{r.kind === 'allday' ? '終日' : `${r.start}〜${r.end}`}</b><span>{hideNames || !r.title ? '予定あり' : r.title}</span></p>))}
            {!list.length && <p className="mis">行がありません</p>}
            {out && <p className="no">期間の外なので、入れません</p>}
          </dd>
        </div>
      );
    })}</dl>
  );
}

/** 欄の中の、その行を選ぶ（そのまま打てば置きかわる） */
export function selectLine(ref: RefObject<HTMLTextAreaElement | null>, line: number): void {
  const el = ref.current;
  if (!el) return;
  el.focus();
  el.setSelectionRange(...lineRange(el.value, line));
  el.scrollTop = Math.max(0, (line - 2) * parseFloat(getComputedStyle(el).lineHeight));
}

/** コピーのボタン。できたかどうかを、ボタンの字で知らせる */
export function CopyButton({ text, id, label }: { text: string; id: string; label: string }) {
  const [said, setSaid] = useState('');
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(''), 1600);
    return () => clearTimeout(t);
  }, [said]);
  const copy = async (): Promise<void> => {
    try { await navigator.clipboard.writeText(text); setSaid('コピーしました'); } catch { setSaid('コピーできません'); }
  };
  return <button type="button" className="pcopy" id={id} aria-label={said ? undefined : label} onClick={e => { e.preventDefault(); void copy(); }}><span aria-live="polite">{said || 'コピー'}</span></button>;
}
