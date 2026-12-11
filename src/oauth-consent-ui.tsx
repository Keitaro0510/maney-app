// Claude などに予定・タスクを書く許可を出す画面（Issue #190・D37・D50）。流れは src/oauth-consent.ts。
// Auth から ?authorization_id=... で案内されたら、端末に id を置く（ログインを挟んでも忘れないように）。
// ログインしたあと、本人に「許可する／しない」を聞く。
import { useLayoutEffect, useRef } from 'react';
import { ENV } from './env.ts';
import { state } from './state.ts';
import { getSupa } from './supa.ts';
import { appUi } from './navigation.ts';
import { createStore } from './store.ts';
import { useStore } from './react/store.ts';
import { Fig } from './react/parts.tsx';
import {
  authorizationIdFromSearch, rememberAuthorizationId, runConsent, type ConsentAsk, type ConsentUi,
} from './oauth-consent.ts';

/** 起動のとき（ログインより前）に1回。案内の id を置いて、URL からは消す（戻る・再読み込みで二重に動かないように） */
export function captureAuthorizationId(): void {
  const id = authorizationIdFromSearch(location.search);
  if (!id) return;
  rememberAuthorizationId(window.localStorage, id, Date.now());
  const url = new URL(location.href);
  url.searchParams.delete('authorization_id');
  history.replaceState(null, '', url.pathname + url.search + url.hash);
}

/** 聞いている中身と、答えを返す関数（聞いていないときは null） */
const askStore = createStore<{ ask: ConsentAsk; answer: (a: 'approve' | 'deny') => void } | null>(null);

function ask(q: ConsentAsk): Promise<'approve' | 'deny'> {
  return new Promise(resolve => askStore.set({ ask: q, answer: a => { askStore.set(null); resolve(a); } }));
}

/** 許可を聞く画面。showModal なので、今日のタスクなど、先に開いているダイアログより前に出る */
export function OAuthConsent() {
  const s = useStore(askStore);
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (s && !d.open) d.showModal();
    else if (!s && d.open) d.close();
  }, [s]);
  const q = s?.ask;
  const where = q ? (q.codePage ? 'コードを写して渡す形' : q.host) : '';
  // 読むだけのつなぎ先（Muse など。D46）は、DB が書き込みを止める。読めるのは、家計簿も含めたこのアプリのデータ
  const text = !q ? '' : q.readOnly
    ? `「${q.clientName}」（${where}）が、あなたのアカウントでこのアプリにつなぎます。つなぐと、予定・タスク・シフト・家計簿・ジムの記録などを読めます。追加・変更・削除はできません（読むだけです）。${q.codePage ? 'つなぐと、コードの画面が開きます。その画面の URL を、つなぐ相手に渡してください。' : ''}`
    : `「${q.clientName}」（${where}）が、あなたのアカウントでこのアプリにつなぎます。つなぐと、Claude の会話から、予定・タスク・バイトのシフトを、読んだり、追加・変更・削除したりできます。家計簿・お金・ジムの記録は、読むだけです（書けません）。`;
  return (
    // Esc で黙って閉じないようにする（押したのは「つなぐ／つながない」だけにする）
    <dialog ref={ref} id="oauth-consent" className="login consent" aria-labelledby="oauth-consent-title" onCancel={e => e.preventDefault()}>
      <div className="login-box">
        <Fig className="fig login-fig" />
        <div className="login-title" id="oauth-consent-title">{q ? `「${q.clientName}」につなぎますか？` : 'Claude につなぎますか？'}</div>
        <div className="login-sub" id="oauth-consent-text">{text}</div>
        <button type="button" className="s-btn s-rec login-google oauth-consent-btn" id="oauth-consent-approve" onClick={() => s?.answer('approve')}>つなぐ（許可する）</button>
        <button type="button" className="s-btn s-pill login-google oauth-consent-btn" id="oauth-consent-deny" onClick={() => s?.answer('deny')}>つながない</button>
      </div>
    </dialog>
  );
}

const ui: ConsentUi = {
  ask,
  notify: message => appUi.showBanner(message, [{ label: '閉じる', onclick: () => appUi.hideBanner(), primary: true }]),
  redirect: url => { location.assign(url); },
};

/** ログインしたあとに呼ぶ。案内の id があれば、許可の流れを動かす */
export async function maybeAskConsent(): Promise<void> {
  if (!state.currentUser) return; // ログインしていなければ、ログインのあとにもう一度呼ばれる（id は端末に置いてある）
  await runConsent({ supa: getSupa(), storage: window.localStorage, now: Date.now, local: ENV.target === 'local', ui });
}
