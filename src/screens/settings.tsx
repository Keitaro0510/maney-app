// 設定（D20 の 4・D50・D51）。開いていたタブの上に、右から重ねて開く（#sec-set。アプリの枠 src/app.tsx が包む）。
// 見た目は見本 docs/design/ios-mock.html の setPage（一覧）。カテゴリ・カード・ATM・共有・通知・書き出しは、押した先のページ（SubPage）で開く。
// 設定とカテゴリは、settings・categories の行を直接読み書きする（D47 の手順6）。カード・ATM・書き出し・共有・通知は、それぞれの画面モジュールに任せる
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { saveRows, currentRows, rowsOf } from '../sync.ts';
import { settingsOf, settingsChange } from '../settings.ts';
import { categoryNames, categoryListChanges, type Kind } from '../categories.ts';
import { activeCards } from '../cards.ts';
import * as monthly from '../monthly.ts';
import { getToday } from '../dates.ts';
import { toast } from '../ui.ts';
import { logout } from '../auth.ts';
import { loadCalendars } from '../calendars.ts';
import { navStore, sessionStore, closeSettings, useOnOpen } from '../navigation.ts';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import {
  ActionButton, BottomSheet, GlassButton, Group, Icon, LargeTitle, Page, RowField, RowLink, SmallSeg, SubPage, cssVars, type IconName,
} from '../react/parts.tsx';
import { openMonthlyTab, monthlyRows } from './monthly.tsx';
import { CardSection, AmountInput, digitsOf } from './cards.tsx';
import { WdHist, WdEditButton, endWdEdit } from './atm.tsx';
import { BackupSection } from './backup.tsx';
import { ShareSection, reloadShare, useShareLabel } from './share-settings.tsx';
import { WorkSection, WorkSheet, useWorkLabel } from './calendar-settings.tsx';
import { PasteSheet } from './calendar-paste.tsx';
import { PushSection, reloadPush, usePushLabel } from './push-settings.tsx';
import { openProposalSheet, usePendingCount } from './proposals.tsx';

/** 押した先のページ（一覧の行から開く） */
type Sub = 'cats' | 'cards' | 'atm' | 'work' | 'share' | 'push' | 'data';
const SUB_TITLE: Record<Sub, string> = {
  cats: 'カテゴリ', cards: 'クレジットカード', atm: 'ATM で引き出した記録', work: '会社のカレンダー', share: 'カレンダーの共有', push: '通知', data: '書き出しと読み込み',
};
/** 開いている押した先のページ（null は一覧） */
const subStore = createStore<Sub | null>(null);
const closeSub = (): void => { subStore.set(null); catEditStore.set(false); endWdEdit(); };
const focusLater = (id: string): void => { requestAnimationFrame(() => document.getElementById(id)?.focus({ preventScroll: true })); };
/** 押した先のページを開き、そのページの戻るボタンにフォーカスを移す */
function openSub(k: Sub): void { subStore.set(k); focusLater(`set-${k}-back`); }
/** 一覧に戻り、押した行にフォーカスを戻す */
function backSub(): void {
  const k = subStore.get();
  closeSub();
  if (k) focusLater(`set-go-${k}`);
}

