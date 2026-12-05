// 予定の入力画面（D20 の 6）。予定は互換の st を通さず、plans の行を直接読み書きする（D47 の手順2）
import { renderHome } from './home.ts';
import { rowsOf, saveRows } from '../sync.ts';
import { getToday, ds2d, toDS, DAYS } from '../dates.ts';
import { budgetsForDays, planFields, insertPlan, updatePlan, deletePlanChange, nextPlanPosition, hhmm } from '../plans.ts';
import { PLAN_COLORS, COLOR_NAMES } from '../palette.ts';
import * as ui from '../ui.ts';
import { renderCal, refreshDayViews } from './calendar.ts';
import { sortByPosition, type PlanRow } from '../rows.ts';
import { taskRows } from './tasks.ts';

const findPlan = (id: string | null): PlanRow | undefined => (id ? rowsOf('plans').find(p => p.id === id) : undefined);

type PlanDateMode='multi'|'single'|'range'; // multi=新しい予定（日付を複数選ぶ）、single・range=編集のとき（1日・前からある連続の予定）
let planEditId: string | null=null, planDateMode: PlanDateMode='multi', planColorSel='pink';
const selPlanDays=new Set<string>();
let planCalY=0, planCalM=0;
export function renderColorSwatches(): void{ui.elementById('plan-color-swatches').innerHTML=PLAN_COLORS.map(c=>`<button type="button" class="plan-swatch${planColorSel===c.key?' sel':''}" style="--pc:${c.dot}" data-plan-action="color" data-color="${c.key}" aria-label="${COLOR_NAMES[c.key]}" aria-pressed="${planColorSel===c.key}"></button>`).join('');}
export function selPlanColor(key: string): void{planColorSel=key;renderColorSwatches();}
export function setDateMode(mode: PlanDateMode): void{planDateMode=mode;ui.elementById('date-multi-wrap').style.display=mode==='multi'?'block':'none';ui.elementById('date-single-wrap').style.display=mode==='single'?'block':'none';ui.elementById('date-range-wrap').style.display=mode==='range'?'block':'none';}

// 日付を複数選ぶカレンダー（新しい予定。シフトと同じ作り）
export function renderPlanCal(): void{
  ui.elementById('plan-cal-lbl').textContent=planCalY+'年'+(planCalM+1)+'月';
  const first=new Date(planCalY,planCalM,1).getDay(),dim=new Date(planCalY,planCalM+1,0).getDate(),prev=new Date(planCalY,planCalM,0).getDate();
  const total=Math.ceil((first+dim)/7)*7;let html='';
  for(let i=0;i<total;i++){
    let day,y2=planCalY,m2=planCalM,other=false;
    if(i<first){day=prev-first+i+1;m2=planCalM-1;if(m2<0){m2=11;y2--;}other=true;}
    else if(i>=first+dim){day=i-first-dim+1;m2=planCalM+1;if(m2>11){m2=0;y2++;}other=true;}
    else day=i-first+1;
    const ds=toDS(y2,m2,day);
    html+=`<button type="button" class="plan-day${other?' off':''}${selPlanDays.has(ds)?' sel':''}" aria-label="${m2+1}月${day}日" aria-pressed="${selPlanDays.has(ds)}" data-plan-action="day" data-date="${ds}" data-other="${other}">${day}</button>`;
  }
  ui.elementById('plan-cal-grid').innerHTML=html;
  updatePlanMultiHint();
}
export function updatePlanMultiHint(): void{
  ui.elementById('plan-sel-count').textContent=selPlanDays.size+'日';
  const hint=ui.elementById('plan-multi-hint');
  const budget=parseInt(ui.inputById('plan-budget').value)||0;
  const first=[...selPlanDays].sort()[0];
  hint.hidden=!(selPlanDays.size>1);
  hint.textContent=selPlanDays.size>1?`選んだ日ごとに、1日の予定ができます${budget>0?`（予算は最初の日 ${first.slice(5).replace('-','/')} だけに入ります）`:''}`:'';
}
export function togglePlanDay(ds: string, other: boolean): void{if(other)return;if(selPlanDays.has(ds))selPlanDays.delete(ds);else selPlanDays.add(ds);renderPlanCal();}
export function planCalShift(dir: number): void{planCalM+=dir;if(planCalM<0){planCalM=11;planCalY--;}else if(planCalM>11){planCalM=0;planCalY++;}renderPlanCal();}
export function updateRangePreview(): void{const s=ui.inputById('plan-date-start').value,e=ui.inputById('plan-date-end').value,el=ui.elementById('range-preview');if(!s||!e){el.textContent='';return;}const days=Math.round((ds2d(e).getTime()-ds2d(s).getTime())/(864e5))+1;el.textContent=days>=1?`${days}日間の予定として登録されます`:'終了日は開始日より後にしてください';}
let planCardId: string | null=null; // null=現金、ほかはカードの行の id

