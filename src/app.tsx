// アプリ全体の画面（D50・D51）。ログイン画面・タブごとのページ・設定・浮かぶタブバー・同期の知らせ・シートをここに並べる。
// - タブのページはどれも常に置いておき、開いているものだけ .active で見せる（スクロールの位置が残る。見た目は src/styles/app.css の .sec）
// - 設定は、開いていたタブの上に右から重ねて開く（.pushed。戻るとそのタブに戻る）。右上の設定のボタンは、アプリに1つだけ置く
// - どのタブを開いているか・ログイン画面か・同期の知らせは、src/navigation.ts の入れ物（store）に持つ
import type { ReactNode } from 'react';
import { ENV } from './env.ts';
import { state } from './state.ts';
import { loginWithGoogle } from './auth.ts';
import { MAIN_TABS, type MainTab, sw, navStore, sessionStore, bannerStore } from './navigation.ts';
import { useStore } from './react/store.ts';
import { useAppState } from './react/use-app-state.ts';
import { ToastView, Fig, Icon, type IconName } from './react/parts.tsx';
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
import { ShowSheet } from './screens/calendar-show.tsx';
import { TimeGridSheets } from './screens/calendar-time.tsx';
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

/** ログイン画面。起動したばかりのあいだも出しておく（ログインしているかを確かめている途中）。地は、ホームと同じ空と丘 */
function LoginScreen() {
  const phase = useStore(sessionStore).phase;
  return (
    <div id="login-screen" className="login" style={{ display: phase === 'app' ? 'none' : phase === 'login' ? 'flex' : undefined }}>
      <div className="login-box">
        <Fig className="fig login-fig" />
        <h1 className="login-title">お金管理</h1>
        <p className="login-sub">予定とお金とタスクを、ひとつに。<br />ログインすると、データをクラウドに保存します</p>
        <button className="s-btn s-rec login-google" id="google-login-btn" onClick={() => { void loginWithGoogle(); }}>
          <GoogleIcon />
          <span>Google でログイン</span>
        </button>
        <p className="login-note">機種を変えても、同じアカウントでログインすれば引き継げます</p>
        {/* ローカルの Supabase につなぐビルドのときだけ（本番のビルドでは取り除かれる。D19） */}
        {__MANEY_TARGET__ === 'local' && <LocalLogin env={ENV} />}
      </div>
    </div>
  );
}

/** 右上: 設定を開くボタン（ログイン後。アプリに1つ。設定を開いている間は隠す。D10・D51）。ログイン中のアカウントとログアウトは、設定のいちばん下 */
function SettingsButton({ hidden }: { hidden: boolean }) {
  return (
    <button type="button" className="gcirc app-gear" id="settings-btn" aria-label="設定" hidden={hidden} onClick={() => sw('set')}>
      <Icon name="gear" />
    </button>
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

const NAV: { tab: MainTab; label: string; icon: IconName }[] = [
  { tab: 'home', label: 'ホーム', icon: 'home' },
  { tab: 'cal', label: 'カレンダー', icon: 'cal' },
  { tab: 'ledger', label: '家計簿', icon: 'ledger' },
  { tab: 'shift', label: 'シフト', icon: 'shift' },
  { tab: 'task', label: 'タスク', icon: 'task' },
];

/** 画面の下に浮かぶタブバー（iOS 26） */
function TabBar({ tab, hidden }: { tab: MainTab; hidden: boolean }) {
  return (
    <nav className="fbar" aria-label="主要メニュー" hidden={hidden}>
      {NAV.map(n => (
        <button key={n.tab} type="button" className={'tab' + (tab === n.tab ? ' on' : '')} id={`nav-${n.tab}`} aria-current={tab === n.tab ? 'page' : undefined} onClick={() => sw(n.tab)}>
          <Icon name={n.icon} />
          <span>{n.label}</span>
        </button>
      ))}
    </nav>
  );
}

const SECTIONS: Record<MainTab, () => ReactNode> = {
  home: () => <HomeSection />,
  cal: () => <CalendarSection />,
  ledger: () => <LedgerSection />,
  shift: () => <ShiftSection />,
  task: () => <TaskTab />,
};

export function App() {
  const nav = useStore(navStore);
  const phase = useStore(sessionStore).phase;
  const pushed = nav.tab === 'set';
  const shown: MainTab = pushed ? nav.back : nav.tab as MainTab;
  return <>
    <SyncPill />
    <LoginScreen />
    <OAuthConsent />
    {/* ログイン画面を出しているあいだは、アプリを隠す */}
    <div className={'app' + (pushed ? ' pushed' : '')} data-tab={shown} style={{ display: phase === 'login' ? 'none' : undefined }}>
      <div className="pages">
        {MAIN_TABS.map(t => <section key={t} id={`sec-${t}`} className={'sec' + (t === shown ? ' active' : '')} inert={t !== shown || pushed}>{SECTIONS[t]()}</section>)}
        <section id="sec-set" className="sec push" inert={!pushed}><SettingsSection /></section>
      </div>
      <SettingsButton hidden={phase !== 'app' || pushed} />
      <TabBar tab={shown} hidden={phase !== 'app'} />
    </div>
    <SyncBanner />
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
    <ShowSheet />
    <TimeGridSheets />
    <CardEditModal />
    <LedgerEditModal />
    <ShiftModal />
    <JobEditModal />
    <LedgerAddModal />
    <ToastView />
  </>;
}
