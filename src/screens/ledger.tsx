// 家計簿の画面と、記録のシート（D20 の 7・D50・D51）。記録は ledger_entries の行を直接読み書きする（D47 の手順3）。
// カテゴリの一覧は categories の行から読む（D47 の手順6）。保存するときに、名前からカテゴリの行の id を探す。
// 見た目は見本 docs/design/ios-mock.html の家計簿: 大きな題・上の切り替え（記録・分析・毎月のお金）・月の支出のまとめ・日ごとの記録の一覧。
// 記録を足す・直すのは、下に浮かぶシート（BottomSheet）。金額は数字キー（キーボードを出さない）、カテゴリは色の丸、支払いは小さな切り替え
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { saveRows, rowsOf, currentRows, currentSettings } from '../sync.ts';
import { categoryNames, categoryIdFor, type Kind } from '../categories.ts';
import { getToday, getNow, addM, ds2d, DAYS } from '../dates.ts';
import { followMonth, daysInMonth } from '../clock.ts';
import { catLook, yen, signed } from './ledger-ink.ts';
import { toast } from '../ui.ts';
import { ledgerMark } from '../proposals.ts';
import { ledgerEntries, inMonth, payLabel, ledgerFields, insertLedger, updateLedger, deleteLedgerChange, nextLedgerPosition, type LedgerEntry, type LedgerFields } from '../ledger.ts';
import { queueCelebration } from '../mascot-motion.ts';
import { Analysis, AnalysisMoreBody, MORE_PAGE_TITLES, type AnalysisMore } from './analysis.tsx';
import { MonthlyTab, saveMonthlyFromLedger } from './monthly.tsx';
import { sortByPosition } from '../rows.ts';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import { Page, LargeTitle, SubPage, Seg, SmallSeg, Chip, ActionButton, GlassButton, RowLine, ColorCircle, Money, Icon, BottomSheet, Keypad, AmountDisplay, padNext, cssVars } from '../react/parts.tsx';

type Pay = 'cash' | 'bank' | 'card';
type Receive = '現金' | '口座振込';
type LedgerTab = 'list' | 'graph' | 'monthly';

/** 家計簿で見ている月・表示（記録・分析・毎月のお金）・押した先のページ（分析のほかの見方） */
const ledgerStore = createStore<{ y: number; m: number; tab: LedgerTab; more: AnalysisMore | null; moreOpen: boolean }>({ y: getNow().getFullYear(), m: getNow().getMonth(), tab: 'list', more: null, moreOpen: false });

export function onLedgerDayChanged(prev: Date, now: Date): void {
  ledgerStore.set(s => ({ ...s, ...followMonth({ y: s.y, m: s.m }, prev, now) }));
}
/** 家計簿の表示を切り替える（毎月のお金を開く入口からも呼ぶ）。押した先のページは閉じる */
export function ldgTab(tab: LedgerTab): void { ledgerStore.set(s => ({ ...s, tab, moreOpen: false })); }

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
const payKey = (pay: Pay, cardId: string | null): string => pay === 'card' ? `card:${cardId}` : pay;
const payHint = (pay: Pay): string => pay === 'card' ? 'カードの引き落とし日に、口座から引きます' : pay === 'bank' ? '振込・口座引き落としなど。その日に口座の残高から引きます' : '現金は、ATM で引き出したときに口座から引いています';
const receiveHint = (r: Receive): string => r === '口座振込' ? '口座振込は、口座の残高に足します' : '現金で受け取った分は、口座の残高に入りません';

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

// ====================== 記録のシート（足す・直すで同じ） ======================
interface Form {
  kind: 'expense' | 'income'; amount: string; cat: string; pay: Pay; cardId: string | null; receive: Receive;
  date: string; name: string; memo: string; repeat: boolean; more: boolean; nameErr: boolean;
}
type Patch = (p: Partial<Form> | ((c: Form) => Partial<Form>)) => void;

/**
 * シートを開いているあいだ、キーボードの数字・Backspace・Enter でも金額を入れられるようにする（パソコン用）。
 * 文字の欄に書いているときと、ボタンの上の Enter（そのボタンを押す）は除く
 */
