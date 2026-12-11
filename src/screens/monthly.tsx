// 毎月のお金の画面（D14・D20 の 7・D50・D51）。行は DB の形で読み書きする。計算は src/monthly.ts
// 見た目は見本 docs/design/ios-mock.html の家計簿の「毎月のお金」: 今月のまとめ（入ってくる・出ていく・差し引き）、入ってくるお金・出ていくお金の一覧。
// 1つを押すと、下に浮かぶシート（BottomSheet）で、金額を変える（数字キー）・やめる・削除する
import { useRef, useState } from 'react';
import { state } from '../state.ts';
import { currentRows, saveRows } from '../sync.ts';
import { getToday, getNow } from '../dates.ts';
import { activeInMonth } from '../money.ts';
import * as monthly from '../monthly.ts';
import { toast } from '../ui.ts';
import { sw } from '../navigation.ts';
import { ldgTab, openLedgerModal, usePadKeys } from './ledger.tsx';
import { yen, signed } from './ledger-ink.ts';
import type { MonthlyRow } from '../monthly.ts';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import { Panel, PanelHeading, RowLine, Group, RowLink, ActionButton, GlassButton, BottomSheet, Keypad, AmountDisplay, padNext, Icon, fmt } from '../react/parts.tsx';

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

/** 家計簿のタブの「毎月のお金」を開く（設定と、保存したときの知らせから） */
export function openMonthlyTab(): void { sw('ledger'); ldgTab('monthly'); }

// ---------- 家計簿のタブの「毎月のお金」 ----------
export function MonthlyTab() {
  useAppState();
  const [showEnded, setShowEnded] = useState(false);
  const rows = monthlyRows();
  const now = getNow();
  const g = monthly.groups(rows, getToday());
  const live = [...g.active, ...g.future];
  const ins = live.filter(r => r.kind === 'income'), outs = live.filter(r => r.kind !== 'income');
  const month = monthlyRowsIn(now.getFullYear(), now.getMonth());
  const sumIn = month.filter(r => r.kind === 'income').reduce((a, r) => a + r.amount, 0);
  const sumOut = month.filter(r => r.kind !== 'income').reduce((a, r) => a + r.amount, 0);
  const list = (title: string, items: MonthlyRow[], id: string) => (
    <section className="s-panel" id={id}>
      <PanelHeading title={title} count={`${items.length}件`} />
      {items.map(r => <MonthlyRowView key={r.id} r={r} />)}
    </section>
  );
  return (
    <div id="monthly-list">
      <Panel icon="cal" title={`毎月のお金（${now.getMonth() + 1}月）`} id="monthly-sum">
        <div className="st3 ldg-st3">
          <span><small>入ってくる</small><b className="num plus">+{yen(sumIn)}</b></span>
          <span><small>出ていく</small><b className="num">{yen(-sumOut)}</b></span>
          <span><small>差し引き</small><b className="num">{signed(sumIn - sumOut)}</b></span>
        </div>
      </Panel>
      {!rows.length && (
        <section className="s-panel">
          <PanelHeading title="毎月のお金はまだありません" />
          <p className="ag-empty">下の「毎月のお金を追加」か、記録するときの「毎月くり返す」から入れられます</p>
        </section>
      )}
      {!!ins.length && list('入ってくるお金', ins, 'monthly-in')}
      {!!outs.length && list('出ていくお金', outs, 'monthly-out')}
      {!!g.ended.length && (
        <section className="s-panel" id="monthly-ended">
          <button type="button" className="fold ldg-fold" aria-expanded={showEnded} aria-controls="monthly-ended-list" onClick={() => setShowEnded(v => !v)}>
            <Icon name="chev" /><span className="grow">やめたもの</span><span className="ldg-fold-n">{g.ended.length}件</span>
          </button>
          <div id="monthly-ended-list" hidden={!showEnded}>
            <p className="p-foot ldg-ended-note">やめる前の月の分は、残高の計算に入ったままです</p>
            {g.ended.map(r => <MonthlyRowView key={r.id} r={r} ended />)}
          </div>
        </section>
      )}
      <ActionButton icon="plus" id="ldg-monthly-add" className="full nb" onClick={() => openLedgerModal(undefined, { repeat: true })}>毎月のお金を追加</ActionButton>
      <p className="p-foot">家賃・サブスク・仕送りなど、毎月同じ日に動くお金です。口座の残高の見通しに入ります（家計簿の記録には1件ずつは出ません）。やめた月より前の分は、計算に残ります。</p>
    </div>
  );
}

