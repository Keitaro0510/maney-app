// カード設定の画面（D20 の 4・D50）。請求の計算は src/cards.ts。
// カードと引き落としの実績は、行を直接読み書きする。行の ID で扱う（D47 の手順5）
import { useState } from 'react';
import { saveRows, currentRows } from '../sync.ts';
import { viaOf } from '../proposals.ts';
import { gY, gM, gD, addM, monthDate, fmtMD } from '../dates.ts';
import { toast } from '../ui.ts';
import {
  allCards, cardById, cycle, cardCycleForBillMonth, getActualCard, cardBillChanges, cardNameTaken,
  addCardChange, updateCardChange, deleteCardChange, type CardInput,
} from '../cards.ts';
import type { CardRow } from '../rows.ts';
import { monthlyOffCardChanges } from './monthly.tsx';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import { Modal, useCommit, type ModalOpen } from '../react/parts.tsx';

const newId = (): string => crypto.randomUUID();

/** 締め日の欄と「末日」のチェック（追加と編集で同じ）。末日にすると、締め日の欄は使えなくする */
function CloseField({ p, close, eom, setClose, setEom }: { p: string; close: string; eom: boolean; setClose: (v: string) => void; setEom: (v: boolean) => void }) {
  return (
    <div className="fg"><label htmlFor={`${p}-close`}>締め日</label>
      <div className="set-close-row">
        <input id={`${p}-close`} type="number" inputMode="numeric" min="1" max="31" placeholder={p === 'cn' ? '15' : undefined} disabled={eom} value={close} onChange={e => setClose(e.currentTarget.value)} />
        <label className="set-eom"><input type="checkbox" id={`${p}-close-eom`} checked={eom} onChange={e => { const on = e.currentTarget.checked; setEom(on); setClose(on ? '31' : ''); }} /> 末日</label>
      </div></div>
  );
}

/** 設定の「クレジットカード」 */
export function CardSection() {
  useAppState();
  const [name, setName] = useState('');
  const [close, setClose] = useState('');
  const [eom, setEom] = useState(false);
  const [bill, setBill] = useState('');
  const cl = eom ? 31 : parseInt(close), billDay = parseInt(bill);
  const preview = cl && billDay ? { f: cycle({ close_day: cl, bill_day: billDay }, 0), c: cycle({ close_day: cl, bill_day: billDay }, 1) } : null;
  const add = (): void => {
    const n = name.trim(), closeText = eom ? '31' : close;
    if (!n || !closeText || !bill) return;
    if (cardNameTaken(n, null)) { toast(`「${n}」はもうあります`); return; }
    if (!saveRows([addCardChange({ name: n, closeDay: parseInt(closeText), billDay: parseInt(bill) }, newId)])) return;
    setName(''); setClose(''); setEom(false); setBill('');
  };
  return (
    <section className="card set-part"><h2 className="tape-label bleed">クレジットカード</h2>
      <div className="fg"><label htmlFor="cn-name">カード名</label><input id="cn-name" placeholder="楽天カード、エポスカードなど" value={name} onChange={e => setName(e.currentTarget.value)} /></div>
      <div className="fgr">
        <CloseField p="cn" close={close} eom={eom} setClose={setClose} setEom={setEom} />
        <div className="fg"><label htmlFor="cn-bill">引き落とし日</label><input id="cn-bill" type="number" inputMode="numeric" min="1" max="31" placeholder="27" value={bill} onChange={e => setBill(e.currentTarget.value)} /></div>
      </div>
      <div id="cn-cycle-preview" className="cycle-box" style={{ display: preview ? 'block' : 'none' }}>
        {preview && <>
          <span className="badge bfixed">確定</span> {`${fmtMD(preview.f.cs)}〜${fmtMD(preview.f.ce)} → `}<strong>{`${preview.f.billY}年${preview.f.billM + 1}月${preview.f.billD}日`}</strong><br />
          <span className="badge bpending">集計中</span> {`${fmtMD(preview.c.cs)}〜${fmtMD(preview.c.ce)} → `}<strong>{`${preview.c.billY}年${preview.c.billM + 1}月${preview.c.billD}日`}</strong>
        </>}
      </div>
      <button className="btn" id="add-card" onClick={add}>カードを追加</button>
      <CardList />
    </section>
  );
}

