// 家計簿の入力・一覧・グラフ（D20 の 7）。記録は互換の st を通さず、ledger_entries の行を直接読み書きする（D47 の手順3）。
// カテゴリの一覧（st.catExp・catInc）は、カテゴリを移す手順6まで st から読む。保存するときに、名前からカテゴリの行の id を探す
import { renderHome } from './home.ts';
import { state } from '../state.ts';
import { save, saveRows, rowsOf, currentRows } from '../sync.ts';
import { getToday, getNow, addM, ds2d, DAYS } from '../dates.ts';
import { followMonth } from '../clock.ts';
import * as ink from './ledger-ink.ts';
import { onThemeChange } from '../theme.ts';
import * as ui from '../ui.ts';
import { renderCurrentSection } from '../navigation.ts';
import { renderCal, refreshDayViews } from './calendar.ts';
import { ledgerEntries, inMonth, payLabel, ledgerFields, insertLedger, updateLedger, deleteLedgerChange, nextLedgerPosition, categoryIdByName, type LedgerEntry } from '../ledger.ts';
import { renderCardList } from './cards.ts';
import { queueCelebration } from '../mascot-motion.ts';
import { renderAnalysis } from './analysis.tsx';
import { renderMonthlyTab, saveMonthlyFromLedger } from './monthly.ts';
import { sortByPosition } from '../rows.ts';

type Pay = 'cash' | 'bank' | 'card';
type Receive = '現金' | '口座振込';
let ldgListY=getNow().getFullYear(), ldgListM=getNow().getMonth(), ldgGraphMode='month';
let ldgType='expense', ldgPay: Pay='cash', ldgCardId: string | null=null, ldgCat='', ldgReceive: Receive='現金';
let ldeType='expense', ldePay: Pay='cash', ldeCardId: string | null=null, ldeCat='', ldeId: string | null=null, ldeReceive: Receive='現金';
let catChart: { destroy(): void } | null = null, dayChart: { destroy(): void } | null = null;
export function onLedgerDayChanged(prev: Date, now: Date): void {
  ({y:ldgListY,m:ldgListM}=followMonth({y:ldgListY,m:ldgListM},prev,now));
}
const yenSigned = (v: number): string => (v<0?'-':'')+'¥'+Math.abs(v).toLocaleString();
/** 今の家計簿の記録（カテゴリの名前つき） */
export const allLedger = (): LedgerEntry[] => ledgerEntries(currentRows());
const findEntry = (id: string | null): LedgerEntry | undefined => (id ? allLedger().find(l => l.id === id) : undefined);

/** カテゴリの名前から行の id を探す。新しいユーザーで、まだ行がない（st の最初のカテゴリだけがある）ときは、先に st を保存して行を作る */
function categoryIdFor(kind: string, name: string): string | null {
  const found = categoryIdByName(rowsOf('categories'), kind, name);
  if (found || !state.server) return found;
  save(); // 設定とカテゴリの行を作る（カテゴリを移す D47 の手順6まで）
  return categoryIdByName(rowsOf('categories'), kind, name);
}

