// Chart.js のグラフを、React の部品の中の canvas に描く（D50）。
// データ（deps）が変わったとき・夜のノートに切り替わったとき（色が変わる）・手書きの書体が届いたときに描き直す。幅が変わったときは Chart.js が合わせる
import { useEffect, useRef, type RefObject } from 'react';
import { onThemeChange } from '../theme.ts';

/** 片付けられるグラフ（Chart.js の Chart） */
export interface Drawn { destroy(): void }

/** canvas に draw で描く。戻り値の ref を canvas に付ける。作り直す前に、前のグラフを片付ける */
export function useChart(draw: (canvas: HTMLCanvasElement) => Drawn | null, deps: unknown[]): RefObject<HTMLCanvasElement | null> {
  const ref = useRef<HTMLCanvasElement>(null);
  const chart = useRef<Drawn | null>(null);
  const latest = useRef(draw);
  latest.current = draw;
  useEffect(() => {
    const redraw = (): void => { chart.current?.destroy(); chart.current = ref.current ? latest.current(ref.current) : null; };
    redraw();
    const off = onThemeChange(redraw);
    let alive = true;
    void document.fonts?.ready.then(() => { if (alive) redraw(); });
    return () => { alive = false; off(); chart.current?.destroy(); chart.current = null; };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return ref;
}