// カードを削除済みにする（行は消さない。記録・予定・実績が参照しているため）。そのカードで払う毎月のお金は、来月から口座からの引き落としにする。
// どちらも同じ1回の保存にする（片方だけにはならない）
function delCard(id: string): void {
  const card = cardById(id);
  if (card && !card.deleted_at) saveRows([deleteCardChange(card, new Date().toISOString()), ...monthlyOffCardChanges(card.id)]);
}

function CardList() {
  const cards = allCards().filter(c => !c.deleted_at);
  const rows = currentRows();
  return (
    <div id="card-list-sec" className="card-list">
      {cards.map(card => {
        const f = cycle(card, 0), c = cycle(card, 1), aF = getActualCard(card.id, f.billY, f.billM), fAmt = aF ? aF.actual_amount : f.amount;
        const closeDayLabel = card.close_day >= 28 ? '末日' : `${card.close_day}日`;
        const via = aF ? viaOf(rows, 'card_bill_actuals', aF.id) : '';
        return (
          <div key={card.id} className="card-item">
            <div className="card-item-head"><span className="card-item-name">{card.name}</span>
              <div className="card-item-btns">
                <button className="btn sm edit" data-card-action="edit" data-id={card.id} onClick={() => openCardEdit(card.id)}>編集</button>
                <button className="btn sm del" data-card-action="delete" data-id={card.id} onClick={() => delCard(card.id)}>削除</button>
              </div></div>
            <div className="card-days">
              <div><div className="card-days-l">締め日</div><div className="card-days-v">{`毎月${closeDayLabel}`}</div></div>
              <div><div className="card-days-l">引き落とし日</div><div className="card-days-v">{`毎月${card.bill_day}日`}</div></div>
            </div>
            <div className="bill-row">
              <div><span className="badge bfixed">確定</span>{aF && <span className="act-badge">実額入力済</span>}{via && <span className="bill-hist-via">{via}</span>}
                <div className="bill-label">{`${f.billY}年${f.billM + 1}月${f.billD}日 口座引き落とし`}</div><div className="bill-label">{`${fmtMD(f.cs)}〜${fmtMD(f.ce)} の利用分`}</div></div>
              <div className="bill-amount">{'¥' + fAmt.toLocaleString()}</div></div>
            <div className="bill-row pending">
              <div><span className="badge bpending">集計中</span>
                <div className="bill-label">{`${c.billY}年${c.billM + 1}月${c.billD}日 引き落とし予定`}</div><div className="bill-label">{`${fmtMD(c.cs)}〜${fmtMD(c.ce)} の利用分`}</div></div>
              <div className="bill-amount">{'¥' + c.amount.toLocaleString()}</div></div>
            <div className="bill-hist"><h4 className="st">引き落とし実績の入力</h4><BillHistory card={card} /></div>
          </div>
        );
      })}
    </div>
  );
}

/** 実績額の欄。書き終えたとき（change）に保存する。確定した額を入れると、ホームのグラフに反映される */
function BillInput({ card, y, m, estimated, value }: { card: CardRow; y: number; m: number; estimated: number; value: number | null }) {
  const ref = useCommit<HTMLInputElement>(el => {
    const current = cardById(card.id);
    if (!current) return; // 一覧が古かった（別の端末などで消えた）
    const changes = cardBillChanges(current, y, m, parseInt(el.value) || 0, estimated, newId);
    if (changes.length) saveRows(changes);
  });
  return <input ref={ref} className="write" type="number" inputMode="numeric" placeholder="実績額" aria-label={`${y}年${m + 1}月の引き落としの実績額`}
    defaultValue={value || ''} data-card-action="bill-change" data-card-id={card.id} data-year={y} data-month={m} data-estimated={estimated} />;
}