export function openLedgerModal(ds?: string, opts: { repeat?: boolean } = {}): void{ldgType='expense';ldgPay='cash';ldgCardId=null;ldgCat=state.st.catExp[0]||'';ldgReceive='現金';ui.inputById('ldg-date').value=ds||getToday();ui.inputById('ldg-amount').value='';ui.inputById('ldg-name').value='';ui.textareaById('ldg-memo').value='';ui.inputById('ldg-repeat').checked=!!opts.repeat;renderLdgType();renderCatChips();renderPayChips();renderLdgRepeat();ui.elementById('ldg-mbg').classList.add('open');setTimeout(()=>ui.elementById('ldg-amount')?.focus(),80);}
export function selLdgType(t: string): void{ldgType=t;ldgCat=(t==='expense'?state.st.catExp[0]:state.st.catInc[0])||'';renderLdgType();renderCatChips();renderPayChips();renderLdgRepeat();}
export function renderLdgType(): void{document.querySelectorAll('#ldg-type-chips .pay-chip').forEach((el,i)=>el.classList.toggle('sel',['expense','income'][i]===ldgType));}
export function renderCatChips(): void{const cats=ldgType==='expense'?state.st.catExp:state.st.catInc;if(!cats.includes(ldgCat))ldgCat=cats[0]||'';ui.elementById('cat-chips').innerHTML=cats.map(c=>`<button type="button" class="chip${ldgCat===c?' sel':''}" data-ledger-action="select-cat" data-value="${ui.escapeHtml(c)}">${ui.escapeHtml(c)}</button>`).join('');}
export function selCat(c: string): void{ldgCat=c;document.querySelectorAll('#cat-chips .chip').forEach(el=>el.classList.toggle('sel',el.textContent===c));}
// 支払い方法の選択肢: 現金・口座（D11）・カード。削除済みのカードは、その記録が使っているときだけ出す
type PayOption = { label: string; pay: Pay; cardId: string | null };
export function payOptions(curCardId: string | null): PayOption[]{
  const cards=sortByPosition(rowsOf('cards')).filter(c=>!c.deleted_at||c.id===curCardId);
  return [{label:'現金',pay:'cash',cardId:null},{label:'口座',pay:'bank',cardId:null},...cards.map(c=>({label:c.name,pay:'card' as const,cardId:c.id}))];
}
const isPaySel=(o: PayOption,pay: Pay,cardId: string | null): boolean=>o.pay==='card'?pay==='card'&&cardId===o.cardId:pay!=='card'&&pay===o.pay;
const payHint=(pay: Pay): string=>pay==='card'?'カードの引き落とし日に、口座から引きます':pay==='bank'?'振込・口座引き落としなど。その日に口座の残高から引きます':'現金は、ATM で引き出したときに口座から引いています';
export function payChipsHtml(pay: Pay, cardId: string | null, mode: 'add' | 'edit'): string{return payOptions(cardId).map((o,k)=>`<button type="button" class="pay-chip${isPaySel(o,pay,cardId)?' sel':''}" data-ledger-action="${mode==='add'?'select-pay':'select-edit-pay'}" data-index="${k}">${ui.escapeHtml(o.label)}</button>`).join('');}
export function renderPayChips(): void{
  const pw=ui.elementById('ldg-pay-wrap');
  const rw=ui.elementById('ldg-receive-wrap');
  if(ldgType==='income'){
    pw.style.display='none';
    rw.style.display=ui.inputById('ldg-repeat').checked?'none':'block'; // 毎月の収入は口座に入るものとして数える（D14）
    // 受取方法：現金 or 口座振込
    ui.elementById('ldg-receive-chips').innerHTML=
      ['現金','口座振込'].map(o=>`<button type="button" class="pay-chip${ldgReceive===o?' sel':''}" data-ledger-action="select-receive" data-value="${o}">${o}</button>`).join('');
    ui.elementById('ldg-receive-hint').textContent=
      ldgReceive==='口座振込'?'口座振込は口座残高にプラスされます':'現金受取は口座残高に影響しません';
    return;
  }
  rw.style.display='none';
  pw.style.display='block';
  ui.elementById('ldg-pay-chips').innerHTML=payChipsHtml(ldgPay,ldgCardId,'add');
  ui.elementById('ldg-pay-hint').textContent=payHint(ldgPay);
}
const asReceive=(r: string): Receive=>r==='口座振込'?'口座振込':'現金';
export function selReceive(r: string): void{ldgReceive=asReceive(r);renderPayChips();}
export function selPayAt(k: number): void{const o=payOptions(ldgCardId)[k];if(!o)return;ldgPay=o.pay;ldgCardId=o.cardId;renderPayChips();}
// 「毎月くり返す」（D14）: 選ぶと、その日を毎月の日にして、その月から数える。カテゴリと備考は残らないので隠す。
// 毎月の収入は、口座に入るものとして数える（受取方法を隠す）
export function renderLdgRepeat(): void{
  const on=ui.inputById('ldg-repeat').checked,date=ui.inputById('ldg-date').value||getToday(),dt=ds2d(date);
  const hint=ui.elementById('ldg-repeat-hint');
  hint.hidden=!on;
  hint.textContent=on?`毎月${dt.getDate()}日に数えます（${dt.getFullYear()}年${dt.getMonth()+1}月から）。家計簿の記録には1件ずつは出ず、「毎月のお金」に入ります${ldgType==='income'?'。毎月の収入は、口座に入るものとして数えます':''}`:'';
  ui.elementById('ldg-cat-wrap').hidden=on;
  ui.elementById('ldg-memo-wrap').hidden=on;
  renderPayChips(); // 毎月の収入は受取方法を出さない
  ui.inputById('ldg-name').placeholder=on?(ldgType==='income'?'仕送り、奨学金など':'家賃、動画のサブスクなど'):'ランチ、交通費など';
  ui.elementById('ldg-name-err').hidden=true;
}
/** 入力の値から、保存する列を作る。カテゴリの行が見つからなければ null */
function fieldsFrom(i: { date: string; amount: string; name: string; memo: string; kind: string; cat: string; pay: Pay; cardId: string | null; receive: Receive }) {
  const categoryId=categoryIdFor(i.kind,i.cat);
  if(!categoryId){ui.toast('カテゴリが見つかりません。設定でカテゴリを確かめてください');return null;}
  return ledgerFields({date:i.date,kind:i.kind,amount:parseInt(i.amount),name:i.name||i.cat,memo:i.memo,categoryId,pay:i.pay,cardId:i.cardId,receive:i.receive==='現金'?'cash':'bank'});
}
export function saveLedger(): void{const date=ui.inputById('ldg-date').value,amount=ui.inputById('ldg-amount').value,name=ui.inputById('ldg-name').value.trim(),memo=ui.textareaById('ldg-memo').value.trim();if(!date||!amount)return;
  if(ui.inputById('ldg-repeat').checked){
    if(!name){ui.elementById('ldg-name-err').hidden=false;ui.elementById('ldg-name').focus();return;}
    const byCard=ldgType==='expense'&&ldgPay==='card'&&!!ldgCardId;
    const ok=saveMonthlyFromLedger({name,amount:parseInt(amount),dateKey:date,kind:ldgType,payment_method:byCard?'card':ldgPay==='bank'?'bank':'cash',card_id:byCard?ldgCardId:null});
    if(!ok)return;
    closeLdgModal();renderCurrentSection();return;
  }
  const fields=fieldsFrom({date,amount,name,memo,kind:ldgType,cat:ldgCat,pay:ldgPay,cardId:ldgCardId,receive:ldgReceive});
  if(!fields)return;
  if(!saveRows([insertLedger(crypto.randomUUID(),fields,nextLedgerPosition(rowsOf('ledger_entries')))]))return;
  queueCelebration();closeLdgModal();renderLedger();renderLedgerMetrics();renderCal();renderHome();renderCardList();}
