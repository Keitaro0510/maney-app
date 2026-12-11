// カードの設定（D20 の 4・D50・D51）。設定の「クレジットカード」のページと、カードを足す・直すシート。請求の計算は src/cards.ts。
// カードと引き落としの実績は、行を直接読み書きする。行の ID で扱う（D47 の手順5）
// 見た目は見本 docs/design/ios-mock.html の cardPage（カードごとのガラスの四角と、実績を入れる一覧）
import { useEffect, useRef, useState, type InputHTMLAttributes, type Ref, type RefObject } from 'react';
import { saveRows, currentRows } from '../sync.ts';
import { viaOf } from '../proposals.ts';
import { gY, gM, gD, addM, monthDate, fmtMD, DAYS } from '../dates.ts';
import { toast } from '../ui.ts';
import {
  activeCards, cardById, cycle, cardCycleForBillMonth, getActualCard, cardBillChanges, cardNameTaken,
  addCardChange, updateCardChange, deleteCardChange, type CardInput,
} from '../cards.ts';
import type { CardRow } from '../rows.ts';
import { monthlyOffCardChanges } from './monthly.tsx';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import { ActionButton, BottomSheet, GlassButton, GlassPill, Group, Icon, Panel, Yen, fmt } from '../react/parts.tsx';

const newId = (): string => crypto.randomUUID();

// ---------- 設定の中で使う小さな部品（ほかの設定のページからも使う） ----------
/** 「11/27（金）」 */
export const mdw = (d: Date): string => `${d.getMonth() + 1}/${d.getDate()}（${DAYS[d.getDay()]}）`;
/** 金額の文字から数字だけを取り出す（「12,000」→「12000」） */
export const digitsOf = (s: string): string => s.replace(/\D/g, '');
/** 金額の欄の値（1,234 の形。0 や空は空） */
const amountText = (n: number | null | undefined): string => (n ? fmt(n) : '');

/**
 * 金額の入力欄（キーボードは数字）。「12,000」と区切って出し、書き終えたら（ほかの所を押したら）区切り直す。
 * 値は、書き終えたとき（change の合図）に、呼ぶ側が digitsOf で読む
 */
export function AmountInput({ inputRef, value, ...attrs }: { inputRef?: Ref<HTMLInputElement>; value: number | null | undefined } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'defaultValue' | 'type'>) {
  return (
    <input ref={inputRef} type="text" inputMode="numeric" autoComplete="off" enterKeyHint="done" defaultValue={amountText(value)} {...attrs}
      onBlur={e => { e.currentTarget.value = amountText(Number(digitsOf(e.currentTarget.value))); }} />
  );
}

/**
 * 書き終えたとき（change の合図。Enter・ほかの所を押したときなど）に fn を呼ぶ。
 * React の onChange は1文字ごとに呼ばれるので、そのつど保存する欄（設定・実績）はこれを使う
 */
export function useCommit<T extends HTMLInputElement | HTMLSelectElement>(fn: (el: T) => void): RefObject<T | null> {
  const ref = useRef<T>(null);
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const handler = (): void => latest.current(el);
    el.addEventListener('change', handler);
    return () => el.removeEventListener('change', handler);
  }, []);
  return ref;
}

// ---------- 設定の「クレジットカード」のページ ----------
/** 締め日と引き落とし日（「月末・翌月27日」）。引き落としは、いつも締めた月の翌月 */
const daysLabel = (c: Pick<CardRow, 'close_day' | 'bill_day'>): string => `${c.close_day >= 28 ? '月末' : `${c.close_day}日`}・翌月${c.bill_day}日`;

/** 設定の「クレジットカード」（カードごとの四角と、引き落としの実績を入れる一覧。下にカードを足すボタン） */
export function CardSection() {
  useAppState();
  const cards = activeCards();
  return <>
    <div id="card-list-sec" className="set-cards">
      {cards.map(card => <CardBlock key={card.id} card={card} />)}
    </div>
    {cards.length
      ? <p className="foot">実際に引き落とされた額を入れると、推定の代わりにその額で残高を計算します。</p>
      : <p className="empty">まだカードはありません。カードを足すと、引き落としの額を残高の見通しに入れます。</p>}
    <ActionButton icon="plus" className="full" id="card-add" onClick={() => openCardEdit(null)}>カードを追加</ActionButton>
  </>;
}

