// ホームの丘をぶらぶらする棒人間（D51「景色」の5回目の見本）の、動きの計算。画面を使わない関数だけ置く（テストできるように）。
// 画面の要素を動かすのは src/screens/home-land.tsx。
//
// なめらかに見せるための決め事:
// - 足の運び（歩く・走る）は、時間ではなく進んだ道のりで進める。足が地面の上をすべらない
// - 速さは、加速も減速も上限を決めて変える。目的地には一定の減速で近づき、ぴたりと止まる（√(2・減速・残り)）
// - 足の振れ幅は速さに合わせて小さくなる（止まるときに、歩く姿勢から立つ姿勢へ、つながって戻る）
// - 向きを変えるときは、左右の反転を一瞬でなく、0.2秒ほどかけて回る。坂の傾きも、少し遅れてなめらかに追う
import { STAND, type Pose } from './mascot-rig.ts';

/** 動き方。歩く・走る・スケボー・自転車・原付・車・気球 */
export const WANDER_MODES = ['walk', 'run', 'skate', 'bike', 'scooter', 'car', 'balloon'] as const;
export type WanderMode = typeof WANDER_MODES[number];

/** いちばん速いときの速さ（画面の px／秒） */
export const SPEED: Record<WanderMode, number> = { walk: 13, run: 32, skate: 40, bike: 36, scooter: 52, car: 74, balloon: 18 };
/** 加速の上限（px／秒²）。減速はこの 1.6 倍まで */
export const ACCEL: Record<WanderMode, number> = { walk: 30, run: 55, skate: 26, bike: 28, scooter: 40, car: 50, balloon: 8 };
/** 選ばれやすさ（歩くがいちばん多い） */
const WEIGHT: [WanderMode, number][] = [['walk', 34], ['run', 12], ['skate', 12], ['bike', 14], ['scooter', 10], ['car', 10], ['balloon', 8]];
const TOTAL = WEIGHT.reduce((a, [, w]) => a + w, 0);

/** 乗り物（棒人間の絵を、乗り物ごとの絵に替える） */
export const isVehicle = (m: WanderMode): boolean => m === 'bike' || m === 'scooter' || m === 'car' || m === 'balloon';
/** 坂に合わせて傾く乗り物（気球は傾かない） */
export const tilts = (m: WanderMode): boolean => m === 'bike' || m === 'scooter' || m === 'car' || m === 'skate';

/** 次の動き方を選ぶ（r は 0〜1 の乱数）。乗り物が2回続かないように、前と同じ乗り物なら歩くにする */
export function pickMode(r: number, last?: WanderMode): WanderMode {
  let acc = 0;
  let m: WanderMode = 'walk';
  for (const [k, w] of WEIGHT) { acc += w / TOTAL; if (r < acc) { m = k; break; } }
  return m === last && m !== 'walk' ? 'walk' : m;
}

/** その動き方で、少なくともこれだけは進む（短すぎる移動は、乗り物に乗る意味がない） */
export function minTrip(mode: WanderMode, width: number): number {
  return mode === 'walk' ? 50 : mode === 'run' ? 80 : mode === 'balloon' ? width * 0.5 : width * 0.4;
}

/** 行き先を選ぶ。丘の端（左 18px・右 30px）には行かない。近すぎるときは選び直す */
export function pickTarget(x: number, width: number, mode: WanderMode, rand: () => number): number {
  const lo = 18, hi = Math.max(lo + 1, width - 30), need = Math.min(minTrip(mode, width), (hi - lo) * 0.8);
  let tx = x;
  for (let n = 0; n < 30 && Math.abs(tx - x) < need; n++) tx = lo + rand() * (hi - lo);
  return tx;
}

/** 次の速さ。残り rem（px）で止まれる速さを超えない（一定の減速で、ぴたりと止まる） */
export function nextSpeed(v: number, rem: number, mode: WanderMode, dt: number): number {
  const a = ACCEL[mode];
  const want = Math.min(SPEED[mode], Math.sqrt(2 * a * 1.6 * Math.abs(rem)));
  const dv = want - v, lim = a * dt * (dv > 0 ? 1 : 1.6);
  return Math.abs(dv) <= lim ? want : v + Math.sign(dv) * lim;
}

