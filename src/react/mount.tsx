// React の画面を、既存の HTML の中の1か所に差し込む入口（D27）。
// 新しい画面（分析など）は、画面の枠になる要素を用意して、ここから描画する。既存の画面は触らない。
import type { ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const roots = new WeakMap<Element, Root>();

/** el の中に node を描画する。同じ el にもう一度呼ぶと、作り直さず中身だけ更新する */
export function mountReact(el: Element, node: ReactNode): void {
  let root = roots.get(el);
  if (!root) { root = createRoot(el); roots.set(el, root); }
  root.render(node);
}

/** el の React の画面を片付ける（画面を閉じるとき） */
export function unmountReact(el: Element): void {
  roots.get(el)?.unmount();
  roots.delete(el);
}

// ---------- タブに属さない部品（シート・ダイアログなど） ----------
// index.html に枠を足さずに、body の直下に名前ごとの枠を1つ作って描く。
// 例（シート）: 開くときに mountReactLayer('mascot-sheet', <Sheet onClose={() => unmountReactLayer('mascot-sheet')} />)。
// 中で state を読む部品は useAppState（src/react/use-app-state.ts）を使えば、データが変わったときに自分で描き直される

function layerElement(name: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-react-layer="${CSS.escape(name)}"]`);
}

/** body の直下の、name の枠に node を描く。枠がなければ作る。開いたままもう一度呼ぶと、中身だけ更新する */
export function mountReactLayer(name: string, node: ReactNode): HTMLElement {
  let el = layerElement(name);
  if (!el) {
    el = document.createElement('div');
    el.dataset.reactLayer = name;
    document.body.appendChild(el);
  }
  mountReact(el, node);
  return el;
}

/** name の枠の部品を片付け、枠も取り除く（閉じるとき）。開いていなければ何もしない */
export function unmountReactLayer(name: string): void {
  const el = layerElement(name);
  if (!el) return;
  unmountReact(el);
  el.remove();
}
