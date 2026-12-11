// 設定タブの「通知」（Issue #189・D36・D50）。通知を受け取る・やめる・テスト通知を送る。
import { useRef, useState } from 'react';
import { toast } from '../ui.ts';
import { getPushState, enablePush, disablePush, sendTestPush, type PushState } from '../push.ts';
import { useOnOpen } from '../navigation.ts';

const STATUS: Record<PushState, string> = {
  'unsupported': 'この環境では通知を使えません（公開したアプリを、ホーム画面に追加して開くと使えます）',
  'needs-install': 'iPhone では、Safari の共有ボタンから「ホーム画面に追加」して、そのアイコンから開くと使えます（iOS 16.4 以上）',
  'denied': '通知が拒否されています。端末の設定アプリで、このアプリの通知を許可してください',
  'off': 'この端末は、まだ通知を受け取っていません',
  'on': 'この端末で、通知を受け取っています',
};

const errText = (e: unknown): string => (e instanceof Error && e.message ? e.message : 'うまくいきませんでした。通信を確かめてください');

export function PushSection() {
  const [st, setSt] = useState<PushState | null>(null);
  const [msg, setMsg] = useState('');
  const busy = useRef(false);
  const render = async (): Promise<void> => {
    let s: PushState;
    try { s = await getPushState(); } catch (e) { console.warn('通知の状態を調べられませんでした', e); s = 'unsupported'; }
    setSt(s);
  };
  // 設定タブを開いたとき
  useOnOpen('set', () => { void render(); });
  const run = async (task: () => Promise<string>): Promise<void> => {
    if (busy.current) return;
    busy.current = true;
    try { const done = await task(); setMsg(''); if (done) toast(done); } catch (e) { setMsg(errText(e)); } finally { busy.current = false; }
    await render();
  };
  const usable = st === 'off' || st === 'on';
  return (
    <section className="card set-part"><h2 className="tape-label bleed">通知</h2>
      <p className="share-note">朝に、今日の予定と期限のタスクを知らせます（金額は入れません）。端末ごとに「通知を受け取る」を押します。</p>
      <p className="push-status" id="push-status" role="status">{st ? STATUS[st] : ''}</p>
      <div id="push-actions" className="backup-actions" hidden={!usable}>
        {/* enablePush は、押した動作の中で許可を取る（iOS の決まり）ので、await の前に呼ぶ */}
        <button type="button" className="ui-btn" id="push-enable" hidden={st !== 'off'} onClick={() => void run(async () => { await enablePush(); return '通知を受け取るようにしました'; })}>通知を受け取る</button>
        <button type="button" className="ui-btn" id="push-test" hidden={st !== 'on'} onClick={() => void run(async () => {
          const r = await sendTestPush();
          if (r.sent === 0) throw new Error(r.failed ? 'テスト通知を送れませんでした。いったん「やめる」を押して、もう一度受け取るようにしてください' : '登録された端末がありません');
          return `テスト通知を ${r.sent} 台に送りました。数秒で届きます`;
        })}>テスト通知を送る</button>
        <button type="button" className="ui-btn danger" id="push-disable" hidden={st !== 'on'} onClick={() => void run(async () => { await disablePush(); return '通知をやめました'; })}>やめる</button>
      </div>
      <div className="form-err push-msg" id="push-msg" role="alert" hidden={!msg}>{msg}</div>
    </section>
  );
}
