// ホームの画面（D20 の 8）。計算は ../home.ts。
import { state } from '../state.ts';
import { currentRows } from '../sync.ts';
import { getToday, getNow, gY, gM, gD, toDS, addM, ds2d, monthDay, DAYS } from '../dates.ts';
import * as MoneyCalc from '../money.ts';
import * as MoneyUI from '../ui.ts';
import { estimateAcct, buildBalanceSeries } from '../home.ts';
import { mascotView, daysSinceRecord, charDelayMs } from '../mascot.ts';
import { mascotFacts } from '../mascot-facts.ts';
import { decorateMascot, initMascotMotion } from '../mascot-motion.ts';
import { ensureHolidays, getHoliday } from '../holidays.ts';
import { recordStreak } from '../streak.ts';
import { cycle, getActualCard, cardCloseDay } from '../cards.ts';
import { jobPayDay, jobCloseDayNum, totalShiftIncForJob, getActualSalary, calcShiftInc } from '../shifts.ts';
import { monthlyRowsIn, monthlyPayLabel } from './monthly.ts';
import { monthLedger } from '../ledger.ts';
import { getPlansForDay } from '../plans.ts';
import { planColor } from '../palette.ts';
import { renderHomeTasks } from './tasks.ts';
import { openLedgerModal } from './ledger.ts';
import { openPlanModal } from './plans.ts';
import { openWd } from './atm.ts';
import type { Rows } from '../money.ts';

// お金を「-¥1,200」「¥3,400」の形にする（マイナスはそのまま出す。D11）
const yenSigned=(v: number): string=>(v<0?'-':'')+'¥'+Math.abs(v).toLocaleString();
// 金銭出納帳の書き方（D45）。¥ は付けず、増減は「+30,000」「−50,000」、残高は「185,700」（マイナスは数学の − で書く）
const signed=(v: number): string=>(v<0?'−':'+')+Math.abs(v).toLocaleString();
const plain=(v: number): string=>(v<0?'−':'')+Math.abs(v).toLocaleString();
const md=(dt: Date): string=>`${dt.getMonth()+1}/${dt.getDate()}`;
const eventLabel=(e: { kind: string; label: string }): string=>e.kind==='salary'?`${e.label}の給料`:e.kind==='card_bill'?`${e.label}の引き落とし`:e.label;
// これから90日のお金の動き（D22）。金銭出納帳の形で、日付順に、その日の終わりの残高を添える（D45）。
// 月が変わるところにマステの見出し、同じ日の2行目からは「〃」。残高のいちばん低い日は、赤ペンの丸で囲む
function renderTimeline(): void{
  const{start,rows}=MoneyCalc.timeline(currentRows(),getToday());
  let html='<li class="cash-cols" aria-hidden="true"><span>日付</span><span>内容</span><span>金額</span><span>残高</span></li>';
  html+=`<li class="cash-start"><span class="d">${md(ds2d(getToday()))}</span><span class="what">口座の残高（推定）</span><span></span><span class="bal strong${start<0?' neg':''}"><span class="sr-only">残高 </span>${plain(start)}</span></li>`;
  let month=-1,prevDate='';
  for(const e of rows){
    const dt=ds2d(e.date),kind=UPCOMING_KIND[e.kind]||'';
    if(dt.getMonth()!==month){month=dt.getMonth();prevDate='';html+=`<li class="cash-month"><span class="tape-label">${month+1}月</span></li>`;}
    const date=e.date===prevDate?`<span class="d same"><span aria-hidden="true">〃</span><span class="sr-only">${md(dt)}</span></span>`:`<span class="d">${md(dt)}</span>`;
    prevDate=e.date;
    const balText=e.balance===null?'':`<span class="sr-only">残高 </span>`+(e.lowest?`<span class="circled">${plain(e.balance)}</span><span class="sr-only">（いちばん低い）</span>`:plain(e.balance));
    const bal=`<span class="bal${e.balance!==null&&e.balance<0?' neg':''}${e.lowest?' lowest':''}">${balText}</span>`;
    // 内容の欄はせまいので、カードの引き落としは「カード Aカード」と書く（見本と同じ。種類の字で引き落としと分かる）
    html+=`<li>${date}<span class="what">${kind?`<small>${kind}</small>`:''}${MoneyUI.escapeHtml(e.kind==='card_bill'?e.label:eventLabel(e))}</span><span class="amt ${e.amount<0?'out':'in'}">${signed(e.amount)}</span>${bal}</li>`;
  }
  if(!rows.length)html+='<li class="empty">この先90日、口座のお金の動きはありません</li>';
  MoneyUI.elementById('forecast-content').innerHTML=html;
  MoneyUI.elementById('forecast-count').textContent=`${rows.length}件`;
}