// 一覧の1行。押すと、その1つのシートを開く
function MonthlyRowView({ r, ended = false }: { r: MonthlyRow; ended?: boolean }) {
  const sub = [`毎月${r.day}日`, monthlyPayLabel(r), monthly.periodLabel(r)].filter(Boolean).join('・');
  const inc = r.kind === 'income';
  return (
    <RowLine className={'monthly-row' + (ended ? ' ldg-ended' : '')} onClick={() => openMonthlySheet(r.id)} label={`${r.name}、${inc ? '入ってくる' : '出ていく'} ${yen(r.amount)}、${sub}。押すと変えられる`}>
      <span className="grow"><span>{r.name}</span><small>{sub}</small></span>
      <span className={'num' + (inc ? ' plus' : '')}>{inc ? '+' : ''}{yen(r.amount)}</span>
      <Icon name="chev" className="i chev" />
    </RowLine>
  );
}

// ---------- 1つを押したときのシート ----------
const sheetStore = createStore<{ open: boolean; seq: number; id: string | null }>({ open: false, seq: 0, id: null });
function openMonthlySheet(id: string): void {
  if (!findMonthly(id)) return;
  sheetStore.set(s => ({ open: true, seq: s.seq + 1, id }));
}
const closeMonthlySheet = (): void => sheetStore.set(s => (s.open ? { ...s, open: false } : s));

export function MonthlySheet() {
  useAppState();
  const s = useStore(sheetStore);
  // 閉じる動きのあいだも中身を出しておく（消した直後など、行がもうないとき）
  const last = useRef<MonthlyRow | undefined>(undefined);
  const found = findMonthly(s.id);
  if (found) last.current = found;
  const r = found ?? last.current;
  // 開くたびに、初めの画面（金額を変える前）に戻す
  const [seq, setSeq] = useState(s.seq);
  const [mode, setMode] = useState<'main' | 'amount'>('main');
  const [amt, setAmt] = useState('');
  if (seq !== s.seq) { setSeq(s.seq); setMode('main'); setAmt(''); }
  const amountMode = mode === 'amount' && !!r;
  return (
    <BottomSheet open={s.open} onClose={closeMonthlySheet} id="monthly-sheet" className="ldg-sheet" title={amountMode ? '金額を変える' : r?.name || ''}
      left={amountMode ? <GlassButton icon="back" label="戻る" id="monthly-amount-back" onClick={() => setMode('main')} /> : undefined}>
      {r && (amountMode
        ? <AmountBody r={r} amt={amt} setAmt={setAmt} />
        : <MainBody r={r} onAmount={() => setMode('amount')} />)}
    </BottomSheet>
  );
}

const shortMonth = (first: string): string => monthly.monthLabel(first).replace(/^\d+年/, '');

