// 毎月のお金の画面（D14・D20 の 7・D50）。行は DB の形で読み書きする。計算は src/monthly.ts
import { useRef, useState } from 'react';
import { state } from '../state.ts';
import { currentRows, saveRows } from '../sync.ts';
import { getToday } from '../dates.ts';
import { activeInMonth } from '../money.ts';
import * as monthly from '../monthly.ts';
import { toast } from '../ui.ts';
import { sw } from '../navigation.ts';
import { ldgTab } from './ledger.tsx';
import type { MonthlyRow } from '../monthly.ts';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import { CloseIcon, Sheet } from '../react/parts.tsx';

export function monthlyRows(): MonthlyRow[] { return state.server ? (currentRows().fixed_costs || []) as unknown as MonthlyRow[] : []; }
const findMonthly = (id: string | null): MonthlyRow | undefined => monthlyRows().find(r => r.id === id);
// その月に数えるもの（期間の外の月は数えない。D14）
export function monthlyRowsIn(y: number, m: number): MonthlyRow[] { return monthlyRows().filter(r => activeInMonth(r, y, m)); }

// 払い方の文字
export function monthlyPayLabel(r: MonthlyRow): string {
  if (r.kind === 'income') return '口座に入金';
  if (r.payment_method === 'bank') return '口座から引き落とし';
  if (r.payment_method === 'cash') return '現金で払う';
  const card = (currentRows().cards || []).find(c => c.id === r.card_id);
  return `${card ? card.name : 'カード'}で払う`;
}
const monthlyYen = (r: MonthlyRow, amount = r.amount): string => `${r.kind === 'income' ? '+' : '-'}¥${amount.toLocaleString()}`;

/** 家計簿のタブの「毎月のお金」を開く（設定と、保存したときの知らせから） */
export function openMonthlyTab(): void { sw('ledger'); ldgTab('monthly'); }

// ---------- 家計簿のタブの「毎月のお金」 ----------
export function MonthlyTab() {
  useAppState();
  const rows = monthlyRows();
  if (!rows.length) {
    return (
      <div id="monthly-list">
        <div className="card monthly-empty">
          <p className="monthly-empty-title">毎月のお金はまだありません</p>
          <p className="empty">上の「毎月のお金を入れる」か、支出・収入を記録するときの「毎月くり返す」から入れられます</p>
        </div>
      </div>
    );
  }
  const g = monthly.groups(rows, getToday());
  const section = (title: string, list: MonthlyRow[]) => (
    <section className="card monthly-section">
      <h2 className="tape-label bleed monthly-section-title">{title}</h2>
      {list.map(r => <MonthlyRowView key={r.id} r={r} />)}
    </section>
  );
  return (
    <div id="monthly-list">
      {!!g.active.length && section('続いているもの', g.active)}
      {!!g.future.length && section('これから始まるもの', g.future)}
      {!!g.ended.length && (
        <details className="card monthly-section monthly-ended">
          <summary>{`やめたもの（${g.ended.length}件）`}</summary>
          <div className="monthly-note">やめる前の月の分は、残高の計算に入ったままです</div>
          {g.ended.map(r => <MonthlyRowView key={r.id} r={r} />)}
        </details>
      )}
    </div>
  );
}

// 一覧の1行。押すと、その1つの画面を開く
function MonthlyRowView({ r }: { r: MonthlyRow }) {
  const ref = useRef<HTMLButtonElement>(null);
  const sub = [`毎月${r.day}日`, monthlyPayLabel(r), monthly.periodLabel(r)].filter(Boolean).join('・');
  return (
    <button ref={ref} type="button" className="monthly-row" onClick={() => openMonthlySheet(r.id, ref.current)}>
      <span className="monthly-body">
        <span className="monthly-name">{r.name}</span>
        <span className="monthly-sub">{sub}</span>
      </span>
      <span className={`monthly-amount ${r.kind === 'income' ? 'in' : 'out'}`}>{monthlyYen(r)}</span>
      <span className="row-go" aria-hidden="true"></span>{/* 押すと開くしるし（小さいシール） */}
    </button>
  );
}

