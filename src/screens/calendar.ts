// 祝日とカレンダーの画面（D20 の 9）。
import { state } from '../state.ts';
import { save, saveRows, currentRows, rowsOf } from '../sync.ts';
import { withdrawalsOn } from '../withdrawals.ts';
import { viaOf } from '../proposals.ts';
import { getToday, getNow, gY, gM, gD, toDS, addM, ds2d, monthDay, fmtMD, DAYS } from '../dates.ts';
import { followMonth } from '../clock.ts';
import * as MoneyUI from '../ui.ts';
import * as MoneyTasks from '../tasks.ts';
import { taskRows, planRows, openTaskSheet, openNewTaskSheet, onTasksChanged } from './tasks.ts';
import { monthShifts, jobPayDay, jobCloseDayNum, getActualSalary, totalShiftIncForJob, calcShiftInc } from '../shifts.ts';
import { monthlyRowsIn, monthlyPayLabel } from './monthly.ts';
import { plansOnDay, planTimeOnDay, hm2min, planGroup, updatePlan } from '../plans.ts';
import { getLedgerForDay, ledgerPayLabel } from '../ledger.ts';
import { cardCloseDay, cardBillAmount, cardCycleForBillMonth, getActualCard } from '../cards.ts';
import { jobColorByName, planColor } from '../palette.ts';
import { renderHome } from './home.ts';
import { ensureHolidays, getHoliday } from '../holidays.ts';
import { openPlanModal, openPlanEdit, deletePlan } from './plans.ts';
import { openShiftModal } from './shift.ts';
import { openLedgerModal, openLdgEdit, delLedger } from './ledger.ts';
import type { StShift } from '../compat.ts';
import {
  listShares, fetchSharedCalendar, sharedPlansOnDay, sharedPlanTime, sharedShiftsOnDay, sharedShiftTime,
  type ShareRow, type SharedCalendar,
} from '../share.ts';

let calY=getNow().getFullYear(), calM=getNow().getMonth(), selDay: string | null=null;
let calRenderSeq=0;

// 相手のカレンダー（D39）。見るだけ。自分のカレンダーとは混ぜず、切り替えて見る
let viewOwner: ShareRow | null=null; // 見ている相手（null なら自分）
let viewable: ShareRow[]=[]; // 見られる相手（承認済み）
let viewableAt=0;
let partnerCache: { key: string; data: SharedCalendar } | null=null;
let partnerError='';
const VIEWABLE_TTL=60000;
const EMPTY_CAL: SharedCalendar={plans:[],shifts:[]};

/** 設定で共有が変わったとき、次にカレンダーを開いたときに、相手の一覧を読み直す */
export function resetShareView(): void{ viewableAt=0; partnerCache=null; }

async function refreshViewable(): Promise<void>{
  if(Date.now()-viewableAt<VIEWABLE_TTL) return;
  try{
    viewable=(await listShares()).filter(r=>r.direction==='viewing'&&r.status==='approved');
    viewableAt=Date.now();
  }catch(e){
    console.warn('共有の一覧を読めませんでした',e);
    viewableAt=Date.now()-VIEWABLE_TTL+15000; // 15秒あとにもう一度試す（読めなければ、今ある一覧のまま）
  }
  if(viewOwner&&!viewable.some(r=>r.owner_id===viewOwner?.owner_id)){viewOwner=null;partnerCache=null;}
}

// 「自分／相手」の切り替え。相手が1人もいないときは出さない
function renderWho(): void{
  const el=MoneyUI.elementById('cal-who');
  el.hidden=viewable.length===0;
  el.innerHTML=el.hidden?'':[`<button type="button" class="chip cal-who-btn${viewOwner?'':' sel'}" data-cal-who="me" aria-pressed="${!viewOwner}">自分</button>`,
    ...viewable.map(r=>`<button type="button" class="chip cal-who-btn${viewOwner?.owner_id===r.owner_id?' sel':''}" data-cal-who="${MoneyUI.escapeHtml(r.owner_id)}" aria-pressed="${viewOwner?.owner_id===r.owner_id}">${MoneyUI.escapeHtml(r.nickname||'相手')}</button>`)].join('');
  const note=MoneyUI.elementById('cal-who-note');
  note.hidden=!viewOwner;
  note.textContent=viewOwner?(partnerError||`${viewOwner.nickname||'相手'}のカレンダー（見るだけ。予定とシフトだけ見えます）`):'';
  note.classList.toggle('err',!!partnerError);
  // 相手を見ているあいだは、追加のボタンを出さない
  MoneyUI.elementById('cal-day-add').hidden=!!viewOwner;
  MoneyUI.elementById('cal-add-row').hidden=!!viewOwner;
  MoneyUI.elementById('cal-detail-hint').textContent=viewOwner?'日付を押すと、下にその日の予定・シフトが表示されます。':'日付を押すと、下にその日の予定・シフト・記録が表示されます。';
}

