// 家計簿の入力・一覧・グラフ（D20 の 7・D50）。記録は ledger_entries の行を直接読み書きする（D47 の手順3）。
// カテゴリの一覧は categories の行から読む（D47 の手順6）。保存するときに、名前からカテゴリの行の id を探す
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { saveRows, rowsOf, currentRows } from '../sync.ts';
import { categoryNames, categoryIdFor, type Kind } from '../categories.ts';
import { getToday, getNow, addM, ds2d, DAYS } from '../dates.ts';
import { followMonth } from '../clock.ts';
import * as ink from './ledger-ink.ts';
import { toast } from '../ui.ts';
import { ledgerEntries, inMonth, payLabel, ledgerFields, insertLedger, updateLedger, deleteLedgerChange, nextLedgerPosition, type LedgerEntry } from '../ledger.ts';
import { queueCelebration } from '../mascot-motion.ts';
import { Analysis } from './analysis.tsx';
import { MonthlyTab, saveMonthlyFromLedger } from './monthly.tsx';
import { sortByPosition } from '../rows.ts';
import { getVersion } from '../state.ts';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import { useChart } from '../react/use-chart.ts';
import { Modal, type ModalOpen } from '../react/parts.tsx';

type Pay = 'cash' | 'bank' | 'card';
type Receive = '現金' | '口座振込';
type LedgerTab = 'list' | 'graph' | 'monthly';

/** 家計簿で見ている月・表示（記録一覧・分析・毎月のお金）・グラフの期間 */
const ledgerStore = createStore<{ y: number; m: number; tab: LedgerTab; graphMode: 'month' | 'year' }>({ y: getNow().getFullYear(), m: getNow().getMonth(), tab: 'list', graphMode: 'month' });

export function onLedgerDayChanged(prev: Date, now: Date): void {
  ledgerStore.set(s => ({ ...s, ...followMonth({ y: s.y, m: s.m }, prev, now) }));
}
/** 家計簿の表示を切り替える（毎月のお金を開く入口からも呼ぶ） */
export function ldgTab(tab: LedgerTab): void { ledgerStore.set(s => ({ ...s, tab })); }

const yenSigned = (v: number): string => (v < 0 ? '-' : '') + '¥' + Math.abs(v).toLocaleString();
/** 今の家計簿の記録（カテゴリの名前つき） */
export const allLedger = (): LedgerEntry[] => ledgerEntries(currentRows());
const findEntry = (id: string | null): LedgerEntry | undefined => (id ? allLedger().find(l => l.id === id) : undefined);

/** 一覧に出すカテゴリの名前（使っているものを並び順に。1つもなければ最初のカテゴリ） */
const catsOf = (kind: string): string[] => categoryNames(currentRows(), kind === 'income' ? 'income' : 'expense');

// 支払い方法の選択肢: 現金・口座（D11）・カード。削除済みのカードは、その記録が使っているときだけ出す
type PayOption = { label: string; pay: Pay; cardId: string | null };
export function payOptions(curCardId: string | null): PayOption[] {
  const cards = sortByPosition(rowsOf('cards')).filter(c => !c.deleted_at || c.id === curCardId);
  return [{ label: '現金', pay: 'cash', cardId: null }, { label: '口座', pay: 'bank', cardId: null }, ...cards.map(c => ({ label: c.name, pay: 'card' as const, cardId: c.id }))];
}
const isPaySel = (o: PayOption, pay: Pay, cardId: string | null): boolean => o.pay === 'card' ? pay === 'card' && cardId === o.cardId : pay !== 'card' && pay === o.pay;
const payHint = (pay: Pay): string => pay === 'card' ? 'カードの引き落とし日に、口座から引きます' : pay === 'bank' ? '振込・口座引き落としなど。その日に口座の残高から引きます' : '現金は、ATM で引き出したときに口座から引いています';

