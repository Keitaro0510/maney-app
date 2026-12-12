// 画面の切り替えと、同期・ログイン画面への入口（D20 の 10・D50）。
// どのタブを開いているか・ログイン画面・同期の知らせは、ここの入れ物（store）に持つ。画面（src/app.tsx）はそれを読んで描く。
// 同期（src/sync.ts）とログイン（src/auth.ts）は、DOM に触らず appUi（UiPort・AuthUi）だけを呼ぶ
import type { User } from '@supabase/supabase-js';
import { useEffect } from 'react';
import type { AuthUi } from './auth.ts';
import type { UiPort, BannerAction } from './sync.ts';
import { createStore } from './store.ts';
import { useStore } from './react/store.ts';
import { downloadJson } from './ui.ts';
import { tabFromSearch } from './push.ts';
import { maybeShowStartupTasks } from './screens/tasks.tsx';
import { maybeShowWeeklyReview } from './screens/weekly-review.tsx';

export const TABS = ['home', 'cal', 'ledger', 'shift', 'task', 'set'] as const;
export type Tab = typeof TABS[number];
/** 下のタブバーにあるタブ（設定は、右上のボタンで右から重ねて開く。D51） */
export const MAIN_TABS = ['home', 'cal', 'ledger', 'shift', 'task'] as const;
export type MainTab = typeof MAIN_TABS[number];
function isTab(tab: string): tab is Tab { return (TABS as readonly string[]).includes(tab); }

/**
 * 開いているタブ。seq は、タブを開くたび（同じタブを押し直したときも）に1つ上がる（開いたときに読み直す画面のため）。
 * back は、設定（set）を閉じたときに戻るタブ（設定は、そのタブの上に右から重ねて開く。D51）
 */
export const navStore = createStore<{ tab: Tab; seq: number; back: MainTab }>({ tab: 'home', seq: 0, back: 'home' });

/** タブを開く */
export function sw(tab: string): void {
  if (!isTab(tab)) return;
  navStore.set(n => ({ tab, seq: n.seq + 1, back: tab === 'set' ? n.back : tab }));
}

/** 設定を閉じて、開く前のタブに戻る */
export function closeSettings(): void { sw(navStore.get().back); }

/** 今のタブを開き直す（サーバーから読み直したあとなど。設定の入力欄などを、今のデータで作り直す） */
export function renderCurrentSection(): void { navStore.set(n => ({ ...n, seq: n.seq + 1 })); }

/** 今のタブ */
export function useTab(): Tab { return useStore(navStore).tab; }

/** tab を開いたとき（開き直したときも）に fn を呼ぶ */
export function useOnOpen(tab: Tab, fn: () => void): void {
  const nav = useStore(navStore);
  const key = nav.tab === tab ? nav.seq : -1;
  useEffect(() => { if (key >= 0) fn(); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
}

// ---------- ログイン画面 ----------
/** start: 起動したばかり（ログイン画面を出したまま、確かめている）・login: ログイン画面・app: ログインした */
export type Phase = 'start' | 'login' | 'app';
export const sessionStore = createStore<{ phase: Phase; email: string }>({ phase: 'start', email: '' });

// ---------- 同期の知らせ（保存の失敗・別の端末との競合） ----------
export const bannerStore = createStore<{ show: boolean; message: string; actions: BannerAction[] }>({ show: false, message: '', actions: [] });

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
  showBanner: (message, actions) => bannerStore.set({ show: true, message, actions }),
  hideBanner: () => bannerStore.set(b => (b.show ? { ...b, show: false } : b)),
  renderCurrentSection,
  updateSyncStatus: () => {}, // 送信待ちの件数は、画面（SyncPill）が state.outbox から読む
  hasOpenModal: () => !!document.querySelector('.mbg.open, .sheet[data-open]'), downloadJson,
  showLogin: () => sessionStore.set(s => ({ ...s, phase: 'login' })),
  hideLogin: (user: User) => sessionStore.set({ phase: 'app', email: user.email || '' }),
  renderFirst: openTabFromUrl, // ホームとカレンダーは、データが読めたら画面が自分で描く
  showStartupTasks: () => { maybeShowStartupTasks(); void maybeShowWeeklyReview(); }, // 「今日のタスク」のあとに、週1回のふりかえり（D49）
  reload: () => location.reload(),
};
