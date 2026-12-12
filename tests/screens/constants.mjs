// 画面を比べる道具（D20 の 0・D51）で使う値。ローカルの Supabase の中だけのテスト用のアカウント（本番とは関係ない）。
import { createHash } from 'node:crypto';

// 何人かが同じ PC で同時に動かすとき（画面ごとに作り直す子のエージェントなど）は、SCREENS_EMAIL と SCREENS_PORT を人ごとに変える。
// ユーザーは毎回作り直すので、同じだと消し合う
export const DEFAULT_EMAIL = 'screens@example.test';
export const EMAIL = process.env.SCREENS_EMAIL || DEFAULT_EMAIL;
export const PORT = Number(process.env.SCREENS_PORT || 8775);
export const PASSWORD = 'screens-local-password';
// seed.sql の行の id はすべて c0000000- で始まる。ほかのユーザーと同時に入れてもぶつからないように、ユーザーごとに頭を変える。
// 基準の写し（DOM）は c0000000- にそろえて比べる（helpers.mjs の dom）
export const ID_HEAD = EMAIL === DEFAULT_EMAIL ? 'c0000000' : createHash('sha256').update(EMAIL).digest('hex').slice(0, 8);
// 画面を見る「今」（seed.sql のデータは、この日に合わせてある）
export const NOW = new Date('2026-11-12T10:00:00+09:00');
// 祝日（Google カレンダーの API の代わりに返す）
export const HOLIDAYS = {
  items: [
    { start: { date: '2026-11-03' }, summary: '文化の日' },
    { start: { date: '2026-11-23' }, summary: '勤労感謝の日' },
  ],
};
