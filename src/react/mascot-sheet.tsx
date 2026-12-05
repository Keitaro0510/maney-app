// 棒人間を押すと開く、動きを選ぶシート（D42 の追記・D27）。ボタンを押すと、ホームの棒人間がその動きをする。
// シートは開いたまま（続けて別の動きも選べる）。閉じるのは、×・シートの外・Esc。
// 下からせり上がる動きは Motion（D27）。小さく読むため LazyMotion と m を使い、DOM の動き（domAnimation）だけ読む。
// 動きを減らす設定では、MotionConfig の reducedMotion="user" で、位置の動きを止める（薄く出し入れするだけ）。
// このファイルは、棒人間を初めて押したときに読む（src/screens/home.ts の import()）。起動時の読み込みを増やさないため
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, LazyMotion, MotionConfig, domAnimation, m } from 'motion/react';
import { ACTIONS, CROWN_STREAK, type ActionName } from '../mascot-play.ts';
import { CLIPS, STAND, figureOf, flipTransform, keyPose, linesPath, f } from '../mascot-rig.ts';
import { isMascotNight, playAction } from '../mascot-motion.ts';
import { recordStreak } from '../streak.ts';
import { getToday } from '../dates.ts';
import { useAppState } from './use-app-state.ts';
import { rowsOf } from '../sync.ts';
import { mountReactLayer, unmountReactLayer } from './mount.tsx';

const LAYER = 'mascot-sheet';

/** ボタンの絵: その動きの「決めの姿勢」の棒人間（ホームの棒人間と同じ骨組みで描く） */
function PoseIcon({ name }: { name: ActionName }) {
  const g = useMemo(() => figureOf({ ...keyPose(CLIPS[name], STAND), x: 0 }), [name]); // ボタンの真ん中に描く
  return (
    <svg className="mascot-act-fig" viewBox="0 -2 64 70" aria-hidden="true" focusable="false">
      <g transform={flipTransform(g)}>
        <path className="mf-line" d={linesPath(g)} />
        <circle className="mf-line" cx={f(g.head.x)} cy={f(g.head.y)} r="6.5" />
      </g>
    </svg>
  );
}

/** 記録の連続と王冠のこと（データが変わったら描き直す）。夜は、眠っていることを伝える */
function SheetNote({ night }: { night: boolean }) {
  useAppState(); // データが変わったら描き直す
  if (night) return <p className="mascot-sheet-note">おやすみ中。押すと起きて、のびをするよ</p>;
  const streak = recordStreak(rowsOf('ledger_entries').map(l => l.date), getToday()).current;
  const text = streak >= CROWN_STREAK
    ? `記録 ${streak}日連続。王冠をかぶっているよ`
    : streak > 0
      ? `記録 ${streak}日連続。あと${CROWN_STREAK - streak}日で王冠`
      : `記録が${CROWN_STREAK}日続くと、王冠をかぶるよ`;
  return <p className="mascot-sheet-note">{text}</p>;
}

function MascotSheet({ onClosed }: { onClosed: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(true);
  const night = useMemo(isMascotNight, []);
  useLayoutEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal(); // 後ろを触れなくし、フォーカスをシートの中へ
  }, []);
  const close = () => setOpen(false);
  return (
    <dialog
      ref={ref}
      className="mascot-sheet"
      aria-labelledby="mascot-sheet-title"
      onCancel={e => { e.preventDefault(); close(); }} // Esc でも、下がる動きを見せてから閉じる
    >
      <AnimatePresence onExitComplete={() => { ref.current?.close(); onClosed(); }}>
        {open && (
          <m.div
            key="bg"
            className="mascot-sheet-bg"
            onClick={close}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
          />
        )}
        {open && (
          <m.div
            key="panel"
            className="mascot-sheet-panel"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 520, damping: 42 }}
          >
            <div className="modal-handle" />
            <div className="mascot-sheet-head">
              <h2 id="mascot-sheet-title">なにをしてもらう？</h2>
              <button type="button" className="icon-btn" aria-label="閉じる" onClick={close}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" /></svg>
              </button>
            </div>
            <SheetNote night={night} />
            <div className="mascot-acts">
              {ACTIONS.map(a => (
                <button key={a.name} type="button" className="mascot-act" data-action={a.name} onClick={() => playAction(a.name)}>
                  <PoseIcon name={a.name} />
                  <span>{a.label}</span>
                </button>
              ))}
            </div>
          </m.div>
        )}
      </AnimatePresence>
    </dialog>
  );
}

/** シートを開く。閉じたら、押したボタン（opener）にフォーカスを戻す。開いているあいだにもう一度呼んでも、何もしない */
export function openMascotSheet(opener: HTMLElement | null): void {
  if (document.querySelector(`[data-react-layer="${LAYER}"]`)) return;
  const onClosed = () => {
    // 描画の途中で片付けないように、いまの処理が終わってから外す
    queueMicrotask(() => {
      unmountReactLayer(LAYER);
      if (opener && document.contains(opener)) opener.focus();
    });
  };
  mountReactLayer(LAYER, (
    <LazyMotion features={domAnimation} strict>
      <MotionConfig reducedMotion="user"><MascotSheet onClosed={onClosed} /></MotionConfig>
    </LazyMotion>
  ));
}
