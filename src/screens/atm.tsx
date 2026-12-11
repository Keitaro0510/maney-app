// ATM で引き出すシートと、引き出した記録（D20 の 4・D50・D51）。引き出しは withdrawals の行を直接読み書きする（D47 の手順1）
// シートは見本 docs/design/ios-mock.html の「ATM で引き出す」（数字キー・よく使う額・口座の残高）。記録は設定の「ATM で引き出した記録」のページ
import { useEffect, useState } from 'react';
import { rowsOf, saveRows } from '../sync.ts';
import { getToday, ds2d } from '../dates.ts';
import { estimateAcct } from '../home.ts';
import { deleteWithdrawal, insertWithdrawal, recentWithdrawals } from '../withdrawals.ts';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import { ActionButton, AmountDisplay, BottomSheet, Group, Keypad, fmt, padNext } from '../react/parts.tsx';
import { mdw } from './cards.tsx';

const wdStore = createStore<{ open: boolean; seq: number }>({ open: false, seq: 0 });
/** ATM で引き出すシートを開く（ホームの ATM のボタン・設定の「ATM で引き出した記録」から） */
export function openWd(): void { wdStore.set(s => ({ open: true, seq: s.seq + 1 })); }
const closeWd = (): void => wdStore.set(s => (s.open ? { ...s, open: false } : s));

/** ATM で引き出すシート（数字キーで額を入れる。キーボードは出さない） */
export function AtmModal() {
  const s = useStore(wdStore);
  return <BottomSheet open={s.open} onClose={closeWd} title="ATM で引き出す" id="wd-sheet"><AtmPad key={s.seq} /></BottomSheet>;
}

const PRESETS = [5000, 10000, 20000];

function AtmPad() {
  useAppState();
  const [text, setText] = useState('');
  const amount = Number(text) || 0;
  const withdraw = (): void => {
    if (!amount) return;
    if (!saveRows([insertWithdrawal(rowsOf('withdrawals'), { id: crypto.randomUUID(), date: getToday(), amount })])) return;
    closeWd();
  };
  // パソコンでは、数字と Backspace・Enter のキーでも入れられる（入力欄・ボタンにいるときの Enter は、そちらに任せる）
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!wdStore.get().open || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      if (/^[0-9]$/.test(e.key)) { setText(v => padNext(v, e.key)); e.preventDefault(); }
      else if (e.key === 'Backspace') { setText(v => padNext(v, 'del')); e.preventDefault(); }
      else if (e.key === 'Enter' && t?.tagName !== 'BUTTON') { e.preventDefault(); document.getElementById('wd-go')?.click(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="k-body">
      <AmountDisplay value={text} id="wd-display" />
      <div className="k-pre">
        {PRESETS.map(v => <button key={v} type="button" className="btn tinted sm" data-preset={v} onClick={() => setText(String(v))}>{`¥${fmt(v)}`}</button>)}
      </div>
      <p className="foot k-note">口座の残高（推定） <span className="num">{`¥${fmt(estimateAcct())}`}</span> から引きます</p>
      <Keypad onKey={k => setText(v => padNext(v, k))} />
      <button type="button" className="btn filled k-go" id="wd-go" disabled={!amount} onClick={withdraw}>引き出す</button>
    </div>
  );
}

const wdEditStore = createStore(false);
/** 「ATM で引き出した記録」のページの右上（編集・完了）。編集の間だけ、記録を消すボタンを出す */
export function WdEditButton() {
  useAppState();
  const on = useStore(wdEditStore);
  if (!rowsOf('withdrawals').length) return null;
  return <button type="button" className="gpill" id="wd-edit" aria-pressed={on} onClick={() => wdEditStore.set(v => !v)}>{on ? '完了' : '編集'}</button>;
}
/** 編集をやめる（ページを閉じたとき） */
export const endWdEdit = (): void => wdEditStore.set(false);

function delWd(id: string): void {
  if (!rowsOf('withdrawals').some(w => w.id === id)) return; // 一覧が古かった
  saveRows([deleteWithdrawal(id)]);
}

/** 設定の「ATM で引き出した記録」（新しい10件。下に ATM で引き出すボタン） */
export function WdHist() {
  useAppState();
  const editing = useStore(wdEditStore);
  const all = rowsOf('withdrawals'), list = recentWithdrawals(all);
  return <>
    {list.length
      ? <Group id="wd-hist" foot={all.length > list.length ? `新しい${list.length}件を出しています` : undefined}>
        {list.map(w => {
          const day = mdw(ds2d(w.date));
          return (
            <div key={w.id} className="row wd-hist-item">
              <span className="grow">{day}</span>
              <span className="num">{`¥${fmt(w.amount)}`}</span>
              {editing && <button type="button" className="set-del" data-atm-id={w.id} aria-label={`${day}の ¥${fmt(w.amount)} を消す`} onClick={() => delWd(w.id)}>消す</button>}
            </div>
          );
        })}
      </Group>
      : <p className="empty" id="wd-hist">まだ引き出した記録はありません</p>}
    <p className="foot">現金の支出は、ATM で引き出したときに口座から引きます。</p>
    <ActionButton icon="yen" className="full" id="wd-open" onClick={openWd}>ATM で引き出す</ActionButton>
  </>;
}