export function closeLdgModal(): void{ui.elementById('ldg-mbg').classList.remove('open');}
export function openLdgEdit(id: string): void{
  const l=findEntry(id);
  if(!l){refreshDayViews();renderLedger();return;} // 一覧が古かった（別の端末などで消えた）
  ldeId=id;ldeType=l.kind;ldeCat=l.category;
  ldePay=l.payment_method==='card'&&l.card_id?'card':l.payment_method==='bank'?'bank':'cash';
  ldeCardId=ldePay==='card'?l.card_id:null;
  ldeReceive=l.kind==='income'&&l.payment_method!=='cash'?'口座振込':'現金';
  ui.inputById('lde-date').value=l.date;ui.inputById('lde-amount').value=String(l.amount);ui.inputById('lde-name').value=l.name;ui.textareaById('lde-memo').value=l.memo||'';renderLdeType();renderLdeCatChips();renderLdePayChips();ui.elementById('ldg-edit-mbg').classList.add('open');}
export function closeLdgEdit(): void{ui.elementById('ldg-edit-mbg').classList.remove('open');}
export function selLdeType(t: string): void{ldeType=t;renderLdeType();renderLdeCatChips();renderLdePayChips();}
export function renderLdeType(): void{document.querySelectorAll('#lde-type-chips .pay-chip').forEach((el,i)=>el.classList.toggle('sel',['expense','income'][i]===ldeType));}
export function renderLdeCatChips(): void{const cats=ldeType==='expense'?state.st.catExp:state.st.catInc;if(!cats.includes(ldeCat))ldeCat=cats[0]||'';ui.elementById('lde-cat-chips').innerHTML=cats.map(c=>`<button type="button" class="chip${ldeCat===c?' sel':''}" data-ledger-action="select-edit-cat" data-value="${ui.escapeHtml(c)}">${ui.escapeHtml(c)}</button>`).join('');}
export function selLdeCat(c: string): void{ldeCat=c;document.querySelectorAll('#lde-cat-chips .chip').forEach(el=>el.classList.toggle('sel',el.textContent===c));}
export function renderLdePayChips(): void{
  const pw=ui.elementById('lde-pay-wrap');
  const rw=ui.elementById('lde-receive-wrap');
  if(ldeType==='income'){
    pw.style.display='none';
    rw.style.display='block';
    ui.elementById('lde-receive-chips').innerHTML=
      ['現金','口座振込'].map(o=>`<button type="button" class="pay-chip${ldeReceive===o?' sel':''}" data-ledger-action="select-edit-receive" data-value="${o}">${o}</button>`).join('');
    ui.elementById('lde-receive-hint').textContent=
      ldeReceive==='口座振込'?'口座振込は口座残高にプラスされます':'現金受取は口座残高に影響しません';
    return;
  }
  rw.style.display='none';
  pw.style.display='block';
  ui.elementById('lde-pay-chips').innerHTML=payChipsHtml(ldePay,ldeCardId,'edit');
  ui.elementById('lde-pay-hint').textContent=payHint(ldePay);
}
export function selLdeReceive(r: string): void{ldeReceive=asReceive(r);renderLdePayChips();}
export function selLdePayAt(k: number): void{const o=payOptions(ldeCardId)[k];if(!o)return;ldePay=o.pay;ldeCardId=o.cardId;renderLdePayChips();}
export function saveLdgEdit(): void{
  const date=ui.inputById('lde-date').value,amount=ui.inputById('lde-amount').value,name=ui.inputById('lde-name').value.trim(),memo=ui.textareaById('lde-memo').value.trim();
  if(!date||!amount)return;
  const original=findEntry(ldeId);
  if(!original){closeLdgEdit();renderLedger();refreshDayViews();return;} // 開いているあいだに、別の端末などで消えた
  const fields=fieldsFrom({date,amount,name,memo,kind:ldeType,cat:ldeCat,pay:ldePay,cardId:ldeCardId,receive:ldeReceive});
  if(!fields)return;
  if(!saveRows([updateLedger(original,fields)]))return;
  closeLdgEdit();renderLedger();renderLedgerMetrics();renderCal();renderHome();renderCardList();
}
export function ldgTab(t: string): void{document.querySelectorAll('#ldg-main-tabs .tb2').forEach((el,i)=>{const selected=['list','graph','monthly'][i]===t;el.classList.toggle('active',selected);el.setAttribute('aria-pressed',String(selected));});ui.elementById('ldg-list-sec').style.display=t==='list'?'block':'none';ui.elementById('ldg-graph-sec').style.display=t==='graph'?'block':'none';ui.elementById('ldg-monthly-sec').style.display=t==='monthly'?'block':'none';updateLdgNav_();if(t==='graph')renderCharts();if(t==='monthly')renderMonthlyTab();}