/** x を target へ、1秒あたり rate の割合で近づける（どんな fps でも同じ速さになる指数の近づき方） */
export function approach(x: number, target: number, rate: number, dt: number): number {
  return target + (x - target) * Math.exp(-rate * dt);
}

/** 左右の向き（-1〜1）を dir へ回す。0.2 秒ほどで回りきる。0 の近くは、絵が消えないように少し残す */
export function turn(face: number, dir: 1 | -1, dt: number): number {
  const next = face + Math.sign(dir - face) * Math.min(Math.abs(dir - face), dt / 0.11);
  return next;
}
export const faceScale = (face: number): number => (Math.abs(face) < 0.06 ? (face < 0 ? -0.06 : 0.06) : face);

// ---- 足の運び ----
const rad = (d: number): number => d * Math.PI / 180;
/** 骨組み（src/mascot-rig.ts）の脚の長さ（太もも＋すね）と、絵の 1 が画面で何 px か（46px の箱に 64 の絵） */
const LEG = 23, UNIT = 46 / 64;
/** 足の振れ幅（度）。歩く 22°・走る 32° */
export const HIP: Record<'walk' | 'run', number> = { walk: 22, run: 32 };
/** 足ひと組（左右1歩ずつ）で進む道のり（画面の px）。振れ幅が小さいほど短い */
export function strideOf(kind: 'walk' | 'run', amt: number): number {
  return Math.max(6, 4 * LEG * Math.sin(rad(HIP[kind] * amt)) * UNIT);
}

/**
 * 歩く・走るときの姿勢。phase は足の運びの位相（ラジアン。2π で左右1歩ずつ）、amt は振れ幅（0 = 立つ姿勢、1 = いっぱい）。
 * 横向き（右へ進む）の絵。脚を前へ振っているあいだだけ、ひざを曲げる（後ろへ蹴っている脚は伸ばす）
 */
export function gaitPose(phase: number, amt: number, kind: 'walk' | 'run'): Pose {
  const k = Math.max(0, Math.min(1, amt));
  const s = Math.sin(phase), c = Math.cos(phase);
  const run = kind === 'run';
  const H = HIP[kind] * k, K = (run ? 78 : 34) * k;
  const p: Pose = { ...STAND };
  p.hL = (1 - k) * STAND.hL + H * s; p.hR = (1 - k) * STAND.hR - H * s;
  // 前へ振っている脚（位相の速さが正）だけ、ひざを曲げる。少しだけ常に曲げて、棒にならないように
  p.kL = (1 - k) * STAND.kL + 4 * k + K * Math.pow(Math.max(0, c), 1.4);
  p.kR = (1 - k) * STAND.kR + 4 * k + K * Math.pow(Math.max(0, -c), 1.4);
  // 腕は脚と反対に振る。走るときは、ひじを曲げる
  const A = (run ? 38 : 24) * k;
  p.aL = (1 - k) * STAND.aL + k * (-A * s);
  p.aR = (1 - k) * STAND.aR + k * (A * s);
  // 横から見た腕なので、左右とも前腕を前へ曲げる（骨組みの決まりでは、左は e を負に、右は正にすると前へ曲がる）
  const e = run ? 78 : 18;
  p.eL = (1 - k) * STAND.eL - k * e;
  p.eR = (1 - k) * STAND.eR + k * e;
  // 体を少し前へ倒す。走るときは、1歩ごとに少し浮く
  p.lean = (run ? 12 : 4) * k;
  p.head = -(run ? 5 : 2) * k;
  p.lift = run ? 2.2 * k * Math.max(0, Math.sin(phase * 2)) : 0;
  return p;
}

/** スケボーに乗っている姿勢。kick（0〜1）のあいだは、後ろの足で地面を蹴る（phase は蹴りの位相） */
export function skatePose(kick: number, phase: number): Pose {
  const p: Pose = { ...STAND };
  p.lift = 3; // 板の上に立つ
  p.lean = 5; p.head = -3;
  p.hL = 14; p.kL = 16; // 前の足は板の前のほう
  p.aL = -38; p.eL = -12; p.aR = 32; p.eR = -10; // 腕を少し広げて、つりあいをとる
  const s = Math.sin(phase);
  p.hR = -10 - kick * (14 + 16 * s);
  p.kR = 14 + kick * (10 + 18 * Math.max(0, Math.cos(phase)));
  return p;
}