function CardBlock({ card }: { card: CardRow }) {
  const f = cycle(card, 0), c = cycle(card, 1), aF = getActualCard(card.id, f.billY, f.billM);
  const fAmt = aF ? aF.actual_amount : f.amount;
  const via = aF ? viaOf(currentRows(), 'card_bill_actuals', aF.id) : '';
  return (
    <div className="set-card" data-card-id={card.id}>
      <Panel icon="card" title={card.name} right={<GlassPill label={`「${card.name}」を編集`} onClick={() => openCardEdit(card.id)}>編集</GlassPill>}>
        <p className="st-big num"><Yen value={fAmt} /></p>
        <p className="st-sub">
          {`${mdw(new Date(f.billY, f.billM, f.billD))}に口座から引き落とし・`}<b>{aF ? '実額' : '確定'}</b>{`（${fmtMD(f.cs)}〜${fmtMD(f.ce)}の利用）`}
          {via && <small className="set-via">{via}</small>}
        </p>
        <div className="st3 set-st2">
          <span><small>{`その次（${mdw(new Date(c.billY, c.billM, c.billD))}）`}</small><b className="num"><Yen value={c.amount} /></b></span>
          <span><small>締め日・引き落とし</small><b>{daysLabel(card)}</b></span>
        </div>
        <p className="p-foot">{`その次の額は集計中です（${fmtMD(c.cs)}〜${fmtMD(c.ce)}の利用と、カードで払う予定を足した額）。`}</p>
      </Panel>
      <Group head={`${card.name}の引き落としの実績`}><BillHistory card={card} /></Group>
    </div>
  );
}

/** 実績額の欄。書き終えたとき（change）に保存する。確定した額を入れると、ホームのグラフに反映される */
function BillInput({ card, y, m, estimated, value }: { card: CardRow; y: number; m: number; estimated: number; value: number | null }) {
  const ref = useCommit<HTMLInputElement>(el => {
    const current = cardById(card.id);
    if (!current) return; // 一覧が古かった（別の端末などで消えた）
    const changes = cardBillChanges(current, y, m, Number(digitsOf(el.value)) || 0, estimated, newId);
    if (changes.length) saveRows(changes);
  });
  return <AmountInput inputRef={ref} className="in-amt num" placeholder="実績額" aria-label={`${y}年${m + 1}月の引き落としの実績額`}
    value={value} data-card-action="bill-change" data-card-id={card.id} data-year={y} data-month={m} data-estimated={estimated} />;
}

// 引き落とし実績の入力欄。引き落とし日を過ぎた月に加えて、締め日を過ぎて額が確定した月（引き落とし前）も出す。新しい月を上に
function BillHistory({ card }: { card: CardRow }) {
  const billDay = card.bill_day, today = new Date(gY(), gM(), gD()), confirmed = cycle(card, 0);
  const rows = [];
  for (let i = -1; i <= 5; i++) {
    const bm = addM(gY(), gM(), -i), billDate = monthDate(bm.y, bm.m, billDay);
    const isConfirmed = bm.y === confirmed.billY && bm.m === confirmed.billM;
    const upcoming = billDate > today;
    if (upcoming && !isConfirmed) continue;
    const estimated = cardCycleForBillMonth(card, bm.y, bm.m).amount, actual = getActualCard(card.id, bm.y, bm.m), dispActual = actual ? actual.actual_amount : null;
    const diff = dispActual ? dispActual - estimated : 0;
    const via = actual ? viaOf(currentRows(), 'card_bill_actuals', actual.id) : ''; // Muse の提案で確定したなど（D46）
    rows.push(
      <label key={`${bm.y}-${bm.m}`} className="row two bill-hist-row">
        <span className="grow">
          <span>{mdw(billDate)}</span>
          <small>{`推定 ¥${fmt(estimated)}${upcoming ? '・確定待ち' : ''}`}
            {/* 実額と、家計簿から数えた推定との差 */}
            {dispActual && diff !== 0 ? <span className="bill-hist-diff">{`・差 ${diff > 0 ? '+' : '−'}¥${fmt(Math.abs(diff))}`}</span> : null}</small>
          {via && <small className="set-via">{via}</small>}
        </span>
        {/* 入れたしるし（幅をとらないよう、絵だけを見せる） */}
        {dispActual ? <span className="ok"><Icon name="check" /><span className="sr-only">入力済み</span></span> : null}
        <BillInput key={String(dispActual)} card={card} y={bm.y} m={bm.m} estimated={estimated} value={dispActual} />
      </label>);
  }
  return rows.length ? <>{rows}</> : <div className="row"><span className="grow empty-in">まだ引き落としの実績はありません</span></div>;
}

// ---------- カードを足す・直すシート ----------
// 開いているか・どのカードか（null は足す）・入力の途中の値
type CardSheet = { open: boolean; seq: number; id: string | null; name: string; close: string; bill: string };
const editStore = createStore<CardSheet>({ open: false, seq: 0, id: null, name: '', close: '', bill: '' });
const setField = (patch: Partial<CardSheet>): void => editStore.set(s => ({ ...s, ...patch }));
/** カードのシートを開く。id が null なら足す。直せるのは、使っているカードだけ。締め日は 28 以上を月末（31）にそろえる（今までと同じ） */
function openCardEdit(id: string | null): void {
  const card = id ? cardById(id) : undefined;
  if (id && (!card || card.deleted_at)) return;
  editStore.set(s => ({ open: true, seq: s.seq + 1, id, name: card?.name || '', close: card ? String(card.close_day >= 28 ? 31 : card.close_day) : '', bill: card ? String(card.bill_day) : '' }));
}
const closeCardEdit = (): void => editStore.set(s => (s.open ? { ...s, open: false } : s));

