// 画面の部品のうち、React の外（同期・ログイン・棒人間の動きなど）からも使うもの（D12 の手順6・D50）。
// - 押せる所は 44px 以上。ボタンは <button>、アイコンだけのボタンには読み上げ用の名前（aria-label）を付ける
// - 自由に入れた文字（タスクの名前など）は、React の {} で文字として出す（HTML として読まない）。どうしても HTML の文字列にするときは escapeHtml を通す
// 画面の部品（シート・入力画面・チェックの行など）は src/react/parts.tsx。見た目（CSS）は css/parts.css（D45。使い方は docs/DESIGN.md）。
import { getToday } from './dates.ts';
import { createStore } from './store.ts';

/** HTML に入れる文字を、そのまま表示されるようにする（< や " で画面やボタンが壊れないように） */
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ここから下は画面（document）を使う。Node のテストでは読み込むだけで、呼ばない

// id で要素を取る。ないとき・種類が違うときは、どの id かを書いて止める。
// React の部品は ref で要素を持つので、これを使うのは React の外で要素を動かす所（棒人間の動き。src/mascot-motion.ts）だけ
function byId<T extends Element>(id: string, type: { new (): T }, what: string): T {
  const node = document.getElementById(id);
  if (!(node instanceof type)) throw new Error(`${what}が見つかりません: #${id}`);
  return node;
}
/** 必ずある要素（div・section など）。ないときは、どの id かを書いて止める */
export function elementById(id: string): HTMLElement { return byId(id, HTMLElement, '要素'); }
/** 必ずある SVG の要素（棒人間の骨組みなど。SVG の要素は HTMLElement ではない）。ないときは、どの id かを書いて止める */
export function svgById(id: string): SVGElement { return byId(id, SVGElement, 'SVG の要素'); }

/** JSON のファイルにして保存させる。ファイル名は `<name>-<今日の日付>.json`（端末の時刻での日付。toISOString の日付は、朝9時までは前の日になる） */
export function downloadJson(name: string, text: string): void {
  const blob = new Blob([text], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${name}-${getToday()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- 短い知らせ（画面の下） ----------
// 出すのは toast()。画面の部品（src/react/parts.tsx の ToastView）が、この入れ物を読んで描く
export interface ToastState {
  /** 出した回数（古い知らせの「消す」が、新しい知らせを消さないように） */
  seq: number;
  show: boolean;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}
export const toastStore = createStore<ToastState>({ seq: 0, show: false, message: '' });

/**
 * 短い知らせを出す。action を渡すと、ボタン（「元に戻す」など）を付ける。ms で消える。
 * 新しい知らせを出すと、前の知らせは消える。戻り値は消す関数
 */
let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(message: string, { actionLabel, onAction, ms = 5000 }: { actionLabel?: string; onAction?: () => void; ms?: number } = {}): () => void {
  clearTimeout(toastTimer);
  const seq = toastStore.get().seq + 1;
  const close = (): void => {
    if (toastStore.get().seq !== seq) return; // もう次の知らせが出ている
    clearTimeout(toastTimer);
    toastStore.set({ seq, show: false, message: '' });
  };
  toastStore.set({ seq, show: true, message, actionLabel, onAction: onAction && (() => { close(); onAction(); }) });
  toastTimer = setTimeout(close, ms);
  return close;
}