// 引き落とし実績の入力欄。引き落とし日を過ぎた月に加えて、締め日を過ぎて額が確定した月（引き落とし前）も出す
function BillHistory({ card }: { card: CardRow }) {
  const billDay = card.bill_day, today = new Date(gY(), gM(), gD()), confirmed = cycle(card, 0);
  const rows = [];
  for (let i = 5; i >= -1; i--) {
    const bm = addM(gY(), gM(), -i), billDate = monthDate(bm.y, bm.m, billDay);
    const isConfirmed = bm.y === confirmed.billY && bm.m === confirmed.billM;
    const upcoming = billDate > today;
    if (upcoming && !isConfirmed) continue;
    const estimated = cardCycleForBillMonth(card, bm.y, bm.m).amount, actual = getActualCard(card.id, bm.y, bm.m), dispActual = actual ? actual.actual_amount : null;
    const diff = dispActual ? dispActual - estimated : 0;
    const via = actual ? viaOf(currentRows(), 'card_bill_actuals', actual.id) : ''; // Muse の提案で確定したなど（D46）
    rows.push(
      <div key={`${bm.y}-${bm.m}`} className="bill-hist-row"><span className="bill-hist-month">{`${bm.y}/${bm.m + 1}月`}</span>
        <span className="bill-hist-est">{`推定 ¥${estimated.toLocaleString()}`}<span className="bill-hist-sub">{`${bm.m + 1}月${billDay}日引き落とし${upcoming ? '（確定待ち）' : ''}`}</span>
          {dispActual && diff !== 0 ? <span className="bill-hist-diff">{`家計簿との差 ${diff > 0 ? '+' : '-'}¥${Math.abs(diff).toLocaleString()}`}</span> : null}</span>
        <span className="bill-hist-input"><BillInput key={String(dispActual)} card={card} y={bm.y} m={bm.m} estimated={estimated} value={dispActual} />
          {dispActual ? <span className="act-badge">入力済</span> : null}{via && <span className="bill-hist-via">{via}</span>}</span></div>);
  }
  return rows.length ? <>{rows}</> : <div className="empty">まだ引き落としの実績はありません</div>;
}

// ---------- カードを編集 ----------
const editStore = createStore<ModalOpen<{ id: string | null }>>({ open: false, seq: 0, params: { id: null } });
function openCardEdit(id: string): void {
  const card = cardById(id);
  if (!card || card.deleted_at) return;
  editStore.set(s => ({ open: true, seq: s.seq + 1, params: { id } }));
}
const closeCardEdit = (): void => editStore.set(s => (s.open ? { ...s, open: false } : s));

export function CardEditModal() {
  const s = useStore(editStore);
  return <Modal id="card-edit-mbg" open={s.open} seq={s.seq}>{s.params.id && <CardEditForm key={s.seq} id={s.params.id} />}</Modal>;
}

function CardEditForm({ id }: { id: string }) {
  const [card] = useState(() => cardById(id));
  const startEom = (card?.close_day || 0) >= 28;
  const [name, setName] = useState(card?.name || '');
  const [eom, setEom] = useState(startEom);
  const [close, setClose] = useState(startEom || !card ? '' : String(card.close_day));
  const [bill, setBill] = useState(card ? String(card.bill_day) : '');
  const save = (): void => {
    const n = name.trim(), cl = eom ? '31' : close, current = cardById(id);
    if (!n || !cl || !bill || !current) return;
    if (cardNameTaken(n, current.id)) { toast(`「${n}」はもうあります`); return; }
    const input: CardInput = { name: n, closeDay: parseInt(cl), billDay: parseInt(bill) };
    if (!saveRows([updateCardChange(current, input)])) return;
    closeCardEdit();
  };
  return <>
    <h3>カードを編集</h3>
    <div className="fg"><label htmlFor="ce-name">カード名</label><input id="ce-name" value={name} onChange={e => setName(e.currentTarget.value)} /></div>
    <div className="fgr">
      <CloseField p="ce" close={close} eom={eom} setClose={setClose} setEom={setEom} />
      <div className="fg"><label htmlFor="ce-bill">引き落とし日</label><input id="ce-bill" type="number" inputMode="numeric" min="1" max="31" value={bill} onChange={e => setBill(e.currentTarget.value)} /></div>
    </div>
    <div className="set-modal-actions"><button className="btn" data-card-action="close-edit" onClick={closeCardEdit}>キャンセル</button><button className="btn primary" data-card-action="save-edit" onClick={save}>保存</button></div>
  </>;
}
