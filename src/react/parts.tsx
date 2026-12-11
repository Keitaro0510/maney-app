// 画面の部品（D12 の手順6・D50）。どの画面からも使う React の部品。
// 見た目（CSS）は css/parts.css の共通の部品（D45。使い方は docs/DESIGN.md）。
// - シート（<dialog class="sheet">）: 後ろを触れない。Esc か閉じるボタンで閉じる（外側を押しても閉じない）。閉じたら、開いたボタンにフォーカスを戻す
// - 入力画面（.mbg > .modal）: 前からの作り。下からせり上がる
import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject, type SyntheticEvent } from 'react';
import { useStore } from './store.ts';
import { toastStore } from '../ui.ts';

/** 閉じる（×）の絵 */
export function CloseIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>;
}

/** 右向きの山かっこ（押すと開く・次へ） */
export function ChevronRight() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>;
}

/** 開いているかと、開いたボタン。シートの入れ物（store）に持たせる */
export interface SheetOpen {
  open: boolean;
  /** 閉じたらフォーカスを戻す所。iPhone の Safari はボタンを押してもフォーカスを移さないので、押したボタンを渡す */
  opener?: HTMLElement | null;
}

/**
 * <dialog> の画面（シートと中央のお知らせの両方で使う）。open が true の間 showModal で開く。
 * Esc・閉じるボタン・ほかの所から閉じられたら（close の合図）、onClose で入れ物の状態を合わせる
 */
export function Sheet({ open, opener, onClose, onCancel, children, dialogRef, ...attrs }: {
  open: boolean;
  opener?: HTMLElement | null;
  onClose: () => void;
  onCancel?: (event: SyntheticEvent<HTMLDialogElement>) => void;
  children: ReactNode;
  dialogRef?: RefObject<HTMLDialogElement | null>;
  className: string;
  id: string;
  'aria-labelledby': string;
  'aria-describedby'?: string;
}) {
  const own = useRef<HTMLDialogElement>(null);
  const ref = dialogRef ?? own;
  const back = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      back.current = opener ?? (document.activeElement as HTMLElement | null);
      d.showModal();
    } else if (!open && d.open) d.close();
  }, [open, opener, ref]);
  const closed = (): void => {
    const to = back.current;
    back.current = null;
    if (to && typeof to.focus === 'function' && document.contains(to)) to.focus();
    onClose();
  };
  return <dialog ref={ref} {...attrs} onClose={closed} onCancel={onCancel}>{children}</dialog>;
}

/**
 * 入力画面（.mbg > .modal）。open の間 .open を付ける。
 * .open は、開くたび（seq が変わるたび）に付け直す（画面比較の道具が、外から .open を外して閉じるため）
 */
export function Modal({ id, open, seq, children }: { id: string; open: boolean; seq: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { ref.current?.classList.toggle('open', open); }, [open, seq]);
  return <div className="mbg" id={id} ref={ref}><div className="modal"><div className="modal-handle"></div>{children}</div></div>;
}

/** 入力画面の入れ物の形（開くたびに seq を1つ上げ、中身を作り直す） */
export interface ModalOpen<P> { open: boolean; seq: number; params: P }

/**
 * 入力し終わったとき（change の合図。Enter・ほかの所を押したときなど）に fn を呼ぶ。
 * React の onChange は1文字ごとに呼ばれるので、保存する欄（設定・給料の実績など）はこれを使う
 */
export function useCommit<T extends HTMLInputElement | HTMLSelectElement>(fn: (el: T) => void): RefObject<T | null> {
  const ref = useRef<T>(null);
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const handler = (): void => latest.current(el);
    el.addEventListener('change', handler);
    return () => el.removeEventListener('change', handler);
  }, []);
  return ref;
}

/**
 * チェックのある行（タスクの一覧の1行）。完了すると横線で薄くなる（D3）。
 * label: チェックの読み上げ用の名前、onChange(checked): チェックを変えたとき。end: 行の右に置く部品（ボタンなど）。children: 名前と補足の下に足すもの
 */
export function CheckRow({ title, sub, done = false, label, onChange, onBodyClick, end, className = '', children }: {
  title: string; sub?: string; done?: boolean; label?: string; onChange: (checked: boolean) => void;
  onBodyClick?: () => void; end?: ReactNode; className?: string; children?: ReactNode;
}) {
  return (
    <div className={'check-row' + (done ? ' done' : '') + (className ? ' ' + className : '')}>
      <label className="check">
        <input type="checkbox" aria-label={label || `「${title}」を完了にする`} checked={done} onChange={e => onChange(e.currentTarget.checked)} />
        <span className="check-box" aria-hidden="true"></span>
      </label>
      <div className="check-body" onClick={onBodyClick}>
        <div className="check-title">{title}</div>
        {sub ? <div className="check-sub">{sub}</div> : null}
        {children}
      </div>
      {end}
    </div>
  );
}

/** 短い知らせ（画面の下）。出すのは src/ui.ts の toast() */
export function ToastView() {
  const t = useStore(toastStore);
  return (
    <div id="ui-toast" className={'toast' + (t.show ? ' show' : '')} role="status" aria-live="polite">
      {t.show && <span className="toast-msg">{t.message}</span>}
      {t.show && t.actionLabel && <button type="button" className="ui-btn toast-action" onClick={t.onAction}>{t.actionLabel}</button>}
    </div>
  );
}