export function renderPlanPayChips(): void{
  if(!ui.elementById('plan-pay-chips'))return;
  // 削除済みのカードは、今その予定が使っているときだけ出す
  const cards=sortByPosition(rowsOf('cards')).filter(c=>!c.deleted_at||c.id===planCardId);
  const chip=(id: string, name: string, sel: boolean): string=>`<button type="button" class="pay-chip${sel?' sel':''}" data-plan-action="pay" data-card-id="${ui.escapeHtml(id)}">${ui.escapeHtml(name)}</button>`;
  ui.elementById('plan-pay-chips').innerHTML=chip('','現金',!planCardId)+cards.map(c=>chip(c.id,c.name,c.id===planCardId)).join('');
  const hint=ui.elementById('plan-pay-hint');
  if(hint){
    const card=cards.find(c=>c.id===planCardId);
    hint.textContent=card
      ?`${card.name}払い：カードの集計に加算され、引き落とし日に残高から引かれます`
      :'現金・口座払いの場合は予定日に残高から引かれます';
  }
}

export function selPlanPay(cardId: string | null): void{
  planCardId=cardId;
  renderPlanPayChips();
}

export function setPlanTimeMode(allDay: boolean): void{
  ui.inputById('plan-allday').checked=allDay;
  togglePlanAllDay();
  if(!allDay)setTimeout(()=>ui.elementById('plan-time-start').focus(),0);
}

export function togglePlanAllDay(): void{
  const on=ui.inputById('plan-allday').checked;
  ui.elementById('plan-time-wrap').classList.toggle('is-all-day',on);
  ui.elementById('plan-mode-allday').classList.toggle('active',on);
  ui.elementById('plan-mode-timed').classList.toggle('active',!on);
  ui.elementById('plan-time-hint').textContent=on
    ?'この予定は終日として表示されます。'
    :'開始時刻を入力してください。終了時刻は任意です。';
}

export function openPlanModal(ds?: string): void{
  planEditId=null;planColorSel='pink';planCardId=null;
  ui.elementById('plan-modal-title').textContent='予定を追加';
  ui.inputById('plan-title').value='';
  ui.textareaById('plan-memo').value='';
  ui.inputById('plan-date').value=ds||getToday();
  ui.inputById('plan-date-start').value=ds||getToday();
  ui.inputById('plan-date-end').value=ds||getToday();
  ui.inputById('plan-budget').value='';
  ui.elementById('plan-save-btn').textContent='追加';
  // 日付は複数選べる（日の詳細から開いたときは、その日を選んだ状態で）
  selPlanDays.clear();selPlanDays.add(ds||getToday());
  const base=ds2d(ds||getToday());planCalY=base.getFullYear();planCalM=base.getMonth();
  ui.elementById('plan-cal-dow').innerHTML=DAYS.map(d=>`<div>${d}</div>`).join('');
  setDateMode('multi');renderPlanCal();
  // 新規予定はデフォルト終日
  ui.inputById('plan-allday').checked=true;
  ui.inputById('plan-time-start').value='';
  ui.inputById('plan-time-end').value='';
  togglePlanAllDay();
  renderColorSwatches();
  renderPlanPayChips();
  ui.elementById('plan-mbg').classList.add('open');
}