function switchWho(who: string): void{
  const next=who==='me'?null:viewable.find(r=>r.owner_id===who)||null;
  if(next?.owner_id===viewOwner?.owner_id) return;
  viewOwner=next;partnerError='';partnerCache=null;
  closeDayDetail();
  void renderCal();
}

// 今のカレンダー（6週分）に見える範囲の相手の予定とシフトを読む
async function loadPartner(first: number,total: number): Promise<SharedCalendar | null>{
  if(!viewOwner) return null;
  const a=new Date(calY,calM,1-first),b=new Date(calY,calM,total-first);
  const from=toDS(a.getFullYear(),a.getMonth(),a.getDate()),to=toDS(b.getFullYear(),b.getMonth(),b.getDate());
  const key=`${viewOwner.owner_id}:${from}:${to}`;
  if(partnerCache?.key===key) return partnerCache.data;
  try{
    const data=await fetchSharedCalendar(viewOwner.owner_id,from,to);
    partnerCache={key,data};partnerError='';return data;
  }catch(e){
    console.warn('相手のカレンダーを読めませんでした',e);
    partnerError='相手のカレンダーを読み込めませんでした。つながりを確かめてください';return null;
  }
}
export function onCalendarDayChanged(prev: Date, now: Date): void {
  ({y:calY,m:calM}=followMonth({y:calY,m:calM},prev,now));
}

// 祝日（Google Calendar API）とカレンダーの画面

export async function renderCal(): Promise<void>{
  const seq=++calRenderSeq;
  await refreshViewable();
  if(seq!==calRenderSeq)return;
  renderWho();
  await renderCalMonth(seq);
  // 日の詳細が開いていれば、今のデータで描き直す（読み込み直したあとに、古い番号のボタンを残さない）
  if(seq===calRenderSeq && selDay && MoneyUI.elementById('day-detail').style.display==='block') dayClick(selDay);
}

