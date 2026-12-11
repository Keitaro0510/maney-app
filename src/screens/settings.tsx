// 設定タブ（D20 の 4・D50）。カード・ATM・書き出し・共有・通知は、それぞれの画面モジュールに任せる。
// 設定とカテゴリは、settings・categories の行を直接読み書きする（D47 の手順6）
import { useEffect, useRef, useState } from 'react';
import { saveRows, currentRows } from '../sync.ts';
import { settingsOf, settingsChange } from '../settings.ts';
import { categoryNames, categoryListChanges, type Kind } from '../categories.ts';
import { getToday } from '../dates.ts';
import { toast } from '../ui.ts';
import { logout } from '../auth.ts';
import { navStore, sessionStore } from '../navigation.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import { openMonthlyTab } from './monthly.tsx';
import { CardSection } from './cards.tsx';
import { WdHist } from './atm.tsx';
import { BackupSection } from './backup.tsx';
import { ShareSection } from './share-settings.tsx';
import { PushSection } from './push-settings.tsx';

export function SettingsSection() {
  useAppState();
  // 開くたび（読み込み直したときも）に、入力欄を今のデータで作り直す
  const seq = useStore(navStore).seq;
  const email = useStore(sessionStore).email;
  return <>
    <div className="page-title">設定</div>
    {/* まとまりの名前はマステ（D45）。中は紙に直接書き、押せるものだけシールにする */}
    <SettingFields key={seq} />
    <section className="card set-part"><h2 className="tape-label bleed">毎月のお金（固定費・毎月の収入）</h2>
      <p className="set-note">家計簿のタブの「毎月のお金」に移りました。支出・収入を記録するときに「毎月くり返す」を選んでも入れられます。</p>
      <button className="btn" id="settings-open-monthly" onClick={openMonthlyTab}>毎月のお金を開く</button>
    </section>
    <Categories />
    <CardSection />
    <section className="card set-part"><h2 className="tape-label bleed">ATM引き出し履歴</h2><WdHist /></section>
    <BackupSection />
    {/* 相手には予定とシフトだけ見える。予算・カード・メモは見えない */}
    <ShareSection />
    {/* 朝の予定・タスクを、この端末に知らせる。金額は入れない */}
    <PushSection />
    {/* アカウント（いちばん下。D10） */}
    <section className="card set-part"><h2 className="tape-label bleed">アカウント</h2>
      <p className="account-email">ログイン中: <span id="account-email" className="hand">{email}</span></p>
      <button type="button" className="ui-btn danger" id="logout-btn" onClick={() => { void logout(); }}>ログアウト</button>
    </section>
  </>;
}

const cycleText = (close: string, pay: string): string => `締め日: ${Number(close) >= 28 ? '月末' : '毎月' + close + '日'}　→　翌月${pay}日に口座に入金`;

