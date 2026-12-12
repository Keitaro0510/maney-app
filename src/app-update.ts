// 新しい版が来たら読み込み直す（2026-12-12 にユーザーが決めた。D4 の公開の続き）。
// sw.js は、新しい版を入れるとすぐ切り替わる（skipWaiting・clients.claim）が、開いている画面は古い JS のまま動き続ける。
// iPhone のアプリ（PWA）は閉じずに戻ってくることが多く、そのままだと新しい画面がいつまでも出ない。そこで:
// - アプリに戻ってきたとき、新しい版がないかサーバーに確かめる（registration.update）
// - 新しい版に切り替わったら（controllerchange）、開いた直後・戻ってきた直後で、入力の途中でなければ、黙って読み込み直す
// - 入力の途中（シートが開いている・欄に書いている）か、しばらく使っている途中なら、下に「新しい版があります［読み込み直す］」を出す。
//   押さなければ、次に戻ってきたとき（入力の途中でなければ）読み込み直す
// 送れていない変更は端末に残っている（sync.ts の outbox）ので、読み込み直しても消えない

/** 開いた・戻ってきたあと、これより長く使っていたら、黙って読み込み直さずに知らせる（いじっている最中に画面が変わらないように） */
export const QUIET_RELOAD_MS = 15_000;

export type UpdateAction = 'reload' | 'notify' | 'wait';

/** 新しい版に切り替わっているとき、今どうするか */
export function updateAction({ visible, inputOpen, msSinceShown }: { visible: boolean; inputOpen: boolean; msSinceShown: number }): UpdateAction {
  if (!visible) return 'wait'; // 見えていない間は何もしない（戻ってきたときに決める）
  if (inputOpen || msSinceShown > QUIET_RELOAD_MS) return 'notify';
  return 'reload';
}

/** 入力の途中か（シート・確かめの画面が開いている、または欄に書いている） */
export function isInputOpen(doc: Document): boolean {
  if (doc.querySelector('.sheet, [role="dialog"], [role="alertdialog"]')) return true;
  const el = doc.activeElement as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}

export interface UpdateDeps {
  container: ServiceWorkerContainer;
  doc: Document;
  now: () => number;
  reload: () => void;
  notify: (reload: () => void) => void;
}

/**
 * 新しい版を見張る。registration は登録した Service Worker（戻ってきたときに update で確かめる）。
 * 最初の登録（まだ Service Worker がなかった）での切り替わりは、もう新しい画面なので読み込み直さない
 */
export function watchAppUpdates(registration: ServiceWorkerRegistration, deps: UpdateDeps): void {
  const { container, doc, now, reload, notify } = deps;
  let hadController = Boolean(container.controller);
  let ready = false;
  let notified = false;
  let reloading = false;
  let shownAt = now();

  const doReload = (): void => {
    if (reloading) return;
    reloading = true;
    reload();
  };
  const act = (): void => {
    if (!ready || reloading) return;
    const action = updateAction({ visible: doc.visibilityState === 'visible', inputOpen: isInputOpen(doc), msSinceShown: now() - shownAt });
    if (action === 'reload') doReload();
    else if (action === 'notify' && !notified) { notified = true; notify(doReload); }
  };

  container.addEventListener('controllerchange', () => {
    if (!hadController) { hadController = true; return; }
    ready = true;
    act();
  });
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState !== 'visible') { notified = false; return; }
    shownAt = now();
    act();
    registration.update().catch(() => {}); // 通信できないときは、次の機会に
  });
}