async function renderCalMonth(seq: number): Promise<void>{
  MoneyUI.elementById('cal-title').textContent=calY+'年'+(calM+1)+'月';
  MoneyUI.elementById('cal-hdr').innerHTML=DAYS.map(d=>`<div class="chdr">${d}</div>`).join('');

  // 当月・前月・翌月分の祝日を取得（カレンダーに表示されるため）
  const prevMo=addM(calY,calM,-1),nextMo=addM(calY,calM,1);
  await ensureHolidays([toDS(calY,calM,1),toDS(prevMo.y,prevMo.m,1),toDS(nextMo.y,nextMo.m,1)]);
  if(seq!==calRenderSeq)return;

  const first=new Date(calY,calM,1).getDay(),dim=new Date(calY,calM+1,0).getDate(),prev=new Date(calY,calM,0).getDate();
  const total=Math.ceil((first+dim)/7)*7;
  const partner=await loadPartner(first,total);
  if(seq!==calRenderSeq)return;
  if(viewOwner) renderWho(); // 読み込みの失敗を、メッセージに出す
  const byDay: Record<number, StShift[]>={};
  monthShifts(calY,calM).forEach(s=>{const d=new Date(s.date).getDate();(byDay[d]=byDay[d]||[]).push(s);});
  const withdrawals=rowsOf('withdrawals'),planList=rowsOf('plans');
  const fcDays=new Set(monthlyRowsIn(calY,calM).map(fc=>monthDay(calY,calM,fc.day))); // 毎月のお金がある日（D14）
  const shimeD=state.st.jobs.map(j=>jobCloseDayNum(j,calY,calM)),payD=(state.st.jobs.length?state.st.jobs.map(jobPayDay):[parseInt(String(state.st.shiftPayDay))||10]).map(p=>monthDay(calY,calM,p));
  const taskCount=MoneyTasks.countByDay(taskRows()); // タスクの件数（期限の日ごと。D10）
  let html='';
  for(let i=0;i<total;i++){
    let day,y2=calY,m2=calM,other=false;
    if(i<first){day=prev-first+i+1;m2=calM-1;if(m2<0){m2=11;y2--;}other=true;}
    else if(i>=first+dim){day=i-first-dim+1;m2=calM+1;if(m2>11){m2=0;y2++;}other=true;}
    else day=i-first+1;
    const isT=!other&&y2===getNow().getFullYear()&&m2===getNow().getMonth()&&day===getNow().getDate();
    const ds=toDS(y2,m2,day);
    const dow=new Date(y2,m2,day).getDay();
    const holiday=getHoliday(ds);
    const isSun=dow===0,isSat=dow===6;

    if(viewOwner){
      // 相手のカレンダー: 祝日・予定・シフトだけ（見るだけ。自分のお金・タスクは出さない）
      const dnumClsP=holiday||isSun?'sun':isSat?'sat':'';
      let pp='';
      if(holiday&&!other) pp+=`<div class="pill holiday">${MoneyUI.escapeHtml(holiday)}</div>`;
      if(!other){
        sharedShiftsOnDay((partner||EMPTY_CAL).shifts,ds).forEach(sh=>{pp+=`<div class="pill" style="--pc:${planColor('teal').dot}">${sharedShiftTime(sh).start}</div>`;});
        sharedPlansOnDay((partner||EMPTY_CAL).plans,ds).sort((a,b)=>sharedPlanTime(a,ds).min-sharedPlanTime(b,ds).min).forEach(p=>{const t=sharedPlanTime(p,ds);pp+=`<div class="pill" style="--pc:${planColor(p.color).dot}">${t.start?t.start+' ':''}${MoneyUI.escapeHtml(p.title)}</div>`;});
      }
      html+=dayCellHtml(ds,y2,m2,day,other,isT,ds===selDay,dnumClsP,'','',pp);
      continue;
    }

    const shifts=other?[]:(byDay[day]||[]),wdT=other?[]:withdrawalsOn(withdrawals,ds),plans=other?[]:plansOnDay(planList,ds);
    const hasFc=!other&&fcDays.has(day);
    const isPay=!other&&payD.includes(day),isShime=!other&&shimeD.includes(day);
    const isClose=!other&&state.st.cards.some(c=>!c._deleted&&cardCloseDay(c,calY,calM)===day),isBill=!other&&state.st.cards.some((c,ci)=>monthDay(calY,calM,parseInt(c.billDay))===day&&(!c._deleted||cardBillAmount(c,ci,calY,calM)>0));

    // 日曜・祝日は赤ペン、土曜は青インクで日付を書く
    const dnumCls=holiday||isSun?'sun':isSat?'sat':'';

    let pills='';
    if(holiday&&!other) pills+=`<div class="pill holiday">${MoneyUI.escapeHtml(holiday)}</div>`;
    // タスクは日付の横の小さな丸で示す。予定の札とは形を分ける（#138）
    const tc=other?null:taskCount.get(ds);
    const taskMark=tc?`<span class="task-mark${tc.open?(ds<getToday()?' overdue':''):' done'}" aria-hidden="true">${tc.open?(tc.open>9?'9+':tc.open):'✓'}</span>`:'';
    const taskLabel=tc?(tc.open?`、未完了のタスク${tc.open}件`:'、タスクはすべて完了'):'';
    if(isPay) pills+='<div class="pill payday">給料日</div>';
    if(isShime&&!isPay) pills+='<div class="pill shime">締め日</div>';
    if(isClose&&!isShime) pills+='<div class="pill shime">締め日</div>';
    if(isBill) pills+='<div class="pill hikiotoshi">引落</div>';
    if(hasFc) pills+='<div class="pill fixedcost">毎月</div>';
    if(wdT.length) pills+='<div class="pill wd">ATM</div>';
    shifts.forEach(s=>{pills+=`<div class="pill" style="--pc:${jobColorByName(s.job).dot}">${(s.start || '').slice(0,5)}</div>`;});
    // 予定は時刻順に並べ、時刻があれば先頭に表示する。.pillはoverflow:hidden+ellipsisがあるので
    // JS側でtitleを.sliceして切らない方が正しく省略される
    plans.sort((a,b)=>planTimeOnDay(a,ds).min-planTimeOnDay(b,ds).min);
    plans.forEach(p=>{const t=planTimeOnDay(p,ds);pills+=`<div class="pill${p.done?' done':''}" style="--pc:${planColor(p.color).dot}">${t.start?t.start+' ':''}${MoneyUI.escapeHtml(p.title)}</div>`;});
    // 支出・収入の金額はセルに出さない（D10。日の詳細・家計簿では見られる）

    const selected=ds===selDay;
    html+=dayCellHtml(ds,y2,m2,day,other,isT,selected,dnumCls,taskMark,taskLabel,pills);
  }
  MoneyUI.elementById('cal-body').innerHTML=html;
}


