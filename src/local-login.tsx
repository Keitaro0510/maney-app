// ローカルの Supabase 用のログインの入口（D19・D50）。メールとパスワードでログインする（ローカルでは Google でログインできないので）。
// ログイン画面（src/app.tsx）が、ローカルにつなぐビルド（MANEY_TARGET=local）のときだけ出す。本番のビルドでは、ビルドのときに取り除かれる。
// 取り除かれたことは、公開の手順（scripts/build-pages.sh）が data-maney-local-login の有無で確かめる。
// - ここではトップレベルで何も動かさない（動かすと、本番のビルドから取り除けなくなる）
// - ログインできたら読み込み直す。アプリ（src/auth.ts）は、同じ保存場所からログインの状態を読んで起動する
import { useState, type FormEvent } from 'react';
import type { Env } from './env.ts';

export function LocalLogin({ env }: { env: Env }) {
  const [msg, setMsg] = useState('');
  const submit = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const fd = new FormData(e.currentTarget);
    const email = String(fd.get('email'));
    const password = String(fd.get('password'));
    const client = supabase.createClient(env.supaUrl, env.supaKey, {
      auth: { persistSession: true, storageKey: env.authStorageKey, storage: window.localStorage },
    });
    const { error } = submitter?.value === 'signup'
      ? await client.auth.signUp({ email, password })
      : await client.auth.signInWithPassword({ email, password });
    if (error) { setMsg(error.message); return; }
    location.reload();
  };
  return (
    <form data-maney-local-login="" style={{ marginTop: 16, paddingTop: 16, borderTop: '1px dashed #ccc', display: 'grid', gap: 8, textAlign: 'left' }} onSubmit={e => { void submit(e); }}>
      <div style={{ fontSize: 12, color: '#993556' }}>{`ローカルの Supabase（${env.supaUrl}）につないでいます。本番のデータではありません`}</div>
      <label style={{ fontSize: 12 }}>メール<input name="email" type="email" required autoComplete="username" style={{ width: '100%' }} /></label>
      <label style={{ fontSize: 12 }}>パスワード（6文字以上）<input name="password" type="password" required minLength={6} autoComplete="current-password" style={{ width: '100%' }} /></label>
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="submit" name="mode" value="signin">ログイン</button>
        <button type="submit" name="mode" value="signup">作ってログイン</button>
      </div>
      <div data-role="msg" style={{ fontSize: 12, color: '#c00' }}>{msg}</div>
    </form>
  );
}