function saveCard(): void {
  const { id, name, close, bill } = editStore.get(), n = name.trim();
  if (!n || !close || !bill) return;
  if (cardNameTaken(n, id)) { toast(`「${n}」はもうあります`); return; }
  const input: CardInput = { name: n, closeDay: parseInt(close), billDay: parseInt(bill) };
  if (id) {
    const current = cardById(id);
    if (!current || !saveRows([updateCardChange(current, input)])) return;
  } else if (!saveRows([addCardChange(input, newId)])) return;
  closeCardEdit();
}

const CLOSE_DAYS = Array.from({ length: 27 }, (_, i) => i + 1);
const BILL_DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

/** カードを足す・直すシート（名前・締め日・引き落とし日。直すときは消すボタンも）。保存は右上の ✓ */
export function CardEditModal() {
  const s = useStore(editStore);
  const ok = !!s.name.trim() && !!s.close && !!s.bill;
  return (
    <BottomSheet open={s.open} onClose={closeCardEdit} id="card-sheet" title={s.id ? 'カードを編集' : 'カードを追加'}
      right={<GlassButton icon="check" tint label={s.id ? '保存' : '追加'} id="card-save" disabled={!ok} onClick={saveCard} />}>
      <CardForm key={s.seq} s={s} />
    </BottomSheet>
  );
}

function CardForm({ s }: { s: CardSheet }) {
  const { id, name, close, bill } = s;
  const [armed, setArmed] = useState(false);
  const armTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(armTimer.current), []);
  // カードを削除済みにする（行は消さない。記録・予定・実績が参照しているため）。そのカードで払う毎月のお金は、来月から口座からの引き落としにする。
  // どちらも同じ1回の保存にする（片方だけにはならない）。押し間違いを防ぐため、2回押す
  const del = (): void => {
    clearTimeout(armTimer.current);
    if (!armed) { setArmed(true); armTimer.current = setTimeout(() => setArmed(false), 4000); return; }
    const current = id ? cardById(id) : undefined;
    if (current && !current.deleted_at && saveRows([deleteCardChange(current, new Date().toISOString()), ...monthlyOffCardChanges(current.id)])) {
      toast(`「${current.name}」を消しました`);
      closeCardEdit();
    }
  };
  const days = close && bill ? { close_day: parseInt(close), bill_day: parseInt(bill) } : null;
  const f = days && cycle(days, 0), c = days && cycle(days, 1);
  return (
    <div className="sh-body">
      <div className="group">
        <label className="row"><input id="ce-name" className="plain" placeholder="カード名（楽天カードなど）" aria-label="カード名" autoComplete="off" enterKeyHint="done" maxLength={40}
          value={name} onChange={e => setField({ name: e.currentTarget.value })} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); saveCard(); } }} /></label>
      </div>
      <div className="group">
        <label className="row" htmlFor="ce-close"><span className="grow">締め日</span>
          <select id="ce-close" className="plain r" value={close} onChange={e => setField({ close: e.currentTarget.value })}>
            {!close && <option value="" disabled>選ぶ</option>}
            {CLOSE_DAYS.map(d => <option key={d} value={String(d)}>{`${d}日`}</option>)}
            <option value="31">月末</option>
          </select></label>
        <label className="row" htmlFor="ce-bill"><span className="grow">引き落とし日</span>
          <select id="ce-bill" className="plain r" value={bill} onChange={e => setField({ bill: e.currentTarget.value })}>
            {!bill && <option value="" disabled>選ぶ</option>}
            {BILL_DAYS.map(d => <option key={d} value={String(d)}>{`翌月${d}日`}</option>)}
          </select></label>
      </div>
      <p className="foot" id="ce-cycle">{f && c
        ? `${fmtMD(f.cs)}〜${fmtMD(f.ce)} の利用は ${mdw(new Date(f.billY, f.billM, f.billD))}、${fmtMD(c.cs)}〜${fmtMD(c.ce)} の利用は ${mdw(new Date(c.billY, c.billM, c.billD))} に口座から引き落とします。`
        : 'カードの明細にある締め日と引き落とし日を選びます。'}</p>
      {id && <>
        <button type="button" className="btn set-danger" id="card-delete" onClick={del}>{armed ? 'もう一度押すと消す' : 'このカードを消す'}</button>
        <p className="foot">消しても、これまでの記録は残ります。このカードで払う毎月のお金は、来月から口座からの引き落としにします。</p>
      </>}
    </div>
  );
}