export function SettingsSection() {
  useAppState();
  const nav = useStore(navStore);
  const sub = useStore(subStore);
  const email = useStore(sessionStore).email;
  const proposals = usePendingCount();
  const shareLabel = useShareLabel(), pushLabel = usePushLabel(), workLabel = useWorkLabel();
  const scrollRef = useRef<HTMLDivElement>(null);
  const shown = nav.tab === 'set';

  // 設定を開いたときは、押した先のページを閉じて、一覧から見せる（描く前に）
  const wasShown = useRef(false);
  useLayoutEffect(() => {
    if (shown && !wasShown.current) closeSub();
    wasShown.current = shown;
  }, [shown]);
  // 設定を開いたとき（開き直したときも）: 会社のカレンダー（D55）・共有・通知の状態を読み直す（一覧の行の右に出す）
  useOnOpen('set', () => { void reloadShare(); void reloadPush(); void loadCalendars(); });

  // 押した先のページを開いている間は、後ろの一覧（上のバーと中身）に触れない・読み上げない
  useEffect(() => {
    const s = scrollRef.current, bar = s?.previousElementSibling as HTMLElement | null | undefined;
    if (s) s.inert = !!sub;
    if (bar) bar.inert = !!sub;
  }, [sub]);

  // Esc: 押した先のページなら一覧へ、一覧なら設定を閉じる（シートが開いているときは、シートが閉じる）
  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('.sheet-viewport, dialog[open]')) return;
      if (subStore.get()) backSub(); else closeSettings();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [shown]);

  const page = (k: Sub, children: ReactNode, right?: ReactNode) =>
    <SubPage open={sub === k} onBack={backSub} title={SUB_TITLE[k]} id={`set-${k}`} right={right}>{children}</SubPage>;
  const go = (k: Sub, icon: IconName, color: string, value?: ReactNode) =>
    <RowLink id={`set-go-${k}`} icon={icon} color={color} label={SUB_TITLE[k]} value={value} onClick={() => openSub(k)} />;
  const g = monthly.groups(monthlyRows(), getToday());
  const rows = currentRows();
  const cats = categoryNames(rows, 'expense').length + categoryNames(rows, 'income').length;

  return <>
    <Page title="設定" scrollRef={scrollRef} left={<GlassButton icon="back" label="戻る" id="set-back" onClick={closeSettings} />}>
      <LargeTitle>設定</LargeTitle>
      {/* 開くたび（読み込み直したときも）に、入力欄を今のデータで作り直す */}
      <SettingFields key={nav.seq} />
      <Group head="お金の決まり" inset={58}>
        <RowLink id="settings-open-monthly" icon="flow" color="#5E5CE6" label="毎月のお金" value={`${g.active.length + g.future.length}件`} onClick={openMonthlyTab} />
        {go('cats', 'tag', '#FF2D55', `${cats}件`)}
        {go('cards', 'card', '#FF9F0A', `${activeCards().length}枚`)}
        {go('atm', 'yen', '#64748B', `${rowsOf('withdrawals').length}件`)}
      </Group>
      <SettingJob key={'job' + nav.seq} />
      <Group head="つながり" inset={58}>
        {go('work', 'cal', '#00A08A', workLabel)}
        {go('share', 'people', '#0A84FF', shareLabel)}
        {go('push', 'bell', '#FF3B30', pushLabel)}
        {/* Claude の提案（D46・D51）。承認待ちの数を右に出し、押すと提案のシートを開く */}
        <RowLink id="set-proposals" icon="spark" color="#AF52DE" label="Claude の提案" value={proposals ? `${proposals}件` : 'なし'}
          onClick={() => openProposalSheet(document.getElementById('set-proposals'))} />
      </Group>
      <Group head="データ" inset={58}>{go('data', 'dl', '#8E8E93')}</Group>
      {/* アカウント（いちばん下。D10） */}
      <Group head="アカウント">
        <div className="row"><span className="grow">ログイン中</span><span className="val set-email" id="account-email">{email}</span></div>
        <button type="button" className="row center red" id="logout-btn" onClick={() => { void logout(); }}>ログアウト</button>
      </Group>
    </Page>
    {page('cats', <Categories />, <CatEditButton />)}
    {page('cards', <CardSection />)}
    {page('atm', <WdHist />, <WdEditButton />)}
    {page('work', <WorkSection />)}
    {page('share', <ShareSection />)}
    {page('push', <PushSection />)}
    {page('data', <BackupSection />)}
    <CategoryAddSheet />
    <WorkSheet />
    <PasteSheet />
  </>;
}

// ---------- 口座と予算・バイト（書き終えたとき（change）に、まとめて保存する） ----------
/** 今の欄の値で設定を保存する（変わっていなければ何もしない） */
function saveSettings(): void {
  const s = settingsOf(currentRows(), getToday());
  const num = (id: string): number | undefined => {
    const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
    return el ? Number(digitsOf(el.value)) || 0 : undefined;
  };
  const date = (document.getElementById('set-bal-date') as HTMLInputElement | null)?.value;
  const change = settingsChange(currentRows(), {
    acct_base: num('set-bal') ?? s.acct_base, base_date: date || s.base_date || getToday(),
    budget: num('set-bud') ?? s.budget, other_income: num('set-other-inc') ?? s.other_income,
    shift_close_day: num('set-close') || s.shift_close_day || 31, shift_pay_day: num('set-pay') || s.shift_pay_day || 10,
  }, getToday(), () => crypto.randomUUID());
  if (!change) return; // 変わっていない
  if (!saveRows([change])) return;
  toast('設定を保存しました');
}