// ---------- 1つを押したときの画面 ----------
const sheetStore = createStore<{ open: boolean; seq: number; opener?: HTMLElement | null; id: string | null }>({ open: false, seq: 0, id: null });
function openMonthlySheet(id: string, opener: HTMLElement | null): void {
  if (!findMonthly(id)) return;
  sheetStore.set(s => ({ open: true, seq: s.seq + 1, opener, id }));
}
const closeMonthlySheet = (): void => sheetStore.set(s => (s.open ? { ...s, open: false } : s));

export function MonthlySheet() {
  useAppState();
  const s = useStore(sheetStore);
  const r = findMonthly(s.id);
  return (
    <Sheet open={s.open} opener={s.opener} onClose={closeMonthlySheet} className="sheet" id="monthly-sheet" aria-labelledby="monthly-sheet-title">
      <div className="sheet-head">
        <h2 id="monthly-sheet-title">{r?.name || ''}</h2>
        <button type="button" className="icon-btn" aria-label="閉じる" data-monthly-action="close" onClick={closeMonthlySheet}><CloseIcon /></button>
      </div>
      {r && <MonthlySheetBody key={s.seq} r={r} />}
    </Sheet>
  );
}

function MonthlySheetBody({ r }: { r: MonthlyRow }) {
  const [amountText, setAmountText] = useState('');
  const [err, setErr] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const today = getToday();
  const status = monthly.status(r, today);
  const now = monthly.monthOf(today), next = monthly.addMonths(now, 1), last = monthly.addMonths(now, -1);
  const label = monthly.monthLabel;
  // 来月から金額を変える（来月も数えるものだけ）
  const canChange = monthly.canChangeAmount(r, today);
  // やめる（今月まで・先月まで）。始まる月より前にはできない
  const stopThis = monthly.stopMonth(r, today, 'this'), stopLast = monthly.stopMonth(r, today, 'last');

  const changeAmount = (): void => {
    const row = findMonthly(r.id);
    if (!row) { closeMonthlySheet(); return; }
    const amount = parseInt(amountText, 10);
    if (!(amount > 0)) { setErr(true); inputRef.current?.focus(); return; }
    const newId = crypto.randomUUID();
    const changes = monthly.changeAmountChanges(row, today, amount, { newId: () => newId, position: monthly.nextPosition(monthlyRows()) });
    closeMonthlySheet();
    if (!saveRows(changes)) return;
    // 元に戻す: 作った行を消し、元の行を戻す
    const undo = changes.length === 1
      ? [{ table: 'fixed_costs', action: 'update', id: row.id, row: { amount: row.amount } }]
      : [{ table: 'fixed_costs', action: 'delete', id: newId }, { table: 'fixed_costs', action: 'update', id: row.id, row: { end_month: row.end_month } }];
    toast(`「${row.name}」を ¥${amount.toLocaleString()} にしました`, { actionLabel: '元に戻す', onAction: () => saveRows(undo) });
  };

  const stop = (which: 'this' | 'last'): void => {
    const row = findMonthly(r.id);
    if (!row) { closeMonthlySheet(); return; }
    const end = monthly.stopMonth(row, today, which);
    if (!end) return;
    closeMonthlySheet();
    if (!saveRows([{ table: 'fixed_costs', action: 'update', id: row.id, row: { end_month: end } }])) return;
    toast(`「${row.name}」を${monthly.monthLabel(end).replace(/^\d+年/, '')}までにしました`, {
      actionLabel: '元に戻す', onAction: () => saveRows([{ table: 'fixed_costs', action: 'update', id: row.id, row: { end_month: row.end_month } }]),
    });
  };

  // 削除（まちがえて作ったとき。前の月の分も消える）。消したあと数秒「元に戻す」を出す（D14）
  const remove = (): void => {
    const row = findMonthly(r.id);
    closeMonthlySheet();
    if (!row) return;
    if (!saveRows([{ table: 'fixed_costs', action: 'delete', id: row.id }])) return;
    toast(`「${row.name}」を消しました`, {
      actionLabel: '元に戻す',
      onAction: () => { if (!findMonthly(row.id)) saveRows([{ table: 'fixed_costs', action: 'insert', id: row.id, row: monthly.restoreRow(row) }]); },
    });
  };

  return <>
    <div className="monthly-info" id="monthly-sheet-info">
      <div className={`monthly-info-amount ${r.kind === 'income' ? 'in' : 'out'}`}>{monthlyYen(r)}</div>
      <div>{[`毎月${r.day}日`, monthlyPayLabel(r)].join('・')}</div>
      <div>{monthly.periodLabel(r) || '前から続いています'}</div>
    </div>
    {/* 終わったもの・これから始まるものの説明 */}
    <div className="monthly-state" id="monthly-state" hidden={status === 'active'}>
      {status === 'ended' ? `${label(r.end_month!)}でやめました。` : status === 'future' ? `${label(r.start_month!)}から数えます。` : ''}
    </div>
    <section className="monthly-part" id="monthly-amount-part" hidden={!canChange}>
      <h3 id="monthly-amount-title">{status === 'future' ? '金額を変える' : `来月（${label(next).replace(/^\d+年/, '')}）から金額を変える`}</h3>
      <div className="monthly-amount-form">
        <input ref={inputRef} className="write" id="monthly-new-amount" type="number" inputMode="numeric" min="1" placeholder="新しい金額" aria-labelledby="monthly-amount-title" aria-describedby="monthly-amount-hint monthly-amount-err"
          value={amountText} onChange={e => setAmountText(e.currentTarget.value)} />
        <button type="button" className="ui-btn primary" data-monthly-action="change-amount" onClick={changeAmount}>変える</button>
      </div>
      <div className="monthly-hint" id="monthly-amount-hint">{status === 'future' ? 'まだ始まっていないので、そのまま金額を直します' : '今月までは、今の金額のまま数えます'}</div>
      <div className="form-err" id="monthly-amount-err" role="alert" hidden={!err}>金額を入れてください</div>
    </section>
    <section className="monthly-part" id="monthly-stop-part" hidden={status !== 'active'}>
      <h3>やめる</h3>
      <div className="monthly-stop-btns">
        <button type="button" className="ui-btn" id="monthly-stop-this" data-monthly-action="stop-this" disabled={!stopThis || r.end_month === stopThis} onClick={() => stop('this')}>{`今月（${label(now).replace(/^\d+年/, '')}）まで`}</button>
        <button type="button" className="ui-btn" id="monthly-stop-last" data-monthly-action="stop-last" disabled={!stopLast} onClick={() => stop('last')}>{`先月（${label(last).replace(/^\d+年/, '')}）まで`}</button>
      </div>
      <div className="monthly-hint" id="monthly-stop-hint">{!stopLast ? '今月から始めたので、先月までにはできません。まちがえて作ったときは、下の「削除」を使ってください' : 'やめても、それまでの月の分は数えたままです'}</div>
    </section>
    <section className="monthly-part">
      <button type="button" className="ui-btn danger" data-monthly-action="delete" onClick={remove}>削除</button>
      <div className="monthly-hint">まちがえて作ったときだけ。前の月の分も計算から消えます</div>
    </section>
  </>;
}

// ---------- 記録の画面の「毎月くり返す」 ----------
// rule: { name, amount, dateKey, kind, payment_method, card_id }。保存できたら true
export function saveMonthlyFromLedger(rule: monthly.RuleInput): boolean {
  const ok = saveRows([{ table: 'fixed_costs', action: 'insert', id: crypto.randomUUID(), row: monthly.newRule(rule, monthly.nextPosition(monthlyRows())) }]);
  if (!ok) return false;
  toast(`「${rule.name}」を毎月のお金に入れました`, { actionLabel: '見る', onAction: openMonthlyTab });
  return true;
}

// カードを消したとき: そのカードで払う毎月のお金は、来月から口座からの引き落としにする（今月まではカードのまま）。
// カードを削除済みにする変更と同じ1回の保存に入れるので、変更の列を返す
export function monthlyOffCardChanges(cardId: string): monthly.Change[] {
  let position = monthly.nextPosition(monthlyRows());
  return monthlyRows()
    .filter(r => r.card_id === cardId && monthly.canChangeAmount(r, getToday()))
    .flatMap(r => monthly.changeFromNextMonthChanges(r, getToday(), { payment_method: 'bank', card_id: null },
      { newId: () => crypto.randomUUID(), position: position++ }));
}