export function usePadKeys(onKey: (k: string) => void, onEnter: () => void): void {
  const ref = useRef({ onKey, onEnter });
  useLayoutEffect(() => { ref.current = { onKey, onEnter }; });
  useEffect(() => {
    const h = (e: KeyboardEvent): void => {
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable))) return;
      if (/^[0-9]$/.test(e.key)) ref.current.onKey(e.key);
      else if (e.key === 'Backspace') ref.current.onKey('del');
      else if (e.key === 'Enter' && t?.tagName !== 'BUTTON') ref.current.onEnter();
      else return;
      e.preventDefault();
    };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, []);
}

/** 日付の札の文字（今日・昨日・11/12（木）） */
function dateText(ds: string): string {
  if (!ds) return '日付を選ぶ';
  const today = getToday(), d = ds2d(ds), t = ds2d(today);
  const diff = Math.round((t.getTime() - d.getTime()) / 864e5);
  if (diff === 0) return '今日';
  if (diff === 1) return '昨日';
  return (d.getFullYear() !== t.getFullYear() ? `${d.getFullYear()}/` : '') + `${d.getMonth() + 1}/${d.getDate()}（${DAYS[d.getDay()]}）`;
}

/** シートの中身（数字キー・カテゴリ・支払い・日付・名前とメモ・毎月くり返す）。p は id の頭（ldg・lde） */
function EntryBody({ f, set, p, add, onSave, onDelete }: { f: Form; set: Patch; p: string; add: boolean; onSave: () => void; onDelete?: () => void }) {
  useAppState();
  const cats = catsOf(f.kind);
  const shownCat = cats.includes(f.cat) ? f.cat : cats[0] || '';
  const catsRef = useRef<HTMLDivElement>(null);
  // 選んでいるカテゴリが見えるように、横に送っておく（直すときに、後ろのカテゴリを選んでいる場合）
  useEffect(() => {
    const box = catsRef.current, on = box?.querySelector<HTMLElement>('[aria-checked=true]');
    if (box && on && on.offsetLeft + on.offsetWidth > box.clientWidth) box.scrollLeft = on.offsetLeft - box.clientWidth / 2 + on.offsetWidth / 2;
  }, []);
  const n = Number(f.amount) || 0;
  const ok = n > 0 && !!f.date;
  const dt = ds2d(f.date || getToday());
  const pays = payOptions(f.cardId);
  const key = (k: string): void => set(c => ({ amount: padNext(c.amount, k) }));
  usePadKeys(key, () => { if (ok) onSave(); });
  const nameHint = f.repeat ? (f.kind === 'income' ? '仕送り、奨学金など' : '家賃、動画のサブスクなど') : `なくてもよい（${shownCat || 'カテゴリ'}）`;
  return (
    <div className="k-body ldg-k">
      <div className="s-tg ldg-type" role="radiogroup" aria-label="種類" data-v={f.kind}>
        <span className="s-tg-hl" aria-hidden="true" />
        <button type="button" role="radio" aria-checked={f.kind === 'expense'} data-ledger-action={add ? 'type-expense' : 'edit-type-expense'} onClick={() => set({ kind: 'expense', cat: f.kind === 'expense' ? f.cat : catsOf('expense')[0] || '' })}>支出</button>
        <button type="button" role="radio" aria-checked={f.kind === 'income'} data-ledger-action={add ? 'type-income' : 'edit-type-income'} onClick={() => set({ kind: 'income', cat: f.kind === 'income' ? f.cat : catsOf('income')[0] || '' })}>収入</button>
      </div>
      <AmountDisplay value={f.amount} id={`${p}-amount`} />
      {/* 「毎月くり返す」を選ぶと、カテゴリとメモは残らないので隠す */}
      {!f.repeat && (
        <div className="k-cats" role="radiogroup" aria-label="カテゴリ" id={`${p}-cats`} ref={catsRef}>
          {cats.map(c => {
            const look = catLook(c, f.kind);
            return (
              <button key={c} type="button" className="k-cat" role="radio" aria-checked={c === shownCat} data-value={c} style={cssVars({ '--c': look.color })} onClick={() => set({ cat: c })}>
                <span className="cc"><Icon name={look.icon} /></span>{c}
              </button>
            );
          })}
        </div>
      )}
      <div className="k-opts ldg-seg">
        {f.kind === 'expense'
          ? <SmallSeg id={`${p}-pay`} label="支払い方法" value={payKey(f.pay, f.cardId)} options={pays.map(o => ({ value: payKey(o.pay, o.cardId), label: o.label }))}
            onChange={v => { const o = pays.find(x => payKey(x.pay, x.cardId) === v); if (o) set({ pay: o.pay, cardId: o.cardId }); }} />
          : !f.repeat && <SmallSeg id={`${p}-receive`} label="受け取り方" value={f.receive} options={[{ value: '口座振込', label: '口座' }, { value: '現金', label: '現金' }]} onChange={v => set({ receive: v as Receive })} />}
      </div>
      <p className="foot k-note ldg-hint" id={`${p}-pay-hint`}>{f.kind === 'expense' ? payHint(f.pay) : f.repeat ? '毎月の収入は、口座に入るものとして数えます' : receiveHint(f.receive)}</p>
      <div className="ldg-chips">
        <label className="chip ldg-chip">
          <Icon name="cal" /><span>{dateText(f.date)}</span>
          <input type="date" id={`${p}-date`} aria-label="日付" value={f.date} required
            onClick={e => { try { e.currentTarget.showPicker(); } catch { /* 開けない環境では、そのまま */ } }}
            onChange={e => set({ date: e.currentTarget.value, nameErr: false })} />
        </label>
        <button type="button" className="chip ldg-chip" aria-expanded={f.more || f.repeat} aria-controls={`${p}-fields`} onClick={() => set({ more: !f.more })}>
          <Icon name="ledger" /><span>{f.name.trim() || (f.memo.trim() ? 'メモあり' : '名前・メモ')}</span>
        </button>
        {add && <Chip role="checkbox" id={`${p}-repeat`} checked={f.repeat} className="ldg-chip" onClick={() => set({ repeat: !f.repeat, nameErr: false, more: f.more || !f.repeat })}><Icon name="flow" />毎月くり返す</Chip>}
      </div>
      {(f.more || f.repeat) && (
        <div className="group ldg-fields" id={`${p}-fields`}>
          <label className="row"><span className="ldg-l">名前</span>
            <input className="plain" id={`${p}-name`} placeholder={nameHint} value={f.name} aria-describedby={`${p}-name-err`} aria-invalid={f.nameErr || undefined} enterKeyHint="done"
              onChange={e => set({ name: e.currentTarget.value, nameErr: false })} /></label>
          {!f.repeat && <label className="row"><span className="ldg-l">メモ</span>
            <textarea className="plain ldg-memo" id={`${p}-memo`} rows={1} placeholder="なくてもよい" value={f.memo} onChange={e => set({ memo: e.currentTarget.value })} /></label>}
        </div>
      )}
      <p className="foot k-note ldg-err" id={`${p}-name-err`} role="alert" hidden={!f.nameErr}>毎月のお金には名前を入れてください（家賃・動画のサブスクなど）</p>
      {f.repeat && <p className="foot k-note" id={`${p}-repeat-hint`}>{`毎月${dt.getDate()}日に数えます（${dt.getFullYear()}年${dt.getMonth() + 1}月から）。家計簿の記録には1件ずつは出ず、「毎月のお金」に入ります`}</p>}
      <Keypad onKey={key} />
      <button type="button" className="btn filled k-go" data-ledger-action={add ? 'save-add' : 'save-edit'} disabled={!ok} onClick={onSave}>{add ? (f.repeat ? '毎月のお金に入れる' : '記録する') : '直す'}</button>
      {onDelete && <button type="button" className="btn ldg-del" data-ledger-action="delete-edit" onClick={onDelete}>この記録を消す</button>}
    </div>
  );
}