function dayCellHtml(ds: string,y2: number,m2: number,day: number,other: boolean,isT: boolean,selected: boolean,dnumCls: string,taskMark: string,taskLabel: string,pills: string): string{
  return `<div class="cday${other?' otherm':''}${isT?' today':''}${selected?' selected':''}" data-day="${ds}" role="button" tabindex="0" aria-label="${y2}年${m2+1}月${day}日の詳細を表示${taskLabel}" aria-expanded="${selected}" aria-controls="day-detail" aria-describedby="cal-detail-hint"><div class="cday-top"><div class="dnum${dnumCls?' '+dnumCls:''}">${day}</div>${taskMark}</div>${pills}</div>`;
}

// 予定の準備のタスク（D44）。何日もある予定は、まとまりのどの日にも、初日にひもづくタスクを出す。
// タスクを押すと編集の画面（完了はタスクのタブで。D10）。下のボタンで、この予定の準備のタスクを足す
const CHEVRON='<svg class="plan-prep-more" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
function prepHtml(planId: string | undefined,title: string,dot: string,planList: ReturnType<typeof planRows>,allTasks: ReturnType<typeof taskRows>): string{
  if(!planId)return '';
  const group=planGroup(planList,planId);
  const prep=MoneyTasks.prepTasksOf(allTasks,group.length?group.map(g=>g.id):[planId]);
  const left=MoneyTasks.openCount(prep),today=getToday();
  const head=prep.length?`<div class="plan-prep-head"><span>準備のタスク</span><span class="plan-prep-count${left?'':' all-done'}">${left?`残り ${left} 件`:'すべて済み'}</span></div>`:'';
  const items=prep.map(tk=>{
    const name=MoneyUI.escapeHtml(tk.title),due=MoneyTasks.dueLabel(tk.due_date,today,!!tk.completed_at);
    const late=!tk.completed_at&&tk.due_date&&tk.due_date<today;
    return `<button type="button" class="plan-prep-task${tk.completed_at?' done':''}" data-cal-action="open-task" data-task-id="${tk.id}" aria-label="準備のタスク「${name}」${tk.completed_at?'（済み）':''}を開く"><span class="plan-prep-mark" aria-hidden="true"></span><span class="plan-prep-name">${name}</span>${due?`<span class="plan-prep-due${late?' late':''}">${MoneyUI.escapeHtml(due)}</span>`:''}${CHEVRON}</button>`;
  }).join('');
  return `<div class="plan-prep" style="--pc:${dot}">${head}${items}<button type="button" class="btn sm plan-prep-add" data-cal-action="add-prep" data-plan-id="${planId}" aria-label="「${title}」の準備のタスクを足す"><span aria-hidden="true">＋</span>準備のタスクを足す</button></div>`;
}

