// ホームの画面（D20 の 8）。計算は ../home.ts。
import { state } from '../state.ts';
import { currentRows, rowsOf, currentSettings } from '../sync.ts';
import { getToday, getNow, gY, gM, gD, toDS, addM, ds2d, monthDay, DAYS, hhmm } from '../dates.ts';
import * as MoneyCalc from '../money.ts';
import * as MoneyUI from '../ui.ts';
import { estimateAcct, buildBalanceSeries } from '../home.ts';
import { mascotView, daysSinceRecord, charDelayMs } from '../mascot.ts';
import { mascotFacts } from '../mascot-facts.ts';
import { decorateMascot, initMascotMotion } from '../mascot-motion.ts';
import { ensureHolidays, getHoliday } from '../holidays.ts';
import { recordStreak } from '../streak.ts';
import { allCards, cycle, getActualCard, cardCloseDay } from '../cards.ts';
import { allJobs, allShifts, activeJobs, jobName, jobPayDay, jobCloseDayNum, totalShiftIncForJob, getActualSalary, calcShiftInc } from '../shifts.ts';
import { monthlyRowsIn, monthlyPayLabel } from './monthly.ts';
import { ledgerEntries, inMonth } from '../ledger.ts';
import { monthEndForecast } from '../analysis.ts';
import { plansOnDay } from '../plans.ts';
import { planColor } from '../palette.ts';
import { renderHomeTasks } from './tasks.ts';
import { openLedgerModal } from './ledger.ts';
import { openPlanModal } from './plans.ts';
import { openWd } from './atm.ts';
import type { Rows } from '../money.ts';
import { token, onThemeChange } from '../theme.ts';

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
  allCards().forEach(card=>{
    if(monthDay(y,m,card.bill_day)===d){const f=cycle(card,0),actual=getActualCard(card.id,y,m);if(actual)alerts.push(`<li class="abar ok">今日 <strong>${esc(card.name)}</strong> 引き落とし ¥${actual.actual_amount.toLocaleString()} <span class="act-badge">実額反映済</span></li>`);else if(f.amount>0)alerts.push(`<li class="abar-action"><strong>${esc(card.name)}</strong> の引き落とし日（推定 ¥${f.amount.toLocaleString()}）</li>`);}
    if(!card.deleted_at&&cardCloseDay(card,y,m)===d)alerts.push(`<li class="abar neutral">今日は <strong>${esc(card.name)}</strong> の締め日</li>`);
  });
  allJobs().forEach(job=>{
    const jPayD=monthDay(y,m,jobPayDay(job)),jShimeD=jobCloseDayNum(job,y,m);
    if(d===jPayD){const sm=addM(y,m,-1);const estInc=totalShiftIncForJob(job.id,sm.y,sm.m);const actual=getActualSalary(job.id,sm.y,sm.m);if(actual)alerts.push(`<li class="abar ok">今日 <strong>${esc(job.name)}</strong> 給料（${sm.m+1}月分） 入金 ¥${actual.actual_amount.toLocaleString()} <span class="act-badge">実額反映済</span></li>`);else if(estInc>0)alerts.push(`<li class="abar-action"><strong>${esc(job.name)}</strong> 給料の入金日（${sm.m+1}月分 推定 ¥${estInc.toLocaleString()}）</li>`);}
    if(d===jShimeD&&d!==jPayD)alerts.push(`<li class="abar neutral">今日は <strong>${esc(job.name)}</strong> の締め日 — ${jPayD}日払い</li>`);
  });
  monthlyRowsIn(y,m).filter(fc=>monthDay(y,m,fc.day)===d).forEach(fc=>{alerts.push(fc.kind==='income'?`<li class="abar ok">今日 <strong>${esc(fc.name)}</strong> 入金 ¥${fc.amount.toLocaleString()}</li>`:`<li class="abar warn">今日 <strong>${esc(fc.name)}</strong> ${monthlyPayLabel(fc)} ¥${fc.amount.toLocaleString()}</li>`);});
  allShifts().filter(s=>s.date===todayDS).forEach(s=>{const r=calcShiftInc(s);alerts.push(`<li class="abar info">今日 <strong>${esc(jobName(s.job_id))}</strong> ${hhmm(s.start_time)}〜${hhmm(s.end_time)} (¥${r.total.toLocaleString()})</li>`);});
  // 予定は、行の頭の点を予定の色にする（前の 📅 の絵文字の代わり）
  plansOnDay(rowsOf('plans'),todayDS).filter(p=>!p.done).forEach(p=>{const c=planColor(p.color);alerts.push(`<li class="abar plan" style="--dot:${c.dot}"><strong>${esc(p.title)}</strong>${(p.budget||0)>0?` 予算 ¥${(p.budget||0).toLocaleString()}`:''}</li>`);});
  // 行が多い日（月末など）は、傾けずに貼る（長い文は、傾けると読みにくい）
  MoneyUI.elementById('alerts-home').innerHTML=alerts.length?`<aside class="fusen home-alerts${alerts.length>2?' flat':''}" aria-labelledby="home-alerts-title"><h2 class="fusen-title" id="home-alerts-title">今日のお知らせ</h2><ul>${alerts.join('')}</ul></aside>`:'';
  renderHomeUpcoming(rows);
  if(MoneyUI.dialogById('home-more').open)renderHomeMore();
}