// ---------- 記録する（ホーム・カレンダー・家計簿から） ----------
const addStore = createStore<{ open: boolean; seq: number; params: { ds?: string; repeat?: boolean; kind?: 'expense' | 'income' } }>({ open: false, seq: 0, params: {} });
/** 記録する画面を開く。ds: 日付（なければ今日）。repeat: 「毎月くり返す」を選んだ状態で開く（毎月のお金を入れる入口）。kind: 支出か収入か（なければ支出） */
export function openLedgerModal(ds?: string, opts: { repeat?: boolean; kind?: 'expense' | 'income' } = {}): void {
  addStore.set(s => ({ open: true, seq: s.seq + 1, params: { ds, repeat: !!opts.repeat, kind: opts.kind } }));
}
const closeLdgModal = (): void => addStore.set(s => (s.open ? { ...s, open: false } : s));

const addInit = (p: { ds?: string; repeat?: boolean; kind?: 'expense' | 'income' }): Form => {
  const kind = p.kind || 'expense';
  return { kind, amount: '', cat: catsOf(kind)[0] || '', pay: 'cash', cardId: null, receive: '口座振込', date: p.ds || getToday(), name: '', memo: '', repeat: !!p.repeat, more: false, nameErr: false };
};

export function LedgerAddModal() {
  const s = useStore(addStore);
  // 開くたびに（seq が変わるたびに）、入力を初めの値にする
  const [seq, setSeq] = useState(s.seq);
  const [f, setF] = useState(() => addInit(s.params));
  if (seq !== s.seq) { setSeq(s.seq); setF(addInit(s.params)); }
  const set: Patch = p => setF(c => ({ ...c, ...(typeof p === 'function' ? p(c) : p) }));

  const save = (): void => {
    // 閉じる動きのあいだに、もう一度押されても（Enter の連打など）、2回は保存しない
    if (!addStore.get().open) return;
    const n = f.name.trim(), note = f.memo.trim();
    if (!f.date || !(Number(f.amount) > 0)) return;
    if (f.repeat) {
      // 「毎月くり返す」（D14）: その日を毎月の日にして、その月から数える
      if (!n) { set({ nameErr: true, more: true }); setTimeout(() => document.getElementById('ldg-name')?.focus(), 0); return; }
      const byCard = f.kind === 'expense' && f.pay === 'card' && !!f.cardId;
      if (!saveMonthlyFromLedger({ name: n, amount: parseInt(f.amount), dateKey: f.date, kind: f.kind, payment_method: byCard ? 'card' : f.pay === 'bank' ? 'bank' : 'cash', card_id: byCard ? f.cardId : null })) return;
      closeLdgModal();
      return;
    }
    const cats = catsOf(f.kind);
    const built = fieldsFrom({ date: f.date, amount: f.amount, name: n, memo: note, kind: f.kind, cat: cats.includes(f.cat) ? f.cat : cats[0] || '', pay: f.pay, cardId: f.cardId, receive: f.receive });
    if (!built) return;
    if (!saveRows([...built.catChanges, insertLedger(crypto.randomUUID(), built.fields, nextLedgerPosition(rowsOf('ledger_entries')))])) return;
    queueCelebration();
    closeLdgModal();
  };

  const title = f.repeat ? '毎月のお金を追加' : f.kind === 'income' ? '収入を記録' : '支出を記録';
  return (
    <BottomSheet open={s.open} onClose={closeLdgModal} id="ldg-mbg" className="ldg-sheet" title={title}>
      <EntryBody f={f} set={set} p="ldg" add onSave={save} />
    </BottomSheet>
  );
}