function MainBody({ r, onAmount }: { r: MonthlyRow; onAmount: () => void }) {
  const today = getToday();
  const status = monthly.status(r, today);
  const now = monthly.monthOf(today), next = monthly.addMonths(now, 1), lastM = monthly.addMonths(now, -1);
  // 来月から金額を変える（来月も数えるものだけ）
  const canChange = monthly.canChangeAmount(r, today);
  // やめる（今月まで・先月まで）。始まる月より前にはできない
  const stopThis = monthly.stopMonth(r, today, 'this'), stopLast = monthly.stopMonth(r, today, 'last');
  const inc = r.kind === 'income';

  const stop = (which: 'this' | 'last'): void => {
    if (!sheetStore.get().open) return; // 閉じる動きのあいだに、もう一度押されても2回はしない
    const row = findMonthly(r.id);
    if (!row) { closeMonthlySheet(); return; }
    const end = monthly.stopMonth(row, today, which);
    if (!end) return;
    closeMonthlySheet();
    if (!saveRows([{ table: 'fixed_costs', action: 'update', id: row.id, row: { end_month: end } }])) return;
    toast(`「${row.name}」を${shortMonth(end)}までにしました`, {
      actionLabel: '元に戻す', onAction: () => saveRows([{ table: 'fixed_costs', action: 'update', id: row.id, row: { end_month: row.end_month } }]),
    });
  };
  // 削除（まちがえて作ったとき。前の月の分も消える）。消したあと数秒「元に戻す」を出す（D14）
  const remove = (): void => {
    if (!sheetStore.get().open) return;
    const row = findMonthly(r.id);
    closeMonthlySheet();
    if (!row) return;
    if (!saveRows([{ table: 'fixed_costs', action: 'delete', id: row.id }])) return;
    toast(`「${row.name}」を消しました`, {
      actionLabel: '元に戻す',
      onAction: () => { if (!findMonthly(row.id)) saveRows([{ table: 'fixed_costs', action: 'insert', id: row.id, row: monthly.restoreRow(row) }]); },
    });
  };

  return (
    <div className="sh-body ldg-msheet" id="monthly-sheet-info">
      <p className={'k-amt num ldg-mamt' + (inc ? ' plus' : '')}>{inc ? '+' : '−'}<span className="yen">¥</span>{fmt(r.amount)}</p>
      <p className="foot k-note">{[`毎月${r.day}日`, monthlyPayLabel(r)].join('・')}<br />{monthly.periodLabel(r) || '前から続いています'}</p>
      {status !== 'active' && <p className="foot k-note" id="monthly-state">{status === 'ended' ? `${monthly.monthLabel(r.end_month!)}でやめました。` : `${monthly.monthLabel(r.start_month!)}から数えます。`}</p>}
      {canChange && (
        <Group foot={status === 'future' ? 'まだ始まっていないので、そのまま直せます' : `今月までは今の金額のまま、来月（${shortMonth(next)}）から変わります`}>
          <RowLink id="monthly-change" label="金額を変える" value={yen(r.amount)} onClick={onAmount} />
        </Group>
      )}
      {status === 'active' && (
        <Group head="やめる" foot={!stopLast ? '今月から始めたので、先月までにはできません。まちがえて作ったときは、下の「削除」を使ってください' : 'やめても、それまでの月の分は数えたままです'}>
          <button type="button" className="row" id="monthly-stop-this" data-monthly-action="stop-this" disabled={!stopThis || r.end_month === stopThis} onClick={() => stop('this')}><span className="grow">{`今月（${shortMonth(now)}）まで`}</span></button>
          <button type="button" className="row" id="monthly-stop-last" data-monthly-action="stop-last" disabled={!stopLast} onClick={() => stop('last')}><span className="grow">{`先月（${shortMonth(lastM)}）まで`}</span></button>
        </Group>
      )}
      <Group foot="まちがえて作ったときだけ。前の月の分も計算から消えます">
        <button type="button" className="row center red" data-monthly-action="delete" onClick={remove}>削除</button>
      </Group>
    </div>
  );
}

/** 金額を変える（数字キー）。来月から（まだ始まっていなければ、そのまま）変える */
function AmountBody({ r, amt, setAmt }: { r: MonthlyRow; amt: string; setAmt: (v: string | ((c: string) => string)) => void }) {
  const today = getToday();
  const status = monthly.status(r, today);
  const next = monthly.addMonths(monthly.monthOf(today), 1);
  const n = Number(amt) || 0;
  const change = (): void => {
    if (!sheetStore.get().open) return;
    const row = findMonthly(r.id);
    if (!row) { closeMonthlySheet(); return; }
    if (!(n > 0)) return;
    const newId = crypto.randomUUID();
    const changes = monthly.changeAmountChanges(row, today, n, { newId: () => newId, position: monthly.nextPosition(monthlyRows()) });
    closeMonthlySheet();
    if (!saveRows(changes)) return;
    // 元に戻す: 作った行を消し、元の行を戻す
    const undo = changes.length === 1
      ? [{ table: 'fixed_costs', action: 'update', id: row.id, row: { amount: row.amount } }]
      : [{ table: 'fixed_costs', action: 'delete', id: newId }, { table: 'fixed_costs', action: 'update', id: row.id, row: { end_month: row.end_month } }];
    toast(`「${row.name}」を ¥${n.toLocaleString()} にしました`, { actionLabel: '元に戻す', onAction: () => saveRows(undo) });
  };
  usePadKeys(k => setAmt(c => padNext(c, k)), change);
  return (
    <div className="k-body ldg-k">
      <AmountDisplay value={amt} id="monthly-new-amount" />
      <p className="foot k-note" id="monthly-amount-hint">{status === 'future' ? 'まだ始まっていないので、そのまま金額を直します' : `今月までは ${yen(r.amount)} のまま数え、${shortMonth(next)}から新しい金額にします`}</p>
      <Keypad onKey={k => setAmt(c => padNext(c, k))} />
      <button type="button" className="btn filled k-go" data-monthly-action="change-amount" disabled={!(n > 0)} onClick={change}>変える</button>
    </div>
  );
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
