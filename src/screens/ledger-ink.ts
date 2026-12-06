// 家計簿のグラフ（Chart.js）を、方眼のノートにペンで書いた見た目にする（D45。docs/DESIGN.md の「グラフ」）。
// - 色は css/base.css のトークンを読む（夜のノートでは色が変わるので、描き直す。useThemeVersion・onThemeChange）
// - 目盛りの字は手書き、目盛りの線は方眼の濃い線、軸は墨。棒は「インクの枠＋うすい塗り」か「ペンの斜線」
// - 吹き出し（ツールチップ）は付箋
// 家計簿の画面（ledger.ts・analysis.tsx）だけが使う。Chart.defaults は変えない（ほかの画面のグラフに響くため）
import { useEffect, useState } from 'react';
import { token, onThemeChange } from '../theme.ts';
import { currentRows } from '../sync.ts';
import { categoryNames } from '../categories.ts';

/** '#RRGGBB' に透明度を付ける（canvas は color-mix を読めない環境があるため、rgba にする） */
export function alpha(color: string, a: number): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color.trim());
  if (!m) return color;
  return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})`;
}

/** 今のインクの色（明るい表示か夜のノートかで変わる） */
export function inks() {
  return {
    paper: token('--paper') || '#FFFFFF',
    gridStrong: token('--grid-strong') || '#B4CCE0',
    ink: token('--ink') || '#2045A8',
    inkEdge: token('--ink-edge') || '#14307A',
    red: token('--red') || '#E0283B',
    sumi: token('--sumi') || '#2A2E36',
    sumiSoft: token('--sumi-soft') || '#6A707C',
    tape: token('--tape') || '#8FD3C9',
    fusen: token('--fusen') || '#FFE45C',
    onFusen: token('--on-fusen') || '#2A2E36',
    hand: token('--hand') || 'sans-serif',
  };
}

/** ペンで引いた斜線の塗り（棒・ドーナツの1切れ）。bg を渡すと、その色の上に線を引く */
export function hatch(line: string, bg?: string): CanvasPattern | string {
  const c = document.createElement('canvas');
  c.width = c.height = 8;
  const g = c.getContext('2d');
  if (!g) return line;
  if (bg) { g.fillStyle = bg; g.fillRect(0, 0, 8, 8); }
  g.strokeStyle = line;
  g.lineWidth = 1.6;
  g.lineCap = 'square';
  g.beginPath();
  g.moveTo(0, 8); g.lineTo(8, 0);
  g.moveTo(-2, 2); g.lineTo(2, -2);
  g.moveTo(6, 10); g.lineTo(10, 6);
  g.stroke();
  return g.createPattern(c, 'repeat') || line;
}

/** 金額の目盛り（1万以上は「万」で書く） */
export const yenTick = (v: number): string => {
  const a = Math.abs(v);
  return (v < 0 ? '-' : '') + (a >= 10000 ? `${a / 10000}万` : `¥${a.toLocaleString()}`);
};

/** 手書きの字（Chart.js の font） */
export const handFont = (size: number) => ({ family: inks().hand, weight: 600 as const, size });

/** 方眼のグラフの目盛り。y は金額、x は日付など */
export function inkScales({ stacked = false, xSize = 11, xAutoSkip = true, xMaxTicks }: { stacked?: boolean; xSize?: number; xAutoSkip?: boolean; xMaxTicks?: number } = {}) {
  const c = inks();
  return {
    x: {
      stacked,
      grid: { display: false },
      border: { color: c.sumi, width: 1.5 },
      ticks: { color: c.sumi, font: handFont(xSize), maxRotation: 0, autoSkip: xAutoSkip, ...(xMaxTicks ? { maxTicksLimit: xMaxTicks } : {}) },
    },
    y: {
      stacked,
      beginAtZero: true,
      grid: { color: c.gridStrong, lineWidth: 1, drawTicks: false },
      border: { display: false },
      ticks: { color: c.sumiSoft, font: handFont(11.5), padding: 6, callback: yenTick },
    },
  };
}

/** 凡例（手書きの字）。position は bottom か right */
export function inkLegend(position: 'bottom' | 'right' = 'bottom') {
  const c = inks();
  return { position, labels: { color: c.sumi, font: handFont(12.5), boxWidth: 12, boxHeight: 12, padding: 10 } };
}

/** 吹き出しは付箋 */
export function inkTooltip(callbacks: Record<string, unknown>) {
  const c = inks();
  return {
    backgroundColor: c.fusen, titleColor: c.onFusen, bodyColor: c.onFusen,
    titleFont: handFont(13), bodyFont: handFont(13),
    cornerRadius: 0, padding: 9, displayColors: false, borderColor: alpha('#000000', 0.12), borderWidth: 1,
    callbacks,
  };
}

/** 1つの系列の棒: うすく塗ったインクの枠。hi の番目だけ赤ペン（いちばん多い） */
export function inkBars(n: number, hi = -1) {
  const c = inks();
  const fill = alpha(c.ink, 0.22), hiFill = alpha(c.red, 0.25);
  return {
    backgroundColor: Array.from({ length: n }, (_, i) => (i === hi ? hiFill : fill)),
    borderColor: Array.from({ length: n }, (_, i) => (i === hi ? c.red : c.ink)),
    borderWidth: 1.5, borderSkipped: 'bottom' as const, borderRadius: 0,
  };
}

/** いちばん大きい値の番目（全部 0 なら -1） */
export const maxIndex = (values: number[]): number => {
  let best = -1;
  values.forEach((v, i) => { if (v > 0 && (best < 0 || v > values[best])) best = i; });
  return best;
};

/** カテゴリの塗り。同じカテゴリは、どのグラフでも同じ塗りにする（設定のカテゴリの並び順で決める）。
 *  文房具の色（青インク・マステ・付箋・墨）と、ペンの斜線を組み合わせる */
export function catFill(cat: string, other = false): CanvasPattern | string {
  const c = inks();
  if (other) return alpha(c.sumiSoft, 0.35);
  const fills = [
    () => c.ink,
    () => c.tape,
    () => c.fusen,
    () => hatch(c.ink, c.paper),
    () => c.sumiSoft,
    () => hatch(c.sumi, c.tape),
    () => hatch(c.sumi, c.paper),
    () => hatch(c.ink, c.fusen),
  ];
  const rows = currentRows(), all = [...categoryNames(rows, 'expense'), ...categoryNames(rows, 'income')];
  let i = all.indexOf(cat);
  if (i < 0) i = [...cat].reduce((a, ch) => a + ch.charCodeAt(0), 0); // 消したカテゴリなど
  return fills[i % fills.length]();
}

/** 明るい表示と夜のノートが切り替わると増える数。グラフの useEffect の依存に入れて、描き直す */
export function useThemeVersion(): number {
  const [v, setV] = useState(0);
  useEffect(() => onThemeChange(() => setV(x => x + 1)), []);
  return v;
}
