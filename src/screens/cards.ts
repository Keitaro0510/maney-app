// カード設定の画面（D20 の 4）。請求の計算は src/cards.ts。
// カードと引き落としの実績は、互換の st を通さず、行を直接読み書きする。行の ID で扱う（D47 の手順5）
import { renderHome } from './home.ts';
import { saveRows, currentRows } from '../sync.ts';
import { viaOf } from '../proposals.ts';
import { gY, gM, gD, addM, monthDate, fmtMD } from '../dates.ts';
import * as ui from '../ui.ts';
import {
  allCards, cardById, cycle, cardCycleForBillMonth, getActualCard, cardBillChanges, cardNameTaken,
  addCardChange, updateCardChange, deleteCardChange, type CardInput,
} from '../cards.ts';
import type { CardRow } from '../rows.ts';
import { monthlyOffCardChanges } from './monthly.ts';

const newId = (): string => crypto.randomUUID();
let cardEditId: string | null = null;
export function toggleCardCloseEom(prefix: string): void{
  const cb=ui.inputById(`${prefix}-close-eom`);
  const input=ui.inputById(`${prefix}-close`);
  if(cb.checked){input.value='31';input.disabled=true;}
  else{input.value='';input.disabled=false;}
  if(prefix==='cn')previewCycle();
}
export function previewCycle(): void{
  const isEom=ui.inputById('cn-close-eom').checked;
  const cl=isEom?31:parseInt(ui.inputById('cn-close').value);
  const bill=parseInt(ui.inputById('cn-bill').value);
  const el=ui.elementById('cn-cycle-preview');
  if(!cl||!bill){el.style.display='none';return;}
  const tmp={close_day:cl,bill_day:bill};
  const f=cycle(tmp,0),c=cycle(tmp,1);
  el.innerHTML=`<span class="badge bfixed">確定</span> ${fmtMD(f.cs)}〜${fmtMD(f.ce)} → <strong>${f.billY}年${f.billM+1}月${f.billD}日</strong><br><span class="badge bpending">集計中</span> ${fmtMD(c.cs)}〜${fmtMD(c.ce)} → <strong>${c.billY}年${c.billM+1}月${c.billD}日</strong>`;
  el.style.display='block';
}
export function addCard(): void{
  const name=ui.inputById('cn-name').value.trim();
  const isEom=ui.inputById('cn-close-eom').checked;
  const cl=isEom?'31':ui.inputById('cn-close').value;
  const bill=ui.inputById('cn-bill').value;
  if(!name||!cl||!bill)return;
  if(cardNameTaken(name,null)){ui.toast(`「${name}」はもうあります`);return;}
  if(!saveRows([addCardChange({name,closeDay:parseInt(cl),billDay:parseInt(bill)},newId)]))return;
  ui.inputById('cn-name').value='';
  ui.inputById('cn-close').value='';
  ui.inputById('cn-close').disabled=false;
  ui.inputById('cn-close-eom').checked=false;
  ui.inputById('cn-bill').value='';
  ui.elementById('cn-cycle-preview').style.display='none';
  renderCardList();renderHome();
}
// 引き落とし実績の入力欄。引き落とし日を過ぎた月に加えて、締め日を過ぎて額が確定した月（引き落とし前）も出す。確定した額を入れると、ホームのグラフに反映される
export function renderCardBillHistory(card: CardRow): string{
  const billDay=card.bill_day,today=new Date(gY(),gM(),gD()),confirmed=cycle(card,0);
  let rows='';
  for(let i=5;i>=-1;i--){
    const bm=addM(gY(),gM(),-i),billDate=monthDate(bm.y,bm.m,billDay);
    const isConfirmed=bm.y===confirmed.billY&&bm.m===confirmed.billM;
    const upcoming=billDate>today;
    if(upcoming&&!isConfirmed)continue;
    const estimated=cardCycleForBillMonth(card,bm.y,bm.m).amount,actual=getActualCard(card.id,bm.y,bm.m),dispActual=actual?actual.actual_amount:null;
    const diff=dispActual?dispActual-estimated:0;
    const via=actual?viaOf(currentRows(),'card_bill_actuals',actual.id):''; // Muse の提案で確定したなど（D46）
    const diffLabel=dispActual&&diff!==0?`<span class="bill-hist-diff">家計簿との差 ${diff>0?'+':'-'}¥${Math.abs(diff).toLocaleString()}</span>`:'';
    rows+=`<div class="bill-hist-row"><span class="bill-hist-month">${bm.y}/${bm.m+1}月</span><span class="bill-hist-est">推定 ¥${estimated.toLocaleString()}<span class="bill-hist-sub">${bm.m+1}月${billDay}日引き落とし${upcoming?'（確定待ち）':''}</span>${diffLabel}</span><span class="bill-hist-input"><input class="write" type="number" inputmode="numeric" placeholder="実績額" aria-label="${bm.y}年${bm.m+1}月の引き落としの実績額" value="${dispActual||''}" data-card-action="bill-change" data-card-id="${ui.escapeHtml(card.id)}" data-year="${bm.y}" data-month="${bm.m}" data-estimated="${estimated}"/>${dispActual?'<span class="act-badge">入力済</span>':''}${via?`<span class="bill-hist-via">${via}</span>`:''}</span></div>`;
  }
  return rows||'<div class="empty">まだ引き落としの実績はありません</div>';
}
export function onCardBillChange(cardId: string, bY: number, bM: number, estimated: number, val: string): void{
  const card=cardById(cardId);
  if(!card)return renderCardList(); // 一覧が古かった（別の端末などで消えた）
  const changes=cardBillChanges(card,bY,bM,parseInt(val)||0,estimated,newId);
  if(changes.length&&!saveRows(changes))return;
  renderHome();renderCardList();
}
export function renderCardList(): void{const el=ui.elementById('card-list-sec');const cards=allCards();if(!cards.some(c=>!c.deleted_at)){el.innerHTML='';return;}el.innerHTML=cards.map(card=>{if(card.deleted_at)return'';const id=ui.escapeHtml(card.id),f=cycle(card,0),c=cycle(card,1),aF=getActualCard(card.id,f.billY,f.billM),fAmt=aF?aF.actual_amount:f.amount;const closeDayLabel=card.close_day>=28?'末日':`${card.close_day}日`;return `<div class="card-item"><div class="card-item-head"><span class="card-item-name">${ui.escapeHtml(card.name)}</span><div class="card-item-btns"><button class="btn sm edit" data-card-action="edit" data-id="${id}">編集</button><button class="btn sm del" data-card-action="delete" data-id="${id}">削除</button></div></div><div class="card-days"><div><div class="card-days-l">締め日</div><div class="card-days-v">毎月${closeDayLabel}</div></div><div><div class="card-days-l">引き落とし日</div><div class="card-days-v">毎月${card.bill_day}日</div></div></div><div class="bill-row"><div><span class="badge bfixed">確定</span>${aF?'<span class="act-badge">実額入力済</span>':''}${aF&&viaOf(currentRows(),'card_bill_actuals',aF.id)?`<span class="bill-hist-via">${viaOf(currentRows(),'card_bill_actuals',aF.id)}</span>`:''}<div class="bill-label">${f.billY}年${f.billM+1}月${f.billD}日 口座引き落とし</div><div class="bill-label">${fmtMD(f.cs)}〜${fmtMD(f.ce)} の利用分</div></div><div class="bill-amount">¥${fAmt.toLocaleString()}</div></div><div class="bill-row pending"><div><span class="badge bpending">集計中</span><div class="bill-label">${c.billY}年${c.billM+1}月${c.billD}日 引き落とし予定</div><div class="bill-label">${fmtMD(c.cs)}〜${fmtMD(c.ce)} の利用分</div></div><div class="bill-amount">¥${c.amount.toLocaleString()}</div></div><div class="bill-hist"><h4 class="st">引き落とし実績の入力</h4>${renderCardBillHistory(card)}</div></div>`;}).join('');}
// カードを削除済みにする（行は消さない。記録・予定・実績が参照しているため）。そのカードで払う毎月のお金は、来月から口座からの引き落としにする。
// どちらも同じ1回の保存にする（片方だけにはならない）
export function delCard(id: string): void{
  const card=cardById(id);
  if(card&&!card.deleted_at&&!saveRows([deleteCardChange(card,new Date().toISOString()),...monthlyOffCardChanges(card.id)]))return;
  renderCardList();renderHome();
}
export function openCardEdit(id: string): void{
  const card=cardById(id);
  if(!card||card.deleted_at)return renderCardList();
  cardEditId=id;
  const isEom=card.close_day>=28;
  ui.inputById('ce-name').value=card.name;
  ui.inputById('ce-close-eom').checked=isEom;
  ui.inputById('ce-close').value=isEom?'':String(card.close_day);
  ui.inputById('ce-close').disabled=isEom;
  ui.inputById('ce-bill').value=String(card.bill_day);
  ui.elementById('card-edit-mbg').classList.add('open');
}
export function closeCardEdit(): void{ui.elementById('card-edit-mbg').classList.remove('open');}
export function saveCardEdit(): void{
  const name=ui.inputById('ce-name').value.trim();
  const isEom=ui.inputById('ce-close-eom').checked;
  const cl=isEom?'31':ui.inputById('ce-close').value;
  const bill=ui.inputById('ce-bill').value;
  const card=cardById(cardEditId);
  if(!name||!cl||!bill||!card)return;
  if(cardNameTaken(name,card.id)){ui.toast(`「${name}」はもうあります`);return;}
  const input: CardInput={name,closeDay:parseInt(cl),billDay:parseInt(bill)};
  if(!saveRows([updateCardChange(card,input)]))return;
  closeCardEdit();renderCardList();renderHome();
}