// ============================================================
// 家計簿の対象年月ナビゲーション（記録一覧・グラフで共有）
// ============================================================
export function updateLdgNav_(): void{
  ui.elementById('ldg-month-label').textContent=`${ldgListY}年${ldgListM+1}月`;
  const yEl=ui.elementById('ldg-year-label');
  if(yEl)yEl.textContent=`${ldgListY}年`;
  const graphVisible=ui.elementById('ldg-graph-sec').style.display!=='none';
  const showYearNav=graphVisible&&ldgGraphMode==='year';
  const monthlyVisible=ui.elementById('ldg-monthly-sec').style.display!=='none'; // 毎月のお金は月送りを使わない
  ui.elementById('ldg-month-nav').style.display=monthlyVisible||showYearNav?'none':'flex';
  ui.elementById('ldg-year-nav').style.display=!monthlyVisible&&showYearNav?'flex':'none';
}
export function ldgMonthPrev(): void{const nm=addM(ldgListY,ldgListM,-1);ldgListY=nm.y;ldgListM=nm.m;renderLedgerAll_();}
export function ldgMonthNext(): void{const nm=addM(ldgListY,ldgListM,1);ldgListY=nm.y;ldgListM=nm.m;renderLedgerAll_();}
export function ldgYearPrev(): void{ldgListY--;renderLedgerAll_();}
export function ldgYearNext(): void{ldgListY++;renderLedgerAll_();}
export function setLdgGraphMode(mode: string): void{
  ldgGraphMode=mode;
  document.querySelectorAll('#ldg-graph-mode-tabs .tb2').forEach((el,i)=>{const selected=['month','year'][i]===mode;el.classList.toggle('active',selected);el.setAttribute('aria-pressed',String(selected));});
  updateLdgNav_();
  renderCharts();
}
export function renderLedgerAll_(): void{
  updateLdgNav_();
  renderLedger();
  renderLedgerMetrics();
  if(ui.elementById('ldg-graph-sec').style.display!=='none')renderCharts();
}

