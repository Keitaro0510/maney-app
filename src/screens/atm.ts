// ATM の入力と引き出し履歴（D20 の 4）。引き出しは互換の st を通さず、withdrawals の行を直接読み書きする（D47 の手順1）
import { renderHome } from './home.ts';
import { rowsOf, saveRows } from '../sync.ts';
import { getToday } from '../dates.ts';
import { elementById, escapeHtml } from '../ui.ts';
import { deleteWithdrawal, insertWithdrawal, recentWithdrawals } from '../withdrawals.ts';

let wdStr = '';
export function openWd(): void { wdStr = ''; updWd(); elementById('wd-mbg').classList.add('open'); }
export function closeWd(): void { elementById('wd-mbg').classList.remove('open'); }
export function nk(v: string): void { if (wdStr.length >= 8) return; if (!wdStr && (v === '0' || v === '000')) return; wdStr += v; updWd(); }
export function nd(): void { wdStr = wdStr.slice(0, -1); updWd(); }
export function updWd(): void { elementById('wd-display').textContent = '¥' + (parseInt(wdStr) || 0).toLocaleString(); }
export function doWd(): void {
  const amount = parseInt(wdStr) || 0; if (!amount) return;
  if (!saveRows([insertWithdrawal(rowsOf('withdrawals'), { id: crypto.randomUUID(), date: getToday(), amount })])) return;
  closeWd(); renderHome(); renderWdHist();
}
export function renderWdHist(): void {
  const el = document.getElementById('wd-hist'); if (!el) return;
  const list = recentWithdrawals(rowsOf('withdrawals'));
  if (!list.length) { el.innerHTML = '<div class="empty">引き出し履歴なし</div>'; return; }
  el.innerHTML = list.map(w => `<div class="wd-hist-item"><span style="color:var(--color-text-secondary)">${w.date}</span><div style="display:flex;align-items:center;gap:8px"><span style="color:#3C3489;font-weight:600">-¥${w.amount.toLocaleString()}</span><button class="btn sm del" data-atm-id="${escapeHtml(w.id)}">削除</button></div></div>`).join('');
}
export function delWd(id: string): void {
  if (!rowsOf('withdrawals').some(w => w.id === id)) return renderWdHist();
  if (!saveRows([deleteWithdrawal(id)])) return;
  renderHome(); renderWdHist();
}

/** 入力画面と描き直される履歴のボタンを登録する。 */
export function bindAtmControls(): void {
  elementById('wd-mbg').addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    const key = event.target.closest<HTMLElement>('[data-atm-key]');
    if (key) {
      if (key.dataset.atmKey === 'backspace') nd();
      else if (key.dataset.atmKey) nk(key.dataset.atmKey);
      return;
    }
    const action = event.target.closest<HTMLElement>('[data-atm-action]')?.dataset.atmAction;
    if (action === 'close') closeWd();
    else if (action === 'withdraw') doWd();
  });
  elementById('wd-hist').addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    const id = event.target.closest<HTMLElement>('[data-atm-id]')?.dataset.atmId;
    if (id) delWd(id);
  });
}