/** 自転車をこぐ脚（ペダルを回す）。クランクの角度 th から、腰・ひざ・足の位置を求める（2本の骨の逆運動学） */
export function pedalLegs(th: number): string {
  const C = [30, 58], H = [26.5, 41], L1 = 11, L2 = 12.4;
  return [0, Math.PI].map(o => {
    const F = [C[0] + 5 * Math.cos(th + o), C[1] + 5 * Math.sin(th + o)];
    const dx = F[0] - H[0], dy = F[1] - H[1], d = Math.hypot(dx, dy), dd = Math.min(d, L1 + L2 - 0.3);
    const a = (L1 * L1 - L2 * L2 + dd * dd) / (2 * dd), h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
    const ux = dx / d, uy = dy / d, px = H[0] + a * ux, py = H[1] + a * uy, kx = px + h * uy, ky = py - h * ux;
    return `M${H[0]} ${H[1]}L${kx.toFixed(1)} ${ky.toFixed(1)}L${F[0].toFixed(1)} ${F[1].toFixed(1)}M30 58L${F[0].toFixed(1)} ${F[1].toFixed(1)}`;
  }).join('');
}

/** 車輪の回転（度）。進んだ道のり dist（px）と、絵の上の半径 r から */
export const wheelDeg = (dist: number, r: number): number => (dist / (r * UNIT)) * 57.2958 % 360;

/** 気球の高さ（px）。出発と到着の近くでは低く、あいだは高く飛ぶ（ゆっくり上がって、ゆっくり降りる） */
export function balloonAlt(done: number, rem: number): number {
  const up = Math.min(done, rem);
  return Math.min(62, up * 0.9);
}

// ---- 丘の地面 ----
/** 地面の高さの表（4px ごと）から、x の高さと傾き（ラジアン）を求める */
export function groundAt(lut: readonly number[] | null, x: number, fallback: number): { y: number; a: number } {
  if (!lut || lut.length < 2) return { y: fallback, a: 0 };
  const f = Math.max(0, Math.min(lut.length - 1.001, x / 4)), i = Math.floor(f);
  const y = lut[i] + (lut[i + 1] - lut[i]) * (f - i);
  const a = Math.atan2(lut[Math.min(lut.length - 1, i + 2)] - lut[Math.max(0, i - 1)], 12);
  return { y, a };
}

/** 丘の形: これから90日の残高を、なめらかにして、高さに直す。今日の位置 fx から右へ。残高の幅が大きくても、丘の高さは 46px までにおさめる */
export function hillPoints(series: readonly number[], width: number, fx: number, fy: number): { pts: [number, number][]; low: [number, number]; lowIndex: number } {
  const n = series.length;
  const sm = series.map((_, i) => {
    let s = 0, w = 0;
    for (let j = -6; j <= 6; j++) { const k = Math.min(n - 1, Math.max(0, i + j)), q = 7 - Math.abs(j); s += series[k] * q; w += q; }
    return s / w;
  });
  const b0 = sm[0] ?? 0;
  const span = Math.max(1, Math.max(...sm) - Math.min(...sm));
  const k = Math.min(0.00066, 46 / span);
  const X = (d: number): number => fx + (n > 1 ? d / (n - 1) : 0) * (width - fx);
  const Y = (v: number): number => fy - (v - b0) * k;
  const pts: [number, number][] = [[0, fy + 9], [fx * 0.5, fy + 3]];
  for (let d = 0; d < n; d += 3) pts.push([X(d), Y(sm[d])]);
  if (n) pts.push([width, Y(sm[n - 1])]);
  let lowIndex = 0;
  series.forEach((v, i) => { if (v < series[lowIndex]) lowIndex = i; });
  return { pts, low: [X(lowIndex), Y(sm[lowIndex] ?? b0)], lowIndex };
}

/** 点の列を、なめらかな曲線（Catmull-Rom を3次ベジェに直したもの）の path の続きにする */
export function curve(pts: readonly (readonly [number, number])[]): string {
  let d = '';
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    d += `C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)} ${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)} ${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d;
}