/**
 * 入力の値から、保存する列を作る。カテゴリの行が見つからなければ null。
 * 新しいユーザーで、カテゴリの行がまだない（最初のカテゴリを見せているだけ）ときは、その行を作る変更も返す（記録と同じ1回の保存に入れる）
 */
function fieldsFrom(i: { date: string; amount: string; name: string; memo: string; kind: string; cat: string; pay: Pay; cardId: string | null; receive: Receive }) {
  const cat = categoryIdFor(currentRows(), (i.kind === 'income' ? 'income' : 'expense') as Kind, i.cat, { newId: () => crypto.randomUUID(), now: new Date().toISOString() });
  if (!cat) { toast('カテゴリが見つかりません。設定でカテゴリを確かめてください'); return null; }
  return { fields: ledgerFields({ date: i.date, kind: i.kind, amount: parseInt(i.amount), name: i.name || i.cat, memo: i.memo, categoryId: cat.id, pay: i.pay, cardId: i.cardId, receive: i.receive === '現金' ? 'cash' : 'bank' }), catChanges: cat.changes };
}

export function delLedger(id: string): void {
  if (findEntry(id)) saveRows([deleteLedgerChange(id)]);
}

// ---------- 入力の部品（記録・編集で同じ） ----------
/** 支出・収入の切り替え */
function TypeChips({ id, type, prefix, onPick }: { id: string; type: string; prefix: string; onPick: (t: string) => void }) {
  return (
    <div className="pay-chips ldg-type" id={id} role="group" aria-label="種類">
      <button type="button" className={'pay-chip' + (type === 'expense' ? ' sel' : '')} data-ledger-action={prefix + 'type-expense'} aria-pressed={type === 'expense'} onClick={() => onPick('expense')}>支出</button>
      <button type="button" className={'pay-chip' + (type === 'income' ? ' sel' : '')} data-ledger-action={prefix + 'type-income'} aria-pressed={type === 'income'} onClick={() => onPick('income')}>収入</button>
    </div>
  );
}
function CatChips({ id, cats, cat, action, onPick }: { id: string; cats: string[]; cat: string; action: string; onPick: (c: string) => void }) {
  return (
    <div className="cat-chips" id={id} role="group" aria-label="カテゴリ">
      {cats.map(c => <button key={c} type="button" className={'chip' + (cat === c ? ' sel' : '')} data-ledger-action={action} data-value={c} aria-pressed={cat === c} onClick={() => onPick(c)}>{c}</button>)}
    </div>
  );
}
function PayChips({ id, pay, cardId, action, onPick }: { id: string; pay: Pay; cardId: string | null; action: string; onPick: (o: PayOption) => void }) {
  return (
    <div className="pay-chips" id={id} role="group" aria-label="支払い方法">
      {payOptions(cardId).map((o, k) => {
        const on = isPaySel(o, pay, cardId);
        return <button key={k} type="button" className={'pay-chip' + (on ? ' sel' : '')} data-ledger-action={action} data-index={k} aria-pressed={on} onClick={() => onPick(o)}>{o.label}</button>;
      })}
    </div>
  );
}
function ReceiveChips({ id, receive, action, show, onPick }: { id: string; receive: Receive; action: string; show: boolean; onPick: (r: Receive) => void }) {
  return (
    <div className="pay-chips" id={id} role="group" aria-label="受取方法">
      {show && (['現金', '口座振込'] as const).map(o => <button key={o} type="button" className={'pay-chip' + (receive === o ? ' sel' : '')} data-ledger-action={action} data-value={o} aria-pressed={receive === o} onClick={() => onPick(o)}>{o}</button>)}
    </div>
  );
}
const receiveHint = (r: Receive): string => r === '口座振込' ? '口座振込は口座残高にプラスされます' : '現金受取は口座残高に影響しません';

