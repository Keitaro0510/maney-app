// 棒人間の動き（D41・D42）の決め事。画面を使わない関数だけ置く（テストできるように）。動かす部分は src/mascot-motion.ts。
// 守ること（D33）: お金の状況で責めたり笑ったりしない。セリフは短く、画像に文字は入れない。動きを減らす設定では動かさない
import type { ClipName, NightClipName } from './mascot-rig.ts';

/** 動きの名前（昼の動き、と、夜に座って眠っているときの「こくり」） */
export type PlayName = ClipName | 'nod';

/** ときどき勝手に出す小ワザ（昼） */
export const TRICKS = ['stretch', 'yawn', 'tilt', 'march', 'walk', 'hop', 'dance', 'exercise', 'wave', 'clap'] as const satisfies readonly ClipName[];
export type Trick = typeof TRICKS[number];
/** 夜（座って眠っているとき）の小ワザ */
export const NIGHT_TRICKS = ['nod'] as const;

/** 0以上1未満の乱数 r から、小ワザを選ぶ。直前に出したもの（last）は、続けて選ばない。夜は夜用 */
export function pickTrick(r: number, night = false, last?: string): Trick | 'nod' {
  const pool: readonly (Trick | 'nod')[] = night ? NIGHT_TRICKS : TRICKS.filter(t => t !== last);
  return pool[Math.min(pool.length - 1, Math.floor(r * pool.length))];
}

/** 夜（座って眠っているとき）に、この動きの代わりに出す動き。お祝いは座って万歳、くるくるは座って回る、それ以外は、起きてのびをする（シートで頼まれたとき） */
export function nightClip(name: PlayName): NightClipName {
  return name === 'nod' ? 'nod' : name === 'spin' ? 'spin' : name === 'banzai' ? 'cheer' : 'wake';
}

/** 次の小ワザまでの間（7〜16秒） */
export const nextIdleDelayMs = (r: number): number => Math.round(7000 + r * 9000);

/** 夜（21時〜4時台）は眠そう。朝（5〜9時台）は、開いたときにのびをする */
export const isNight = (hour: number): boolean => hour >= 21 || hour < 5;
export const isMorning = (hour: number): boolean => hour >= 5 && hour < 10;

/** 記録が連続して続いている日数が、この日数以上なら、頭に王冠を付ける */
export const CROWN_STREAK = 7;
export const hasCrown = (streak: number): boolean => streak >= CROWN_STREAK;
/** 頭の王冠の絵（SVG の断片。頭の中心が原点・上が -y） */
export const CROWN_SVG =
  '<g transform="translate(-9 -17.4) scale(.56)"><path d="M3 20 1.5 6 9 12.5 16 2.5l7 10L30.5 6 29 20Z" fill="#F5B82E" stroke="#C98A12" stroke-width="1.8" stroke-linejoin="round"/>' +
  '<circle cx="1.5" cy="5.5" r="2.2" fill="#E5533D"/><circle cx="16" cy="2.5" r="2.4" fill="#E5533D"/><circle cx="30.5" cy="5.5" r="2.2" fill="#E5533D"/></g>';

// ---- 動きのシート（D42 の追記）----
/** 棒人間を押すと開くシートに並べる動き（並びの順）。label はボタンの文字 */
export const ACTIONS = [
  { name: 'wave', label: '手を振る' },
  { name: 'hop', label: 'ジャンプ' },
  { name: 'dance', label: 'ダンス' },
  { name: 'exercise', label: '体操' },
  { name: 'clap', label: '拍手' },
  { name: 'banzai', label: '万歳' },
  { name: 'stretch', label: 'のび' },
  { name: 'yawn', label: 'あくび' },
  { name: 'walk', label: '歩く' },
  { name: 'march', label: '足踏み' },
  { name: 'scratch', label: '頭をかく' },
  { name: 'spin', label: 'くるくる' },
] as const satisfies readonly { name: ClipName; label: string }[];
export type ActionName = typeof ACTIONS[number]['name'];

const SLEEPY_LINES = ['ふあぁ…ねむいよ〜', 'むにゃ…あと5分…', 'zzz…（ねがえり）'];
/** 夜（座って眠っているとき）に動きを頼まれたときのひとこと（起きてのびをするだけなので） */
export function sleepyLine(r: number): string {
  return SLEEPY_LINES[Math.min(SLEEPY_LINES.length - 1, Math.floor(r * SLEEPY_LINES.length))];
}

// ---- 記録したときのお祝い ----
const CELEBRATE_LINES = ['記録できたね！えらい！', 'コツコツ、いいね！', 'ナイス記録！', 'その調子〜！'];
export function celebrateLine(r: number): string {
  return CELEBRATE_LINES[Math.min(CELEBRATE_LINES.length - 1, Math.floor(r * CELEBRATE_LINES.length))];
}

export type Coin = { dx: number; rise: number; delay: number; spin: number };
/** コインが跳ねる向きと高さ。n 個。rand は 0以上1未満を返す関数（テストでは固定の列を渡す） */
export function coinBurst(n: number, rand: () => number): Coin[] {
  return Array.from({ length: n }, (_, i) => ({
    dx: Math.round((rand() - 0.5) * 90), // 左右に -45〜45px
    rise: Math.round(40 + rand() * 32), // 上に 40〜72px
    delay: i * 70, // 1つずつ、少しずらす
    spin: Math.round((rand() - 0.5) * 720), // くるくる回る角度
  }));
}