export function renderLedgerMetrics(): void{const ml=inMonth(allLedger(),ldgListY,ldgListM);const exp=ml.filter(l=>l.kind==='expense').reduce((a,l)=>a+l.amount,0);const inc=ml.filter(l=>l.kind==='income').reduce((a,l)=>a+l.amount,0);ui.elementById('ldg-exp').textContent='¥'+exp.toLocaleString();ui.elementById('ldg-inc').textContent='¥'+inc.toLocaleString();const bal=inc-exp;const bEl=ui.elementById('ldg-bal');bEl.textContent=(bal>0?'+':'')+yenSigned(bal);bEl.classList.toggle('minus',bal<0);}
// 金額の書き方: 支出は墨で「−」、収入は青インクで「+」（見本の「お金の動き」と同じ。D45）
const ledgerAmount=(type: string,amount: number): string=>`<span class="ldg-amt ${type==='expense'?'out':'in'}">${type==='expense'?'−':'+'}¥${amount.toLocaleString()}</span>`;
const CHEVRON='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
export function renderLedger(): void{
  const ml=inMonth(allLedger(),ldgListY,ldgListM).sort((a,b)=>b.date.localeCompare(a.date));
  const cards=rowsOf('cards');
  const el=ui.elementById('ldg-list');
  if(!ml.length){el.innerHTML='<p class="empty">この月の記録はまだありません。上の「支出・収入を記録」から書きこめます</p>';return;}

  // 日付ごとにまとめる
  const groups: Record<string, LedgerEntry[]>={};
  ml.forEach(l=>{
    if(!groups[l.date])groups[l.date]=[];
    groups[l.date].push(l);
  });

  const html=Object.keys(groups).sort((a,b)=>b.localeCompare(a)).map(date=>{
    const items=groups[date];
    const d=ds2d(date);
    const dayExp=items.filter(l=>l.kind==='expense').reduce((a,l)=>a+l.amount,0);
    const dayInc=items.filter(l=>l.kind==='income').reduce((a,l)=>a+l.amount,0);
    const totalHtml=(dayExp>0||!dayInc?ledgerAmount('expense',dayExp):'')+(dayInc>0?ledgerAmount('income',dayInc):'');

    // 1件ずつ（開いたときに出る）
    const detailItems=items.map(l=>{
      const id=ui.escapeHtml(l.id);
      return `<div class="ri ldg-item">
        <div class="ldg-item-body">
          <div class="ldg-item-name"><small class="ldg-cat">${ui.escapeHtml(l.category)}</small>${ui.escapeHtml(l.name)}</div>
          <div class="ldg-item-sub">${ui.escapeHtml(payLabel(l,cards))}${l.memo?`<span class="ldg-memo">${ui.escapeHtml(l.memo)}</span>`:''}</div>
        </div>
        ${ledgerAmount(l.kind,l.amount)}
        <div class="ldg-item-ops">
          <button class="btn sm edit" data-ledger-action="list-edit" data-id="${id}">編集</button>
          <button class="btn sm del" data-ledger-action="list-delete" data-id="${id}">削除</button>
        </div>
      </div>`;
    }).join('');

    const groupId=`ldg-group-${date}`;
    return `<div class="ldg-day-group">
      <div class="ldg-day-header" id="${groupId}-header" role="button" tabindex="0" aria-expanded="false" aria-controls="${groupId}" data-ledger-action="toggle-group" data-group-id="${groupId}">
        <span class="ldg-day-date">${d.getMonth()+1}/${d.getDate()}<small>(${DAYS[d.getDay()]})</small></span>
        <span class="ldg-day-summary">${items.length}件</span>
        <span class="ldg-day-total">${totalHtml}</span>
        <span class="ldg-day-arrow" id="${groupId}-arrow" aria-hidden="true">${CHEVRON}</span>
      </div>
      <div class="ldg-day-detail" id="${groupId}" role="region" aria-labelledby="${groupId}-header">${detailItems}</div>
    </div>`;
  }).join('');

  el.innerHTML=html;
}