export function openPlanEdit(id: string): void{
  const p=findPlan(id);
  if(!p)return refreshDayViews();
  planEditId=id;
  planColorSel=p.color||'pink';
  planCardId=p.card_id;
  ui.elementById('plan-modal-title').textContent='予定を編集';
  ui.inputById('plan-title').value=p.title;
  ui.inputById('plan-date').value=p.start_date;
  ui.inputById('plan-date-start').value=p.start_date;
  ui.inputById('plan-date-end').value=p.end_date;
  ui.inputById('plan-budget').value=String(p.budget||'');
  ui.textareaById('plan-memo').value=p.memo||'';
  ui.elementById('plan-save-btn').textContent='保存';
  const mode=p.end_date!==p.start_date?'range':'single';
  setDateMode(mode);
  ui.inputById('plan-allday').checked=!p.start_time;
  ui.inputById('plan-time-start').value=hhmm(p.start_time);
  ui.inputById('plan-time-end').value=hhmm(p.end_time);
  togglePlanAllDay();
  renderColorSwatches();
  renderPlanPayChips();
  if(mode==='range')updateRangePreview();
  ui.elementById('plan-mbg').classList.add('open');
}

export function closePlanModal(): void{ui.elementById('plan-mbg').classList.remove('open');}

export function savePlan(): void{
  const title=ui.inputById('plan-title').value.trim();
  if(!title)return;
  const budget=parseInt(ui.inputById('plan-budget').value)||0,memo=ui.textareaById('plan-memo').value.trim(),color=planColorSel;
  let dateStart,dateEnd;
  if(planDateMode==='multi'){
    // 新しい予定: 選んだ日ごとに、1日の予定を作る（予算は最初の日だけ。D40）
    if(!selPlanDays.size)return;
    const allDayM=ui.inputById('plan-allday').checked;
    const tsM=allDayM?'':(ui.inputById('plan-time-start').value||'');
    let teM=allDayM?'':(ui.inputById('plan-time-end').value||'');
    if(!tsM||(teM&&teM<tsM))teM=''; // 開始がない・終了が開始より前なら、終了は捨てる（1日の予定なので）
    const position=nextPlanPosition(rowsOf('plans'));
    const changes=budgetsForDays(selPlanDays,budget).map((e,i)=>insertPlan(crypto.randomUUID(),
      planFields({title,start:e.date,end:e.date,timeStart:tsM,timeEnd:teM,budget:e.budget,memo,color,cardId:planCardId}),position+i));
    if(!saveRows(changes))return;
    closePlanModal();renderCal();refreshDayViews();renderHome();
    return;
  }
  if(planDateMode==='range'){
    dateStart=ui.inputById('plan-date-start').value;
    dateEnd=ui.inputById('plan-date-end').value;
    if(!dateStart||!dateEnd||ds2d(dateEnd)<ds2d(dateStart))return;
  }else{
    dateStart=ui.inputById('plan-date').value;
    if(!dateStart)return;
    dateEnd=dateStart;
  }
  const allDay=ui.inputById('plan-allday').checked;
  let timeStart=allDay?'':(ui.inputById('plan-time-start').value||'');
  let timeEnd=allDay?'':(ui.inputById('plan-time-end').value||'');
  if(!timeStart)timeEnd='';
  // 'HH:MM'は辞書順=時刻順なので単純比較でOK。単日で終了が開始より前なら終了を捨てる
  if(timeStart&&timeEnd&&dateStart===dateEnd&&timeEnd<timeStart)timeEnd='';
  const fields=planFields({title,start:dateStart,end:dateEnd,timeStart,timeEnd,budget,memo,color,cardId:planCardId});
  const editing=findPlan(planEditId);
  if(planEditId&&!editing){closePlanModal();refreshDayViews();return;} // 開いているあいだに、別の端末などで消えた
  const change=editing?updatePlan(editing,fields):insertPlan(crypto.randomUUID(),fields,nextPlanPosition(rowsOf('plans')));
  if(!saveRows([change]))return;
  closePlanModal();renderCal();refreshDayViews();renderHome();
}