// 日の詳細の1行（D45）。印刷の小さなラベル（何か・時刻）、手書きの名前と補足、手書きの金額、2行目の右に操作のシール。
// kind・name・sub は、呼ぶ側でエスケープしたもの（HTML）を渡す
type ItemParts = { kind: string; name?: string; nameCls?: string; sub?: string; dot?: string; lead?: string; amt?: string; amtIn?: boolean; acts?: string; cls?: string };
function itemHtml(o: ItemParts): string{
  const lead=o.lead??(o.dot?dotHtml(o.dot):'');
  return `<div class="ri cal-item${o.cls?' '+o.cls:''}">${lead}<div class="cal-item-body"><div class="cal-item-kind">${o.kind}</div>${o.name?`<div class="cal-item-name${o.nameCls?' '+o.nameCls:''}">${o.name}</div>`:''}${o.sub?`<div class="cal-item-sub">${o.sub}</div>`:''}</div>${o.amt?`<span class="cal-item-amt${o.amtIn?' in':''}">${o.amt}</span>`:''}${o.acts?`<div class="cal-item-acts">${o.acts}</div>`:''}</div>`;
}
const dotHtml=(color: string): string=>`<span class="cal-item-dot" style="--pc:${color}" aria-hidden="true"></span>`;
const yen=(n: number): string=>'¥'+n.toLocaleString();
const timeRange=(t: { start: string; end: string }): string=>t.start&&t.end?`${t.start}〜${t.end}`:t.start?t.start:t.end?`〜${t.end}`:'';

