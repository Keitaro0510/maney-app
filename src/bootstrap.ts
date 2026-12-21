// 日付の更新、Service Worker の登録と起動（D20 の 10・D50）。画面のボタンは、各画面の部品（React）が自分でつなぐ。
import { ENV } from './env.ts';
import { getNow, setNow } from './dates.ts';
import { createDayWatcher, msUntilNextDay } from './clock.ts';
import { notifyChange, state } from './state.ts';
import { resyncRemote } from './sync.ts';
import { loadData } from './auth.ts';
import { loadCalendars } from './calendars.ts';
import { renderCurrentSection, sw } from './navigation.ts';
import { tabFromMessage } from './push.ts';
import { onCalendarDayChanged } from './screens/calendar.tsx';
import { onShiftDayChanged } from './screens/shift.tsx';
import { onLedgerDayChanged } from './screens/ledger.tsx';
import { maybeShowStartupTasks } from './screens/tasks.tsx';
import { maybeShowWeeklyReview } from './screens/weekly-review.tsx';
import { refreshProposals } from './screens/proposals.tsx';
import { captureAuthorizationId, maybeAskConsent } from './oauth-consent-ui.tsx';
import { watchAppUpdates } from './app-update.ts';
import { toast } from './ui.ts';

function onDayChange(now: Date): void {
  const prev = getNow();
  setNow(now);
  onCalendarDayChanged(prev, now);
  onShiftDayChanged(prev, now);
  onLedgerDayChanged(prev, now);
  notifyChange(); // 「今日」が変わったので、どの画面も描き直す
  if (state.currentUser) { renderCurrentSection(); maybeShowStartupTasks(); void maybeShowWeeklyReview(); }
}

export function startBootstrap(): void {
  // 通知を押したとき、アプリが開いていれば、Service Worker が「この画面を開いて」と知らせてくる（D36）
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', event => { const tab = tabFromMessage(event.data); if (tab) sw(tab); });
  }
  if ('serviceWorker' in navigator && ENV.target === 'prod') {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').then(registration => {
        console.log('SW registered');
        // 新しい版が来たら読み込み直す（入力の途中なら知らせる。src/app-update.ts）
        watchAppUpdates(registration, {
          container: navigator.serviceWorker, doc: document, now: () => Date.now(), reload: () => location.reload(),
          notify: reload => { toast('新しい版があります', { actionLabel: '読み込み直す', onAction: reload, ms: 30_000 }); },
        });
      }).catch(error => console.log('SW registration failed:', error));
    });
  }

  const watcher = createDayWatcher(() => new Date(), onDayChange);
  const scheduleDayCheck = (): void => {
    setTimeout(() => { watcher.check(); scheduleDayCheck(); }, msUntilNextDay(new Date()) + 1000);
  };
  scheduleDayCheck();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    watcher.check();
    void loadCalendars(); // 会社のカレンダー（D55）
    void resyncRemote().then(() => { maybeShowStartupTasks(true); void maybeShowWeeklyReview(); }).then(refreshProposals); // Muse などからの提案も読み直す（D46）
  });
  window.addEventListener('focus', () => watcher.check());
  window.addEventListener('online', () => { void resyncRemote(); void loadCalendars(); });
  captureAuthorizationId(); // Claude などからの許可の依頼（?authorization_id=...）。ログインを挟んでも忘れないよう、先に端末に置く（D37）
  void loadData().then(maybeAskConsent).then(refreshProposals);
}
