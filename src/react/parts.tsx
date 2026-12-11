// 画面の部品（D12 の手順6・D50・D51）。どの画面からも使う React の部品。
// 見た目は src/styles/app.css（D51「景色」。決まりはスキル maney-design）。部品の形は見本 docs/design/ios-mock.html と同じクラス名にしている。
// - ページ: Page（地面の色の地・大きな題・スクロールすると上に小さく出る題）、LargeTitle
// - まとまり: Panel（ガラスの四角）、Group と Row（一覧）、RowLine（四角の中の1行）
// - ボタン: ActionButton（白い主ボタン・ガラスのボタン）、GlassButton（丸いガラス）、GlassPill
// - 選ぶ: Seg（白い板がすべる切り替え）、SmallSeg（シートの中の小さな切り替え）、Chip、Switch（Base UI）
// - 入力: BottomSheet（Base UI の Drawer。下に浮かぶガラスのシート）、Keypad（数字キー）、DatePicker（日付をいくつでも選ぶ）
// - 数字: Money（NumberFlow で数えながら変わる金額）、Yen
// 古い部品（Sheet・Modal・CheckRow など。D45 の見た目）は、このファイルの下の方。画面をすべて作り直したら消す
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject, type SyntheticEvent } from 'react';
import { Drawer } from '@base-ui/react/drawer';
import { Switch as BaseSwitch } from '@base-ui/react/switch';
import NumberFlow from '@number-flow/react';
import { Toaster, toast as sonner } from 'sonner';
import { useStore } from './store.ts';
import { toastStore } from '../ui.ts';
import { Icon, type IconName } from './icons.tsx';
import { DAYS, getToday } from '../dates.ts';
import { getHoliday } from '../holidays.ts';

export { Icon, type IconName } from './icons.tsx';

/** CSS の変数（--c など）を style に入れる */
export const cssVars = (v: Record<string, string | number>): CSSProperties => v as CSSProperties;
/** 1,234 の形（円記号なし） */
export const fmt = (n: number): string => Math.round(n).toLocaleString('ja-JP');

// ---------- 棒人間（いつもの立ち姿。押すと跳ねる所・シートの中の顔） ----------
/** 立っている棒人間（見本の FIG と同じ） */
export function Fig({ className = 'fig' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 70" aria-hidden="true">
      <ellipse className="sh" cx="32" cy="66.8" rx="11" ry="2.2" />
      <g className="body">
        <path className="l" d="M32.84 43.25L32.32 28.26L32.16 26.26M32.32 28.26L26.97 35.49L20.23 41.46M32.32 28.26L38.16 35.1L45.29 40.58M32.84 43.25L31.49 54.67L29.54 66M32.84 43.25L34.79 54.58L36.14 66" />
        <circle className="l" cx="31.67" cy="19.78" r="6.5" />
      </g>
    </svg>
  );
}

// ---------- ページ ----------
/**
 * タブの1画面（地面の色の地）。中身は縦にスクロールし、大きな題（LargeTitle）が隠れると、上のバーに小さな題が出る。
 * 右上の設定のボタンはアプリの枠（src/app.tsx）が1つだけ置くので、ここには置かない
 */
export function Page({ title, children, left, scrollRef, className = '', onScroll }: {
  title: ReactNode; children: ReactNode; left?: ReactNode; scrollRef?: RefObject<HTMLDivElement | null>; className?: string; onScroll?: (top: number) => void;
}) {
  const own = useRef<HTMLDivElement>(null);
  const ref = scrollRef ?? own;
  const [on, setOn] = useState(false);
  return <>
    <header className={'nav' + (on ? ' on' : '')}>
      <div className="nav-l">{left}</div>
      <p className="nav-title" aria-hidden={!on}>{title}</p>
      <div className="nav-r" />
    </header>
    <div className={'scroll ' + className} ref={ref} onScroll={e => { const t = e.currentTarget.scrollTop; setOn(t > 44); onScroll?.(t); }}>
      {children}
    </div>
  </>;
}

/**
 * 押した先のページ（設定の中の「クレジットカード」・シフトの「給料の実績」など）。今のページの上に、右から重ねて開く。
 * 左上の戻るボタン（onBack）で閉じる。今のページ（Page）と同じ <section class="sec"> の中に、Page と並べて置く。
 * 閉じている間は、触れない・読み上げない（inert）。中身は開いている間だけ描く
 */