// ホーム（D11: いちばん大事な数字・タスクの1行・記録のボタン・今日のお知らせ・これからのお金の動き・くわしく）。数えるのは src/money.ts
export function renderHome(): void{const y=gY(),m=gM(),d=gD();
  const rows=currentRows(),sp=MoneyCalc.spendable(rows,getToday()),bal=estimateAcct(),pd=ds2d(sp.minDate);
  // 使えるお金は、青インクで大きく書く。¥ は少し小さく（D45）。足りない（マイナス）ときは、まとまりごと赤ペンにする
  const spEl=MoneyUI.elementById('home-spendable');
  spEl.innerHTML=`${sp.amount<0?'-':''}<span class="home-yen">¥</span>${Math.abs(sp.amount).toLocaleString()}`;spEl.closest('.home-main')!.classList.toggle('short',sp.amount<0);
  // いちばん低くなる日は、赤ペンの丸で囲む
  MoneyUI.elementById('home-spendable-sub').innerHTML=sp.minDays===0?`この先${sp.days}日で、今日がいちばん低い残高です`:`いちばん低くなるのは <span class="circled">${pd.getMonth()+1}/${pd.getDate()}</span>（${sp.minDays}日後）<small>${sp.days}日先まで</small>`;
  const balEl=MoneyUI.elementById('home-balance');
  balEl.textContent=yenSigned(bal);balEl.classList.toggle('negative',bal<0);
  renderHomeTasks();
  renderMascot(sp.amount);
  // 今日のお知らせ（作り方は前と同じ）。1枚の付箋に、1行ずつ書く（D45）。種類（.ok など）は行のクラスに残す
  const todayDS=toDS(y,m,d),alerts: string[]=[],esc=MoneyUI.escapeHtml;
  state.st.cards.forEach((card,ci)=>{
    if(monthDay(y,m,parseInt(card.billDay))===d){const f=cycle(card,0),actual=getActualCard(ci,y,m);if(actual)alerts.push(`<li class="abar ok">今日 <strong>${esc(card.name)}</strong> 引き落とし ¥${parseInt(String(actual.actualAmount)).toLocaleString()} <span class="act-badge">実額反映済</span></li>`);else if(f.amount>0)alerts.push(`<li class="abar-action"><strong>${esc(card.name)}</strong> の引き落とし日（推定 ¥${f.amount.toLocaleString()}）</li>`);}
    if(!card._deleted&&cardCloseDay(card,y,m)===d)alerts.push(`<li class="abar neutral">今日は <strong>${esc(card.name)}</strong> の締め日</li>`);
  });
  state.st.jobs.forEach(job=>{
    const jPayD=monthDay(y,m,jobPayDay(job)),jShimeD=jobCloseDayNum(job,y,m);
    if(d===jPayD){const sm=addM(y,m,-1);const estInc=totalShiftIncForJob(job.name,sm.y,sm.m);const actual=getActualSalary(job.name,sm.y,sm.m);if(actual)alerts.push(`<li class="abar ok">今日 <strong>${esc(job.name)}</strong> 給料（${sm.m+1}月分） 入金 ¥${parseInt(String(actual.actualAmount)).toLocaleString()} <span class="act-badge">実額反映済</span></li>`);else if(estInc>0)alerts.push(`<li class="abar-action"><strong>${esc(job.name)}</strong> 給料の入金日（${sm.m+1}月分 推定 ¥${estInc.toLocaleString()}）</li>`);}
    if(d===jShimeD&&d!==jPayD)alerts.push(`<li class="abar neutral">今日は <strong>${esc(job.name)}</strong> の締め日 — ${jPayD}日払い</li>`);
  });
  monthlyRowsIn(y,m).filter(fc=>monthDay(y,m,fc.day)===d).forEach(fc=>{alerts.push(fc.kind==='income'?`<li class="abar ok">今日 <strong>${esc(fc.name)}</strong> 入金 ¥${fc.amount.toLocaleString()}</li>`:`<li class="abar warn">今日 <strong>${esc(fc.name)}</strong> ${monthlyPayLabel(fc)} ¥${fc.amount.toLocaleString()}</li>`);});
  state.st.shifts.filter(s=>s.date===todayDS).forEach(s=>{const r=calcShiftInc(s);alerts.push(`<li class="abar info">今日 <strong>${esc(s.job)}</strong> ${s.start}〜${s.end} (¥${r.total.toLocaleString()})</li>`);});
  // 予定は、行の頭の点を予定の色にする（前の 📅 の絵文字の代わり）
  getPlansForDay(todayDS).filter(p=>!p.done).forEach(p=>{const c=planColor(p.color);alerts.push(`<li class="abar plan" style="--dot:${c.dot}"><strong>${esc(p.title)}</strong>${(p.budget||0)>0?` 予算 ¥${(p.budget||0).toLocaleString()}`:''}</li>`);});
  // 行が多い日（月末など）は、傾けずに貼る（長い文は、傾けると読みにくい）
  MoneyUI.elementById('alerts-home').innerHTML=alerts.length?`<aside class="fusen home-alerts${alerts.length>2?' flat':''}" aria-labelledby="home-alerts-title"><h2 class="fusen-title" id="home-alerts-title">今日のお知らせ</h2><ul>${alerts.join('')}</ul></aside>`:'';
  renderHomeUpcoming(rows);
  if(MoneyUI.dialogById('home-more').open)renderHomeMore();
}