// 指定日のイベントを、今までの追加順で集める。
type DayItem = { sort: number; html: string };
function buildDay(ds: string): DayItem[]{
  const d=ds2d(ds), y=d.getFullYear(), m=d.getMonth(), day=d.getDate();
  const shifts=state.st.shifts.filter(s=>s.date===ds),lds=getLedgerForDay(ds),wdList=withdrawalsOn(rowsOf('withdrawals'),ds),
        plans=plansOnDay(rowsOf('plans'),ds),fcList=monthlyRowsIn(y,m).filter(fc=>monthDay(y,m,fc.day)===day);
  const items: DayItem[]=[];
  const push=(sort: number,html: string): void=>{items.push({sort,html});};
  const esc=MoneyUI.escapeHtml;

  // タスク（D10）: 日の詳細には名前を出す（見るだけ。完了はタスクのタブで）
  const dayTasks=MoneyTasks.tasksOnDay(taskRows(),ds);
  dayTasks.forEach(t=>push(-1,itemHtml({kind:t.completed_at?'タスク・済み':'タスク',name:esc(t.title),nameCls:'task-ri-title',cls:'task-ri'+(t.completed_at?' done':'')})));

  state.st.jobs.forEach(job=>{
    const jPayD=monthDay(y,m,jobPayDay(job)),jShimeD=jobCloseDayNum(job,y,m);
    if(day===jPayD){
      const sm=addM(y,m,-1);
      const act=getActualSalary(job.name,sm.y,sm.m);
      const si=act?parseInt(String(act.actualAmount)):totalShiftIncForJob(job.name,sm.y,sm.m);
      if(si>0)push(-1,itemHtml({kind:'給料の入金',name:esc(job.name),amt:'+'+yen(si),amtIn:true}));
    }
    if(day===jShimeD&&day!==jPayD)push(-1,itemHtml({kind:'バイトの締め日',name:esc(job.name)}));
  });
  state.st.cards.forEach((card,ci)=>{
    const cl=cardCloseDay(card,y,m),billD=monthDay(y,m,parseInt(card.billDay));
    if(!card._deleted&&day===cl){
      const billM=addM(y,m,1);
      const isPending=new Date(y,m,cl)>=new Date(gY(),gM(),gD());
      push(-1,itemHtml({kind:'カードの締め日',name:esc(card.name),sub:`${isPending?'集計中・':''}${billM.m+1}月${monthDay(billM.y,billM.m,parseInt(card.billDay))}日に引き落とし`}));
    }
    if(day===billD){
      const actual=getActualCard(ci,y,m);
      const billCycle=cardCycleForBillMonth(card,ci,y,m);
      const amt=actual?parseInt(String(actual.actualAmount)):billCycle.amount;
      if(card._deleted&&!amt)return; // 削除したカードは、引き落とす分があるときだけ出す
      const billDate=new Date(y,m,billD),todayDate=new Date(gY(),gM(),gD());
      const isFuture=billDate>todayDate;
      const actualVia=actual?viaOf(currentRows(),'card_bill_actuals',actual._id):''; // 実額を Muse の提案で入れたなど（D46）
      push(-1,itemHtml({kind:`${isFuture?'カードの引き落とし予定日':'カードの引き落とし日'}${actual?'・実額':''}${actualVia?'・'+actualVia:''}`,name:esc(card.name),sub:`${fmtMD(billCycle.cs)}〜${fmtMD(billCycle.ce)} の利用分`,amt:'−'+yen(amt)}));
    }
  });
  fcList.forEach(fc=>{
    push(-1,itemHtml({kind:`毎月のお金・${esc(monthlyPayLabel(fc))}`,name:esc(fc.name),amt:(fc.kind==='income'?'+':'−')+yen(fc.amount),amtIn:fc.kind==='income'}));
  });
  wdList.forEach(w=>push(-1,itemHtml({kind:'ATM',name:'現金を引き出し',amt:'−'+yen(w.amount)})));
  const planList=planRows(),allTasks=taskRows();
  plans.forEach(p=>{
    const c=planColor(p.color);
    const isMultiDay=p.end_date!==p.start_date;
    const t=planTimeOnDay(p,ds);
    // ボタンには行の ID を埋め込み、押したときにまだあるかを確かめる
    const record=`data-cal-kind="plans" data-id="${p.id}"`;
    const acts=`<button type="button" class="btn sm edit" ${record} data-cal-action="edit-plan">編集</button><button type="button" class="btn sm del" ${record} data-cal-action="delete-plan">削除</button>`;
    // 「済み」のチェック（D2）: 済みにした予定は、予算を見込みの支出に入れない。列の名前は done のまま（D11 で見直す）
    // 名前とメモは、自由に入れた文字なのでエスケープする
    const title=esc(p.title);
    const check=`<label class="plan-done" title="済みにすると、予算を見込みの支出に入れません"><input type="checkbox" ${p.done?'checked':''} aria-label="「${title}」を済みにする（予算に含めない）" ${record} data-cal-action="toggle-plan"><span class="check-box${p.done?' is-done':''}" aria-hidden="true"></span></label>`;
    // 作成元（Claude が追加・Muse の提案。D46）も、小さなラベルに添える
    const kind=['予定',timeRange(t),isMultiDay?`${ds2d(p.start_date).getDate()}〜${ds2d(p.end_date).getDate()}日`:'',viaOf(currentRows(),'plans',p.id)].filter(Boolean).join('・');
    const sub=[p.memo?esc(p.memo):'',p.done?'<span class="plan-done-note">済み・予算に含めない</span>':''].filter(Boolean).join('<br>');
    const main=itemHtml({kind,name:`${dotHtml(c.dot)} ${title}`,sub,lead:check,amt:(p.budget||0)>0?'−'+yen(p.budget||0):'',acts,cls:'plan-ri-main'});
    push(t.min,`<div class="ri plan-ri${p.done?' done':''}">${main}${prepHtml(p.id,title,c.dot,planList,allTasks)}</div>`);
  });
  shifts.forEach(s=>{
    const c=jobColorByName(s.job),r=calcShiftInc(s);
    const sub=[r.restMin>0?`休憩${r.restMin}分`:'',r.nightH>0?`深夜${r.nightH.toFixed(1)}h`:'',r.transport>0?`交通費 ${yen(r.transport)}`:''].filter(Boolean).join('　');
    const via=viaOf(currentRows(),'shifts',s._id);
    push(hm2min(s.start || ''),itemHtml({kind:`シフト・${s.start}〜${s.end}${via?'・'+via:''}`,name:esc(s.job),sub,dot:c.dot,amt:'+'+yen(r.total),amtIn:true}));
  });
  lds.forEach(l=>{
    const amt=parseInt(String(l.amount));
    const lidx=state.st.ledger.indexOf(l),record=`data-cal-kind="ledger" data-index="${lidx}" data-id="${l._id}"`;
    const acts=`<button type="button" class="btn sm edit" ${record} data-cal-action="edit-ledger">編集</button><button type="button" class="btn sm del" ${record} data-cal-action="delete-ledger">削除</button>`;
    push(-1,itemHtml({kind:`${l.type==='expense'?'支出':'収入'}・${esc(l.cat)}・${esc(ledgerPayLabel(l))}`,name:esc(l.name),amt:(l.type==='expense'?'−':'+')+yen(amt),amtIn:l.type!=='expense',acts}));
  });

  items.sort((a,b)=>a.sort-b.sort); // 終日(-1)が先頭、以降は時刻昇順。同値はstable sortでpush順を維持
  return items;
}

