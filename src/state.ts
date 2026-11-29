// データと同期の状態の入れ物。画面・ナビ・起動は import して使う。
import type { User } from '@supabase/supabase-js';
import type { St } from './compat.ts';
import type { Op, Server } from './data.ts';
import { getToday } from './dates.ts';
import { DEF_EXP, DEF_INC } from './default-categories.ts';

/** 送るのを止めている理由。選んでもらうまで送らない */
export type SendBlocked = 'conflict' | 'stale_epoch' | 'error';

export interface AppState {
  /** 画面のデータ（互換の st。今の行から作り直す） */
  st: St;
  /** サーバーの写し */
  server: Server | null;
  /** 送信待ちの操作 */
  outbox: Op[];
  currentUser: User | null;
  /** サーバーから読み込めた */
  remoteReady: boolean;
  /** サーバーから読み込んでいる途中 */
  loadingRemote: boolean;
  /** 送信待ちを送っている途中 */
  sending: boolean;
  sendBlocked: SendBlocked | null;
}

export function defaultSt(): St {
  return { acctBase: 0, baseDate: getToday(), shiftCloseDay: 31, shiftPayDay: 10, budget: 0,
    jobs: [], shifts: [], ledger: [], cards: [], wds: [], actualInputs: [], fuyouLimit: '1300000',
    otherIncome: 0, plans: [], catExp: [...DEF_EXP], catInc: [...DEF_INC] };
}

export function fixDefaults(): void {
  if (!state.st.wds) state.st.wds = [];
  if (!state.st.actualInputs) state.st.actualInputs = [];
  if (!state.st.plans) state.st.plans = [];
  if (!state.st.catExp?.length) state.st.catExp = [...DEF_EXP];
  if (!state.st.catInc?.length) state.st.catInc = [...DEF_INC];
  state.st.plans.forEach(plan => {
    if (typeof plan.timeStart !== 'string') plan.timeStart = '';
    if (typeof plan.timeEnd !== 'string') plan.timeEnd = '';
  });
}

// ---------- 変更の知らせ（D27。React の画面が、データが変わったら自分で描き直すため） ----------
// state の項目（st・server・outbox など）に代入すると、版の番号が上がり、subscribe した関数に知らせが届く。
// 保存（rebuildSt）・送信（flushOutbox）・読み込み（loadRemote）・ログイン（auth.ts）は、どれも項目に代入するので、
// sync.ts などに知らせる処理を書き足さなくてよい。
// - 同じ処理の中の代入（st と outbox を続けて変えるなど）は、まとめて1回だけ知らせる（マイクロタスクで）
// - st の中身を直接変えただけ（state.st.ledger.push など）では知らせない。save() が st を作り直したときに知らせる。
//   作り直さずに中身だけ変えて画面に伝えたいときは、notifyChange() を呼ぶ

let version = 0;
let pending = false;
const listeners = new Set<() => void>();

/** 版の番号。state が変わるたびに 1 つ上がる（React の useSyncExternalStore の getSnapshot に使う） */
export function getVersion(): number { return version; }

/** state が変わったら listener を呼ぶ。戻り値を呼ぶと解除する */
export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** state が変わったと知らせる。版の番号はすぐ上がり、知らせはこの処理が終わってから1回だけ届く */
export function notifyChange(): void {
  version++;
  if (pending) return;
  pending = true;
  queueMicrotask(() => {
    pending = false;
    for (const listener of [...listeners]) listener();
  });
}

/** 項目に代入したら notifyChange() を呼ぶ入れ物にする（同じ値の代入では知らせない） */
function observed<T extends object>(initial: T): T {
  const values = { ...initial };
  const target = {} as T;
  for (const key of Object.keys(initial) as (keyof T)[]) {
    Object.defineProperty(target, key, {
      enumerable: true,
      get: () => values[key],
      set: (value: T[keyof T]) => {
        if (Object.is(values[key], value)) return;
        values[key] = value;
        notifyChange();
      },
    });
  }
  return Object.seal(target);
}

export const state: AppState = observed<AppState>({
  st: defaultSt(),
  server: null,
  outbox: [],
  currentUser: null,
  remoteReady: false,
  loadingRemote: false,
  sending: false,
  sendBlocked: null,
});