// マスコットの棒人間（D33・D42）。表情（姿勢）とセリフは src/mascot.ts が決める。動かすのは src/mascot-motion.ts
let holidayAskedFor: string | null=null; // 今日の祝日を、もう調べに行ったか（1日1回。ネットにつながらなければ、祝日なしで動く）
function renderMascot(spendable: number): void{
  const today=getToday(),dates=state.st.ledger.map(l=>l.date);
  if(holidayAskedFor!==today){holidayAskedFor=today;void ensureHolidays([today]).then(()=>{if(getHoliday(today))renderMascot(spendable);});}
  const jobs=state.st.jobs.filter(j=>!j._deleted);
  const facts=mascotFacts({
    ledger:state.st.ledger,payDays:jobs.length?jobs.map(jobPayDay):[parseInt(String(state.st.shiftPayDay))||10],budget:Number(state.st.budget)||0,today,
    plans:state.st.plans,shifts:state.st.shifts,holiday:getHoliday(today),
  });
  const v=mascotView({spendable,streak:recordStreak(dates,today).current,recordedToday:dates.includes(today),daysSinceRecord:daysSinceRecord(dates,today),facts,hour:getNow().getHours(),today});
  setMascotLine(MoneyUI.elementById('home-mascot-text'),v.text);
  MoneyUI.elementById('home-mascot').hidden=false;
  decorateMascot({hour:getNow().getHours(),streak:recordStreak(dates,today).current,mood:v.mood,line:v.text}); // 動き（D41）: 夜・王冠・朝ののび・記録のお祝い
}

// セリフを1文字ずつ出す（動きは CSS。文字ごとに --i を付け、順に出す）。同じセリフのままの再描画では、触らない（何度も動かさない）。
// 読み上げには全文を1つだけ渡し、1文字ずつの span は読み上げから外す。動きを減らす設定のときは CSS 側で最初から全部出す
function setMascotLine(box: HTMLElement,text: string): void{
  if(box.dataset.text===text)return;
  box.dataset.text=text;
  const chars=Array.from(text);
  const full=document.createElement('span');full.className='sr-only';full.textContent=text;
  const line=document.createElement('span');line.className='mascot-line';line.setAttribute('aria-hidden','true');
  line.style.setProperty('--step',`${charDelayMs(chars.length)}ms`);
  chars.forEach((c,i)=>{const s=document.createElement('span');s.className='mascot-ch';s.style.setProperty('--i',String(i));s.textContent=c;line.appendChild(s);});
  box.replaceChildren(full,line);
}