// ---------- 記録を直す ----------
const editStore = createStore<{ open: boolean; seq: number; id: string | null }>({ open: false, seq: 0, id: null });
/** 記録を直す画面を開く（もうなければ開かない） */
export function openLdgEdit(id: string): void {
  if (!findEntry(id)) return; // 一覧が古かった（別の端末などで消えた）
  editStore.set(s => ({ open: true, seq: s.seq + 1, id }));
}
const closeLdgEdit = (): void => editStore.set(s => (s.open ? { ...s, open: false } : s));

const editInit = (id: string | null): Form => {
  const l = findEntry(id);
  const pay: Pay = l?.payment_method === 'card' && l.card_id ? 'card' : l?.payment_method === 'bank' ? 'bank' : 'cash';
  const kind = l?.kind === 'income' ? 'income' : 'expense';
  return {
    kind, amount: l ? String(l.amount) : '', cat: l?.category || '', pay, cardId: pay === 'card' ? l?.card_id ?? null : null,
    receive: l?.kind === 'income' && l.payment_method === 'cash' ? '現金' : '口座振込', date: l?.date || '', name: l?.name || '', memo: l?.memo || '',
    repeat: false, more: !!(l?.memo), nameErr: false,
  };
};
const fieldsOf = (l: LedgerEntry): LedgerFields => ({ date: l.date, kind: l.kind, amount: l.amount, name: l.name, memo: l.memo, category_id: l.category_id, payment_method: l.payment_method, card_id: l.card_id });

