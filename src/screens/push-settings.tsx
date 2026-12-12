// 設定の「通知」のページ（Issue #189・D36・D50・D51）。この端末で通知を受け取る・やめる（スイッチ）・テスト通知を送る。
// 通知の状態は、設定を開いたときに読み直す（reloadPush）。設定の一覧の行の右にも、オン・オフを出す
import { useState } from 'react';
import { toast } from '../ui.ts';
import { getPushState, enablePush, disablePush, sendTestPush, type PushState } from '../push.ts';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { Group, RowField, Switch } from '../react/parts.tsx';

const STATUS: Record<PushState, string> = {
  'unsupported': 'この環境では通知を使えません（公開したアプリを、ホーム画面に追加して開くと使えます）',
  'needs-install': 'iPhone では、Safari の共有ボタンから「ホーム画面に追加」して、そのアイコンから開くと使えます（iOS 16.4 以上）',
  'denied': '通知が拒否されています。端末の設定アプリで、このアプリの通知を許可してください',
  'off': 'この端末は、まだ通知を受け取っていません',
  'on': 'この端末で、通知を受け取っています',
};
const LABEL: Record<PushState, string> = { 'unsupported': '使えません', 'needs-install': '使えません', 'denied': 'オフ', 'off': 'オフ', 'on': 'オン' };

const errText = (e: unknown): string => (e instanceof Error && e.message ? e.message : 'うまくいきませんでした。通信を確かめてください');

/** この端末の通知の状態（読む前は null） */
const pushStore = createStore<PushState | null>(null);

/** 通知の状態を読み直す（設定を開いたとき・操作のあと） */
export async function reloadPush(): Promise<void> {
  let s: PushState;
  try { s = await getPushState(); } catch (e) { console.warn('通知の状態を調べられませんでした', e); s = 'unsupported'; }
  pushStore.set(s);
}

/** 設定の一覧の行の右に出す文字 */
export function usePushLabel(): string {
  const st = useStore(pushStore);
  return st ? LABEL[st] : '';
}

let busy = false;

export function PushSection() {
  const st = useStore(pushStore);
  const [msg, setMsg] = useState('');
  const run = async (task: () => Promise<string>): Promise<void> => {
    if (busy) return;
    busy = true;
    try { const done = await task(); setMsg(''); if (done) toast(done); } catch (e) { setMsg(errText(e)); } finally { busy = false; }
    await reloadPush();
  };
  const usable = st === 'off' || st === 'on';
  return <>
    <p className="set-lead">朝に、今日の予定と期限のタスクを知らせます（金額は入れません）。端末ごとに、受け取るかを決めます。</p>
    <div id="push-actions" hidden={!usable}>
      <Group>
        <RowField label="この端末で受け取る">
          {/* enablePush は、押した動作の中で許可を取る（iOS の決まり）ので、await の前に呼ぶ */}
          <Switch checked={st === 'on'} label="この端末で通知を受け取る" id="push-switch"
            onChange={on => void run(on
              ? async () => { await enablePush(); return '通知を受け取るようにしました'; }
              : async () => { await disablePush(); return '通知をやめました'; })} />
        </RowField>
        {st === 'on' && <button type="button" className="row center" id="push-test" onClick={() => void run(async () => {
          const r = await sendTestPush();
          if (r.sent === 0) throw new Error(r.failed ? 'テスト通知を送れませんでした。いったんオフにして、もう一度オンにしてください' : '登録された端末がありません');
          return `テスト通知を ${r.sent} 台に送りました。数秒で届きます`;
        })}>テスト通知を送る</button>}
      </Group>
    </div>
    {/* 使えないときは、わけを四角の中に出す */}
    <p className={usable ? 'foot' : 'set-note'} id="push-status" role="status" hidden={!st}>{st ? STATUS[st] : ''}</p>
    <p className="set-err" id="push-msg" role="alert" hidden={!msg}>{msg}</p>
  </>;
}