// 相手の日の詳細（見るだけ）。予定とシフトだけ
function buildPartnerDay(ds: string): DayItem[]{
  const items: DayItem[]=[];
  const data=partnerCache?.data;
  if(!data) return items;
  sharedPlansOnDay(data.plans,ds).forEach(p=>{
    const t=sharedPlanTime(p,ds);
    const multi=p.end_date!==p.start_date?`${fmtMD(ds2d(p.start_date))}〜${fmtMD(ds2d(p.end_date))}`:'';
    items.push({sort:t.min,html:itemHtml({kind:['予定',timeRange(t)].filter(Boolean).join('・'),name:MoneyUI.escapeHtml(p.title),sub:multi,dot:planColor(p.color).dot})});
  });
  sharedShiftsOnDay(data.shifts,ds).forEach(sh=>{
    const t=sharedShiftTime(sh);
    items.push({sort:hm2min(t.start),html:itemHtml({kind:`シフト・${t.start}〜${t.end}`,name:MoneyUI.escapeHtml(sh.job),dot:planColor('teal').dot})});
  });
  items.sort((a,b)=>a.sort-b.sort);
  return items;
}

export function closeDayDetail(): void{
  MoneyUI.elementById('day-detail').style.display='none';
  document.querySelectorAll('#cal-body .cday.selected').forEach(cell=>{
    cell.classList.remove('selected');cell.setAttribute('aria-expanded','false');
  });
  selDay=null;
}

// 日の詳細のボタンが指す記録（list の idx 番目）が、描いたときと同じ記録（id）かを確かめる。
// 画面が古いと、番号が別の記録を指していることがある（別の端末で消した・読み込み直した）。
// 違えば何もせず、日の詳細を描き直す
export function sameRecord(kind: 'ledger', idx: number, id: string): boolean{
  const list = state.st[kind];
  if(list[idx] && list[idx]._id===id) return true;
  console.warn('日の詳細が古かったので、描き直しました');
  refreshDayViews();
  return false;
}

// 月表示タップ時の日詳細（#day-detail、常設カード）。時刻ガターは出さず現行の見た目を維持
export function dayClick(ds: string): void{
  selDay=ds;
  document.querySelectorAll<HTMLElement>('#cal-body .cday').forEach(cell=>{
    const selected=cell.dataset.day===ds;
    cell.classList.toggle('selected',selected);
    cell.setAttribute('aria-expanded',String(selected));
  });
  const d=ds2d(ds), hd=getHoliday(ds);
  const items=viewOwner?buildPartnerDay(ds):buildDay(ds);
  // 日付はマステに書いて貼る（祝日は赤ペンで横に書く）
  let html=`<div class="day-detail-head"><h3 class="day-detail-date"><span class="tape-label bleed">${d.getMonth()+1}月${d.getDate()}日（${DAYS[d.getDay()]}）</span>${hd?`<span class="day-detail-holiday">${MoneyUI.escapeHtml(hd)}</span>`:''}</h3><span class="day-detail-actions"><button type="button" class="icon-btn" aria-label="日の詳細を閉じる" data-cal-action="close-detail"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></span></div>`;
  html += items.length ? items.map(i=>i.html).join('') : `<div class="empty day-detail-empty">${viewOwner?'この日の予定・シフトはありません':'この日は、まだ何もありません。下のボタンで足せます'}</div>`;
  MoneyUI.elementById('day-detail-content').innerHTML=html;
  MoneyUI.elementById('day-detail').style.display='block';
}
// 月表示の日を押したとき: 詳細を出し、詳細が画面の下のほうに隠れていれば、見えるところまで動かす（#71）。
// カレンダーの下のほうは残すため、詳細の上の端が画面の 35% の高さに来るまでにとどめる
export function dayCellClick(ds: string): void{
  dayClick(ds);
  const detail=MoneyUI.elementById('day-detail');
  const top=detail.getBoundingClientRect().top;
  if(top>innerHeight*0.6){
    const reduce=matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
    scrollBy({top:top-innerHeight*0.35,behavior:reduce?'auto':'smooth'});
  }
}
// dir: -1|+1。月単位で動かす
function calShift(dir: number): Promise<void>{
  const nm=addM(calY,calM,dir); calY=nm.y; calM=nm.m;
  closeDayDetail();
  return renderCal();
}
export async function prevM(): Promise<void>{await calShift(-1);}
export async function nextM(): Promise<void>{await calShift(1);}

