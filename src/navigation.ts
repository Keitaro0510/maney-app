// 画面の切り替えと、同期・ログイン画面への入口（D20 の 10）。
import type { User } from '@supabase/supabase-js';
import type { AuthUi } from './auth.ts';
import type { UiPort, BannerAction } from './sync.ts';
import { state } from './state.ts';
import { downloadJson, elementById } from './ui.ts';
import { renderHome } from './screens/home.ts';
import { renderCal } from './screens/calendar.ts';
import { renderLedger, renderLedgerMetrics, updateLdgNav_ } from './screens/ledger.ts';
import { renderMonthlyTab } from './screens/monthly.ts';
import { renderShiftSection } from './screens/shift.ts';
import { renderTaskTab, maybeShowStartupTasks } from './screens/tasks.ts';
import { maybeShowWeeklyReview } from './screens/weekly-review.ts';
import { initSettingTab } from './screens/settings.ts';
import { tabFromSearch } from './push.ts';
import type { ReactNode } from 'react';
import { mountReact } from './react/mount.tsx';

/**
 * 1つの画面の描き方（D27）。sw() はこれを見て、React の画面と既存の画面を呼び分ける。
 * - dom: 既存の画面。開くたび・データが変わるたびに render() で描き直す
 * - react: React の画面。開くときに root() の要素へ view() を差し込む（2回目からは中身の更新だけ）。
 *   データが変わったときは、部品が useAppState（src/react/use-app-state.ts）の知らせで自分で描き直す
 * タブを React に移すときは、SCREENS のその行を { kind: 'react', ... } に変える
 */
export type Screen =
  | { kind: 'dom'; render(): void }
  | { kind: 'react'; root(): Element; view(): ReactNode };

const TABS = ['home', 'cal', 'ledger', 'shift', 'task', 'set'] as const;
type Tab = typeof TABS[number];

const SCREENS: Record<Tab, Screen> = {
  home: { kind: 'dom', render: renderHome },
  cal: { kind: 'dom', render: () => { void renderCal(); } },
  ledger: { kind: 'dom', render: () => {
    updateLdgNav_(); renderLedger(); renderLedgerMetrics();
    if (elementById('ldg-monthly-sec').style.display !== 'none') renderMonthlyTab();
  } },
  shift: { kind: 'dom', render: renderShiftSection },
  task: { kind: 'dom', render: renderTaskTab },
  set: { kind: 'dom', render: initSettingTab },
};

/** 画面を描く。React の画面は差し込み、既存の画面は描き直す */
export function renderScreen(screen: Screen): void {
  if (screen.kind === 'react') mountReact(screen.root(), screen.view());
  else screen.render();
}

function isTab(tab: string): tab is Tab { return (TABS as readonly string[]).includes(tab); }

export function sw(tab: string): void {
  TABS.forEach(name => {
    elementById('sec-' + name).classList.toggle('active', name === tab);
    const nav = document.getElementById('nav-' + name);
    if (nav) {
      nav.classList.toggle('active', name === tab);
      if (name === tab) nav.setAttribute('aria-current', 'page');
      else nav.removeAttribute('aria-current');
    }
  });
  const settings = elementById('settings-btn');
  settings.classList.toggle('active', tab === 'set');
  if (tab === 'set') settings.setAttribute('aria-current', 'page');
  else settings.removeAttribute('aria-current');
  if (isTab(tab)) renderScreen(SCREENS[tab]);
}

/** 固定のナビボタンをモジュールの関数につなぐ。HTML の onclick は使わない。 */
export function bindNavigation(): void {
  for (const tab of TABS) {
    const id = tab === 'set' ? 'settings-btn' : `nav-${tab}`;
    elementById(id).addEventListener('click', () => sw(tab));
  }
}

export function renderCurrentSection(): void {
  const current = document.querySelector<HTMLElement>('.sec.active');
  sw(current ? current.id.replace('sec-', '') : 'home');
}

function showLoginScreen(): void {
  elementById('login-screen').style.display = 'flex';
  document.querySelector<HTMLElement>('.app')!.style.display = 'none';
  document.querySelector<HTMLElement>('.bottom-nav')!.style.display = 'none';
  elementById('top-actions').hidden = true;
}

function hideLoginScreen(user: User): void {
  elementById('login-screen').style.display = 'none';
  document.querySelector<HTMLElement>('.app')!.style.display = 'block';
  document.querySelector<HTMLElement>('.bottom-nav')!.style.display = ''; // 並べ方は CSS（css/parts.css の .bottom-nav。D45）
  elementById('top-actions').hidden = false;
  elementById('account-email').textContent = user.email || '';
}

function updateSyncStatus(): void {
  const pill = elementById('sync-pill');
  pill.hidden = !state.outbox.length;
  pill.textContent = `送信待ち ${state.outbox.length}件`;
}

function showSyncBanner(message: string, actions: BannerAction[]): void {
  elementById('sync-banner-msg').textContent = message;
  const box = elementById('sync-banner-actions');
  box.innerHTML = '';
  actions.forEach(action => {
    const button = document.createElement('button');
    button.className = 'btn sm' + (action.primary ? ' primary' : '');
    button.textContent = action.label;
    button.addEventListener('click', action.onclick);
    box.appendChild(button);
  });
  elementById('sync-banner').classList.add('show');
}

function hideSyncBanner(): void { elementById('sync-banner').classList.remove('show'); }

// 通知を押してアプリが開いたとき（?tab=〇〇）、その画面を開く。1回だけ（開いたら URL から消す）
function openTabFromUrl(): void {
  const tab = tabFromSearch(location.search);
  if (!tab) return;
  sw(tab);
  const url = new URL(location.href);
  url.searchParams.delete('tab');
  history.replaceState(null, '', url);
}

export const appUi: UiPort & AuthUi = {
  showBanner: showSyncBanner, hideBanner: hideSyncBanner, renderCurrentSection, updateSyncStatus,
  hasOpenModal: () => !!document.querySelector('.mbg.open'), downloadJson,
  showLogin: showLoginScreen, hideLogin: hideLoginScreen,
  renderFirst: () => { renderHome(); void renderCal(); openTabFromUrl(); },
  showStartupTasks: () => { maybeShowStartupTasks(); void maybeShowWeeklyReview(); }, // 「今日のタスク」のあとに、週1回のふりかえり（D49）
  reload: () => location.reload(),
};