// マスコットの棒人間（D33・D42）。表情（姿勢）とセリフは src/mascot.ts が決める。動かすのは src/mascot-motion.ts
let holidayAskedFor: string | null=null; // 今日の祝日を、もう調べに行ったか（1日1回。ネットにつながらなければ、祝日なしで動く）
function renderMascot(spendable: number): void{
  const today=getToday(),ledger=ledgerEntries(currentRows()),dates=ledger.map(l=>l.date);
  if(holidayAskedFor!==today){holidayAskedFor=today;void ensureHolidays([today]).then(()=>{if(getHoliday(today))renderMascot(spendable);});}
  const jobs=activeJobs();
  const facts=mascotFacts({
    ledger,payDays:jobs.length?jobs.map(jobPayDay):[currentSettings().shift_pay_day||10],budget:currentSettings().budget||0,today,
    plans:rowsOf('plans'),shifts:allShifts().map(s=>({...s,job:jobName(s.job_id)})),holiday:getHoliday(today),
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
function renderHomeMore(): void{renderBalanceChart();renderTimeline();renderHomeBudget();renderLanding();}
// 「くわしく」の画面（下から出る）を開く。グラフは、画面が見えてから描く
let closeHomeMoreFn: (() => void) | null=null;
export function openHomeMore(opener: HTMLElement): void{closeHomeMoreFn=MoneyUI.openSheet(MoneyUI.dialogById('home-more'),opener);renderHomeMore();}
export function closeHomeMore(): void{if(closeHomeMoreFn)closeHomeMoreFn();}
// 「¥18.5万」の形（1万未満は「¥3,400」）。予想は目安なので、細かい桁は出さない
const yenMan=(v: number): string=>Math.abs(v)<10000?'¥'+Math.round(v).toLocaleString():'¥'+(Math.round(v/1000)/10).toLocaleString()+'万';
// 今月の着地の予想（D49）。いまの支出・予想・幅を文字で、棒に「いま」「予想」「予算」の位置を出す
function renderLanding(): void{
  const box=MoneyUI.elementById('h-landing');
  const f=monthEndForecast(ledgerEntries(currentRows()),getToday());
  if(!f){box.innerHTML='<p class="home-more-note">先月までの家計簿がたまると、予想が出ます</p>';return;}
  const bud=currentSettings().budget||0;
  const scale=Math.max(f.forecastHigh,bud,1),pct=(v: number): string=>(Math.min(100,v/scale*100)).toFixed(1)+'%';
  const over=bud>0?f.forecast-bud:0;
  const verdict=bud<=0?'':over>0?`<p class="landing-verdict over">予算を 約${yenMan(over)} こえそう</p>`:`<p class="landing-verdict">予算に 約${yenMan(-over)} 余りそう</p>`;
  const nextDay=gD()+1,dim=new Date(gY(),gM()+1,0).getDate();
  const basis=nextDay>dim?'今日で月末なので、いまの支出がそのまま着地です':`過去${f.months}か月の、${nextDay}日〜月末の支出の平均（¥${f.typical.toLocaleString()}）を足した見込み`;
  box.innerHTML=`<p class="landing-line"><span>いま ¥${f.spent.toLocaleString()}</span><span class="landing-arrow" aria-hidden="true">→</span><span>月末は <b>約${yenMan(f.forecast)}</b></span></p>`+
    // 幅は、少ない月と多い月で違うときだけ出す（過去の月が1つだけなら同じになる）
    (yenMan(f.forecastLow)!==yenMan(f.forecastHigh)?`<p class="landing-range">（${yenMan(f.forecastLow)}〜${yenMan(f.forecastHigh)}）</p>`:'')+
    `<div class="landing-bar" role="img" aria-label="いまの支出 ${f.spent.toLocaleString()}円、予想 ${f.forecast.toLocaleString()}円${bud>0?'、予算 '+bud.toLocaleString()+'円':''}">`+
      `<span class="landing-range-band" style="left:${pct(f.forecastLow)};width:calc(${pct(f.forecastHigh)} - ${pct(f.forecastLow)})"></span>`+
      `<span class="landing-spent" style="width:${pct(f.spent)}"></span>`+
      `<span class="landing-mark forecast" style="left:${pct(f.forecast)}"></span>`+
      (bud>0?`<span class="landing-mark budget" style="left:${pct(bud)}"></span>`:'')+
    `</div>`+
    `<p class="landing-legend"><span class="k spent">いま</span><span class="k forecast">予想</span>${bud>0?`<span class="k budget">予算 ¥${bud.toLocaleString()}</span>`:''}</p>`+
    verdict+`<p class="home-more-note">${basis}</p>`;
}
function renderHomeBudget(): void{
  const y=gY(),m=gM(),lexp=inMonth(rowsOf('ledger_entries'),y,m).filter(l=>l.kind==='expense').reduce((a,l)=>a+l.amount,0);
  const bud=currentSettings().budget||0,pct=bud>0?Math.min(100,Math.round(lexp/bud*100)):0;
  MoneyUI.elementById('h-budlbl').textContent='予算 ¥'+bud.toLocaleString();
  MoneyUI.elementById('h-budused').textContent='支出 ¥'+lexp.toLocaleString();
  // 8割を超えたら、赤ペンの色にする（色は css/screens/home.css）
  const bar=MoneyUI.elementById('h-prog');
  bar.style.width=pct+'%';bar.classList.toggle('over',pct>80);
}


// 残高の推移のグラフ（D45 の追記。docs/DESIGN.md の「グラフ」）。Chart.js の折れ線で描く。
// - 線は青インク、線の下をうすく塗る。0 を下回る所は、線も塗りも赤ペン。¥0 は赤ペンの点線
// - 点は今日・お金が動いた日・いちばん低い日（赤ペンの大きい点）
// - 線を押すと、その日の残高と、その日のお金の動きが付箋の吹き出しに出る
// - 色と書体は css/base.css のトークンを読む（夜のノートに切り替わったら描き直す。bindHomeControls）
let balChart: { destroy(): void } | null=null;
function rgba(color: string, a: number): string{
  const m=/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  return m?`rgba(${parseInt(m[1],16)},${parseInt(m[2],16)},${parseInt(m[3],16)},${a})`:color;
}
const yenTick=(v: number): string=>{const a=Math.abs(v);return(v<0?'-':'')+(a>=10000?`${Math.round(a/1000)/10}万`:`¥${a.toLocaleString()}`);};
function renderBalanceChart(): void{
  const{labels,balances,marks,lowIndex}=buildBalanceSeries();
  const canvas=MoneyUI.elementById('balance-chart') as HTMLCanvasElement;
  const ctx=canvas.getContext('2d');
  if(!ctx)return;
  const c={paper:token('--paper')||'#FFFFFF',grid:token('--grid-strong')||'#B4CCE0',ink:token('--ink')||'#2045A8',red:token('--red')||'#E0283B',sumi:token('--sumi')||'#2A2E36',soft:token('--sumi-soft')||'#6A707C',fusen:token('--fusen')||'#FFE45C',onFusen:token('--on-fusen')||'#2A2E36',hand:token('--hand')||'sans-serif'};
  const font=(size: number)=>({family:c.hand,weight:600,size});
  const showLow=lowIndex>0;
  if(balChart)balChart.destroy();
  balChart=new Chart(ctx,{type:'line',data:{labels,datasets:[
    {label:'口座の残高',data:balances,borderWidth:2.5,tension:0.1,
      pointRadius:balances.map((_b,i)=>i===lowIndex&&showLow?6:i===0?4.5:marks[i].length?3:0),
      pointHoverRadius:6,
      pointBackgroundColor:balances.map((b,i)=>i===0?c.paper:(i===lowIndex&&showLow)||b<0?c.red:c.ink),
      pointBorderColor:balances.map((b,i)=>(i===lowIndex&&showLow)||b<0?c.red:c.ink),
      pointBorderWidth:balances.map((_b,i)=>i===0?2:1),
      fill:{target:'origin',above:rgba(c.ink,0.10),below:rgba(c.red,0.14)},
      segment:{borderColor:(s: { p0DataIndex: number })=>{const i=s.p0DataIndex;return balances[i]<0||balances[i+1]<0?c.red:c.ink;}}},
    {data:balances.map(()=>0),borderColor:rgba(c.red,0.55),borderDash:[4,4],borderWidth:1.2,pointRadius:0,pointHoverRadius:0,fill:false},
  ]},options:{responsive:true,maintainAspectRatio:false,animation:false,interaction:{mode:'index',intersect:false},
    plugins:{legend:{display:false},
      tooltip:{backgroundColor:c.fusen,titleColor:c.onFusen,bodyColor:c.onFusen,titleFont:font(13),bodyFont:font(13),cornerRadius:0,padding:9,displayColors:false,borderColor:'rgba(0,0,0,.12)',borderWidth:1,
        filter:(t: { datasetIndex: number })=>t.datasetIndex===0,
        callbacks:{title:(t: { dataIndex: number }[])=>labels[t[0].dataIndex],
          label:(t: { raw: number })=>`残高 ${yenSigned(t.raw)}`,
          afterBody:(t: { dataIndex: number }[])=>{const i=t[0].dataIndex;return i===lowIndex&&showLow?['▼ ここがいちばん低い',...marks[i]]:marks[i];}}}},
    scales:{x:{grid:{display:false},border:{color:c.sumi,width:1.5},ticks:{color:c.sumi,font:font(11),maxRotation:0,autoSkip:true,maxTicksLimit:7}},
      y:{grid:{color:c.grid,drawTicks:false},border:{display:false},ticks:{color:c.soft,font:font(11.5),padding:6,maxTicksLimit:6,callback:yenTick}}}}});
  MoneyUI.elementById('balance-warn').innerHTML=balances.some(b=>b<0)?'<p class="redpen home-warn">この期間に、残高がマイナスになる日があります</p>':'';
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
  // グラフは、手書きの書体が届いたときと、夜のノートに切り替わったとき（色が変わる）に描き直す。幅が変わったときは Chart.js が合わせる
  const redrawChart = (): void => { if (MoneyUI.dialogById('home-more').open) renderBalanceChart(); };
  onThemeChange(redrawChart);
  more.addEventListener('click', () => { void document.fonts.ready.then(redrawChart); });
}
