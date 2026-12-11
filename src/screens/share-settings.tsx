// 設定の「カレンダーの共有」のページ（D39・D50・D51）。共有コードを渡す・相手のコードで申請する・承認する・解除する。
// 共有の状態（自分のコード・名前・つながり）は、設定を開いたときに読み直す（reloadShare）。設定の一覧の行の右にも、つながりの数を出す
import { useEffect, useRef, useState } from 'react';
import { toast } from '../ui.ts';
import {
  getMyShareCode, getMyShareName, setMyShareName, resetMyShareCode, requestShare, listShares, respondShare, revokeShare, formatShareCode, type ShareRow,
} from '../share.ts';
import { resetShareView } from './calendar.tsx';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { Group } from '../react/parts.tsx';

const errText = (e: unknown): string => (e instanceof Error && e.message ? e.message : 'うまくいきませんでした。通信を確かめてください');

/** 共有の状態。msg は、うまくいかなかったときの知らせ（ページの中に出す） */
const shareStore = createStore<{ myCode: string; name: string; rows: ShareRow[]; msg: string }>({ myCode: '', name: '', rows: [], msg: '' });
const setMsg = (msg: string): void => shareStore.set(s => (s.msg === msg ? s : { ...s, msg }));

/** 自分のコード・名前・つながりを読み直す（設定を開いたとき・操作のあと） */
export async function reloadShare(): Promise<void> {
  try {
    const [myCode, name, rows] = await Promise.all([getMyShareCode(), getMyShareName(), listShares()]);
    shareStore.set(s => ({ ...s, myCode, name, rows }));
  } catch (e) { setMsg(errText(e)); }
}

/** 設定の一覧の行の右に出す文字（承認を待っている申請があれば、その数） */
export function useShareLabel(): string {
  const rows = useStore(shareStore).rows;
  const asked = rows.filter(r => r.direction === 'sharing' && r.status === 'pending').length;
  const on = rows.filter(r => r.status !== 'pending').length;
  return asked ? `申請 ${asked}件` : on ? `${on}人` : 'まだ';
}

let busy = false;
/** 操作して、読み直す。カレンダーの共有の表示も作り直す */
async function run(task: () => Promise<void>, done?: string): Promise<void> {
  if (busy) return;
  busy = true;
  try { await task(); setMsg(''); if (done) toast(done); } catch (e) { setMsg(errText(e)); } finally { busy = false; }
  resetShareView();
  await reloadShare();
}