// ---------- 記録する（ホーム・カレンダー・家計簿から） ----------
const addStore = createStore<ModalOpen<{ ds?: string; repeat?: boolean }>>({ open: false, seq: 0, params: {} });
/** 記録する画面を開く。ds: 日付（なければ今日）。repeat: 「毎月くり返す」を選んだ状態で開く（毎月のお金を入れる入口） */
export function openLedgerModal(ds?: string, opts: { repeat?: boolean } = {}): void {
  addStore.set(s => ({ open: true, seq: s.seq + 1, params: { ds, repeat: !!opts.repeat } }));
}
const closeLdgModal = (): void => addStore.set(s => (s.open ? { ...s, open: false } : s));

export function LedgerAddModal() {
  const s = useStore(addStore);
  return <Modal id="ldg-mbg" open={s.open} seq={s.seq}><LedgerAddForm key={s.seq} p={s.params} open={s.open} /></Modal>;
}

function LedgerAddForm({ p, open }: { p: { ds?: string; repeat?: boolean }; open: boolean }) {
  useAppState();
  const [type, setType] = useState('expense');
  const [pay, setPay] = useState<Pay>('cash');
  const [cardId, setCardId] = useState<string | null>(null);
  const [cat, setCat] = useState(() => catsOf('expense')[0] || '');
  const [receive, setReceive] = useState<Receive>('現金');
  const [date, setDate] = useState(p.ds || getToday());
  const [amount, setAmount] = useState('');
  const [name, setName] = useState('');
  const [memo, setMemo] = useState('');
  const [repeat, setRepeat] = useState(!!p.repeat);
  const [nameErr, setNameErr] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!open) return; const t = setTimeout(() => amountRef.current?.focus(), 80); return () => clearTimeout(t); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const cats = catsOf(type);
  const shownCat = cats.includes(cat) ? cat : cats[0] || '';
  const dt = ds2d(date || getToday());

  const save = (): void => {
    const n = name.trim(), note = memo.trim();
    if (!date || !amount) return;
    if (repeat) {
      // 「毎月くり返す」（D14）: その日を毎月の日にして、その月から数える
      if (!n) { setNameErr(true); nameRef.current?.focus(); return; }
      const byCard = type === 'expense' && pay === 'card' && !!cardId;
      if (!saveMonthlyFromLedger({ name: n, amount: parseInt(amount), dateKey: date, kind: type, payment_method: byCard ? 'card' : pay === 'bank' ? 'bank' : 'cash', card_id: byCard ? cardId : null })) return;
      closeLdgModal();
      return;
    }
    const built = fieldsFrom({ date, amount, name: n, memo: note, kind: type, cat: shownCat, pay, cardId, receive });
    if (!built) return;
    if (!saveRows([...built.catChanges, insertLedger(crypto.randomUUID(), built.fields, nextLedgerPosition(rowsOf('ledger_entries')))])) return;
    queueCelebration();
    closeLdgModal();
  };

  return <>
    <h3>収支を記録</h3>
    <TypeChips id="ldg-type-chips" type={type} prefix="" onPick={t => { setType(t); setCat(catsOf(t)[0] || ''); }} />
    <div className="fg ldg-amount-fg"><label htmlFor="ldg-amount">金額（円）</label><input ref={amountRef} type="number" inputMode="numeric" id="ldg-amount" placeholder="1500" value={amount} onChange={e => setAmount(e.currentTarget.value)} /></div>
    {/* 「毎月くり返す」を選ぶと、カテゴリと備考は残らないので隠す */}
    <div className="fg" id="ldg-cat-wrap" hidden={repeat}><label>カテゴリ</label><CatChips id="cat-chips" cats={cats} cat={shownCat} action="select-cat" onPick={setCat} /></div>
    <div className="fg" id="ldg-pay-wrap" style={{ display: type === 'income' ? 'none' : 'block' }}><label>支払い方法</label>
      <PayChips id="ldg-pay-chips" pay={pay} cardId={cardId} action="select-pay" onPick={o => { setPay(o.pay); setCardId(o.cardId); }} />
      <div className="hint" id="ldg-pay-hint">{type === 'income' ? '' : payHint(pay)}</div></div>
    {/* 毎月の収入は、口座に入るものとして数える（受取方法を隠す。D14） */}
    <div className="fg" id="ldg-receive-wrap" style={{ display: type === 'income' && !repeat ? 'block' : 'none' }}><label>受取方法</label>
      <ReceiveChips id="ldg-receive-chips" receive={receive} action="select-receive" show={type === 'income'} onPick={setReceive} />
      <div className="hint" id="ldg-receive-hint">{receiveHint(receive)}</div></div>
    <div className="fg"><label htmlFor="ldg-name" id="ldg-name-label">名前</label>
      <input ref={nameRef} id="ldg-name" placeholder={repeat ? (type === 'income' ? '仕送り、奨学金など' : '家賃、動画のサブスクなど') : 'ランチ、交通費など'} aria-describedby="ldg-name-err" value={name} onChange={e => setName(e.currentTarget.value)} />
      <div className="form-err" id="ldg-name-err" role="alert" hidden={!nameErr}>毎月のお金には名前を入れてください（家賃・動画のサブスクなど）</div></div>
    <div className="fg"><label htmlFor="ldg-date">日付</label><input type="date" id="ldg-date" value={date} onChange={e => { setDate(e.currentTarget.value); setNameErr(false); }} /></div>
    <label className="ldg-repeat"><input type="checkbox" id="ldg-repeat" checked={repeat} onChange={e => { setRepeat(e.currentTarget.checked); setNameErr(false); }} /><span>毎月くり返す</span></label>
    <div className="ldg-repeat-hint" id="ldg-repeat-hint" hidden={!repeat}>{repeat ? `毎月${dt.getDate()}日に数えます（${dt.getFullYear()}年${dt.getMonth() + 1}月から）。家計簿の記録には1件ずつは出ず、「毎月のお金」に入ります${type === 'income' ? '。毎月の収入は、口座に入るものとして数えます' : ''}` : ''}</div>
    <div className="fg" id="ldg-memo-wrap" hidden={repeat}><label htmlFor="ldg-memo">メモ</label><textarea id="ldg-memo" placeholder="任意" value={memo} onChange={e => setMemo(e.currentTarget.value)}></textarea></div>
    <div className="ldg-sheet-actions"><button type="button" className="btn" data-ledger-action="close-add" onClick={closeLdgModal}>キャンセル</button><button type="button" className="btn primary" data-ledger-action="save-add" onClick={save}>保存</button></div>
  </>;
}

