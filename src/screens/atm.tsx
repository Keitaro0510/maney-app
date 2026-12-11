// ATM の入力と引き出し履歴（D20 の 4・D50）。引き出しは withdrawals の行を直接読み書きする（D47 の手順1）
import { useState } from 'react';
import { rowsOf, saveRows } from '../sync.ts';
import { getToday } from '../dates.ts';
import { deleteWithdrawal, insertWithdrawal, recentWithdrawals } from '../withdrawals.ts';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import { Modal, type ModalOpen } from '../react/parts.tsx';

const wdStore = createStore<ModalOpen<null>>({ open: false, seq: 0, params: null });
/** ATM で引き出す画面を開く */
export function openWd(): void { wdStore.set(s => ({ open: true, seq: s.seq + 1, params: null })); }
const closeWd = (): void => wdStore.set(s => (s.open ? { ...s, open: false } : s));

export function AtmModal() {
  const s = useStore(wdStore);
  return <Modal id="wd-mbg" open={s.open} seq={s.seq}><AtmPad key={s.seq} /></Modal>;
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '000', '0'];

function AtmPad() {
  const [text, setText] = useState('');
  const key = (v: string): void => setText(t => (t.length >= 8 || (!t && (v === '0' || v === '000')) ? t : t + v));
  const withdraw = (): void => {
    const amount = parseInt(text) || 0;
    if (!amount) return;
    if (!saveRows([insertWithdrawal(rowsOf('withdrawals'), { id: crypto.randomUUID(), date: getToday(), amount })])) return;
    closeWd();
  };
  return <>
    <h3>ATMで現金を引き出す</h3>
    <div className="amount-display" id="wd-display" aria-live="polite">{'¥' + (parseInt(text) || 0).toLocaleString()}</div>
    <div className="numpad">
      {KEYS.map(k => <button key={k} type="button" className="numkey" data-atm-key={k} onClick={() => key(k)}>{k}</button>)}
      <button type="button" className="numkey" data-atm-key="backspace" aria-label="1けた消す" onClick={() => setText(t => t.slice(0, -1))}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h11v12H9l-5-6z" /><path d="M12.5 9.5l5 5M17.5 9.5l-5 5" /></svg></button>
    </div>
    <div className="ldg-sheet-actions"><button type="button" className="btn" data-atm-action="close" onClick={closeWd}>キャンセル</button><button type="button" className="btn primary" data-atm-action="withdraw" onClick={withdraw}>引き出す</button></div>
  </>;
}

function delWd(id: string): void {
  if (!rowsOf('withdrawals').some(w => w.id === id)) return; // 一覧が古かった
  saveRows([deleteWithdrawal(id)]);
}

/** 設定の「ATM引き出し履歴」 */
export function WdHist() {
  useAppState();
  const list = recentWithdrawals(rowsOf('withdrawals'));
  return (
    <div id="wd-hist">
      {!list.length ? <div className="empty">引き出し履歴なし</div> : list.map(w => (
        <div key={w.id} className="wd-hist-item"><span style={{ color: 'var(--color-text-secondary)' }}>{w.date}</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><span style={{ color: '#3C3489', fontWeight: 600 }}>{`-¥${w.amount.toLocaleString()}`}</span>
            <button className="btn sm del" data-atm-id={w.id} onClick={() => delWd(w.id)}>削除</button></div></div>
      ))}
    </div>
  );
}