export function SubPage({ open, onBack, title, children, id, right }: { open: boolean; onBack: () => void; title: string; children: ReactNode; id?: string; right?: ReactNode }) {
  return (
    <div className={'subpage' + (open ? ' open' : '')} id={id} inert={!open}>
      <header className="nav on">
        <div className="nav-l"><GlassButton icon="back" label="戻る" onClick={onBack} id={id ? id + '-back' : undefined} /></div>
        <p className="nav-title" aria-hidden="true">{title}</p>
        <div className="nav-r">{right}</div>
      </header>
      <div className="scroll">
        <h1 className="lt">{title}</h1>
        {open && children}
      </div>
    </div>
  );
}

/** 大きな題（34px）。右にボタンを並べられる。sub は題の横の小さな字（年など） */
export function LargeTitle({ children, sub, right, id }: { children: ReactNode; sub?: ReactNode; right?: ReactNode; id?: string }) {
  return (
    <div className="lt-row">
      <h1 className="lt" id={id}>{children}{sub != null && <small>{sub}</small>}</h1>
      {right && <div className="lt-btns">{right}</div>}
    </div>
  );
}

// ---------- まとまり ----------
/** ガラスの四角。見出し（絵と字）と、右の部品を付けられる */
export function Panel({ icon, title, right, children, className = '', id, as = 'section', onClick, label }: {
  icon?: IconName; title?: ReactNode; right?: ReactNode; children?: ReactNode; className?: string; id?: string;
  as?: 'section' | 'button' | 'div'; onClick?: () => void; label?: string;
}) {
  const head = title != null && (right
    ? <div className="s-phr"><h2 className="s-ph">{icon && <Icon name={icon} />}{title}</h2>{right}</div>
    : <h2 className="s-ph">{icon && <Icon name={icon} />}{title}</h2>);
  if (as === 'button') return <button type="button" className={'s-panel ' + className} id={id} onClick={onClick} aria-label={label}>{head}{children}</button>;
  if (as === 'div') return <div className={'s-panel ' + className} id={id}>{head}{children}</div>;
  return <section className={'s-panel ' + className} id={id}>{head}{children}</section>;
}

/** 四角の中の見出しと件数（「11月のシフト　2件」） */
export function PanelHeading({ title, count }: { title: ReactNode; count?: ReactNode }) {
  return <div className="p-h"><h2>{title}</h2>{count != null && <span>{count}</span>}</div>;
}

/** 一覧のまとまり（設定・押した先・シートの中）。head は上の小さな見出し、foot は下の説明 */
export function Group({ head, foot, inset, children, className = '', id }: { head?: ReactNode; foot?: ReactNode; inset?: number; children: ReactNode; className?: string; id?: string }) {
  return <>
    {head != null && <h2 className="sec-h">{head}</h2>}
    <div className={'group ' + className} id={id} style={inset != null ? cssVars({ '--inset': inset + 'px' }) : undefined}>{children}</div>
    {foot != null && <p className="foot">{foot}</p>}
  </>;
}

/** 色の四角の中の絵（設定の行の左） */
export function Ico({ name, color }: { name: IconName; color: string }) {
  return <span className="ico" style={cssVars({ '--c': color })}><Icon name={name} /></span>;
}

/** 押すと先へ進む一覧の1行（右に値と山かっこ） */
export function RowLink({ icon, color, label, value, onClick, id, sub }: { icon?: IconName; color?: string; label: ReactNode; value?: ReactNode; onClick: () => void; id?: string; sub?: ReactNode }) {
  return (
    <button type="button" className={'row' + (sub ? ' two' : '')} id={id} onClick={onClick}>
      {icon && <Ico name={icon} color={color || '#8E8E93'} />}
      <span className="grow">{label}{sub && <small>{sub}</small>}</span>
      {value != null && <span className="val">{value}</span>}
      <Icon name="chev" className="i chev" />
    </button>
  );
}

/** 入力や切り替えを右に置く一覧の1行 */
export function RowField({ icon, color, label, children, htmlFor, sub }: { icon?: IconName; color?: string; label: ReactNode; children?: ReactNode; htmlFor?: string; sub?: ReactNode }) {
  const inner = <>{icon && <Ico name={icon} color={color || '#8E8E93'} />}<span className="grow">{label}{sub && <small>{sub}</small>}</span>{children}</>;
  return htmlFor ? <label className={'row' + (sub ? ' two' : '')} htmlFor={htmlFor}>{inner}</label> : <div className={'row' + (sub ? ' two' : '')}>{inner}</div>;
}

