// 設定タブの「カレンダーの共有」（D39・D50）。共有コードを渡す・相手のコードで申請する・承認する・解除する。
import { useEffect, useRef, useState } from 'react';
import { toast } from '../ui.ts';
import {
  getMyShareCode, getMyShareName, setMyShareName, resetMyShareCode, requestShare, listShares, respondShare, revokeShare, formatShareCode, type ShareRow,
} from '../share.ts';
import { resetShareView } from './calendar.tsx';
import { useOnOpen } from '../navigation.ts';

const errText = (e: unknown): string => (e instanceof Error && e.message ? e.message : 'うまくいきませんでした。通信を確かめてください');

export function ShareSection() {
  const [myCode, setMyCode] = useState('');
  const [name, setName] = useState('');
  const [rows, setRows] = useState<ShareRow[]>([]);
  const [msg, setMsg] = useState('');
  const [code, setCode] = useState('');
  const [nick, setNick] = useState('');
  // 押し間違いを防ぐため、解除と作り直しは2回押す（1回目で「もう一度押すと…」になる）
  const [armed, setArmed] = useState('');
  const armTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const busy = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);

  const reload = async (): Promise<void> => {
    try {
      const [c, n, r] = await Promise.all([getMyShareCode(), getMyShareName(), listShares()]);
      setMyCode(c); setRows(r);
      if (document.activeElement !== nameRef.current) setName(n);
    } catch (e) { setMsg(errText(e)); }
  };
  // 設定タブを開いたとき
  useOnOpen('set', () => { void reload(); });
  useEffect(() => () => clearTimeout(armTimer.current), []);

  const arm = (key: string): boolean => {
    clearTimeout(armTimer.current);
    if (armed === key) { setArmed(''); return true; }
    setArmed(key);
    armTimer.current = setTimeout(() => setArmed(''), 4000);
    return false;
  };
  const run = async (task: () => Promise<void>, done?: string): Promise<void> => {
    if (busy.current) return;
    busy.current = true;
    try { await task(); setMsg(''); if (done) toast(done); } catch (e) { setMsg(errText(e)); } finally { busy.current = false; }
    resetShareView();
    await reload();
  };

  const row = (r: ShareRow) => {
    const btn = (action: string, label: string, cls: string, onClick: () => void) =>
      <button type="button" className={`ui-btn sm ${cls}`} data-share-action={action} data-id={r.id} onClick={onClick}>{label}</button>;
    const revoke = (label: string, armLabel: string) => btn('revoke', armed === `revoke:${r.id}` ? armLabel : label, 'danger', () => { if (arm(`revoke:${r.id}`)) void run(() => revokeShare(r.id), '解除しました'); });
    let who: string, sub: string, btns;
    if (r.direction === 'sharing') {
      who = r.other_name || '名前なし';
      if (r.status === 'pending') {
        sub = 'あなたのカレンダーを見たいと申請しています';
        btns = <>{btn('approve', '承認', 'primary', () => void run(() => respondShare(r.id, true), '承認しました'))}{btn('reject', '断る', '', () => void run(() => respondShare(r.id, false), '断りました'))}</>;
      } else { sub = 'あなたのカレンダーを見られます'; btns = revoke('解除', 'もう一度押すと解除'); }
    } else {
      who = r.nickname || '相手';
      if (r.status === 'pending') { sub = '承認を待っています'; btns = revoke('取り消す', 'もう一度押すと取り消す'); }
      else { sub = 'カレンダーを見られます（カレンダーのタブで切り替え）'; btns = revoke('解除', 'もう一度押すと解除'); }
    }
    return <div key={r.id} className="share-row"><div className="share-who"><div>{who}</div><div className="share-sub">{sub}</div></div><div className="share-btns">{btns}</div></div>;
  };

  return (
    <section className="card set-part"><h2 className="tape-label bleed">カレンダーの共有</h2>
      <p className="share-note">コードを渡した相手が申請し、あなたが承認すると、相手があなたの予定とシフトを見られます（見るだけ。予算・カード・メモは見えません）。申請には、自分の名前の設定が要ります（申請を受けた人には、この名前だけが見えます。メールアドレスは見えません）。お互いに見るには、両方で申請と承認をします。</p>
      <div className="fg"><label htmlFor="share-name">あなたの名前（申請したとき、相手に見えます）</label>
        <div className="share-code-row"><input ref={nameRef} id="share-name" type="text" maxLength={20} placeholder="例: たろう" value={name} onChange={e => setName(e.currentTarget.value)} />
          <button type="button" className="ui-btn sm" id="share-name-save" onClick={() => {
            const n = name.trim();
            if (!n) { setMsg('名前を入れてください'); return; }
            void run(async () => { setName(await setMyShareName(n)); }, '名前を保存しました');
          }}>保存</button></div>
      </div>
      <div className="fg"><div className="share-code-label">あなたのコード</div>
        <div className="share-code-row"><code id="share-code" className="share-code">{myCode ? formatShareCode(myCode) : '読み込み中…'}</code>
          <button type="button" className="ui-btn sm" id="share-copy" onClick={() => {
            if (!myCode) return;
            navigator.clipboard.writeText(myCode).then(() => toast('コードをコピーしました'), () => toast('コピーできませんでした。長押しで選んでください'));
          }}>コピー</button>
          <button type="button" className="ui-btn sm danger" id="share-reset" onClick={() => {
            if (!arm('reset')) return;
            void run(async () => { setMyCode(await resetMyShareCode()); }, 'コードを作り直しました（承認前の申請は消えました）');
          }}>{armed === 'reset' ? 'もう一度押すと作り直す' : '作り直す'}</button></div>
      </div>
      <div className="fg"><label htmlFor="share-code-input">相手のコードで申請する</label>
        <input id="share-code-input" type="text" inputMode="text" autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="xxxx-xxxx-xxxx-xxxx" value={code} onChange={e => setCode(e.currentTarget.value)} /></div>
      <div className="fg"><label htmlFor="share-nick">相手の呼び名（切り替えに出ます）</label>
        <input id="share-nick" type="text" maxLength={20} placeholder="彼女" value={nick} onChange={e => setNick(e.currentTarget.value)} /></div>
      <button type="button" className="ui-btn" id="share-request" onClick={() => {
        const c = code.trim(), n = nick.trim();
        if (!c) { setMsg('相手のコードを入れてください'); return; }
        void run(async () => { await requestShare(c, n); setCode(''); }, '申請しました。相手が承認すると見られます');
      }}>申請する</button>
      <div className="form-err share-msg" id="share-msg" role="alert" hidden={!msg}>{msg}</div>
      <div id="share-list" className="share-list">{rows.length ? rows.map(row) : <div className="empty share-empty">まだ誰ともつながっていません</div>}</div>
    </section>
  );
}
