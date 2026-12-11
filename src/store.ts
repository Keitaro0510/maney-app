// 画面の状態の小さな入れ物（D50）。データ（src/state.ts）とは別に、どのタブ・どのシートを開いているか、入力の途中などを持つ。
// React の外（同期・ログイン・ほかの画面）からも set で変えられる。React の部品は src/react/store.ts の useStore で読むと、変わったときに描き直す。
// React を読まないので、Node のテストからも使える

export interface Store<T> {
  /** 今の値 */
  get(): T;
  /** 値を変える。関数を渡すと、今の値から作る。同じ値（Object.is）なら知らせない */
  set(next: T | ((prev: T) => T)): void;
  /** 変わったら listener を呼ぶ。戻り値を呼ぶと解除する */
  subscribe(listener: () => void): () => void;
}

export function createStore<T>(initial: T): Store<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      const v = typeof next === 'function' ? (next as (prev: T) => T)(value) : next;
      if (Object.is(v, value)) return;
      value = v;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
