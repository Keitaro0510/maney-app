// state.ts の変更を React に伝える橋渡し（D27）。React の部品は、これを通して state を読む。
// state の項目が変わる（保存・送信・読み込み・ログイン）と、これを呼んだ部品が描き直される。
import { useSyncExternalStore } from 'react';
import { getVersion, state, subscribe, type AppState } from '../state.ts';

/**
 * state を読み、変わったら描き直す。state そのもの（いつも同じ入れ物）を返すので、
 * state を読む部品はそれぞれこれを呼ぶ（親から state を props で渡すだけでは、React.memo の子が描き直されない）。
 * 同じ描画の中では、版の番号がそろった state が読める（useSyncExternalStore が食い違いを防ぐ）
 */
export function useAppState(): AppState {
  useSyncExternalStore(subscribe, getVersion, getVersion);
  return state;
}