// これからのお金の動き（2週間）。給料・引き落とし・予定など、口座のお金が動くものを日付の順に（src/money.ts の upcoming）。
// 方眼に書いた行（D45）。種類は名前の前に小さく印刷の字で書き、入るお金は青インク、出るお金は墨で書く
const UPCOMING_KIND: Record<string, string> ={salary:'給料',fixed_income:'入金',ledger_income:'入金',fixed_cost:'引き落とし',card_bill:'カード',ledger_expense:'口座払い',withdrawal:'ATM',plan:'予定'};
function renderHomeUpcoming(rows: Rows): void{
  const box=MoneyUI.elementById('home-upcoming');
  const list=MoneyCalc.upcoming(rows,getToday(),14);
  if(!list.length){box.innerHTML='<li class="empty">この2週間、口座のお金の動きはありません</li>';return;}
  box.innerHTML=list.map(e=>{
    const dt=ds2d(e.date),kind=UPCOMING_KIND[e.kind]||'';
    return `<li class="up-row"><span class="up-date">${md(dt)}(${DAYS[dt.getDay()]})</span><span class="up-label">${kind?`<small class="up-kind">${kind}</small>`:''}${MoneyUI.escapeHtml(eventLabel(e))}</span><span class="up-amount ${e.amount<0?'out':'in'}">${e.amount<0?'−':'+'}¥${Math.abs(e.amount).toLocaleString()}</span></li>`;
  }).join('');
}

// くわしく（画面を開いているときだけ描く。グラフは見えていないと大きさが決まらないため）
function renderHomeMore(): void{renderBalanceChart();renderTimeline();renderHomeBudget();}
// 「くわしく」の画面（下から出る）を開く。グラフは、画面が見えてから描く
let closeHomeMoreFn: (() => void) | null=null;
export function openHomeMore(opener: HTMLElement): void{closeHomeMoreFn=MoneyUI.openSheet(MoneyUI.dialogById('home-more'),opener);renderHomeMore();}
export function closeHomeMore(): void{if(closeHomeMoreFn)closeHomeMoreFn();}
function renderHomeBudget(): void{
  const y=gY(),m=gM(),lexp=monthLedger(y,m).filter(l=>l.type==='expense').reduce((a,l)=>a+parseInt(String(l.amount)),0);
  const bud=state.st.budget||0,pct=bud>0?Math.min(100,Math.round(lexp/bud*100)):0;
  MoneyUI.elementById('h-budlbl').textContent='予算 ¥'+bud.toLocaleString();
  MoneyUI.elementById('h-budused').textContent='支出 ¥'+lexp.toLocaleString();
  // 8割を超えたら、赤ペンの色にする（色は css/screens/home.css）
  const bar=MoneyUI.elementById('h-prog');
  bar.style.width=pct+'%';bar.classList.toggle('over',pct>80);
}


// 残高の推移のグラフ（D45。docs/DESIGN.md の「グラフ」）。SVG で描き、色と書体は CSS（css/screens/home.css の .hc-*）のトークンで付ける（夜のノートでも自動で変わる）。
// - 方眼のマス目が目盛り。シートの方眼（#home-more の背景）と線が重なるように、グラフの位置から罫線のずれを数えて描く
// - 残高は、お金が動いた日にだけ変わるので、青インクの階段の線（斜めにつながない）。点はお金が動いた日、白い点は今日
// - ¥0 は赤ペンの線。残高がずっと 0 より上なら、¥0 から下の目盛りまでは波線で省く。0 を下回る所は、線も赤ペンにする
// - いちばん低い日は赤ペンで丸をつけ、日付と金額を書き添える。グラフの中に押せる場所は作らない（同じことは下の一覧に書いてある）
const CELL=18;
const SVG_NS='http://www.w3.org/2000/svg';
const DAYS_PER_CELL=[3,5,6,9,10,15,18,30]; // よこ1マスの日数（90日がマスにちょうど収まるもの）
const NICE=[1000,2000,5000,10000,20000,50000,100000,200000,500000,1000000,2000000,5000000];
const MAX_ROWS=14; // たてのマスの数の上限（グラフの高さ）
// 目盛りの字（2マスごと）。1万円の倍数は「24万」、そうでなければ「¥4,000」
const yLabel=(v: number, two: number): string=>v===0?'¥0':two%10000===0?`${v<0?'-':''}${Math.abs(v)/10000}万`:`${v<0?'-':''}¥${Math.abs(v).toLocaleString()}`;
const cellLabel=(s: number): string=>s>=10000?`${s/10000}万円`:`${s.toLocaleString()}円`;

