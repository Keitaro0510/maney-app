// 家計簿の色と絵（D51「景色」）。カテゴリの色の丸（見本 docs/design/ios-mock.html の CATS・INC と同じ色と絵）と、グラフの数の書き方。
// カテゴリの行（categories）には色と絵がないので、名前から決める。知っている名前は見本の色と絵、知らない名前は並び順で色を割り当てる。
// 同じカテゴリは、どの画面（記録の一覧・シート・グラフ）でも同じ色にする（色はカテゴリについていく。並べ替えても変わらない）
import type { IconName } from '../react/icons.tsx';
import { currentRows } from '../sync.ts';
import { categoryNames } from '../categories.ts';

export interface CatLook { color: string; icon: IconName }

/** 名前の一部で決める色と絵（見本の CATS・INC。上から順に見る） */
const KNOWN: [RegExp, CatLook][] = [
  [/^その他$/, { color: '#8E8E93', icon: 'dots' }],
  [/外食|飲み|交際|会食/, { color: '#FF2D55', icon: 'cheers' }],
  [/食|ランチ|カフェ|コンビニ/, { color: '#FF9500', icon: 'cup' }],
  [/交通|電車|バス|定期/, { color: '#007AFF', icon: 'train' }],
  [/日用|雑貨|生活/, { color: '#30B0C7', icon: 'bag' }],
  [/娯楽|趣味|遊|本|ゲーム/, { color: '#AF52DE', icon: 'star' }],
  [/通信|スマホ|携帯/, { color: '#5856D6', icon: 'phone' }],
  [/固定|家賃|住|光熱/, { color: '#A2845E', icon: 'home' }],
  [/給|バイト|賞与/, { color: '#34C759', icon: 'coin' }],
  [/仕送り|奨学/, { color: '#30B0C7', icon: 'wallet' }],
  [/小遣い|お祝い/, { color: '#FF9500', icon: 'star' }],
];
/** 知らない名前に、並び順で割り当てる色（見本の色と同じ系統。名前で決まる色と、なるべくぶつからない順） */
const SPARE = ['#FF6482', '#64D2FF', '#BF5AF2', '#FFCC00', '#00C7BE', '#FF9F0A', '#0A84FF', '#AC8E68'];

/** カテゴリの色と絵。kind は支出か収入か（知らない名前の色を、その種類の並び順で割り当てる） */
export function catLook(name: string, kind: 'expense' | 'income' = 'expense'): CatLook {
  for (const [re, look] of KNOWN) if (re.test(name)) return look;
  const rows = currentRows();
  const unknown = categoryNames(rows, kind).filter(n => !KNOWN.some(([re]) => re.test(n)));
  let i = unknown.indexOf(name);
  if (i < 0) i = [...name].reduce((a, ch) => a + ch.charCodeAt(0), 0); // 消したカテゴリなど
  return { color: SPARE[i % SPARE.length], icon: 'tag' };
}

/** 「¥1,234」（マイナスは「−¥」） */
export const yen = (n: number): string => (n < 0 ? '−¥' : '¥') + Math.abs(Math.round(n)).toLocaleString('ja-JP');
/** 「+¥1,234」「−¥1,234」（0 は「¥0」） */
export const signed = (n: number): string => (n > 0 ? '+' : '') + yen(n);
/** 目盛りや短い所の金額（1万以上は「1.2万」） */
export const yenShort = (n: number): string => {
  const a = Math.abs(n);
  return (n < 0 ? '−' : '') + (a >= 10000 ? `${Math.round(a / 1000) / 10}万` : `¥${Math.round(a).toLocaleString('ja-JP')}`);
};