/** 欄の change の合図で保存する（React の onChange は1文字ごとに呼ばれるので、合図を直接聞く） */
function useSaveOnChange(ids: string[]): void {
  useEffect(() => {
    const els = ids.map(id => document.getElementById(id)).filter(e => !!e);
    els.forEach(e => e.addEventListener('change', saveSettings));
    return () => els.forEach(e => e.removeEventListener('change', saveSettings));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}

/** 口座の残高・基準日・月の予算 */
function SettingFields() {
  const [s] = useState(() => settingsOf(currentRows(), getToday()));
  useSaveOnChange(['set-bal', 'set-bal-date', 'set-bud']);
  return (
    <Group head="口座と予算" inset={58} foot="口座の残高は、基準日の時点の額です。そこからの記録で、毎日の残高を計算します。">
      <RowField icon="wallet" color="#30B0C7" label="口座の残高" htmlFor="set-bal">
        <span className="pre">¥</span><AmountInput id="set-bal" className="plain r num" placeholder="150,000" aria-label="口座の残高（基準日の時点）" value={s.acct_base} />
      </RowField>
      <RowField icon="cal" color="#FF9500" label="基準日" htmlFor="set-bal-date">
        <input type="date" id="set-bal-date" className="plain r" defaultValue={s.base_date || getToday()} />
      </RowField>
      <RowField icon="yen" color="#34C759" label="月の予算" htmlFor="set-bud">
        <span className="pre">¥</span><AmountInput id="set-bud" className="plain r num" placeholder="80,000" aria-label="月の予算" value={s.budget} />
      </RowField>
    </Group>
  );
}

const CLOSE_DAYS = [31, 15, 20, 25];
const PAY_DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

/** バイトの締め日・給料日（新しいバイト先の初めの値）と、今年のバイト以外の給与 */
function SettingJob() {
  const [s] = useState(() => settingsOf(currentRows(), getToday()));
  const close = s.shift_close_day || 31, pay = s.shift_pay_day || 10;
  useSaveOnChange(['set-close', 'set-pay', 'set-other-inc']);
  // 今の値が選べる中になければ、足しておく（ほかの端末などで入れた値を消さない）
  const closes = CLOSE_DAYS.includes(close) ? CLOSE_DAYS : [...CLOSE_DAYS, close];
  return (
    <Group head="バイト" inset={58} foot="締め日と給料日は、バイト先ごとに変えられます。ここは、新しいバイト先を足すときの初めの値です。">
      <RowField icon="coin" color="#34C759" label="締め日" htmlFor="set-close">
        <select id="set-close" className="plain r" defaultValue={String(close)}>
          {closes.map(d => <option key={d} value={String(d)}>{d >= 28 ? '月末' : `${d}日`}</option>)}
        </select>
      </RowField>
      <RowField icon="cal" color="#FF9500" label="給料日" htmlFor="set-pay">
        <select id="set-pay" className="plain r" defaultValue={String(pay)}>
          {PAY_DAYS.map(d => <option key={d} value={String(d)}>{`翌月${d}日`}</option>)}
        </select>
      </RowField>
      <RowField icon="ledger" color="#8E8E93" label="今年のバイト以外の給与" htmlFor="set-other-inc">
        <span className="pre">¥</span><AmountInput id="set-other-inc" className="plain r num" placeholder="0" aria-label="今年の確定収入（バイト以外の給与）" value={s.other_income} />
      </RowField>
    </Group>
  );
}

// ---------- カテゴリ ----------
/** カテゴリの絵と色（見本の CATS・INC に合わせる。知らない名前は、並びの順に色を変える） */
const CAT_LOOK: Record<string, [IconName, string]> = {
  '食費': ['cup', '#FF9500'], '外食': ['cheers', '#FF2D55'], '交際費': ['cheers', '#FF2D55'], '交通費': ['train', '#007AFF'], '交通': ['train', '#007AFF'],
  '日用品': ['bag', '#30B0C7'], '娯楽': ['star', '#AF52DE'], '趣味': ['star', '#AF52DE'], '通信費': ['phone', '#5E5CE6'], '固定費': ['flow', '#64748B'],
  '給与': ['coin', '#34C759'], '給料': ['coin', '#34C759'], 'バイト': ['shift', '#0A84FF'], '仕送り': ['wallet', '#30B0C7'], 'お小遣い': ['star', '#FF9500'],
  'その他': ['dots', '#8E8E93'],
};
const CAT_COLORS = ['#FF9500', '#30B0C7', '#007AFF', '#FF2D55', '#AF52DE', '#34C759', '#5E5CE6', '#FF9F0A'];
const catLook = (name: string, i: number): [IconName, string] => CAT_LOOK[name] || ['tag', CAT_COLORS[i % CAT_COLORS.length]];

/** カテゴリの一覧を names にして保存する（消したものは削除済みにする。削除済みと同じ名前で足すと、その行を戻す） */
function saveCategoryList(kind: Kind, names: string[]): boolean {
  const changes = categoryListChanges(currentRows(), kind, names, { newId: () => crypto.randomUUID(), now: new Date().toISOString() });
  return !changes.length || saveRows(changes);
}
/** 最後の1つは消せない（記録で選ぶカテゴリがなくなるため） */
function deleteCategory(kind: Kind, name: string): void {
  const names = categoryNames(currentRows(), kind);
  if (names.length <= 1 || !names.includes(name)) return;
  if (saveCategoryList(kind, names.filter(n => n !== name))) toast(`「${name}」を消しました。同じ名前で足すと戻ります`);
}

/** 編集の間だけ、カテゴリを消すボタンを出す */
const catEditStore = createStore(false);
function CatEditButton() {
  const on = useStore(catEditStore);
  return <button type="button" className="gpill" id="cat-edit" aria-pressed={on} onClick={() => catEditStore.set(v => !v)}>{on ? '完了' : '編集'}</button>;
}

function CategoryKind({ kind }: { kind: Kind }) {
  const editing = useStore(catEditStore);
  const names = categoryNames(currentRows(), kind);
  return (
    <Group head={kind === 'expense' ? '支出' : '収入'} inset={58} id={kind === 'expense' ? 'cat-exp' : 'cat-inc'}>
      {names.map((c, i) => {
        const [icon, color] = catLook(c, i);
        return (
          <div key={c} className="row cat-row">
            <span className="ico round" style={cssVars({ '--c': color })}><Icon name={icon} /></span>
            <span className="grow">{c}</span>
            {editing && names.length > 1 && <button type="button" className="set-del" aria-label={`「${c}」を消す`} data-cat-name={c} onClick={() => deleteCategory(kind, c)}>消す</button>}
          </div>
        );
      })}
    </Group>
  );
}

function Categories() {
  useAppState();
  return <>
    <CategoryKind kind="expense" />
    <CategoryKind kind="income" />
    <ActionButton icon="plus" className="full" id="cat-add" onClick={() => catAddStore.set(s => ({ open: true, seq: s.seq + 1, kind: 'expense', name: '' }))}>カテゴリを足す</ActionButton>
  </>;
}

/** カテゴリを足すシート（支出か収入か・名前）。保存は右上の ✓ */
const catAddStore = createStore<{ open: boolean; seq: number; kind: Kind; name: string }>({ open: false, seq: 0, kind: 'expense', name: '' });
const closeCatAdd = (): void => catAddStore.set(s => (s.open ? { ...s, open: false } : s));
const KIND_OPTIONS = [{ value: 'expense', label: '支出' }, { value: 'income', label: '収入' }] as const;

function CategoryAddSheet() {
  useAppState();
  const s = useStore(catAddStore);
  const v = s.name.trim();
  const taken = !!v && categoryNames(currentRows(), s.kind).includes(v);
  const ok = !!v && !taken;
  const add = (): void => {
    if (!ok) return;
    if (saveCategoryList(s.kind, [...categoryNames(currentRows(), s.kind), v])) closeCatAdd();
  };
  return (
    <BottomSheet open={s.open} onClose={closeCatAdd} id="cat-sheet" title="カテゴリを足す"
      right={<GlassButton icon="check" tint label="追加" id="cat-save" disabled={!ok} onClick={add} />}>
      <div className="sh-body">
        <div className="set-kind"><SmallSeg options={KIND_OPTIONS} value={s.kind} onChange={kind => catAddStore.set(x => ({ ...x, kind }))} label="支出か収入か" id="cat-kind" /></div>
        <div className="group">
          <label className="row"><input id="new-cat-name" className="plain" placeholder="カテゴリの名前" aria-label={`新しい${s.kind === 'expense' ? '支出' : '収入'}のカテゴリ名`} autoComplete="off" enterKeyHint="done" maxLength={20}
            value={s.name} onChange={e => { const name = e.currentTarget.value; catAddStore.set(x => ({ ...x, name })); }}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} /></label>
        </div>
        <p className="foot" role={taken ? 'alert' : undefined}>{taken ? `「${v}」はもうあります` : '前に消したカテゴリと同じ名前にすると、そのカテゴリを戻します。'}</p>
      </div>
    </BottomSheet>
  );
}
