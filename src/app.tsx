// アプリ全体の画面（D50）。ログイン画面・上のボタン・6つのタブ・下のナビ・同期の知らせ・シートと入力画面をここに並べる。
// タブはどれも常に置いておき、開いているものだけ .active で見せる（見た目は css/base.css の .sec）。
// どのタブを開いているか・ログイン画面か・同期の知らせは、src/navigation.ts の入れ物（store）に持つ
import type { ReactNode } from 'react';
import { ENV } from './env.ts';
import { state } from './state.ts';
import { loginWithGoogle } from './auth.ts';
import { TABS, type Tab, sw, navStore, sessionStore, bannerStore } from './navigation.ts';
import { useStore } from './react/store.ts';
import { useAppState } from './react/use-app-state.ts';
import { ToastView } from './react/parts.tsx';
import { LocalLogin } from './local-login.tsx';
import { OAuthConsent } from './oauth-consent-ui.tsx';
import { HomeSection, HomeMore } from './screens/home.tsx';
import { CalendarSection } from './screens/calendar.tsx';
import { LedgerSection, LedgerAddModal, LedgerEditModal } from './screens/ledger.tsx';
import { ShiftSection, ShiftModal, JobEditModal } from './screens/shift.tsx';
import { TaskTab, TaskSheet, StartupTasks } from './screens/tasks.tsx';
import { SettingsSection } from './screens/settings.tsx';
import { ProposalSheet } from './screens/proposals.tsx';
import { PlanModal, PlanDeleteSheet } from './screens/plans.tsx';
import { MonthlySheet } from './screens/monthly.tsx';
import { ImportSheet } from './screens/backup.tsx';
import { WeeklyReview } from './screens/weekly-review.tsx';
import { AtmModal } from './screens/atm.tsx';
import { CardEditModal } from './screens/cards.tsx';

/** 送信待ちの件数（送れていない変更があるときだけ出す） */
function SyncPill() {
  useAppState();
  const n = state.outbox.length;
  return <div className="sync-pill" id="sync-pill" hidden={!n}>{`送信待ち ${n}件`}</div>;
}

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18">
      <path fill="#4285F4" d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844c-.209 1.125-.843 2.078-1.796 2.717v2.258h2.908c1.702-1.567 2.684-3.874 2.684-6.615z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.467-.806 5.956-2.184l-2.908-2.258c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332C2.438 15.983 5.482 18 9 18z" />
      <path fill="#FBBC05" d="M3.964 10.707c-.18-.54-.282-1.117-.282-1.707s.102-1.167.282-1.707V4.961H.957C.347 6.175 0 7.55 0 9s.348 2.825.957 4.039l3.007-2.332z" />
      <path fill="#EA4335" d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0 5.482 0 2.438 2.017.957 4.961L3.964 7.293C4.672 5.166 6.656 3.58 9 3.58z" />
    </svg>
  );
}

/** ログイン画面。起動したばかりのあいだも出しておく（ログインしているかを確かめている途中） */
function LoginScreen() {
  const phase = useStore(sessionStore).phase;
  return (
    <div id="login-screen" style={{ display: phase === 'app' ? 'none' : phase === 'login' ? 'flex' : undefined }}>
      <div className="login-box">
        <div className="login-icon">💰</div>
        <div className="login-title">お金管理</div>
        <div className="login-sub">バイト学生向け家計管理アプリ<br />ログインしてデータをクラウドに保存</div>
        <button className="btn-google" id="google-login-btn" onClick={() => { void loginWithGoogle(); }}>
          <GoogleIcon />
          Googleでログイン
        </button>
        <div className="login-note">ログインすることでデータがクラウドに保存され<br />機種変更後も引き継げます</div>
        {/* ローカルの Supabase につなぐビルドのときだけ（本番のビルドでは取り除かれる。D19） */}
        {__MANEY_TARGET__ === 'local' && <LocalLogin env={ENV} />}
      </div>
    </div>
  );
}

const GEAR = 'M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06A1.65 1.65 0 004.68 15a1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06A1.65 1.65 0 009 4.68a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z';