/** 口座と予算・給料日の初期値・今年の収入。書き終えたとき（change）に、まとめて保存する */
function SettingFields() {
  const [s] = useState(() => settingsOf(currentRows(), getToday()));
  const bal = useRef<HTMLInputElement>(null), balDate = useRef<HTMLInputElement>(null), bud = useRef<HTMLInputElement>(null);
  const closeSel = useRef<HTMLSelectElement>(null), pay = useRef<HTMLInputElement>(null), other = useRef<HTMLInputElement>(null);
  const [close, setClose] = useState(String(s.shift_close_day || 31));
  const [payDay, setPayDay] = useState(String(s.shift_pay_day || 10));
  useEffect(() => {
    const save = (): void => {
      const num = (r: { current: HTMLInputElement | HTMLSelectElement | null }): number => parseInt(r.current?.value || '') || 0;
      const change = settingsChange(currentRows(), {
        acct_base: num(bal), base_date: balDate.current?.value || getToday(),
        shift_close_day: num(closeSel) || 31, shift_pay_day: num(pay) || 10,
        budget: num(bud), other_income: num(other),
      }, getToday(), () => crypto.randomUUID());
      if (!change) return; // 変わっていない
      if (!saveRows([change])) return;
      toast('設定を保存しました');
    };
    const els = [bal, balDate, bud, closeSel, pay, other].map(r => r.current).filter(e => !!e);
    els.forEach(e => e.addEventListener('change', save));
    return () => els.forEach(e => e.removeEventListener('change', save));
  }, []);
  return <>
    <section className="card set-part"><h2 className="tape-label bleed">口座と予算</h2>
      <div className="fg"><label htmlFor="set-bal">口座残高（基準日の時点）</label><input ref={bal} id="set-bal" type="number" inputMode="numeric" placeholder="150000" defaultValue={String(s.acct_base || '')} /></div>
      <div className="fg"><label htmlFor="set-bal-date">基準日</label><input ref={balDate} type="date" id="set-bal-date" defaultValue={s.base_date || getToday()} /></div>
      <div className="fg"><label htmlFor="set-bud">月の目標予算 (¥)</label><input ref={bud} id="set-bud" type="number" inputMode="numeric" placeholder="80000" defaultValue={String(s.budget || '')} /></div>
    </section>
    <section className="card set-part"><h2 className="tape-label bleed">バイトの給料日（新しいバイト先の初期値）</h2>
      <p className="set-note">締め日・給料日は、バイト先ごとに変えられます（シフトのタブで、バイト先を追加・編集）。ここでは、新しくバイト先を足すときの初期値を決めます。</p>
      <div className="fgr">
        <div className="fg"><label htmlFor="set-close">締め日</label>
          <select ref={closeSel} id="set-close" defaultValue={close} onChange={e => setClose(e.currentTarget.value)}>
            <option value="31">月末（末日）</option><option value="15">15日</option><option value="20">20日</option><option value="25">25日</option>
          </select></div>
        <div className="fg"><label htmlFor="set-pay">支払日（翌月何日）</label><input ref={pay} id="set-pay" type="number" inputMode="numeric" min="1" max="31" defaultValue={payDay} onChange={e => setPayDay(e.currentTarget.value)} /></div>
      </div>
      <div className="info-box" id="shift-cycle-preview">{cycleText(close, payDay)}</div>
    </section>
    <section className="card set-part"><h2 className="tape-label bleed">今年の収入</h2>
      <div className="fg"><label htmlFor="set-other-inc">今年の確定収入（バイト以外の給与）</label><input ref={other} id="set-other-inc" type="number" inputMode="numeric" placeholder="0" defaultValue={String(s.other_income || '')} /></div>
    </section>
  </>;
}

/** カテゴリの一覧を names にして保存する（消したものは削除済みにする。削除済みと同じ名前で足すと、その行を戻す） */
function saveCategoryList(kind: Kind, names: string[]): boolean {
  const changes = categoryListChanges(currentRows(), kind, names, { newId: () => crypto.randomUUID(), now: new Date().toISOString() });
  return !changes.length || saveRows(changes);
}
/** 最後の1つは消せない（記録で選ぶカテゴリがなくなるため） */
function deleteCategory(kind: Kind, name: string): void {
  const names = categoryNames(currentRows(), kind);
  if (names.length <= 1 || !names.includes(name)) return;
  saveCategoryList(kind, names.filter(n => n !== name));
}

function CategoryKind({ kind, tagsId, inputId, addId, aria, sub }: { kind: Kind; tagsId: string; inputId: string; addId: string; aria: string; sub?: boolean }) {
  const [text, setText] = useState('');
  const names = categoryNames(currentRows(), kind);
  const add = (): void => {
    const v = text.trim();
    if (!v || names.includes(v)) return;
    if (saveCategoryList(kind, [...names, v])) setText('');
  };
  return <>
    <h3 className={'st' + (sub ? ' set-sub' : '')}>{kind === 'expense' ? '支出' : '収入'}</h3>
    <div id={tagsId} className="cat-tags">
      {names.map(c => <span key={c} className="cat-tag">{c}<button type="button" className="cat-tag-del" aria-label={`「${c}」を消す`} data-cat-name={c} onClick={() => deleteCategory(kind, c)}>×</button></span>)}
    </div>
    <div className="set-add-row"><input id={inputId} className="write" placeholder="新しいカテゴリ名" aria-label={aria} value={text} onChange={e => setText(e.currentTarget.value)} /><button className="btn" id={addId} onClick={add}>追加</button></div>
  </>;
}

function Categories() {
  return (
    <section className="card set-part"><h2 className="tape-label bleed">カテゴリ</h2>
      <CategoryKind kind="expense" tagsId="cat-exp-tags" inputId="new-cat-exp" addId="add-cat-exp" aria="新しい支出のカテゴリ名" />
      <CategoryKind kind="income" tagsId="cat-inc-tags" inputId="new-cat-inc" addId="add-cat-inc" aria="新しい収入のカテゴリ名" sub />
    </section>
  );
}