/** ガラスの四角の中の1行（左右いっぱいに線が入る）。onClick があれば押せる */
export function RowLine({ children, onClick, className = '', label, id }: { children: ReactNode; onClick?: () => void; className?: string; label?: string; id?: string }) {
  return onClick
    ? <button type="button" className={'rowline ' + className} onClick={onClick} aria-label={label} id={id}>{children}</button>
    : <div className={'rowline ' + className} id={id}>{children}</div>;
}

/** 色の丸の中の絵（カテゴリ・お金の動き） */
export function ColorCircle({ name, color }: { name: IconName; color: string }) {
  return <span className="cc" style={cssVars({ '--c': color })}><Icon name={name} /></span>;
}

// ---------- ボタン ----------
/** 画面の主な操作のボタン。primary は白い塗り（1画面に1つ）、ほかはガラス */
export function ActionButton({ primary = false, icon, children, onClick, id, className = '', disabled, label }: {
  primary?: boolean; icon?: IconName; children: ReactNode; onClick: () => void; id?: string; className?: string; disabled?: boolean; label?: string;
}) {
  return (
    <button type="button" className={'s-btn ' + (primary ? 's-rec' : 's-pill') + (className ? ' ' + className : '')} id={id} onClick={onClick} disabled={disabled} aria-label={label}>
      {icon && <Icon name={icon} />}<span>{children}</span>
    </button>
  );
}

/** 丸いガラスのボタン（絵だけ。label は読み上げの名前） */
export function GlassButton({ icon, label, onClick, small = false, tint = false, id, disabled, type = 'button' }: {
  icon: IconName; label: string; onClick?: () => void; small?: boolean; tint?: boolean; id?: string; disabled?: boolean; type?: 'button' | 'submit';
}) {
  return (
    <button type={type} className={'gcirc' + (small ? ' sm' : '') + (tint ? ' tintc' : '')} id={id} aria-label={label} onClick={onClick} disabled={disabled}>
      <Icon name={icon} />
    </button>
  );
}

/** 字のあるガラスのボタン（「今日」など） */
export function GlassPill({ children, onClick, id, label }: { children: ReactNode; onClick: () => void; id?: string; label?: string }) {
  return <button type="button" className="gpill" id={id} onClick={onClick} aria-label={label}>{children}</button>;
}