/** 右上: 設定を開くボタン（ログイン後に表示。D10）。ログイン中のアカウントとログアウトは、設定のいちばん下 */
function TopActions({ tab, ready }: { tab: Tab; ready: boolean }) {
  return (
    <div className="top-actions" id="top-actions" hidden={!ready}>
      <button type="button" className={'icon-btn' + (tab === 'set' ? ' active' : '')} id="settings-btn" aria-label="設定" aria-current={tab === 'set' ? 'page' : undefined} onClick={() => sw('set')}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d={GEAR} /></svg>
      </button>
    </div>
  );
}

/** 同期の通知（保存の失敗・別の端末との競合） */
function SyncBanner() {
  const b = useStore(bannerStore);
  return (
    <div className={'sync-banner' + (b.show ? ' show' : '')} id="sync-banner" role="alert">
      <div className="sync-banner-box">
        <div className="sync-banner-msg" id="sync-banner-msg">{b.message}</div>
        <div className="sync-banner-actions" id="sync-banner-actions">
          {b.actions.map((a, i) => <button key={i} className={'btn sm' + (a.primary ? ' primary' : '')} onClick={() => { void a.onclick(); }}>{a.label}</button>)}
        </div>
      </div>
    </div>
  );
}

const NAV: { tab: Exclude<Tab, 'set'>; label: string; icon: ReactNode }[] = [
  { tab: 'home', label: 'ホーム', icon: <><path d="M3.5 11 12 4l8.5 7" /><path d="M6 9.5V20h12V9.5" /><path d="M10 20v-5h4v5" /></> },
  { tab: 'cal', label: 'カレンダー', icon: <><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" /></> },
  { tab: 'ledger', label: '家計簿', icon: <><path d="M5 3.5h11l3 3V20.5H5z" /><path d="M8.5 10h7M8.5 13.5h7M8.5 17h4" /></> },
  { tab: 'shift', label: 'シフト', icon: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3.5 2" /></> },
  { tab: 'task', label: 'タスク', icon: <><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M8 12.5l3 3 5-6" /></> },
];

function BottomNav({ tab, display }: { tab: Tab; display?: string }) {
  return (
    <nav className="bottom-nav" aria-label="主要メニュー" style={{ display }}>
      {NAV.map(n => (
        <button key={n.tab} type="button" className={'nav-item' + (tab === n.tab ? ' active' : '')} id={`nav-${n.tab}`} aria-current={tab === n.tab ? 'page' : undefined} onClick={() => sw(n.tab)}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{n.icon}</svg>
          <span>{n.label}</span>
        </button>
      ))}
    </nav>
  );
}

const SECTIONS: Record<Tab, () => ReactNode> = {
  home: () => <HomeSection />,
  cal: () => <CalendarSection />,
  ledger: () => <LedgerSection />,
  shift: () => <ShiftSection />,
  task: () => <TaskTab />,
  set: () => <SettingsSection />,
};

export function App() {
  const tab = useStore(navStore).tab;
  const phase = useStore(sessionStore).phase;
  // ログイン画面を出しているあいだは、アプリと下のナビを隠す
  const appDisplay = phase === 'login' ? 'none' : phase === 'app' ? 'block' : undefined;
  return <>
    <SyncPill />
    <LoginScreen />
    <OAuthConsent />
    <TopActions tab={tab} ready={phase === 'app'} />
    <div className="app" style={{ display: appDisplay }}>
      {TABS.map(t => <div key={t} id={`sec-${t}`} className={'sec' + (t === tab ? ' active' : '')}>{SECTIONS[t]()}</div>)}
    </div>
    <SyncBanner />
    <BottomNav tab={tab} display={phase === 'login' ? 'none' : undefined} />
    <HomeMore />
    <TaskSheet />
    <ProposalSheet />
    <PlanDeleteSheet />
    <MonthlySheet />
    <ImportSheet />
    <StartupTasks />
    <WeeklyReview />
    <AtmModal />
    <PlanModal />
    <CardEditModal />
    <LedgerEditModal />
    <ShiftModal />
    <JobEditModal />
    <LedgerAddModal />
    <ToastView />
  </>;
}