// 予定/シフト/家計簿の増減後、開いている日の詳細を描き直す
export function refreshDayViews(): void{
  if(selDay && MoneyUI.elementById('day-detail').style.display==='block') dayClick(selDay);
}
export function togglePlanDone(id: string): void{
  const p=rowsOf('plans').find(x=>x.id===id);
  if(!p){refreshDayViews();return;} // 日の詳細が古かった（別の端末などで消えた）
  const done=!p.done;
  if(!saveRows([updatePlan(p,{done})])){refreshDayViews();return;}
  renderCal();refreshDayViews();renderHome();
  // 済みにしたとき、終わっていない準備のタスクがあれば知らせる（D44。止めはしない）
  if(done){
    const group=planGroup(rowsOf('plans'),p.id);
    const left=MoneyTasks.openCount(MoneyTasks.prepTasksOf(taskRows(),group.length?group.map(g=>g.id):[p.id]));
    if(left)MoneyUI.toast(`「${p.title}」の準備のタスクが、まだ ${left} 件終わっていません`,{ms:7000});
  }
}


/** カレンダー上部の固定ボタンを登録する。 */
export function bindCalendarControls(): void {
  // 予定の詳細から準備のタスクを足した・変えたら、日の詳細とセルのタスクの件数を描き直す
  onTasksChanged(() => {
    if (!MoneyUI.elementById('sec-cal').classList.contains('active')) return;
    void renderCal();
    refreshDayViews();
  });
  document.querySelectorAll<HTMLButtonElement>('.cal-nav button').forEach((button, i) => {
    button.addEventListener('click', () => { void (i === 0 ? prevM() : nextM()); });
  });
  const root = MoneyUI.elementById('sec-cal');
  root.addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    const who = event.target.closest<HTMLElement>('[data-cal-who]');
    if (who && root.contains(who)) { switchWho(who.dataset.calWho || 'me'); return; }
    const action = event.target.closest<HTMLElement>('[data-cal-action]');
    if (action && root.contains(action)) {
      const name = action.dataset.calAction;
      if (viewOwner && name !== 'close-detail') return; // 相手のカレンダーは見るだけ
      const ds = action.dataset.calDate === 'none' ? undefined : selDay || undefined;
      if (name === 'add-plan') openPlanModal(ds);
      else if (name === 'add-shift') openShiftModal(ds);
      else if (name === 'add-ledger') openLedgerModal(ds);
      else if (name === 'close-detail') closeDayDetail();
      else if (name === 'open-task') openTaskSheet(action.dataset.taskId || null, action);
      else if (name === 'add-prep') openNewTaskSheet({ planId: action.dataset.planId || null, opener: action });
      else if (name === 'edit-plan' || name === 'delete-plan') {
        // 予定は行の ID で開く・消す（もうなければ、日の詳細を描き直す）
        const id = action.dataset.id;
        if (!id) return;
        if (name === 'edit-plan') openPlanEdit(id);
        else deletePlan(id, action);
      }
      else if (name === 'edit-ledger' || name === 'delete-ledger') {
        const index = Number(action.dataset.index);
        const id = action.dataset.id;
        if (action.dataset.calKind !== 'ledger' || !Number.isInteger(index) || !id || !sameRecord('ledger', index, id)) return;
        if (name === 'edit-ledger') openLdgEdit(index);
        else delLedger(index);
      }
      return;
    }
    const cell = event.target.closest<HTMLElement>('.cday[data-day]');
    if (cell && root.contains(cell) && cell.dataset.day) dayCellClick(cell.dataset.day);
  });
  root.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (!(event.target instanceof HTMLElement) || !event.target.matches('.cday[data-day]')) return;
    event.preventDefault();
    if (event.target.dataset.day) dayCellClick(event.target.dataset.day);
  });
  root.addEventListener('change', event => {
    if (!(event.target instanceof HTMLInputElement) || event.target.dataset.calAction !== 'toggle-plan') return;
    const id = event.target.dataset.id;
    if (id) togglePlanDone(id);
  });
}