// ---------- 選ぶ ----------
/** 2つ以上の切り替え（選んだ側に白い板がすべる）。画面の上の大きな切り替え */
export function Seg<T extends string>({ options, value, onChange, label, id }: { options: readonly { value: T; label: ReactNode }[]; value: T; onChange: (v: T) => void; label: string; id?: string }) {
  const i = Math.max(0, options.findIndex(o => o.value === value));
  return (
    <div className="gseg" role="radiogroup" aria-label={label} id={id} style={cssVars({ '--n': options.length, '--i': i })}>
      <span className="gseg-hl" aria-hidden="true" />
      {options.map(o => <button key={o.value} type="button" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  );
}

/** シートの中の小さな切り替え（支払い方法・休憩など） */
export function SmallSeg<T extends string>({ options, value, onChange, label, id }: { options: readonly { value: T; label: ReactNode }[]; value: T; onChange: (v: T) => void; label: string; id?: string }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label} id={id} style={cssVars({ '--n': options.length })}>
      {options.map(o => <button key={o.value} type="button" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  );
}

/** 丸い札のボタン（期限・タグ・絞り込み）。checked で白く塗る。role は、1つだけ選ぶなら radio、いくつでも選ぶなら checkbox */
export function Chip({ checked = false, onClick, children, role = 'radio', className = '', id, label, data }: {
  checked?: boolean; onClick: () => void; children: ReactNode; role?: 'radio' | 'checkbox' | 'button'; className?: string; id?: string; label?: string; data?: Record<string, string>;
}) {
  const extra = data ? Object.fromEntries(Object.entries(data).map(([k, v]) => [`data-${k}`, v])) : {};
  return <button type="button" className={'chip ' + className} role={role} aria-checked={role === 'button' ? undefined : checked} onClick={onClick} id={id} aria-label={label} {...extra}>{children}</button>;
}

/** iPhone のスイッチ（Base UI の Switch） */
export function Switch({ checked, onChange, label, id }: { checked: boolean; onChange: (v: boolean) => void; label: string; id?: string }) {
  return <BaseSwitch.Root className="sw" checked={checked} onCheckedChange={v => onChange(v)} aria-label={label} id={id}><BaseSwitch.Thumb className="sw-thumb" /></BaseSwitch.Root>;
}

// ---------- 数字 ----------
/** 「¥」（小さく上に寄せる） */
export function Yen({ value, sign = false }: { value: number; sign?: boolean }) {
  const v = Math.round(value);
  return <><span className="yen">{sign ? (v < 0 ? '−¥' : '+¥') : v < 0 ? '−¥' : '¥'}</span>{fmt(Math.abs(v))}</>;
}

/** 数えながら変わる金額（NumberFlow）。動きを減らす設定では、すぐ変わる */
export function Money({ value, className = '', id }: { value: number; className?: string; id?: string }) {
  const v = Math.round(value);
  return (
    <span className={'num ' + className} id={id} aria-label={`${v < 0 ? 'マイナス' : ''}${fmt(Math.abs(v))}円`}>
      <span className="yen" aria-hidden="true">{v < 0 ? '−¥' : '¥'}</span>
      <NumberFlow value={Math.abs(v)} locales="ja-JP" aria-hidden="true" />
    </span>
  );
}

// ---------- シート ----------
/**
 * 下に浮かぶガラスのシート（Base UI の Drawer）。つまみか上のバーを引き下げると閉じる（速く払っても閉じる）。
 * 後ろは触れない（フォーカスはシートの中）。Esc・×・外側を押すと閉じる。閉じたら、開いたボタンにフォーカスが戻る。
 * title は上のバーの真ん中。left を渡さなければ ×（閉じる）を置く。right は右上（✓ の保存など）
 */
export function BottomSheet({ open, onClose, title, right, left, children, id, className = '', labelId, dismissible = true }: {
  open: boolean; onClose: () => void; title: ReactNode; right?: ReactNode; left?: ReactNode; children: ReactNode; id?: string; className?: string; labelId?: string; dismissible?: boolean;
}) {
  const tid = labelId || (id ? id + '-title' : undefined);
  return (
    <Drawer.Root open={open} onOpenChange={o => { if (!o) onClose(); }} disablePointerDismissal={!dismissible}>
      <Drawer.Portal>
        <Drawer.Backdrop className="sheet-backdrop" />
        <Drawer.Viewport className="sheet-viewport">
          <Drawer.Popup className={className ? 'sheet ' + className : 'sheet'} id={id} aria-labelledby={tid}>
            <div className="grab" aria-hidden="true" />
            <header className="sh-bar">
              {left ?? <Drawer.Close className="gcirc" aria-label="閉じる"><Icon name="x" /></Drawer.Close>}
              <Drawer.Title id={tid}>{title}</Drawer.Title>
              {right ?? <span />}
            </header>
            <Drawer.Content className="sh-content">{children}</Drawer.Content>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

// ---------- 数字キー（キーボードを出さずに金額を入れる） ----------
const PAD = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', 'del'] as const;
/** 金額の文字（'' か数字だけ）を、キーで変えた次の文字にする。7けたまで */
export function padNext(cur: string, key: string, max = 7): string {
  if (key === 'del') return cur.slice(0, -1);
  const next = (cur + key).replace(/^0+/, '');
  return next.length <= max ? next : cur;
}
/** 大きな金額（¥ と数字）。0 のときは薄い */
export function AmountDisplay({ value, id }: { value: string; id?: string }) {
  const n = Number(value) || 0;
  return <p className={'k-amt num' + (n === 0 ? ' zero' : '')} aria-live="polite"><span className="yen">¥</span><span id={id}>{fmt(n)}</span></p>;
}
/** 数字キー（3列）。key は '0'〜'9'・'00'・'del' */
export function Keypad({ onKey }: { onKey: (key: string) => void }) {
  return (
    <div className="k-pad">
      {PAD.map(k => (
        <button key={k} type="button" className="k-key" data-key={k} aria-label={k === 'del' ? '1文字消す' : undefined} onClick={() => onKey(k)}>
          {k === 'del' ? <Icon name="del" /> : k}
        </button>
      ))}
    </div>
  );
}

// ---------- 日付をいくつでも選ぶカレンダー（シフトと予定のシート。D40） ----------
const pad2 = (n: number): string => String(n).padStart(2, '0');
/** 'YYYY-MM-DD' */
export const dateKey = (y: number, m: number, d: number): string => `${y}-${pad2(m)}-${pad2(d)}`;
/** 選んだ日の下の説明（「選んだ日 3日（11/14・11/21・11/28）」） */
export function pickedText(days: readonly string[]): string {
  const ks = [...days].sort();
  if (!ks.length) return '日を押して選びます。もう一度押すと外れます';
  const list = ks.slice(0, 6).map(k => `${Number(k.slice(5, 7))}/${Number(k.slice(8, 10))}`).join('・');
  return `選んだ日 ${ks.length}日（${list}${ks.length > 6 ? ` ほか${ks.length - 6}日` : ''}）`;
}
/**
 * 月のカレンダーで日を押して選ぶ（もう一度押すと外れる）。月は矢印か、横に払って変える。
 * mark(key) が true の日は、下に色の点（もう入っている日）。kind で点の色（shift＝青・plan＝桃）
 */
export function DatePicker({ days, onToggle, month, onMonth, mark, kind, min, max }: {
  days: ReadonlySet<string>; onToggle: (key: string) => void; month: { y: number; m: number }; onMonth: (m: { y: number; m: number }) => void;
  mark?: (key: string) => boolean; kind: 'shift' | 'plan'; min?: { y: number; m: number }; max?: { y: number; m: number };
}) {
  const { y, m } = month;
  const first = new Date(y, m - 1, 1).getDay(), n = new Date(y, m, 0).getDate();
  const today = getToday();
  const [dir, setDir] = useState(0);
  const v = y * 12 + m;
  const canPrev = !min || v > min.y * 12 + min.m, canNext = !max || v < max.y * 12 + max.m;
  const move = (d: number): void => {
    if ((d < 0 && !canPrev) || (d > 0 && !canNext)) return;
    let ny = y, nm = m + d;
    if (nm > 12) { nm = 1; ny++; } else if (nm < 1) { nm = 12; ny--; }
    setDir(d);
    onMonth({ y: ny, m: nm });
  };
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(0);
  const cells: ReactNode[] = [];
  for (let i = 0; i < first; i++) cells.push(<span key={'e' + i} />);
  for (let d = 1; d <= n; d++) {
    const w = (first + d - 1) % 7, k = dateKey(y, m, d), on = days.has(k), has = !!mark?.(k);
    const cls = 'dp-d' + (w === 0 || getHoliday(k) ? ' su' : w === 6 ? ' sa' : '') + (k === today ? ' today' : '');
    cells.push(
      <button key={k} type="button" className={cls} data-k={k} aria-pressed={on}
        aria-label={`${m}月${d}日${has ? (kind === 'shift' ? '（シフトあり）' : '（予定あり）') : ''}`}
        onClick={() => { if (Date.now() - swiped.current < 350) return; onToggle(k); }}>
        <span className="cn">{d}</span>{has && <i />}
      </button>,
    );
  }
  return (
    <div className="group dp" data-k={kind} role="group" aria-label="日付を選ぶ（いくつでも）">
      <div className="dp-h">
        <b>{m}月</b><span>{y}年</span><span className="grow" />
        <GlassButton icon="back" small label="前の月" onClick={() => move(-1)} disabled={!canPrev} />
        <GlassButton icon="chev" small label="次の月" onClick={() => move(1)} disabled={!canNext} />
      </div>
      <div className="dp-wd" aria-hidden="true">{DAYS.map((w, i) => <span key={w} className={i === 0 ? 'su' : i === 6 ? 'sa' : ''}>{w}</span>)}</div>
      <div key={v} className={'dp-g' + (dir > 0 ? ' go-n' : dir < 0 ? ' go-p' : '')}
        onPointerDown={e => { swipe.current = { x: e.clientX, y: e.clientY }; }}
        onPointerUp={e => {
          const s = swipe.current; swipe.current = null;
          if (!s) return;
          const dx = e.clientX - s.x, dy = e.clientY - s.y;
          if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) { swiped.current = Date.now(); move(dx < 0 ? 1 : -1); }
        }}>
        {cells}
      </div>
    </div>
  );
}

// ---------- 短い知らせ（Sonner） ----------
/** 短い知らせ（画面の下）。出すのは src/ui.ts の toast()。消す時刻も ui.ts が決めるので、Sonner には出し入れだけを頼む */
export function ToastView() {
  const t = useStore(toastStore);
  useEffect(() => {
    if (!t.show) { sonner.dismiss('app'); return; }
    sonner.custom(() => (
      <div className="toast" id="ui-toast" role="status">
        <span>{t.message}</span>
        {t.actionLabel && <button type="button" data-button="" onClick={() => { t.onAction?.(); sonner.dismiss('app'); }}>{t.actionLabel}</button>}
      </div>
    ), { id: 'app', duration: Infinity });
  }, [t]);
  return <Toaster position="bottom-center" offset={{ bottom: 'calc(var(--sab) + 84px)' }} mobileOffset={{ bottom: 'calc(var(--sab) + 84px)', left: '12px', right: '12px' }} />;
}

// ====================== ここから下は古い部品（D45 の見た目）。画面をすべて作り直したら消す ======================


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