/** カードの入力と描画した一覧の操作を登録する。 */
export function bindCardControls(): void {
  for (const id of ['cn-close', 'cn-bill']) ui.inputById(id).addEventListener('input', previewCycle);
  ui.inputById('cn-close-eom').addEventListener('change', () => toggleCardCloseEom('cn'));
  ui.inputById('ce-close-eom').addEventListener('change', () => toggleCardCloseEom('ce'));
  ui.elementById('add-card').addEventListener('click', addCard);
  ui.elementById('card-edit-mbg').addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    const action = event.target.closest<HTMLElement>('[data-card-action]')?.dataset.cardAction;
    if (action === 'close-edit') closeCardEdit();
    else if (action === 'save-edit') saveCardEdit();
  });
  const list = ui.elementById('card-list-sec');
  list.addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLElement>('[data-card-action]');
    const id = button?.dataset.id;
    if (!button || !id) return;
    if (button.dataset.cardAction === 'edit') openCardEdit(id);
    else if (button.dataset.cardAction === 'delete') delCard(id);
  });
  list.addEventListener('change', event => {
    if (!(event.target instanceof HTMLInputElement) || event.target.dataset.cardAction !== 'bill-change') return;
    const { cardId, year, month, estimated } = event.target.dataset;
    if ([cardId, year, month, estimated].some(value => value === undefined)) return;
    onCardBillChange(cardId!, Number(year), Number(month), Number(estimated), event.target.value);
  });
}
