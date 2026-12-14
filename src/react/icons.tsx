// 線の絵（D51。見本 docs/design/ios-mock.html の絵と同じ）。<Icon name="cal" /> で出す。
// 大きさと線の太さは CSS（.i）。色は文字の色（currentColor）
import type { ReactNode } from 'react';

export const ICONS = {
  /** ホーム */ home: <><path d="M3.5 11 12 4l8.5 7" /><path d="M6 9.5V20h12V9.5" /><path d="M10 20v-5h4v5" /></>,
  /** カレンダー */ cal: <><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>,
  /** 家計簿 */ ledger: <><path d="M5 3.5h11l3 3V20.5H5z" /><path d="M8.5 10h7M8.5 13.5h7M8.5 17h4" /></>,
  /** シフト（時計） */ shift: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3.5 2" /></>,
  /** タスク */ task: <><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M8 12.5l3 3 5-6" /></>,
  /** 設定 */ gear: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06A1.65 1.65 0 004.68 15a1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06A1.65 1.65 0 009 4.68a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z" /></>,
  /** 着手中（右半分を塗った丸。D54） */ doing: <><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" stroke="none" /></>,
  /** 足す */ plus: <><path d="M12 5v14M5 12h14" /></>,
  /** 右向きの山かっこ */ chev: <><path d="M9 5l7 7-7 7" /></>,
  /** 戻る */ back: <><path d="M15 4.5 7.5 12l7.5 7.5" /></>,
  /** 閉じる */ x: <><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" /></>,
  /** チェック */ check: <><path d="M5 12.5l4.5 4.5L19 7.5" /></>,
  /** 注意 */ alert: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5v5.5M12 16.3v.2" /></>,
  /** 円 */ yen: <><path d="M7 4.5l5 6.5 5-6.5M12 11v8.5M8 13h8M8 16.5h8" /></>,
  /** 予定を足す */ calplus: <><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4M12 12.5v5M9.5 15h5" /></>,
  /** 財布 */ wallet: <><rect x="3.5" y="6.5" width="17" height="13" rx="3" /><path d="M3.5 10.5h17M15.5 15h2" /></>,
  /** 通知 */ bell: <><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z" /><path d="M10 20.5a2 2 0 0 0 4 0" /></>,
  /** これからのお金 */ flow: <><path d="M4 8h13l-3-3M20 16H7l3 3" /></>,
  /** コイン（入金・給料） */ coin: <><circle cx="12" cy="12" r="8.5" /><path d="M9 8.5l3 4 3-4M12 12.5v4.5M9.5 13.5h5" /></>,
  /** カード */ card: <><rect x="3" y="6" width="18" height="12.5" rx="2.5" /><path d="M3 10h18M6.5 15h4" /></>,
  /** スマホ（引き落とし） */ phone: <><rect x="7" y="3" width="10" height="18" rx="2.5" /><path d="M11 18h2" /></>,
  /** 食費 */ cup: <><path d="M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z" /><path d="M16 10.5h1.5a2.5 2.5 0 0 1 0 5H16" /><path d="M8 3.5v2.5M11.5 3.5v2.5" /></>,
  /** 日用品 */ bag: <><path d="M5 8h14l-1.2 12H6.2z" /><path d="M9 8V6.5a3 3 0 0 1 6 0V8" /></>,
  /** 交通 */ train: <><rect x="6" y="3.5" width="12" height="13" rx="3" /><path d="M6 10.5h12M9.5 20.5l1-4M14.5 20.5l-1-4" /></>,
  /** 交際費 */ cheers: <><path d="M7 3.5h10l-1 7a4 4 0 0 1-8 0z" /><path d="M12 14.5v6M8.5 20.5h7" /></>,
  /** 趣味 */ star: <><path d="M12 3.8l2.5 5.2 5.6.7-4.1 3.9 1 5.6L12 16.5l-5 2.7 1-5.6-4.1-3.9 5.6-.7z" /></>,
  /** その他 */ dots: <><circle cx="6" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="18" cy="12" r="1.2" /></>,
  /** 上向き */ up: <><path d="M12 18V6M6.5 11.5 12 6l5.5 5.5" /></>,
  /** 下向き */ down: <><path d="M12 6v12M6.5 12.5 12 18l5.5-5.5" /></>,
  /** 右向き */ right: <><path d="M6 12h12M12.5 6.5 18 12l-5.5 5.5" /></>,
  /** 消す（数字キー） */ del: <><path d="M9 5.5h10.5a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1-1.5 1.5H9L3.5 12z" /><path d="M12 9.5l5 5M17 9.5l-5 5" /></>,
  /** タグ */ tag: <><path d="M3.5 12.2V4.5a1 1 0 011-1h7.7l8.3 8.3a1 1 0 010 1.4l-7.3 7.3a1 1 0 01-1.4 0z" /><circle cx="8" cy="8" r="1.4" /></>,
  /** 書き出す */ dl: <><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5" /><path d="M4.5 16.5V20h15v-3.5" /></>,
  /** 共有 */ people: <><circle cx="9" cy="8.5" r="3.2" /><path d="M3.5 19.5c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5" /><circle cx="16.5" cy="9.5" r="2.6" /><path d="M15.6 14.6c2.4-.3 4.4 1.2 4.9 4.4" /></>,
  /** Claude の提案 */ spark: <><path d="M12 3.5l1.9 5.6 5.6 1.9-5.6 1.9L12 18.5l-1.9-5.6L4.5 11l5.6-1.9z" /></>,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof ICONS;

/** 線の絵。飾りなので読み上げない（押せるボタンには、ボタンに aria-label を付ける） */
export function Icon({ name, className = 'i' }: { name: IconName; className?: string }) {
  return <svg className={className} viewBox="0 0 24 24" aria-hidden="true">{ICONS[name]}</svg>;
}