export function toggleLdgGroup(id: string): void{
  const detail=ui.elementById(id);
  const arrow=ui.elementById(id+'-arrow');
  const header=ui.elementById(id+'-header');
  const isOpen=detail.classList.contains('open');
  detail.classList.toggle('open',!isOpen);
  arrow.classList.toggle('open',!isOpen);
  header.setAttribute('aria-expanded',String(!isOpen));
}
export function delLedger(id: string): void{
  if(findEntry(id)&&!saveRows([deleteLedgerChange(id)]))return;
  renderLedger();renderLedgerMetrics();renderCal();refreshDayViews();renderHome();renderCardList();
}
// カテゴリ別のドーナツ。切れはしを墨のペンでふち取り、文房具の色とペンの斜線で塗る（ledger-ink.ts）
export function renderCatChart_(ml: LedgerEntry[]): void{
  const catMap: Record<string, number>={};ml.forEach(l=>{catMap[l.category]=(catMap[l.category]||0)+l.amount;});
  const catLabels=Object.keys(catMap),catData=Object.values(catMap);
  const c=ink.inks();
  if(catChart)catChart.destroy();
  catChart=new Chart((ui.elementById('cat-chart') as HTMLCanvasElement).getContext('2d'),{type:'doughnut',data:{labels:catLabels,datasets:[{data:catData,backgroundColor:catLabels.map(cat=>ink.catFill(cat)),borderColor:c.sumi,borderWidth:1.5}]},options:{responsive:true,maintainAspectRatio:false,cutout:'52%',plugins:{legend:ink.inkLegend('right'),tooltip:ink.inkTooltip({label:(t: { label: string; parsed: number })=>`${t.label} ¥${t.parsed.toLocaleString()}`})}}});
}
// 日別・月別の支出の棒。いちばん多い日（月）だけ赤ペン
function renderSpendBars_(labels: string[],values: number[],xMaxTicks?: number): void{
  if(dayChart)dayChart.destroy();
  dayChart=new Chart((ui.elementById('day-chart') as HTMLCanvasElement).getContext('2d'),{type:'bar',data:{labels,datasets:[{data:values,...ink.inkBars(values.length,ink.maxIndex(values))}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false},tooltip:ink.inkTooltip({label:(t: { parsed: { y: number } })=>`支出 ¥${t.parsed.y.toLocaleString()}`})},scales:ink.inkScales({xMaxTicks})}});
}
export function renderChartsMonth_(): void{
  ui.elementById('cat-chart-title').textContent='カテゴリ別支出';
  ui.elementById('day-chart-title').textContent='日ごとの支出';
  const ml=inMonth(allLedger(),ldgListY,ldgListM).filter(l=>l.kind==='expense');
  renderCatChart_(ml);
  const dim=new Date(ldgListY,ldgListM+1,0).getDate(),dayMap: Record<number, number>={};
  for(let d=1;d<=dim;d++)dayMap[d]=0;
  ml.forEach(l=>{const d=ds2d(l.date).getDate();dayMap[d]=(dayMap[d]||0)+l.amount;});
  renderSpendBars_(Object.keys(dayMap).map(d=>d+'日'),Object.values(dayMap),8);
}
export function renderChartsYear_(): void{
  ui.elementById('cat-chart-title').textContent='カテゴリ別支出（年間）';
  ui.elementById('day-chart-title').textContent='月ごとの支出';
  const yl=allLedger().filter(l=>l.kind==='expense'&&l.date.startsWith(`${ldgListY}-`));
  renderCatChart_(yl);
  const monthMap: Record<number, number>={};for(let m=0;m<12;m++)monthMap[m]=0;
  yl.forEach(l=>{const m=ds2d(l.date).getMonth();monthMap[m]=(monthMap[m]||0)+l.amount;});
  renderSpendBars_(Object.keys(monthMap).map(m=>(parseInt(m)+1)+'月'),Object.values(monthMap));
}
export function renderCharts(): void{ldgGraphMode==='year'?renderChartsYear_():renderChartsMonth_();renderAnalysis(ldgListY,ldgListM,ldgGraphMode==='month');}