// 縦の目盛り。いちばん細かい刻みで、MAX_ROWS マスに収まるものを選ぶ
function yScale(lo: number, hi: number): { step: number; top: number; bottom: number; broken: boolean }{
  for(const step of NICE){
    const two=step*2;
    // いちばん低い点の下に、日付と金額を書き添える余白（2マス半）を取る
    let top=Math.ceil(hi/two)*two,bottom=Math.floor((lo-2.5*step)/two)*two;
    if(lo>=0&&bottom<0)bottom=0; // 残高が 0 を下回らないなら、マイナスの目盛りは描かない
    if(bottom>0&&bottom<=two)bottom=0; // 0 のすぐ上なら、省かずに 0 から描く
    if(top-bottom<4*step)top=bottom+4*step;
    if((top-bottom)/step<=MAX_ROWS)return{step,top,bottom,broken:bottom>0};
  }
  const step=NICE[NICE.length-1];
  return{step,top:Math.ceil(hi/step/2)*step*2,bottom:Math.min(0,Math.floor(lo/step/2)*step*2),broken:false};
}

function svgEl(tag: string, attrs: Record<string, string | number>, text?: string): SVGElement{
  const e=document.createElementNS(SVG_NS,tag);
  for(const[k,v]of Object.entries(attrs))e.setAttribute(k,String(v));
  if(text!==undefined)e.textContent=text;
  return e;
}
// 学校のグラフの、目盛りを省く波線（x0 から x1 まで、高さ y）
const wave=(x0: number, x1: number, y: number): string=>`M${x0} ${y} q4.5 -3 9 0`+' t9 0'.repeat(Math.max(0,Math.ceil((x1-x0)/9)-1));