// ---------- 予定を消す（D44: 準備のタスクがあれば、消す前に聞く） ----------
let pendingDeleteId: string | null = null;
let closeDeleteSheetFn: (() => void) | null = null;

/** 予定を消して、画面を描き直す。extra: 同じ1回の保存で直すタスク（予定より先に送る。D44） */
function removePlan(id: string, extra: unknown[] = []): boolean{
  if(!saveRows([...extra,deletePlanChange(id)]))return false;
  renderCal();refreshDayViews();renderHome();
  return true;
}

/** 予定を消す。準備のタスクがひもづいていれば、一緒に消すか・残すかを聞く（消すのは、選んだあと） */
export function deletePlan(id: string, opener?: HTMLElement | null): void{
  const p=findPlan(id);
  if(!p)return refreshDayViews();
  const linked=taskRows().filter(t=>t.plan_id===p.id);
  if(!linked.length){removePlan(p.id);return;}
  pendingDeleteId=p.id;
  ui.elementById('plan-delete-desc').textContent=`「${p.title}」には、準備のタスクが ${linked.length} 件あります。一緒に消しますか？`;
  ui.elementById('plan-delete-tasks').replaceChildren(...linked.map(t=>ui.el('li',{className:t.completed_at?'done':'',textContent:t.title})));
  closeDeleteSheetFn=ui.openSheet(ui.dialogById('plan-delete-sheet'),opener);
}

/** 確かめの答え。all: 準備のタスクも消す／keep: タスクは残して、ひもづけだけ外す。どちらも予定の削除と同じ1回の保存にする */
function finishDeletePlan(mode: 'all'|'keep'): void{
  const id=pendingDeleteId;pendingDeleteId=null;
  if(closeDeleteSheetFn)closeDeleteSheetFn();
  if(!id||!findPlan(id)){refreshDayViews();return;} // 開いているあいだに、別の端末などで消えた
  const linked=taskRows().filter(t=>t.plan_id===id); // 開いているあいだに変わっていてもよいように、選んだときに数え直す
  if(!removePlan(id,linked.map(t=>mode==='all'
    ?{table:'tasks',action:'delete',id:t.id}
    :{table:'tasks',action:'update',id:t.id,row:{plan_id:null}})))return;
  ui.toast(mode==='all'?`予定と、準備のタスク ${linked.length} 件を消しました`:`予定を消しました。準備のタスク ${linked.length} 件は、タスクのタブに残っています`);
}

/** 予定の入力画面を起動時に一度だけ登録する。 */
export function bindPlanControls(): void {
  ui.elementById('plan-mbg').addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    const target = event.target.closest<HTMLElement>('[data-plan-action]');
    if (!target) return;
    const action = target.dataset.planAction;
    if (action === 'day' && target.dataset.date) togglePlanDay(target.dataset.date, target.dataset.other === 'true');
    else if (action === 'cal-prev') planCalShift(-1);
    else if (action === 'cal-next') planCalShift(1);
    else if (action === 'all-day') setPlanTimeMode(true);
    else if (action === 'timed') setPlanTimeMode(false);
    else if (action === 'close') closePlanModal();
    else if (action === 'save') savePlan();
    else if (action === 'color' && target.dataset.color) selPlanColor(target.dataset.color);
    else if (action === 'pay' && target.dataset.cardId !== undefined) selPlanPay(target.dataset.cardId || null);
  });
  ui.inputById('plan-allday').addEventListener('change', togglePlanAllDay);
  ui.inputById('plan-budget').addEventListener('input', updatePlanMultiHint);
  for (const id of ['plan-date-start', 'plan-date-end']) ui.inputById(id).addEventListener('input', updateRangePreview);
  const deleteSheet = ui.dialogById('plan-delete-sheet');
  deleteSheet.addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    const choice = event.target.closest<HTMLElement>('[data-plan-delete]')?.dataset.planDelete;
    if (choice === 'all' || choice === 'keep') finishDeletePlan(choice);
    else if (choice === 'cancel') { pendingDeleteId = null; if (closeDeleteSheetFn) closeDeleteSheetFn(); }
  });
  deleteSheet.addEventListener('close', () => { pendingDeleteId = null; });
}
