// src/store.ts の入れ物を、React の部品から読む（D50）
import { useSyncExternalStore } from 'react';
import type { Store } from '../store.ts';

/** store の値を読み、変わったら描き直す */
export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