function renderBalanceChart(): void{
  const box=MoneyUI.elementById('balance-chart');
  const sheet=box.closest('dialog');
  const width=box.clientWidth;
  if(!sheet||!width)return; // 見えていないと、大きさと方眼の位置が決まらない
  const{dates,balances,marks,lowIndex}=buildBalanceSeries();
  const n=balances.length;
  // シートの方眼の罫線は、シートの中の (18k-1)px から 1px（背景の位置 -1px）。グラフの左上から見たときの罫線の位置
  const r=box.getBoundingClientRect(),sr=sheet.getBoundingClientRect();
  const ox=((r.left-sr.left-sheet.clientLeft+sheet.scrollLeft)%CELL+CELL)%CELL;
  const oy=((r.top-sr.top-sheet.clientTop+sheet.scrollTop)%CELL+CELL)%CELL;
  const gx=(k: number): number=>k*CELL-0.5-ox,gy=(k: number): number=>k*CELL-0.5-oy;
  // よこ: 目盛りの字の分（3マス弱）をあけ、そこから 90日をマスに収める
  const kx0=Math.ceil((48+ox+0.5)/CELL),cellsAvail=Math.floor((width-6-gx(kx0))/CELL);
  const dpc=DAYS_PER_CELL.find(v=>Math.ceil((n-1)/v)<=cellsAvail)??DAYS_PER_CELL[DAYS_PER_CELL.length-1];
  const xL=gx(kx0),x=(i: number): number=>xL+i/dpc*CELL,xR=x(n-1);
  // たて
  const lo=Math.min(...balances),hi=Math.max(...balances);
  const{step,top,bottom,broken}=yScale(lo,hi);
  const rows=(top-bottom)/step,ky0=Math.ceil((20+oy+0.5)/CELL);
  const yT=gy(ky0),y=(v: number): number=>yT+(top-v)/step*CELL;
  const yB=y(bottom),yZero=broken?yB+2*CELL:y(0),yAxis=Math.max(yB,yZero);
  const height=Math.ceil(yAxis+30);

  const svg=svgEl('svg',{class:'hc',width,height,viewBox:`0 0 ${width} ${height}`,role:'img','aria-labelledby':'home-chart-desc'});
  const today=ds2d(dates[0]),last=ds2d(dates[n-1]),low=ds2d(dates[lowIndex]);
  const yen=(v: number): string=>`${v<0?'マイナス':''}${Math.abs(v).toLocaleString()}円`;
  svg.append(svgEl('title',{id:'home-chart-desc'},`口座の残高の推移。今日は${yen(balances[0])}。`+(lowIndex>0?`${low.getMonth()+1}月${low.getDate()}日に${yen(balances[lowIndex])}でいちばん低くなる。`:'今日がいちばん低い。')+`${last.getMonth()+1}月${last.getDate()}日は${yen(balances[n-1])}。`));
  // 数字を書く線（2マスごと）を少し濃く
  let strong='';
  for(let k=0;k<=rows;k+=2)strong+=`M${xL} ${y(top-k*step)}H${xR}`;
  svg.append(svgEl('path',{class:'hc-strong',d:strong}));
  // たての軸（省いた所は切る）と ¥0 の線
  svg.append(svgEl('path',{class:'hc-axis',d:broken?`M${xL} ${yT}V${yB+CELL-6}M${xL} ${yB+CELL+7}V${yZero}`:`M${xL} ${yT}V${yAxis}`}));
  svg.append(svgEl('path',{class:'hc-zero',d:`M${xL} ${yZero}H${xR}`}));
  if(broken){
    const yw=yB+CELL;
    svg.append(svgEl('path',{class:'hc-cut',d:wave(xL-9,xR,yw+1.75)}));
    svg.append(svgEl('path',{class:'hc-wave',d:wave(xL-9,xR,yw-1.75)+wave(xL-9,xR,yw+5.25)}));
  }
  // 階段の線
  let d=`M${xL} ${y(balances[0])}`;const dots: number[]=[];
  for(let i=1;i<n;i++)if(balances[i]!==balances[i-1]||marks[i].length){if(balances[i]!==balances[i-1])d+=`H${x(i)}V${y(balances[i])}`;dots.push(i);}
  d+=`H${xR}`;
  const above='hc-clip-above',below='hc-clip-below';
  const defs=svgEl('defs',{});
  const ca=svgEl('clipPath',{id:above}),cb=svgEl('clipPath',{id:below});
  ca.append(svgEl('rect',{x:0,y:0,width,height:Math.max(0,yZero)}));
  cb.append(svgEl('rect',{x:0,y:yZero,width,height:Math.max(0,height-yZero)}));
  defs.append(ca,cb);svg.append(defs);
  svg.append(svgEl('path',{class:'hc-bleed',d}));
  svg.append(svgEl('path',{class:'hc-line','clip-path':`url(#${above})`,d}));
  if(lo<0)svg.append(svgEl('path',{class:'hc-line neg','clip-path':`url(#${below})`,d}));
  for(const i of dots)svg.append(svgEl('circle',{class:balances[i]<0?'hc-dot neg':'hc-dot',cx:x(i),cy:y(balances[i]),r:3}));
  svg.append(svgEl('circle',{class:'hc-today',cx:xL,cy:y(balances[0]),r:3.6}));
  // いちばん低い日に赤ペンの丸と、日付と金額
  const lx=x(lowIndex),ly=y(balances[lowIndex]);
  svg.append(svgEl('ellipse',{class:'hc-low-ring',cx:lx,cy:ly,rx:10.5,ry:8.5,transform:`rotate(-10 ${lx} ${ly})`}));
  const right=lx<(xL+xR)/2,anchor=right?'start':'end',tx=right?lx+15:lx-15;
  const ty=ly+45<=(broken?yB:yAxis)?ly+24:ly-27; // 丸の下に書く。下に書く場所がなければ、丸の上に書く
  const lowText=lowIndex>0?`${low.getMonth()+1}/${low.getDate()} いちばん低い`:'今日がいちばん低い';
  svg.append(svgEl('text',{class:'hc-low',x:tx,y:ty,'text-anchor':anchor},lowText));
  svg.append(svgEl('text',{class:'hc-low',x:tx,y:ty+17,'text-anchor':anchor},`${balances[lowIndex]<0?'-':''}¥${Math.abs(balances[lowIndex]).toLocaleString()}`));
  // 目盛りの字
  svg.append(svgEl('text',{class:'hc-note',x:width-2,y:Math.max(11,yT-8),'text-anchor':'end'},`よこ1マス ${dpc}日　たて1マス ${cellLabel(step)}`));
  for(let k=0;k<=rows;k+=2){const v=top-k*step;if(v===0)continue;svg.append(svgEl('text',{class:'hc-ylab',x:xL-6,y:y(v)+4,'text-anchor':'end'},yLabel(v,step*2)));}
  svg.append(svgEl('text',{class:'hc-ylab zero',x:xL-6,y:yZero+4,'text-anchor':'end'},'¥0'));
  // よこの字: 今日・月の初め・最後の日。字が重なる所は書かない
  const ticks: { i: number; text: string; anchor: string }[]=[{i:0,text:'今日',anchor:'start'}];
  for(let i=1;i<n-1;i++){const dt=ds2d(dates[i]);if(dt.getDate()===1)ticks.push({i,text:`${dt.getMonth()+1}/1`,anchor:'middle'});}
  ticks.push({i:n-1,text:`${last.getMonth()+1}/${last.getDate()}`,anchor:'end'});
  let tickPath='',prevX=-Infinity;
  for(const t of ticks){
    const tx2=x(t.i);
    if(t.anchor==='middle'&&(tx2-prevX<34||xR-tx2<34))continue;
    prevX=tx2;tickPath+=`M${tx2} ${yAxis}v6`;
    svg.append(svgEl('text',{class:'hc-xlab',x:tx2,y:yAxis+22,'text-anchor':t.anchor},t.text));
  }
  svg.append(svgEl('path',{class:'hc-axis',d:tickPath}));
  box.replaceChildren(svg);
  MoneyUI.elementById('balance-warn').innerHTML=lo<0?'<p class="redpen home-warn">この期間に、残高がマイナスになる日があります</p>':'';
}