// ---------- 記録を直す ----------
const editStore = createStore<ModalOpen<{ id: string | null }>>({ open: false, seq: 0, params: { id: null } });
/** 記録を直す画面を開く（もうなければ開かない） */
export function openLdgEdit(id: string): void {
  if (!findEntry(id)) return; // 一覧が古かった（別の端末などで消えた）
  editStore.set(s => ({ open: true, seq: s.seq + 1, params: { id } }));
}
const closeLdgEdit = (): void => editStore.set(s => (s.open ? { ...s, open: false } : s));

export function LedgerEditModal() {
  const s = useStore(editStore);
  return <Modal id="ldg-edit-mbg" open={s.open} seq={s.seq}>{s.params.id && <LedgerEditForm key={s.seq} id={s.params.id} />}</Modal>;
}

function LedgerEditForm({ id }: { id: string }) {
  useAppState();
  const [l] = useState(() => findEntry(id));
  const startPay: Pay = l?.payment_method === 'card' && l.card_id ? 'card' : l?.payment_method === 'bank' ? 'bank' : 'cash';
  const [type, setType] = useState(l?.kind || 'expense');
  const [cat, setCat] = useState(l?.category || '');
  const [pay, setPay] = useState<Pay>(startPay);
  const [cardId, setCardId] = useState<string | null>(startPay === 'card' ? l?.card_id ?? null : null);
  const [receive, setReceive] = useState<Receive>(l?.kind === 'income' && l.payment_method !== 'cash' ? '口座振込' : '現金');
  const [date, setDate] = useState(l?.date || '');
  const [amount, setAmount] = useState(l ? String(l.amount) : '');
  const [name, setName] = useState(l?.name || '');
  const [memo, setMemo] = useState(l?.memo || '');
  const cats = catsOf(type);
  const shownCat = cats.includes(cat) ? cat : cats[0] || '';

  const save = (): void => {
    if (!date || !amount) return;
    const original = findEntry(id);
    if (!original) { closeLdgEdit(); return; } // 開いているあいだに、別の端末などで消えた
    const built = fieldsFrom({ date, amount, name: name.trim(), memo: memo.trim(), kind: type, cat: shownCat, pay, cardId, receive });
    if (!built) return;
    if (!saveRows([...built.catChanges, updateLedger(original, built.fields)])) return;
    closeLdgEdit();
  };

  return <>
    <h3>記録を編集</h3>
    <TypeChips id="lde-type-chips" type={type} prefix="edit-" onPick={setType} />
    <div className="fg ldg-amount-fg"><label htmlFor="lde-amount">金額（円）</label><input type="number" inputMode="numeric" id="lde-amount" value={amount} onChange={e => setAmount(e.currentTarget.value)} /></div>
    <div className="fg"><label>カテゴリ</label><CatChips id="lde-cat-chips" cats={cats} cat={shownCat} action="select-edit-cat" onPick={setCat} /></div>
    <div className="fg" id="lde-pay-wrap" style={{ display: type === 'income' ? 'none' : 'block' }}><label>支払い方法</label>
      <PayChips id="lde-pay-chips" pay={pay} cardId={cardId} action="select-edit-pay" onPick={o => { setPay(o.pay); setCardId(o.cardId); }} />
      <div className="hint" id="lde-pay-hint">{type === 'income' ? '' : payHint(pay)}</div></div>
    <div className="fg" id="lde-receive-wrap" style={{ display: type === 'income' ? 'block' : 'none' }}><label>受取方法</label>
      <ReceiveChips id="lde-receive-chips" receive={receive} action="select-edit-receive" show={type === 'income'} onPick={setReceive} />
      <div className="hint" id="lde-receive-hint">{receiveHint(receive)}</div></div>
    <div className="fg"><label htmlFor="lde-name">名前</label><input id="lde-name" value={name} onChange={e => setName(e.currentTarget.value)} /></div>
    <div className="fg"><label htmlFor="lde-date">日付</label><input type="date" id="lde-date" value={date} onChange={e => setDate(e.currentTarget.value)} /></div>
    <div className="fg"><label htmlFor="lde-memo">メモ</label><textarea id="lde-memo" placeholder="任意" value={memo} onChange={e => setMemo(e.currentTarget.value)}></textarea></div>
    <div className="ldg-sheet-actions"><button type="button" className="btn" data-ledger-action="close-edit" onClick={closeLdgEdit}>キャンセル</button><button type="button" className="btn primary" data-ledger-action="save-edit" onClick={save}>保存</button></div>
  </>;
}