export function LedgerEditModal() {
  const s = useStore(editStore);
  const [seq, setSeq] = useState(s.seq);
  const [f, setF] = useState(() => editInit(s.id));
  if (seq !== s.seq) { setSeq(s.seq); setF(editInit(s.id)); }
  const set: Patch = p => setF(c => ({ ...c, ...(typeof p === 'function' ? p(c) : p) }));

  const save = (): void => {
    if (!editStore.get().open || !f.date || !(Number(f.amount) > 0) || !s.id) return;
    const original = findEntry(s.id);
    if (!original) { closeLdgEdit(); return; } // 開いているあいだに、別の端末などで消えた
    const cats = catsOf(f.kind);
    const built = fieldsFrom({ date: f.date, amount: f.amount, name: f.name.trim(), memo: f.memo.trim(), kind: f.kind, cat: cats.includes(f.cat) ? f.cat : cats[0] || '', pay: f.pay, cardId: f.cardId, receive: f.receive });
    if (!built) return;
    if (!saveRows([...built.catChanges, updateLedger(original, built.fields)])) return;
    closeLdgEdit();
  };
  // 消す。消したあと数秒「元に戻す」を出す（同じ id と中身で入れ直す）
  const remove = (): void => {
    if (!editStore.get().open) return;
    const original = findEntry(s.id);
    closeLdgEdit();
    if (!original) return;
    if (!saveRows([deleteLedgerChange(original.id)])) return;
    toast(`「${original.name}」を消しました`, { actionLabel: '元に戻す', onAction: () => { if (!findEntry(original.id)) saveRows([insertLedger(original.id, fieldsOf(original), original.position)]); } });
  };

  return (
    <BottomSheet open={s.open} onClose={closeLdgEdit} id="ldg-edit-mbg" className="ldg-sheet" title="記録を直す">
      <EntryBody f={f} set={set} p="lde" add={false} onSave={save} onDelete={remove} />
    </BottomSheet>
  );
}

// ====================== 家計簿の画面 ======================
const TABS = [{ value: 'list', label: '記録' }, { value: 'graph', label: '分析' }, { value: 'monthly', label: '毎月のお金' }] as const;
const moveMonth = (n: number): void => ledgerStore.set(c => { const t = addM(c.y, c.m, n); return { ...c, y: t.y, m: t.m }; });

export function LedgerSection() {
  useAppState();
  const s = useStore(ledgerStore);
  return <>
    <Page title="家計簿">
      <LargeTitle>家計簿</LargeTitle>
      <Seg id="ldg-main-tabs" label="家計簿の表示" options={TABS} value={s.tab} onChange={ldgTab} />
      <div className="scr-in anim" key={s.tab} id={`ldg-${s.tab}-sec`}>
        {s.tab === 'list' && <ListView y={s.y} m={s.m} />}
        {s.tab === 'graph' && <Analysis y={s.y} m={s.m} onMonth={(y, m) => ledgerStore.set(c => ({ ...c, y, m }))} onMore={k => ledgerStore.set(c => ({ ...c, more: k, moreOpen: true }))} />}
        {s.tab === 'monthly' && <MonthlyTab />}
      </div>
    </Page>
    {/* 分析の「ほかの見方」は、押した先のページで開く */}
    <SubPage open={s.moreOpen} onBack={() => ledgerStore.set(c => ({ ...c, moreOpen: false }))} title={s.more ? MORE_PAGE_TITLES[s.more] : ''} id="ldg-more-page">
      {s.more && <AnalysisMoreBody k={s.more} y={s.y} m={s.m} />}
    </SubPage>
  </>;
}