/** ホームの固定ボタンを登録する。 */
export function bindHomeControls(): void {
  initMascotMotion({ setLine: text => setMascotLine(MoneyUI.elementById('home-mascot-text'), text) });
  const mascot = MoneyUI.elementById('home-mascot-btn');
  // 押すと、動きを選ぶシート（D42 の追記）。シートと Motion は、初めて押したときに読む（起動を重くしない。読んだファイルは Service Worker が先読みしてある）
  mascot.addEventListener('click', () => { void import('../react/mascot-sheet.tsx').then(m => m.openMascotSheet(mascot)); });
  MoneyUI.elementById('home-add-ledger').addEventListener('click', () => openLedgerModal());
  MoneyUI.elementById('home-add-plan').addEventListener('click', () => openPlanModal());
  MoneyUI.elementById('home-open-atm').addEventListener('click', openWd);
  const more = MoneyUI.elementById('home-more-btn');
  more.addEventListener('click', () => openHomeMore(more));
  MoneyUI.elementById('home-more-close').addEventListener('click', closeHomeMore);
  // グラフは、シートの方眼に線を合わせて描く。幅が変わったときと、書体が届いて上の字の高さが変わったときに描き直す
  const redrawChart = (): void => { if (MoneyUI.dialogById('home-more').open) renderBalanceChart(); };
  addEventListener('resize', redrawChart);
  more.addEventListener('click', () => { void document.fonts.ready.then(redrawChart); });
}