/** 家計簿上部の固定タブと期間ボタンを登録する。 */
export function bindLedgerControls(): void {
  document.querySelectorAll<HTMLButtonElement>('#ldg-main-tabs button').forEach((button, i) => {
    button.addEventListener('click', () => ldgTab(['list', 'graph', 'monthly'][i]));
  });
  document.querySelectorAll<HTMLButtonElement>('#ldg-graph-mode-tabs button').forEach((button, i) => {
    button.addEventListener('click', () => setLdgGraphMode(i === 0 ? 'month' : 'year'));
  });
  for (const [id, previous, next] of [
    ['ldg-month-nav', ldgMonthPrev, ldgMonthNext],
    ['ldg-year-nav', ldgYearPrev, ldgYearNext],
  ] as const) {
    document.querySelectorAll<HTMLButtonElement>(`#${id} button`).forEach((button, i) => {
      button.addEventListener('click', i === 0 ? previous : next);
    });
  }
  for (const id of ['sec-ledger', 'ldg-mbg', 'ldg-edit-mbg']) {
    ui.elementById(id).addEventListener('click', event => {
      if (!(event.target instanceof Element)) return;
      const target = event.target.closest<HTMLElement>('[data-ledger-action]');
      if (!target) return;
      const action = target.dataset.ledgerAction;
      const value = target.dataset.value;
      const index = Number(target.dataset.index);
      if (action === 'open-add') openLedgerModal();
      else if (action === 'open-monthly-add') openLedgerModal(undefined, { repeat: true });
      else if (action === 'type-expense') selLdgType('expense');
      else if (action === 'type-income') selLdgType('income');
      else if (action === 'edit-type-expense') selLdeType('expense');
      else if (action === 'edit-type-income') selLdeType('income');
      else if (action === 'close-add') closeLdgModal();
      else if (action === 'save-add') saveLedger();
      else if (action === 'close-edit') closeLdgEdit();
      else if (action === 'save-edit') saveLdgEdit();
      else if (action === 'select-cat' && value !== undefined) selCat(value);
      else if (action === 'select-edit-cat' && value !== undefined) selLdeCat(value);
      else if (action === 'select-receive' && value !== undefined) selReceive(value);
      else if (action === 'select-edit-receive' && value !== undefined) selLdeReceive(value);
      else if (action === 'select-pay' && Number.isInteger(index)) selPayAt(index);
      else if (action === 'select-edit-pay' && Number.isInteger(index)) selLdePayAt(index);
      else if (action === 'list-edit' && target.dataset.id) openLdgEdit(target.dataset.id);
      else if (action === 'list-delete' && target.dataset.id) delLedger(target.dataset.id);
      else if (action === 'toggle-group' && target.dataset.groupId) toggleLdgGroup(target.dataset.groupId);
    });
  }
  ui.elementById('ldg-list').addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (!(event.target instanceof HTMLElement) || !event.target.matches('.ldg-day-header[data-group-id]')) return;
    event.preventDefault();
    if (event.target.dataset.groupId) toggleLdgGroup(event.target.dataset.groupId);
  });
  for (const id of ['ldg-date', 'ldg-repeat']) {
    ui.inputById(id).addEventListener('change', renderLdgRepeat);
  }
  // 夜のノートに切り替わったら、グラフの色を描き直す（分析の React の部分は、自分で描き直す）
  onThemeChange(() => {
    if (ui.elementById('ldg-graph-sec').style.display === 'none') return;
    if (ldgGraphMode === 'year') renderChartsYear_(); else renderChartsMonth_();
  });
}