// ---------- 家計簿のタブ ----------
// 金額の書き方: 支出は墨で「−」、収入は青インクで「+」（見本の「お金の動き」と同じ。D45）
const Amount = ({ type, amount }: { type: string; amount: number }) =>
  <span className={'ldg-amt ' + (type === 'expense' ? 'out' : 'in')}>{`${type === 'expense' ? '−' : '+'}¥${amount.toLocaleString()}`}</span>;

export function LedgerSection() {
  useAppState();
  const s = useStore(ledgerStore);
  const tabs: [LedgerTab, string][] = [['list', '記録一覧'], ['graph', '分析'], ['monthly', '毎月のお金']];
  const showYearNav = s.tab === 'graph' && s.graphMode === 'year';
  const move = (dir: number): void => ledgerStore.set(c => { const nm = addM(c.y, c.m, dir); return { ...c, y: nm.y, m: nm.m }; });
  const moveYear = (dir: number): void => ledgerStore.set(c => ({ ...c, y: c.y + dir }));
  return <>
    <div className="page-title">家計簿</div>
    <div className="tab2" id="ldg-main-tabs" role="group" aria-label="家計簿の表示">
      {tabs.map(([t, label]) => <button key={t} type="button" className={'tb2' + (s.tab === t ? ' active' : '')} aria-pressed={s.tab === t} onClick={() => ldgTab(t)}>{label}</button>)}
    </div>
    {/* 記録一覧・グラフで共有する、見ている年月。毎月のお金は月送りを使わない */}
    <div className="month-nav ldg-nav" id="ldg-month-nav" style={{ display: s.tab === 'monthly' || showYearNav ? 'none' : 'flex' }}>
      <button type="button" className="btn sm" aria-label="前の月" onClick={() => move(-1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg></button>
      <div className="month-nav-label" id="ldg-month-label">{`${s.y}年${s.m + 1}月`}</div>
      <button type="button" className="btn sm" aria-label="次の月" onClick={() => move(1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg></button>
    </div>
    <div className="month-nav ldg-nav" id="ldg-year-nav" style={{ display: s.tab !== 'monthly' && showYearNav ? 'flex' : 'none' }}>
      <button type="button" className="btn sm" aria-label="前の年" onClick={() => moveYear(-1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg></button>
      <div className="month-nav-label" id="ldg-year-label">{`${s.y}年`}</div>
      <button type="button" className="btn sm" aria-label="次の年" onClick={() => moveYear(1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg></button>
    </div>
    <div id="ldg-list-sec" style={{ display: s.tab === 'list' ? 'block' : 'none' }}>
      <Metrics y={s.y} m={s.m} />
      <button type="button" className="btn primary full ldg-add" data-ledger-action="open-add" onClick={() => openLedgerModal()}><span aria-hidden="true">＋</span> 支出・収入を記録</button>
      <LedgerList y={s.y} m={s.m} />
    </div>
    <div id="ldg-graph-sec" style={{ display: s.tab === 'graph' ? 'block' : 'none' }}>
      <div className="tab2 small" id="ldg-graph-mode-tabs" role="group" aria-label="グラフの期間">
        <button type="button" className={'tb2' + (s.graphMode === 'month' ? ' active' : '')} aria-pressed={s.graphMode === 'month'} onClick={() => ledgerStore.set(c => ({ ...c, graphMode: 'month' }))}>月</button>
        <button type="button" className={'tb2' + (s.graphMode === 'year' ? ' active' : '')} aria-pressed={s.graphMode === 'year'} onClick={() => ledgerStore.set(c => ({ ...c, graphMode: 'year' }))}>年</button>
      </div>
      {/* 分析（D28）：React で作るグラフ。新しいものを上に置く。グラフは見えているときだけ描く（見えていないと大きさが決まらないため） */}
      <div id="analysis-root">{s.tab === 'graph' && <Analysis y={s.y} m={s.m} monthMode={s.graphMode === 'month'} />}</div>
      <SpendCharts y={s.y} m={s.m} year={s.graphMode === 'year'} show={s.tab === 'graph'} />
    </div>
    {/* 毎月のお金（D14） */}
    <div id="ldg-monthly-sec" style={{ display: s.tab === 'monthly' ? 'block' : 'none' }}>
      <p className="monthly-lead">家賃・サブスク・仕送りなど、毎月同じ日に動くお金です。残高の見込みに入ります（家計簿の記録には1件ずつは出ません）。</p>
      <button type="button" className="btn primary full ldg-add" data-ledger-action="open-monthly-add" onClick={() => openLedgerModal(undefined, { repeat: true })}><span aria-hidden="true">＋</span> 毎月のお金を入れる</button>
      <MonthlyTab />
    </div>
  </>;
}

function Metrics({ y, m }: { y: number; m: number }) {
  const ml = inMonth(allLedger(), y, m);
  const exp = ml.filter(l => l.kind === 'expense').reduce((a, l) => a + l.amount, 0);
  const inc = ml.filter(l => l.kind === 'income').reduce((a, l) => a + l.amount, 0);
  const bal = inc - exp;
  return (
    <div className="metrics ldg-metrics">
      <div className="met"><div className="met-l">支出</div><div className="met-v ldg-out" id="ldg-exp">{'¥' + exp.toLocaleString()}</div></div>
      <div className="met"><div className="met-l">収入</div><div className="met-v ldg-in" id="ldg-inc">{'¥' + inc.toLocaleString()}</div></div>
      <div className="met"><div className="met-l">収支</div><div className={'met-v ldg-net' + (bal < 0 ? ' minus' : '')} id="ldg-bal">{(bal > 0 ? '+' : '') + yenSigned(bal)}</div></div>
    </div>
  );
}

/** 記録の一覧。日付ごとにまとめ、日を押すと1件ずつ開く */
function LedgerList({ y, m }: { y: number; m: number }) {
  const [opened, setOpened] = useState<Set<string>>(() => new Set());
  const ml = inMonth(allLedger(), y, m).sort((a, b) => b.date.localeCompare(a.date));
  const cards = rowsOf('cards');
  if (!ml.length) return <div id="ldg-list"><p className="empty">この月の記録はまだありません。上の「支出・収入を記録」から書きこめます</p></div>;
  const groups: Record<string, LedgerEntry[]> = {};
  ml.forEach(l => { (groups[l.date] ||= []).push(l); });
  const toggle = (id: string): void => setOpened(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  return (
    <div id="ldg-list">
      {Object.keys(groups).sort((a, b) => b.localeCompare(a)).map(date => {
        const items = groups[date];
        const d = ds2d(date);
        const dayExp = items.filter(l => l.kind === 'expense').reduce((a, l) => a + l.amount, 0);
        const dayInc = items.filter(l => l.kind === 'income').reduce((a, l) => a + l.amount, 0);
        const groupId = `ldg-group-${date}`;
        const open = opened.has(groupId);
        return (
          <div key={date} className="ldg-day-group">
            <div className="ldg-day-header" id={`${groupId}-header`} role="button" tabIndex={0} aria-expanded={open} aria-controls={groupId} data-ledger-action="toggle-group" data-group-id={groupId}
              onClick={() => toggle(groupId)} onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(groupId); } }}>
              <span className="ldg-day-date">{`${d.getMonth() + 1}/${d.getDate()}`}<small>{`(${DAYS[d.getDay()]})`}</small></span>
              <span className="ldg-day-summary">{`${items.length}件`}</span>
              <span className="ldg-day-total">{(dayExp > 0 || !dayInc) && <Amount type="expense" amount={dayExp} />}{dayInc > 0 && <Amount type="income" amount={dayInc} />}</span>
              <span className={'ldg-day-arrow' + (open ? ' open' : '')} id={`${groupId}-arrow`} aria-hidden="true"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></span>
            </div>
            {/* 1件ずつ（開いたときに出る） */}
            <div className={'ldg-day-detail' + (open ? ' open' : '')} id={groupId} role="region" aria-labelledby={`${groupId}-header`}>
              {items.map(l => (
                <div key={l.id} className="ri ldg-item">
                  <div className="ldg-item-body">
                    <div className="ldg-item-name"><small className="ldg-cat">{l.category}</small>{l.name}</div>
                    <div className="ldg-item-sub">{payLabel(l, cards)}{l.memo && <span className="ldg-memo">{l.memo}</span>}</div>
                  </div>
                  <Amount type={l.kind} amount={l.amount} />
                  <div className="ldg-item-ops">
                    <button className="btn sm edit" data-ledger-action="list-edit" data-id={l.id} onClick={() => openLdgEdit(l.id)}>編集</button>
                    <button className="btn sm del" data-ledger-action="list-delete" data-id={l.id} onClick={() => delLedger(l.id)}>削除</button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** 前からあるグラフ: カテゴリ別のドーナツと、日別（年は月別）の支出の棒。夜のノートに切り替わったら描き直す（useChart） */
function SpendCharts({ y, m, year, show }: { y: number; m: number; year: boolean; show: boolean }) {
  const exp = year ? allLedger().filter(l => l.kind === 'expense' && l.date.startsWith(`${y}-`)) : inMonth(allLedger(), y, m).filter(l => l.kind === 'expense');
  const deps = [show, y, m, year, getVersion()];
  // カテゴリ別のドーナツ。切れはしを墨のペンでふち取り、文房具の色とペンの斜線で塗る（ledger-ink.ts）
  const catRef = useChart(canvas => {
    if (!show) return null;
    const catMap: Record<string, number> = {};
    exp.forEach(l => { catMap[l.category] = (catMap[l.category] || 0) + l.amount; });
    const catLabels = Object.keys(catMap), catData = Object.values(catMap);
    const c = ink.inks();
    return new Chart(canvas.getContext('2d'), { type: 'doughnut', data: { labels: catLabels, datasets: [{ data: catData, backgroundColor: catLabels.map(cat => ink.catFill(cat)), borderColor: c.sumi, borderWidth: 1.5 }] },
      options: { responsive: true, maintainAspectRatio: false, cutout: '52%', plugins: { legend: ink.inkLegend('right'), tooltip: ink.inkTooltip({ label: (t: { label: string; parsed: number }) => `${t.label} ¥${t.parsed.toLocaleString()}` }) } } });
  }, deps);
  // 日別・月別の支出の棒。いちばん多い日（月）だけ赤ペン
  const dayRef = useChart(canvas => {
    if (!show) return null;
    let labels: string[], values: number[], xMaxTicks: number | undefined;
    if (year) {
      const monthMap: Record<number, number> = {}; for (let k = 0; k < 12; k++) monthMap[k] = 0;
      exp.forEach(l => { const k = ds2d(l.date).getMonth(); monthMap[k] = (monthMap[k] || 0) + l.amount; });
      labels = Object.keys(monthMap).map(k => (parseInt(k) + 1) + '月'); values = Object.values(monthMap);
    } else {
      const dim = new Date(y, m + 1, 0).getDate(), dayMap: Record<number, number> = {};
      for (let d = 1; d <= dim; d++) dayMap[d] = 0;
      exp.forEach(l => { const d = ds2d(l.date).getDate(); dayMap[d] = (dayMap[d] || 0) + l.amount; });
      labels = Object.keys(dayMap).map(d => d + '日'); values = Object.values(dayMap); xMaxTicks = 8;
    }
    return new Chart(canvas.getContext('2d'), { type: 'bar', data: { labels, datasets: [{ data: values, ...ink.inkBars(values.length, ink.maxIndex(values)) }] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: ink.inkTooltip({ label: (t: { parsed: { y: number } }) => `支出 ¥${t.parsed.y.toLocaleString()}` }) }, scales: ink.inkScales({ xMaxTicks }) } });
  }, deps);
  return <>
    <section className="card ana-card"><h2 className="tape-label bleed" id="cat-chart-title">{year ? 'カテゴリ別支出（年間）' : 'カテゴリ別支出'}</h2><div className="chart-wrap"><canvas ref={catRef} id="cat-chart"></canvas></div></section>
    <section className="card ana-card"><h2 className="tape-label bleed" id="day-chart-title">{year ? '月ごとの支出' : '日ごとの支出'}</h2><div className="chart-wrap"><canvas ref={dayRef} id="day-chart"></canvas></div></section>
  </>;
}