export function ShareSection() {
  const { myCode, name: savedName, rows, msg } = useStore(shareStore);
  const [name, setName] = useState(savedName);
  const [code, setCode] = useState('');
  const [nick, setNick] = useState('');
  // 押し間違いを防ぐため、解除と作り直しは2回押す（1回目で「もう一度押すと…」になる）
  const [armed, setArmed] = useState('');
  const armTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const nameRef = useRef<HTMLInputElement>(null);
  // サーバーの名前が届いたら、欄に入れる（書いている途中は変えない）
  useEffect(() => { if (document.activeElement !== nameRef.current) setName(savedName); }, [savedName]);
  useEffect(() => () => { clearTimeout(armTimer.current); setMsg(''); }, []);

  const arm = (key: string): boolean => {
    clearTimeout(armTimer.current);
    if (armed === key) { setArmed(''); return true; }
    setArmed(key);
    armTimer.current = setTimeout(() => setArmed(''), 4000);
    return false;
  };
  const saveName = (): void => {
    const n = name.trim();
    if (!n) { setMsg('名前を入れてください'); return; }
    void run(async () => { setName(await setMyShareName(n)); }, '名前を保存しました');
  };
  const request = (): void => {
    const c = code.trim(), n = nick.trim();
    if (!c) { setMsg('相手のコードを入れてください'); return; }
    void run(async () => { await requestShare(c, n); setCode(''); }, '申請しました。相手が承認すると見られます');
  };

  const row = (r: ShareRow) => {
    const btn = (action: string, label: string, cls: string, onClick: () => void) =>
      <button type="button" className={`btn sm ${cls}`} data-share-action={action} data-id={r.id} onClick={onClick}>{label}</button>;
    const revoke = (label: string, armLabel: string) => btn('revoke', armed === `revoke:${r.id}` ? armLabel : label, 'set-danger', () => { if (arm(`revoke:${r.id}`)) void run(() => revokeShare(r.id), '解除しました'); });
    let who: string, sub: string, btns;
    if (r.direction === 'sharing') {
      who = r.other_name || '名前なし';
      if (r.status === 'pending') {
        sub = 'あなたのカレンダーを見たいと申請しています';
        btns = <>{btn('reject', '断る', 'tinted', () => void run(() => respondShare(r.id, false), '断りました'))}{btn('approve', '承認', 'filled', () => void run(() => respondShare(r.id, true), '承認しました'))}</>;
      } else { sub = 'あなたのカレンダーを見られます'; btns = revoke('解除', 'もう一度押すと解除'); }
    } else {
      who = r.nickname || '相手';
      if (r.status === 'pending') { sub = '承認を待っています'; btns = revoke('取り消す', 'もう一度押すと取り消す'); }
      else { sub = 'カレンダーを見られます（カレンダーのタブで切り替え）'; btns = revoke('解除', 'もう一度押すと解除'); }
    }
    return <div key={r.id} className="row two share-row"><span className="grow">{who}<small>{sub}</small></span><span className="share-btns">{btns}</span></div>;
  };

  return <>
    <Group head="つながっている人" id="share-list">
      {rows.length ? rows.map(row) : <div className="row"><span className="grow empty-in">まだ誰ともつながっていません</span></div>}
    </Group>
    <Group head="あなたのコード" foot="コードを渡した相手が申請し、あなたが承認すると、相手があなたの予定とシフトを見られます（見るだけ。予算・カード・メモは見えません）。">
      <div className="row share-code-row">
        <code id="share-code" className="share-code">{myCode ? formatShareCode(myCode) : '読み込み中…'}</code>
        <button type="button" className="btn sm tinted" id="share-copy" onClick={() => {
          if (!myCode) return;
          navigator.clipboard.writeText(myCode).then(() => toast('コードをコピーしました'), () => toast('コピーできませんでした。長押しで選んでください'));
        }}>コピー</button>
      </div>
      <button type="button" className="row center red" id="share-reset" onClick={() => {
        if (!arm('reset')) return;
        void run(async () => { const myCode = await resetMyShareCode(); shareStore.set(s => ({ ...s, myCode })); }, 'コードを作り直しました（承認前の申請は消えました）');
      }}>{armed === 'reset' ? 'もう一度押すと作り直す' : 'コードを作り直す'}</button>
    </Group>
    <Group head="あなたの名前" foot="申請したとき、相手にはこの名前だけが見えます（メールアドレスは見えません）。申請するには、名前が要ります。">
      <div className="row">
        <input ref={nameRef} id="share-name" className="plain" type="text" maxLength={20} placeholder="例: たろう" aria-label="あなたの名前（申請したとき、相手に見えます）" autoComplete="off" enterKeyHint="done"
          value={name} onChange={e => setName(e.currentTarget.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); saveName(); } }} />
        <button type="button" className="btn sm tinted" id="share-name-save" onClick={saveName}>保存</button>
      </div>
    </Group>
    <Group head="相手のコードで申請する" foot="お互いに見るには、両方で申請と承認をします。">
      <label className="row" htmlFor="share-code-input"><span>コード</span>
        <input id="share-code-input" className="plain r share-in num" type="text" inputMode="text" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="xxxx-xxxx-xxxx-xxxx"
          value={code} onChange={e => setCode(e.currentTarget.value)} /></label>
      <label className="row" htmlFor="share-nick"><span>呼び名</span>
        <input id="share-nick" className="plain r share-in" type="text" maxLength={20} placeholder="彼女（切り替えに出ます）" autoComplete="off" enterKeyHint="done"
          value={nick} onChange={e => setNick(e.currentTarget.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); request(); } }} /></label>
      <button type="button" className="row center" id="share-request" onClick={request}>申請する</button>
    </Group>
    <p className="set-err" id="share-msg" role="alert" hidden={!msg}>{msg}</p>
  </>;
}