/** 記録: その月の支出のまとめ（予算の進み）・記録するボタン・日ごとの一覧 */
function ListView({ y, m }: { y: number; m: number }) {
  const ml = inMonth(allLedger(), y, m);
  const exp = ml.filter(l => l.kind === 'expense').reduce((a, l) => a + l.amount, 0);
  const inc = ml.filter(l => l.kind === 'income').reduce((a, l) => a + l.amount, 0);
  const budget = currentSettings().budget || 0;
  const now = getNow(), cur = now.getFullYear() * 12 + now.getMonth(), v = y * 12 + m;
  const pct = budget > 0 ? Math.round(exp / budget * 100) : 0, left = budget - exp;
  const rest = daysInMonth(y, m) - now.getDate() + 1;
  let sub: ReactNode;
  if (!(budget > 0)) sub = '予算は設定で決められます';
  else if (v > cur) sub = `予算 ${yen(budget)}`;
  else if (left < 0) sub = <>予算 {yen(budget)} のうち {pct}%・<b>{yen(-left)}</b> こえています</>;
  else if (v === cur) sub = <>予算 {yen(budget)} のうち {pct}%・あと <b>{yen(left)}</b>（1日 {yen(Math.floor(left / rest))} まで）</>;
  else sub = <>予算 {yen(budget)} のうち {pct}%・<b>{yen(left)}</b> 残りました</>;
  const title = (y !== now.getFullYear() ? `${y}年` : '') + `${m + 1}月の支出`;
  return <>
    <section className="s-panel" id="ldg-sum">
      <div className="mh">
        <h2 className="s-ph" id="ldg-month-label"><Icon name="ledger" />{title}</h2>
        <GlassButton icon="back" label="前の月" onClick={() => moveMonth(-1)} />
        <GlassButton icon="chev" label="次の月" onClick={() => moveMonth(1)} />
      </div>
      <p className="st-big"><Money value={exp} id="ldg-exp" /></p>
      {budget > 0 && <div className="bar" role="img" aria-label={`予算の${pct}%を使った`}><i className={left < 0 ? 'over' : ''} style={{ width: `${Math.min(100, pct)}%` }} /></div>}
      <p className="st-sub">{sub}</p>
      <div className="st3">
        <span><small>収入</small><b className="num plus" id="ldg-inc">+{yen(inc)}</b></span>
        <span><small>収支</small><b className="num" id="ldg-bal">{signed(inc - exp)}</b></span>
        <span><small>記録</small><b className="num">{ml.length}件</b></span>
      </div>
    </section>
    <div className="s-acts two">
      <ActionButton primary icon="plus" id="ldg-add-expense" onClick={() => openLedgerModal(undefined, { kind: 'expense' })}>支出を記録</ActionButton>
      <ActionButton icon="coin" id="ldg-add-income" onClick={() => openLedgerModal(undefined, { kind: 'income' })}>収入を記録</ActionButton>
    </div>
    <LedgerList entries={ml} />
  </>;
}

/** 記録の一覧。日ごとのまとまり（新しい日が上）。1件を押すと「記録を直す」 */
function LedgerList({ entries }: { entries: LedgerEntry[] }) {
  const cards = rowsOf('cards');
  const today = getToday();
  if (!entries.length) return <div id="ldg-list"><section className="s-panel"><p className="ag-empty">この月の記録はまだありません。「支出を記録」から書きこめます</p></section></div>;
  const groups = new Map<string, LedgerEntry[]>();
  for (const l of [...entries].sort((a, b) => b.date.localeCompare(a.date) || b.position - a.position)) {
    const g = groups.get(l.date);
    if (g) g.push(l); else groups.set(l.date, [l]);
  }
  return (
    <div id="ldg-list">
      {[...groups].map(([date, items]) => {
        const d = ds2d(date);
        const total = items.reduce((a, l) => a + (l.kind === 'income' ? l.amount : -l.amount), 0);
        const head = `${d.getMonth() + 1}/${d.getDate()}（${DAYS[d.getDay()]}）${date === today ? '・今日' : ''}`;
        return (
          <section key={date} className="s-panel dg ldg-day" aria-label={head}>
            <div className="dg-h"><span>{head}</span><span className="num">{signed(total)}</span></div>
            {items.map(l => {
              const look = catLook(l.category, l.kind === 'income' ? 'income' : 'expense');
              const sub = [l.category, payLabel(l, cards), l.memo, ledgerMark(l)].filter(Boolean).join('・'); // 明細と照合済み・Claude の提案など（D52）
              return (
                <RowLine key={l.id} className="ldg-row" onClick={() => openLdgEdit(l.id)} label={`${l.name}、${l.kind === 'income' ? '収入' : '支出'} ${yen(l.amount)}${sub ? '、' + sub : ''}。押すと直せる`}>
                  <ColorCircle name={look.icon} color={look.color} />
                  <span className="grow"><span>{l.name}</span><small className="ldg-sub">{sub}</small></span>
                  <span className={'num' + (l.kind === 'income' ? ' plus' : '')}>{l.kind === 'income' ? '+' : ''}{yen(l.amount)}</span>
                </RowLine>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
